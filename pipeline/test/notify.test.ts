import { type MockInstance, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SourceWarning } from "../src/email/templates";
import {
  type EmailPlan,
  type NotifyDeps,
  type NotifyInput,
  type NotifyJob,
  dailyEmailTime,
  idempotencyKeyFor,
  isPostedRecently,
  isSendWindow,
  notify,
  planEmail,
  scheduledSendTime,
  warningsFrom,
} from "../src/steps/notify";

const NOW = new Date("2026-11-16T06:10:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

const job = (id: string, company = "Example Co"): NotifyJob => ({
  id,
  title: `Backend Engineer ${id}`,
  location: "København, Denmark",
  url: `https://example.com/jobs/${id}`,
  employer: null,
  postedAt: null,
  firstSeenAt: new Date("2026-11-15T12:00:00Z"),
  company: { name: company, slug: company.toLowerCase().replace(/ /g, "-") },
});

const failing: SourceWarning = { slug: "lunar", name: "Lunar", reason: "failing", consecutiveFailures: 3, lastError: "HTTP 500" };
const empty: SourceWarning = { slug: "atp", name: "ATP", reason: "suspicious-empty", consecutiveFailures: 0, lastError: null };

const input = (overrides: Partial<NotifyInput> = {}): NotifyInput => ({
  jobs: [],
  warnings: [],
  lastEmailAt: null,
  now: NOW,
  ...overrides,
});

let out: MockInstance<typeof console.log>;
let warn: MockInstance<typeof console.warn>;

beforeEach(() => {
  out = vi.spyOn(console, "log").mockImplementation(() => {});
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

function deps(overrides: Partial<NotifyDeps> = {}): NotifyDeps {
  return {
    dryRun: false,
    send: vi.fn().mockResolvedValue({ id: "email_1" }),
    record: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

describe("warningsFrom", () => {
  const company = { slug: "x", name: "X", consecutiveFailures: 0, lastError: null, lastFetchStatus: "OK" as const };

  it.each([
    [{ consecutiveFailures: 2, lastFetchStatus: "ERROR" as const }, []],
    [{ consecutiveFailures: 3, lastError: "HTTP 404", lastFetchStatus: "ERROR" as const }, ["failing"]],
    [{ consecutiveFailures: 7, lastFetchStatus: "ERROR" as const }, ["failing"]],
    [{ lastFetchStatus: "SUSPICIOUS_EMPTY" as const }, ["suspicious-empty"]],
    [{ lastFetchStatus: "SKIPPED_ROBOTS" as const, lastError: "robots-disallowed: x" }, ["robots-disallowed"]],
    [{ lastFetchStatus: "EMPTY" as const }, []],
    [{ lastFetchStatus: null }, []],
  ])("%j → %j", (overrides, reasons) => {
    expect(warningsFrom([{ ...company, ...overrides }]).map((w) => w.reason)).toEqual(reasons);
  });
});

describe("daily email time", () => {
  it.each([
    ["2026-11-16T06:10:00Z", "2026-11-16T07:00:00.000Z"],
    ["2026-11-16T23:30:00Z", "2026-11-17T07:00:00.000Z"],
    ["2026-07-01T05:05:00Z", "2026-07-01T06:00:00.000Z"],
  ])("08:00 Copenhagen time on the day of %s is %s", (now, expected) => {
    expect(dailyEmailTime(new Date(now)).toISOString()).toBe(expected);
  });

  it.each([
    ["2026-11-16T05:59:00Z", false],
    ["2026-11-16T06:00:00Z", true],
    ["2026-11-16T10:59:00Z", true],
    ["2026-11-16T11:00:00Z", false],
    ["2026-07-01T05:00:00Z", true],
  ])("send window at %s → %s", (now, expected) => {
    expect(isSendWindow(new Date(now))).toBe(expected);
  });

  it("schedules the email for 08:00 when the run is early, and sends at once when it is late", () => {
    expect(scheduledSendTime(NOW)?.toISOString()).toBe("2026-11-16T07:00:00.000Z");
    expect(scheduledSendTime(new Date("2026-11-16T06:59:30Z"))).toBeNull();
    expect(scheduledSendTime(new Date("2026-11-16T09:00:00Z"))).toBeNull();
  });
});

describe("isPostedRecently", () => {
  const seen = hoursAgo(1);

  it.each([
    [hoursAgo(2), true],
    [hoursAgo(24), true],
    [hoursAgo(25), false],
  ])("posted at %s → %s", (postedAt, expected) => {
    expect(isPostedRecently({ postedAt, firstSeenAt: seen }, NOW)).toBe(expected);
  });

  it("counts a date-only post from yesterday as recent, but not one from the day before", () => {
    expect(isPostedRecently({ postedAt: new Date("2026-11-15T00:00:00Z"), firstSeenAt: seen }, NOW)).toBe(true);
    expect(isPostedRecently({ postedAt: new Date("2026-11-14T00:00:00Z"), firstSeenAt: seen }, NOW)).toBe(false);
  });

  it("uses the time the job was found when the post date is unknown", () => {
    expect(isPostedRecently({ postedAt: null, firstSeenAt: hoursAgo(20) }, NOW)).toBe(true);
    expect(isPostedRecently({ postedAt: null, firstSeenAt: hoursAgo(30) }, NOW)).toBe(false);
  });
});

describe("planEmail", () => {
  it("sends a summary when there are new jobs, with any warnings in the footer", () => {
    expect(planEmail(input({ jobs: [job("1")], warnings: [failing] }))).toEqual({
      kind: "RUN_SUMMARY",
      jobs: [job("1")],
      warnings: [failing],
    });
  });

  it("leaves out jobs posted more than 24 hours ago", () => {
    const old = { ...job("old"), postedAt: hoursAgo(30) };
    expect(planEmail(input({ jobs: [old, job("1")] }))).toEqual({ kind: "RUN_SUMMARY", jobs: [job("1")], warnings: [] });
    expect(planEmail(input({ jobs: [old] }))).toEqual({ kind: "RUN_SUMMARY", jobs: [], warnings: [] });
  });

  it("sends nothing outside the morning window", () => {
    const afternoon = new Date("2026-11-16T13:00:00Z");
    expect(planEmail(input({ jobs: [job("1")], now: afternoon }))).toEqual({ kind: "NONE", reason: "not-send-time" });
  });

  it("sends at most one email per Copenhagen day", () => {
    expect(planEmail(input({ jobs: [job("1")], lastEmailAt: hoursAgo(1) }))).toEqual({ kind: "NONE", reason: "already-sent-today" });
    expect(planEmail(input({ jobs: [job("1")], lastEmailAt: hoursAgo(23) })).kind).toBe("RUN_SUMMARY");
  });

  it("still sends a 0-jobs summary on an empty day", () => {
    expect(planEmail(input())).toEqual({ kind: "RUN_SUMMARY", jobs: [], warnings: [] });
  });

  it("sends a warning-only email when there are warnings but no jobs", () => {
    expect(planEmail(input({ warnings: [empty] })).kind).toBe("HEALTH_ALERT");
  });
});

describe("idempotencyKeyFor", () => {
  const summary = (ids: string[], warnings: SourceWarning[] = []) =>
    ({ kind: "RUN_SUMMARY", jobs: ids.map((id) => job(id)), warnings }) as const;

  it("is the same for the same jobs in any order", () => {
    expect(idempotencyKeyFor(summary(["b", "a"]), NOW)).toBe(idempotencyKeyFor(summary(["a", "b"]), NOW));
  });

  it("changes when the jobs change", () => {
    expect(idempotencyKeyFor(summary(["a"]), NOW)).not.toBe(idempotencyKeyFor(summary(["a", "b"]), NOW));
  });

  it("changes when the footer warnings change, so Resend never sees one key with two contents", () => {
    expect(idempotencyKeyFor(summary(["a"]), NOW)).not.toBe(idempotencyKeyFor(summary(["a"], [failing]), NOW));
  });

  it("differs for an empty summary on different days", () => {
    expect(idempotencyKeyFor(summary([]), NOW)).not.toBe(idempotencyKeyFor(summary([]), hoursAgo(24)));
  });

  it("is the same for a warning email on the same day, and new the next day", () => {
    const alert: EmailPlan & { kind: "HEALTH_ALERT" } = { kind: "HEALTH_ALERT", warnings: [failing] };
    expect(idempotencyKeyFor(alert, NOW)).toBe(idempotencyKeyFor(alert, hoursAgo(3)));
    expect(idempotencyKeyFor(alert, NOW)).not.toBe(idempotencyKeyFor(alert, hoursAgo(24)));
  });

  it("stays short enough for Resend", () => {
    const many = summary(Array.from({ length: 500 }, (_, i) => `job-${i}`));
    expect(idempotencyKeyFor(many, NOW).length).toBeLessThan(256);
  });
});

describe("notify in dry-run mode", () => {
  it("prints the plan, each job and each warning, and sends or records nothing", async () => {
    const d = deps({ dryRun: true, send: null });
    const result = await notify(input({ jobs: [job("1")], warnings: [failing] }), d);
    expect(result).toEqual({ jobs: 1, emailsSent: 0 });
    expect(d.record).not.toHaveBeenCalled();
    const lines = out.mock.calls.map(([line]) => String(line));
    expect(lines[0]).toBe('notify.dry-run {"plan":"RUN_SUMMARY","jobs":1,"warnings":1}');
    expect(lines[1]).toMatch(/^notify\.would-send .*"title":"Backend Engineer 1"/);
    expect(String(warn.mock.calls[0]?.[0])).toBe('WARN notify.would-warn {"company":"lunar","reason":"failing","lastError":"HTTP 500"}');
  });
});

describe("notify for real", () => {
  it("sends one summary with a warnings footer, then records it with the jobs", async () => {
    const d = deps();
    const result = await notify(input({ jobs: [job("1"), job("2", "Lunar")], warnings: [failing] }), d);
    expect(result).toEqual({ jobs: 2, emailsSent: 1 });
    const [message] = vi.mocked(d.send!).mock.calls[0]!;
    expect(message.subject).toBe("Job Radar: 2 new jobs (Example Co, Lunar)");
    expect(message.html).toContain("Sources needing attention");
    expect(d.send).toHaveBeenCalledWith(message, expect.objectContaining({ scheduledAt: new Date("2026-11-16T07:00:00Z") }));
    expect(d.record).toHaveBeenCalledExactlyOnceWith("RUN_SUMMARY", message.subject, "email_1", ["1", "2"], new Date("2026-11-16T07:00:00Z"));
  });

  it("sends a warning-only email and records it as a health alert without jobs", async () => {
    const d = deps();
    await expect(notify(input({ warnings: [failing, empty] }), d)).resolves.toEqual({ jobs: 0, emailsSent: 1 });
    const [message] = vi.mocked(d.send!).mock.calls[0]!;
    expect(message.subject).toBe("Job Radar: ⚠️ 2 sources need attention");
    expect(d.record).toHaveBeenCalledExactlyOnceWith("HEALTH_ALERT", message.subject, "email_1", [], new Date("2026-11-16T07:00:00Z"));
  });

  it("does not send a second email on the same day", async () => {
    const d = deps();
    await expect(notify(input({ warnings: [failing], lastEmailAt: hoursAgo(1) }), d)).resolves.toEqual({
      jobs: 0,
      emailsSent: 0,
    });
    expect(d.send).not.toHaveBeenCalled();
  });

  it("sends a 0-jobs email on an empty day, so silence always means something broke", async () => {
    const d = deps();
    await expect(notify(input(), d)).resolves.toEqual({ jobs: 0, emailsSent: 1 });
    const [message] = vi.mocked(d.send!).mock.calls[0]!;
    expect(message.subject).toBe("Job Radar: 0 new jobs today");
    expect(d.record).toHaveBeenCalledExactlyOnceWith("RUN_SUMMARY", message.subject, "email_1", [], new Date("2026-11-16T07:00:00Z"));
  });

  it("records nothing when sending fails, so the next run retries", async () => {
    const d = deps({ send: vi.fn().mockRejectedValue(new Error("HTTP 500")) });
    await expect(notify(input({ jobs: [job("1")] }), d)).rejects.toThrow("HTTP 500");
    expect(d.record).not.toHaveBeenCalled();
  });

  it("refuses to run without a sender when dry run is off", async () => {
    await expect(notify(input({ jobs: [job("1")] }), deps({ send: null }))).rejects.toThrow("not configured");
  });
});
