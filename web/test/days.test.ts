import { describe, expect, it } from "vitest";
import { type DashboardJob, copenhagenDay, groupByDay, pickDay } from "../src/lib/days";

const job = (id: string): DashboardJob => ({ id, title: id, location: null, url: `https://x/${id}`, company: { name: "Acme" } });

describe("copenhagenDay", () => {
  it("uses Copenhagen time, not UTC", () => {
    expect(copenhagenDay(new Date("2026-12-04T23:30:00Z"))).toBe("2026-12-05");
    expect(copenhagenDay(new Date("2026-07-04T22:30:00Z"))).toBe("2026-07-05");
  });
});

describe("groupByDay", () => {
  it("puts the newest day first and keeps days without jobs", () => {
    const days = groupByDay([
      { sentAt: new Date("2026-12-04T07:00:00Z"), jobs: [job("a")] },
      { sentAt: new Date("2026-12-05T07:00:00Z"), jobs: [] },
    ]);
    expect(days.map((d) => [d.day, d.jobs.length])).toEqual([
      ["2026-12-05", 0],
      ["2026-12-04", 1],
    ]);
  });

  it("merges several emails on one day in the order they were sent", () => {
    const days = groupByDay([
      { sentAt: new Date("2026-12-03T15:00:00Z"), jobs: [job("b")] },
      { sentAt: new Date("2026-12-03T09:00:00Z"), jobs: [job("a")] },
    ]);
    expect(days).toHaveLength(1);
    expect(days[0]?.jobs.map((j) => j.id)).toEqual(["a", "b"]);
  });
});

describe("pickDay", () => {
  const days = groupByDay([
    { sentAt: new Date("2026-12-04T07:00:00Z"), jobs: [] },
    { sentAt: new Date("2026-12-05T07:00:00Z"), jobs: [] },
  ]);

  it("returns the requested day", () => expect(pickDay(days, "2026-12-04")?.day).toBe("2026-12-04"));
  it("falls back to the newest day", () => expect(pickDay(days, "1999-01-01")?.day).toBe("2026-12-05"));
  it("falls back when no day is asked for", () => expect(pickDay(days, undefined)?.day).toBe("2026-12-05"));
  it("returns null when nothing was sent yet", () => expect(pickDay([], undefined)).toBeNull());
});
