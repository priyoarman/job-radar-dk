import { createPrismaClient, type PrismaClient } from "@jobradar/db";
import type { SentEmail } from "./days";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

function prisma(): PrismaClient {
  const url = process.env["DATABASE_URL"];
  if (!url) throw new Error("DATABASE_URL is not set");
  globalForPrisma.prisma ??= createPrismaClient(url);
  return globalForPrisma.prisma;
}

export const HISTORY_DAYS = 30;

export async function sentEmails(now: Date): Promise<SentEmail[]> {
  return prisma().notification.findMany({
    where: {
      kind: { in: ["RUN_SUMMARY", "HEALTH_ALERT"] },
      sentAt: { lte: now, gte: new Date(now.getTime() - (HISTORY_DAYS + 1) * 24 * 60 * 60 * 1000) },
    },
    orderBy: { sentAt: "desc" },
    select: {
      sentAt: true,
      jobs: {
        orderBy: [{ firstSeenAt: "asc" }, { title: "asc" }],
        select: {
          id: true,
          title: true,
          location: true,
          url: true,
          employer: true,
          postedAt: true,
          firstSeenAt: true,
          company: { select: { name: true } },
        },
      },
    },
  });
}
