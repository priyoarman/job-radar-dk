import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { normalizeJobs } from "../src/sources/normalize";
import { WORKDAY_ACTOR, actorInput, careersUrl, locationOf, workdayAdapter } from "../src/sources/workday";
import { filterJob } from "../src/steps/filter";
import { isAbroadOnly } from "../src/steps/location";

const items: unknown[] = JSON.parse(readFileSync(resolve(import.meta.dirname, "fixtures/workday/actor-items.json"), "utf8"));
const maersk = { slug: "maersk", name: "Maersk", sourceKey: "https://maersk.wd3.myworkdayjobs.com/en-US/Maersk_Careers" };
const http = { text: vi.fn(), json: vi.fn() };

describe("careersUrl", () => {
  it("keeps the careers site path and drops query and hash", () => {
    expect(careersUrl("https://maersk.wd3.myworkdayjobs.com/en-US/Maersk_Careers?q=x#top")).toBe(
      "https://maersk.wd3.myworkdayjobs.com/en-US/Maersk_Careers",
    );
  });

  it("rejects a URL that is not a Workday careers site", () => {
    expect(() => careersUrl("https://example.com/jobs")).toThrow("myworkdayjobs.com");
  });
});

describe("actorInput", () => {
  it("asks for Danish jobs from the last 2 days, with full details", () => {
    expect(actorInput(maersk.sourceKey)).toEqual({
      startUrls: [{ url: "https://maersk.wd3.myworkdayjobs.com/en-US/Maersk_Careers" }],
      details: true,
      pagination: 0,
      maxItems: 200,
      postedAt: "2 days",
      locations: ["Denmark"],
    });
  });
});

describe("fetchJobs", () => {
  it("runs the Workday actor through Apify", async () => {
    const runActor = vi.fn().mockResolvedValue(items);
    await expect(workdayAdapter.fetchJobs(maersk, http, { runActor })).resolves.toEqual(items);
    expect(runActor).toHaveBeenCalledExactlyOnceWith(WORKDAY_ACTOR, actorInput(maersk.sourceKey));
    expect(http.text).not.toHaveBeenCalled();
    expect(http.json).not.toHaveBeenCalled();
  });

  it("fails clearly without an Apify token", async () => {
    await expect(workdayAdapter.fetchJobs(maersk, http, { runActor: null })).rejects.toThrow("APIFY_TOKEN");
  });
});

describe("locationOf", () => {
  it.each([
    [{ location: "Denmark, Copenhagen, 2100", country: "Denmark" }, "Denmark, Copenhagen, 2100"],
    [{ location: "Billund", additionalLocations: ["Copenhagen"], country: "Denmark" }, "Billund; Copenhagen, Denmark"],
    [{ location: null, country: "Denmark" }, "Denmark"],
    [{ location: null, country: null }, null],
  ])("%j → %s", (job, expected) => {
    expect(locationOf(job)).toBe(expected);
  });
});

describe("normalize", () => {
  it("turns real actor rows into jobs with date, description and a Danish location", () => {
    const { jobs, skipped } = normalizeJobs(workdayAdapter, items, maersk);
    expect(skipped).toBe(0);
    expect(jobs[0]).toEqual({
      externalId: "R204772",
      title: "Student Assistant (Early Careers)",
      company: "Maersk",
      location: "Denmark, Copenhagen, 2100",
      remoteType: "onsite",
      description: expect.stringContaining("Power BI dashboards"),
      url: "https://maersk.wd3.myworkdayjobs.com/Maersk_Careers/job/Denmark-Copenhagen-2100/Student-Assistant--Early-Careers-_R204772",
      postedAt: new Date("2026-12-01T00:00:00Z"),
    });
    expect(jobs[0]?.description).not.toContain("<");
    expect(jobs.every((job) => !isAbroadOnly(job.location))).toBe(true);
  });

  it("lets the keyword filter read the description", () => {
    const job = workdayAdapter.normalize({ ...(items[0] as object), jobDescription: "<p>Our frontend uses <b>React</b>.</p>" }, maersk);
    expect(filterJob(job)).toEqual({ pass: true });
  });
});
