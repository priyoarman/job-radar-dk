import { TIME_ZONE, type EmailJob } from "@jobradar/pipeline/email/templates";

export type DashboardJob = EmailJob & { id: string };
export type SentEmail = { sentAt: Date; jobs: DashboardJob[] };
export type Day = { day: string; sentAt: Date; jobs: DashboardJob[] };

const dayFormat = new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" });

export function copenhagenDay(date: Date): string {
  return dayFormat.format(date);
}

export function groupByDay(emails: readonly SentEmail[]): Day[] {
  const days = new Map<string, Day>();
  for (const email of [...emails].sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime())) {
    const key = copenhagenDay(email.sentAt);
    const day = days.get(key) ?? { day: key, sentAt: email.sentAt, jobs: [] };
    const seen = new Set(day.jobs.map((j) => j.id));
    days.set(key, { day: key, sentAt: email.sentAt, jobs: [...day.jobs, ...email.jobs.filter((j) => !seen.has(j.id))] });
  }
  return [...days.values()].sort((a, b) => b.day.localeCompare(a.day));
}

export function pickDay(days: readonly Day[], requested: string | undefined): Day | null {
  return days.find((d) => d.day === requested) ?? days[0] ?? null;
}
