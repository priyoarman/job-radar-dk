import { z } from "zod";
import { htmlToText } from "../lib/html";
import { type NormalizedJob, type SourceAdapter, normalizedJobSchema } from "./types";

export const WORKDAY_ACTOR = "gooyer.co/myworkdayjobs";
export const WORKDAY_POSTED_WITHIN = "2 days";
export const WORKDAY_MAX_ITEMS = 200;

const jobSchema = z.object({
  title: z.string(),
  url: z.url(),
  id: z.string().nullish(),
  jobReqId: z.string().nullish(),
  jobDescription: z.string().nullish(),
  location: z.string().nullish(),
  additionalLocations: z.array(z.string()).nullish(),
  country: z.string().nullish(),
  startDate: z.string().nullish(),
  remoteType: z.string().nullish(),
});

const REMOTE_TYPES: Record<string, NormalizedJob["remoteType"]> = {
  flex: "hybrid",
  hybrid: "hybrid",
  remote: "remote",
  onsite: "onsite",
  "on site": "onsite",
  "site based": "onsite",
};

export function careersUrl(sourceKey: string): string {
  const url = new URL(sourceKey.trim());
  if (!url.hostname.endsWith(".myworkdayjobs.com")) {
    throw new Error(`Workday sourceKey must be a myworkdayjobs.com careers URL, got ${sourceKey}`);
  }
  return `${url.origin}${url.pathname}`;
}

export function actorInput(sourceKey: string) {
  return {
    startUrls: [{ url: careersUrl(sourceKey) }],
    details: true,
    pagination: 0,
    maxItems: WORKDAY_MAX_ITEMS,
    postedAt: WORKDAY_POSTED_WITHIN,
    locations: ["Denmark"],
  };
}

export function locationOf(job: Pick<z.infer<typeof jobSchema>, "location" | "additionalLocations" | "country">): string | null {
  const places = [job.location, ...(job.additionalLocations ?? [])].map((p) => p?.trim()).filter((p): p is string => Boolean(p));
  const country = job.country?.trim();
  if (places.length === 0) return country || null;
  const text = places.join("; ");
  return country && !text.toLowerCase().includes(country.toLowerCase()) ? `${text}, ${country}` : text;
}

function parseDate(value: string | null | undefined): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value?.trim() ?? "");
  return match ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))) : null;
}

export const workdayAdapter: SourceAdapter<unknown> = {
  name: "WORKDAY",

  async fetchJobs(company, _http, deps) {
    if (!deps?.runActor) throw new Error("APIFY_TOKEN is not set, so Workday cannot be fetched");
    return deps.runActor(WORKDAY_ACTOR, actorInput(company.sourceKey));
  },

  normalize(raw, company) {
    const job = jobSchema.parse(raw);
    return normalizedJobSchema.parse({
      externalId: job.jobReqId?.trim() || job.id?.trim() || job.url,
      title: job.title,
      company: company.name,
      location: locationOf(job),
      remoteType: REMOTE_TYPES[job.remoteType?.trim().toLowerCase() ?? ""] ?? null,
      description: htmlToText(job.jobDescription ?? ""),
      url: job.url,
      postedAt: parseDate(job.startDate),
    });
  },
};
