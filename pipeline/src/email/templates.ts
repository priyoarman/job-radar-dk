import type { EmailMessage } from "./send";

export type EmailJob = {
  title: string;
  location: string | null;
  url: string;
  employer?: string | null;
  postedAt?: Date | null;
  firstSeenAt?: Date;
  company: { name: string };
};

export const TIME_ZONE = "Europe/Copenhagen";

export function isDateOnly(date: Date): boolean {
  if (date.getUTCHours() === 0 && date.getUTCMinutes() === 0 && date.getUTCSeconds() === 0) return true;
  const local = new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return local.format(date) === "00:00";
}

export function formatWhen(date: Date, reference: Date, withTime = true): string {
  const parts = (value: Date) =>
    Object.fromEntries(
      new Intl.DateTimeFormat("en-GB", {
        timeZone: TIME_ZONE,
        weekday: "short",
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      })
        .formatToParts(value)
        .map((part) => [part.type, part.value]),
    );
  const p = parts(date);
  const year = p["year"] === parts(reference)["year"] ? "" : ` ${p["year"]}`;
  const time = withTime ? `, ${p["hour"]}:${p["minute"]}` : "";
  return `${p["weekday"]} ${p["day"]} ${p["month"]}${year}${time}`;
}

export function postedLine(job: Pick<EmailJob, "postedAt" | "firstSeenAt">, now: Date = new Date()): string | null {
  if (job.postedAt) return `Posted ${formatWhen(job.postedAt, now, !isDateOnly(job.postedAt))}`;
  if (job.firstSeenAt) return `Posted: unknown · found ${formatWhen(job.firstSeenAt, now)}`;
  return null;
}

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char);
}

function employerOf(job: EmailJob): string {
  return job.employer || job.company.name;
}

export const CAREER_PAGES = "Company career pages";

export function groupBySite(jobs: readonly EmailJob[]): Array<{ site: string; jobs: EmailJob[] }> {
  const groups = new Map<string, EmailJob[]>();
  for (const job of jobs) {
    const site = job.employer ? job.company.name : CAREER_PAGES;
    groups.set(site, [...(groups.get(site) ?? []), job]);
  }
  return [...groups.entries()]
    .map(([site, list]) => ({ site, jobs: list }))
    .sort((a, b) => Number(a.site === CAREER_PAGES) - Number(b.site === CAREER_PAGES) || a.site.localeCompare(b.site));
}

export function subjectFor(jobs: readonly EmailJob[]): string {
  if (jobs.length === 0) return "Job Radar: 0 new jobs today";
  const count = `${jobs.length} new ${jobs.length === 1 ? "job" : "jobs"}`;
  const companies = [...new Set(jobs.map(employerOf))];
  const shown = companies.slice(0, 2).join(", ");
  const more = companies.length > 2 ? ", …" : "";
  return `Job Radar: ${count} (${shown}${more})`;
}

function jobHtml(job: EmailJob): string {
  const location = job.location ? ` · ${escapeHtml(job.location)}` : "";
  const posted = postedLine(job);
  return [
    '<li style="margin:0 0 16px">',
    `<a href="${escapeHtml(job.url)}" style="font-size:16px;font-weight:600;color:#1a56db">${escapeHtml(job.title)}</a>`,
    `<div style="color:#555">${escapeHtml(employerOf(job))}${location}</div>`,
    posted ? `<div style="color:#555;font-size:13px">${escapeHtml(posted)}</div>` : "",
    "</li>",
  ].join("");
}

function jobText(job: EmailJob): string {
  const location = job.location ? ` · ${job.location}` : "";
  const posted = postedLine(job);
  return `- ${job.title}\n  ${employerOf(job)}${location}${posted ? `\n  ${posted}` : ""}\n  ${job.url}`;
}

export type SourceWarning = {
  slug: string;
  name: string;
  reason: "failing" | "suspicious-empty" | "robots-disallowed";
  consecutiveFailures: number;
  lastError: string | null;
};

function warningLine(warning: SourceWarning): string {
  if (warning.reason === "robots-disallowed") {
    return "is blocked by its robots.txt, so it is skipped. Find another source for it or set active: false.";
  }
  if (warning.reason === "suspicious-empty") {
    return "returned 0 jobs but had jobs before. The feed or adapter may have changed.";
  }
  const error = warning.lastError ? ` Last error: ${warning.lastError}` : "";
  return `failed ${warning.consecutiveFailures} runs in a row.${error}`;
}

export function warningsSubject(warnings: readonly SourceWarning[]): string {
  const count = `${warnings.length} ${warnings.length === 1 ? "source needs" : "sources need"} attention`;
  return `Job Radar: ⚠️ ${count}`;
}

function warningsHtml(warnings: readonly SourceWarning[]): string {
  if (warnings.length === 0) return "";
  const items = warnings
    .map((w) => `<li style="margin:0 0 8px"><strong>${escapeHtml(w.name)}</strong> ${escapeHtml(warningLine(w))}</li>`)
    .join("");
  return [
    '<div style="margin-top:24px;padding:12px 16px;background:#fff8e1;border-left:4px solid #f5a623">',
    '<h3 style="font-size:15px;margin:0 0 8px">⚠️ Sources needing attention</h3>',
    `<ul style="padding-left:18px;margin:0">${items}</ul>`,
    "</div>",
  ].join("");
}

function warningsText(warnings: readonly SourceWarning[]): string[] {
  if (warnings.length === 0) return [];
  return ["", "⚠️ Sources needing attention", ...warnings.map((w) => `- ${w.name}: ${warningLine(w)}`)];
}

export function renderJobsEmail(jobs: readonly EmailJob[], warnings: readonly SourceWarning[] = []): EmailMessage {
  const heading =
    jobs.length > 0
      ? `${jobs.length} new ${jobs.length === 1 ? "job" : "jobs"} for you`
      : warnings.length > 0
        ? "No new jobs this time, but some sources need attention"
        : "No new jobs in the last 24 hours";
  const groups = groupBySite(jobs);
  const list = groups
    .map(
      (g) =>
        `<h3 style="font-size:15px;margin:24px 0 8px">${escapeHtml(g.site)} (${g.jobs.length})</h3>` +
        `<ul style="list-style:none;padding:0">${g.jobs.map(jobHtml).join("")}</ul>`,
    )
    .join("");
  const html = [
    '<div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:600px;color:#111">',
    `<h2 style="font-size:18px">${heading}</h2>`,
    list,
    warningsHtml(warnings),
    '<p style="color:#888;font-size:12px">Sent by Job Radar DK. You review and apply to every job yourself.</p>',
    "</div>",
  ].join("");
  const listText = groups.flatMap((g) => ["", `${g.site} (${g.jobs.length})`, ...g.jobs.map(jobText)]);
  const text = [heading, ...listText, ...warningsText(warnings), "", "Sent by Job Radar DK."].join("\n");
  const subject = jobs.length === 0 && warnings.length > 0 ? warningsSubject(warnings) : subjectFor(jobs);
  return { subject, html, text };
}
