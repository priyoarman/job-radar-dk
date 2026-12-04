# Job Radar DK

[![CI](https://github.com/priyoarman/job-radar-dk/actions/workflows/ci.yml/badge.svg)](https://github.com/priyoarman/job-radar-dk/actions/workflows/ci.yml)

A personal job alert system. Once a day it reads the public job feeds of Danish tech companies and a few job sites, saves new jobs to Postgres, and keeps the ones that mention React or TypeScript. At 08:00 Copenhagen time it emails the matches posted in the last 24 hours, grouped by site (or a short "0 new jobs" email on empty days). It never applies to anything: every application is reviewed and sent by hand.

**Status:** Phase 1 is live (Teamtailor feeds, dedupe, title filter, email alerts). LLM scoring and a dashboard are planned; see [docs/ROADMAP.md](docs/ROADMAP.md).

## How it works

```
cron-job.org (daily 07:00 Copenhagen) → GitHub Actions; GitHub's own cron at 09:00 UTC is the backup
  → fetch each company's feed (one at a time, polite User-Agent, skip if fetched < 20 h ago)
  → normalize to one Job shape → keyword filter (React / TypeScript in title or description, in Denmark)
  → save new jobs (dedupe on company + external id)
  → first run between 07:00 and 12:00 Copenhagen time: one email with the matches posted in the last 24 h,
    grouped by site (held by Resend until 08:00 sharp; never the same job twice; exactly one email a day,
    "0 new jobs" on empty days) + warnings for broken sources
  → record the run and one fetch log per company
```

A company's first fetch is a silent **baseline**: its existing jobs are saved but never emailed.

## Run it locally

Requirements: Node 24, pnpm, a Postgres database (for example a free [Neon](https://neon.tech) project) and a [Resend](https://resend.com) API key.

```bash
pnpm install                 # also generates the Prisma client
cp .env.example .env         # then fill in your own values
pnpm db:deploy               # create the tables
pnpm db:sync                 # load config/companies.json into the database
pnpm pipeline:run            # one full run (keep DRY_RUN=true to print instead of email)
```

| Command | What it does |
|---|---|
| `pnpm test` / `pnpm typecheck` | Unit tests (Vitest) and type checks for all packages |
| `pnpm pipeline:run` | One pipeline run |
| `pnpm db:sync` | Add or update companies from `config/companies.json` (never deletes) |
| `pnpm db:migrate` | Create a new migration after changing `db/prisma/schema.prisma` |
| `pnpm db:deploy` | Apply pending migrations |
| `pnpm db:studio` | Browse the database |
| `pnpm email:test` | Send one test email to `EMAIL_TO` |
| `pnpm web:dev` | The dashboard at http://localhost:3000 (needs `DASHBOARD_PASSWORD` in `.env`) |

To watch another company, add it to [config/companies.json](config/companies.json) (only `TEAMTAILOR` sources are supported for now) and run `pnpm db:sync`. To stop watching one, set `"active": false`.

## Run it on GitHub Actions

[.github/workflows/pipeline.yml](.github/workflows/pipeline.yml) runs the pipeline once a day (09:00 UTC backup; the main trigger is cron-job.org at 07:00 Copenhagen time), retries while the Neon database wakes up, and has a manual **Run workflow** button. In **Settings → Secrets and variables → Actions**, add:

| Secrets | Variables |
|---|---|
| `DATABASE_URL`, `DIRECT_URL`, `RESEND_API_KEY`, `EMAIL_TO` | `DRY_RUN` (`false` to send email), `USER_AGENT` |

Optional variables: `EMAIL_FROM`, `MIN_FETCH_INTERVAL_HOURS`. All variables are described in [.env.example](.env.example) and validated at startup.

## Dashboard

A small password-protected page ([web/](web/), Next.js) shows the same list as the daily email. It reads the emails already saved in the database, so it changes at 08:00 together with the email. You can also open any of the last 30 days. It only reads data: nothing on the page changes the database.

To put it on Vercel: import the repo, set **Root Directory** to `web`, and add the environment variables `DATABASE_URL` and `DASHBOARD_PASSWORD`. The browser asks for the password once (any user name works). The page runs in Frankfurt (`fra1`), next to the Neon database.

## Project layout

| Folder | Contents |
|---|---|
| `db/` | Prisma schema, migrations, shared client, company sync script |
| `pipeline/` | The scheduled job: sources, steps, email, tests with saved feed fixtures |
| `web/` | The dashboard (Next.js), read-only |
| `config/` | The list of companies to watch |
| `docs/` | Plan and roadmap |
