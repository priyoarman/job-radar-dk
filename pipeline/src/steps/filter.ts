import { isAbroadOnly } from "./location";

export type FilterResult = { pass: true } | { pass: false; reason: string };

export type FilterInput = { title: string; description?: string | null; location?: string | null };

type Keyword = { label: string; regex: RegExp };

function keyword(label: string, pattern: string): Keyword {
  return { label, regex: new RegExp(`(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, "iu") };
}

export const KEYWORDS: readonly Keyword[] = [keyword("react", "react(?:\\.?js)?"), keyword("typescript", "typescript")];

export function matchedKeywords(text: string): string[] {
  return KEYWORDS.filter((k) => k.regex.test(text)).map((k) => k.label);
}

export function filterSearchJob(job: FilterInput): FilterResult {
  return isAbroadOnly(job.location ?? null) ? { pass: false, reason: "location:abroad" } : { pass: true };
}

export function filterJob(job: FilterInput): FilterResult {
  if (matchedKeywords(`${job.title}\n${job.description ?? ""}`).length === 0) return { pass: false, reason: "keyword:none" };
  return filterSearchJob(job);
}
