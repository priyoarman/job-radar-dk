import { createHash } from "node:crypto";
import type { FetchStatus, NotificationKind, PrismaClient } from "@jobradar/db";
import type { SendEmail } from "../email/send";
import { type SourceWarning, TIME_ZONE, isDateOnly, renderJobsEmail } from "../email/templates";
import { log } from "../lib/logger";

export type NotifyJob = {
  id: string;
  title: string;
  location: string | null;
  url: string;
  employer: string | null;
  postedAt: Date | null;
  firstSeenAt: Date;
  company: { name: string; slug: string };
};

export type NotifyInput = {
  jobs: NotifyJob[];
  warnings: SourceWarning[];
  lastEmailAt: Date | null;
  now: Date;
};

export type EmailPlan =
  | { kind: "RUN_SUMMARY"; jobs: NotifyJob[]; warnings: SourceWarning[] }
  | { kind: "HEALTH_ALERT"; warnings: SourceWarning[] }
  | { kind: "NONE"; reason: "not-send-time" | "already-sent-today" };

export type NotifyResult = { jobs: number; emailsSent: number };

export type RecordNotification = (
  kind: NotificationKind,
  subject: string,
  providerMessageId: string,
  jobIds: string[],
  sentAt: Date,
) => Promise<void>;

export type NotifyDeps = { dryRun: boolean; send: SendEmail | null; record: RecordNotification };

export const FAILURES_BEFORE_WARNING = 3;
export const DAILY_EMAIL_HOUR = 8;
export const SEND_WINDOW_HOURS = { from: 7, until: 12 };
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

type CompanyHealth = {
  slug: string;
  name: string;
  consecutiveFailures: number;
  lastError: string | null;
  lastFetchStatus: FetchStatus | null;
};

export function warningsFrom(companies: readonly CompanyHealth[]): SourceWarning[] {
  return companies.flatMap((c): SourceWarning[] => {
    const base = { slug: c.slug, name: c.name, consecutiveFailures: c.consecutiveFailures, lastError: c.lastError };
    if (c.consecutiveFailures >= FAILURES_BEFORE_WARNING) return [{ ...base, reason: "failing" }];
    if (c.lastFetchStatus === "SKIPPED_ROBOTS") return [{ ...base, reason: "robots-disallowed" }];
    if (c.lastFetchStatus === "SUSPICIOUS_EMPTY") return [{ ...base, reason: "suspicious-empty" }];
    return [];
  });
}

function copenhagenClock(date: Date): { day: string; secondsIntoDay: number } {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: TIME_ZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  return {
    day: `${p["year"]}-${p["month"]}-${p["day"]}`,
    secondsIntoDay: Number(p["hour"]) * 3600 + Number(p["minute"]) * 60 + Number(p["second"]),
  };
}

export function dailyEmailTime(now: Date): Date {
  const startOfDay = now.getTime() - now.getUTCMilliseconds() - copenhagenClock(now).secondsIntoDay * 1000;
  return new Date(startOfDay + DAILY_EMAIL_HOUR * HOUR_MS);
}

export function isSendWindow(now: Date): boolean {
  const hour = copenhagenClock(now).secondsIntoDay / 3600;
  return hour >= SEND_WINDOW_HOURS.from && hour < SEND_WINDOW_HOURS.until;
}

export function isPostedRecently(job: Pick<NotifyJob, "postedAt" | "firstSeenAt">, now: Date): boolean {
  const cutoff = now.getTime() - DAY_MS;
  if (!job.postedAt) return job.firstSeenAt.getTime() >= cutoff;
  const latestPossible = job.postedAt.getTime() + (isDateOnly(job.postedAt) ? DAY_MS : 0);
  return latestPossible >= cutoff;
}

export function planEmail(input: NotifyInput): EmailPlan {
  if (!isSendWindow(input.now)) return { kind: "NONE", reason: "not-send-time" };
  if (input.lastEmailAt && copenhagenClock(input.lastEmailAt).day === copenhagenClock(input.now).day) {
    return { kind: "NONE", reason: "already-sent-today" };
  }
  const jobs = input.jobs.filter((job) => isPostedRecently(job, input.now));
  if (jobs.length === 0 && input.warnings.length > 0) return { kind: "HEALTH_ALERT", warnings: input.warnings };
  return { kind: "RUN_SUMMARY", jobs, warnings: input.warnings };
}

export function scheduledSendTime(now: Date): Date | null {
  const at = dailyEmailTime(now);
  return at.getTime() - now.getTime() > 60_000 ? at : null;
}

export function idempotencyKeyFor(plan: Exclude<EmailPlan, { kind: "NONE" }>, now: Date): string {
  const warnings = plan.warnings.map((w) => `${w.slug}:${w.reason}`).sort();
  const parts =
    plan.kind === "RUN_SUMMARY"
      ? ["summary", now.toISOString().slice(0, 10), ...plan.jobs.map((j) => j.id).sort(), "|", ...warnings]
      : ["health", now.toISOString().slice(0, 10), ...warnings];
  const hash = createHash("sha256").update(parts.join(",")).digest("hex");
  return `job-radar-${plan.kind === "RUN_SUMMARY" ? "summary" : "health"}-${hash}`;
}

export async function findNotifyInput(prisma: PrismaClient, now: Date): Promise<NotifyInput> {
  const [jobs, companies, lastEmail] = await Promise.all([
    prisma.job.findMany({
      where: {
        notificationId: null,
        isBaseline: false,
        filterStatus: "PASSED",
        closedAt: null,
        firstSeenAt: { gte: new Date(now.getTime() - 2 * DAY_MS) },
      },
      select: { id: true, title: true, location: true, url: true, employer: true, postedAt: true, firstSeenAt: true, company: { select: { name: true, slug: true } } },
      orderBy: [{ firstSeenAt: "asc" }, { title: "asc" }],
    }),
    prisma.company.findMany({
      where: { active: true },
      orderBy: { slug: "asc" },
      select: {
        slug: true,
        name: true,
        consecutiveFailures: true,
        lastError: true,
        fetchLogs: {
          where: { status: { not: "SKIPPED_RECENT" } },
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { status: true },
        },
      },
    }),
    prisma.notification.findFirst({ orderBy: { sentAt: "desc" }, select: { sentAt: true } }),
  ]);
  const health = companies.map(({ fetchLogs, ...c }) => ({ ...c, lastFetchStatus: fetchLogs[0]?.status ?? null }));
  return { jobs, warnings: warningsFrom(health), lastEmailAt: lastEmail?.sentAt ?? null, now };
}

export function createRecordNotification(prisma: PrismaClient): RecordNotification {
  return async (kind, subject, providerMessageId, jobIds, sentAt) => {
    await prisma.$transaction(async (tx) => {
      const notification = await tx.notification.create({
        data: { kind, subject, providerMessageId, sentAt },
      });
      if (jobIds.length > 0) {
        await tx.job.updateMany({
          where: { id: { in: jobIds }, notificationId: null },
          data: { notificationId: notification.id },
        });
      }
    });
  };
}

export async function notify(input: NotifyInput, deps: NotifyDeps): Promise<NotifyResult> {
  const plan = planEmail(input);
  const jobCount = plan.kind === "RUN_SUMMARY" ? plan.jobs.length : 0;

  if (deps.dryRun) {
    log.info("notify.dry-run", { plan: plan.kind, ...(plan.kind === "NONE" ? { reason: plan.reason } : {}), jobs: jobCount, warnings: input.warnings.length });
    if (plan.kind === "RUN_SUMMARY") {
      for (const job of plan.jobs) {
        log.info("notify.would-send", { company: job.company.slug, title: job.title, location: job.location, url: job.url });
      }
    }
    for (const w of input.warnings) log.warn("notify.would-warn", { company: w.slug, reason: w.reason, lastError: w.lastError });
    return { jobs: jobCount, emailsSent: 0 };
  }

  if (plan.kind === "NONE") {
    log.info("notify.skipped", { reason: plan.reason, warnings: input.warnings.length });
    return { jobs: 0, emailsSent: 0 };
  }
  if (!deps.send) throw new Error("Email sending is not configured, but DRY_RUN is off");

  const message = renderJobsEmail(plan.kind === "RUN_SUMMARY" ? plan.jobs : [], plan.warnings);
  const scheduledAt = scheduledSendTime(input.now);
  const { id } = await deps.send(message, { idempotencyKey: idempotencyKeyFor(plan, input.now), ...(scheduledAt ? { scheduledAt } : {}) });
  log.info("notify.sent", { kind: plan.kind, jobs: jobCount, warnings: plan.warnings.length, subject: message.subject, scheduledAt, providerMessageId: id });

  const jobIds = plan.kind === "RUN_SUMMARY" ? plan.jobs.map((j) => j.id) : [];
  await deps.record(plan.kind, message.subject, id, jobIds, scheduledAt ?? input.now);
  return { jobs: jobCount, emailsSent: 1 };
}
