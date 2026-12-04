import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { filterJob, matchedKeywords } from "../src/steps/filter";
import { parseTeamtailorFeed } from "../src/sources/teamtailor";

describe("matchedKeywords", () => {
  it.each([
    ["Frontend Developer (React/TypeScript)", ["react", "typescript"]],
    ["React Native Developer", ["react"]],
    ["We use ReactJS and React.js", ["react"]],
    ["TYPESCRIPT", ["typescript"]],
    ["Fullstack udvikler med erfaring i react", ["react"]],
    ["A reactive, proactive team", []],
    ["Backend Engineer (Go)", []],
    ["JavaScript developer", []],
  ])("%s → %j", (text, expected) => {
    expect(matchedKeywords(text)).toEqual(expected);
  });
});

describe("filterJob", () => {
  it("keeps a job with a keyword in the title", () => {
    expect(filterJob({ title: "React Developer" })).toEqual({ pass: true });
  });

  it("keeps a job with a keyword only in the description", () => {
    expect(filterJob({ title: "Software Engineer", description: "Our stack: Node.js, TypeScript, Postgres." })).toEqual({ pass: true });
  });

  it("keeps senior and non-developer titles when the keyword is there", () => {
    expect(filterJob({ title: "Senior Engineering Manager", description: "Teams build in React." })).toEqual({ pass: true });
  });

  it("drops a job with no keyword", () => {
    expect(filterJob({ title: "Backend Engineer", description: "Go and Kubernetes." })).toEqual({ pass: false, reason: "keyword:none" });
  });

  it("drops a keyword job that is only abroad", () => {
    expect(filterJob({ title: "React Developer", location: "Berlin, Germany" })).toEqual({ pass: false, reason: "location:abroad" });
  });

  it("keeps a keyword job anywhere in Denmark or with no location", () => {
    for (const location of ["København, Denmark", "Remote - Denmark", "Herlev, Denmark; Berlin, Germany", null]) {
      expect(filterJob({ title: "TypeScript Engineer", location })).toEqual({ pass: true });
    }
  });

  it("ignores the language of the ad", () => {
    const danish = { title: "Udvikler", location: "Fredericia, Denmark", description: "Du kender React. Flydende dansk er et krav." };
    expect(filterJob(danish)).toEqual({ pass: true });
  });

  it("decides every real fixture job without crashing", () => {
    const fixtures = ["lunar.rss", "templafy.rss", "formalize.rss"];
    const items = fixtures.flatMap((name) =>
      parseTeamtailorFeed(readFileSync(resolve(import.meta.dirname, "fixtures/teamtailor", name), "utf8")),
    );
    for (const item of items) {
      expect(filterJob({ title: item.title ?? "", description: item.description ?? "" })).toHaveProperty("pass");
    }
  });
});
