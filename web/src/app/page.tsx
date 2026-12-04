import { formatWhen, groupBySite, postedLine } from "@jobradar/pipeline/email/templates";
import { groupByDay, pickDay } from "../lib/days";
import { HISTORY_DAYS, sentEmails } from "../lib/db";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ day?: string }> };

export default async function Page({ searchParams }: Props) {
  const { day: requested } = await searchParams;
  const now = new Date();
  const days = groupByDay(await sentEmails(now)).slice(0, HISTORY_DAYS);
  const selected = pickDay(days, requested);

  if (!selected) {
    return (
      <main>
        <h1>Job Radar DK</h1>
        <p className="sub">No daily email has been sent yet. The first list appears here at 08:00.</p>
      </main>
    );
  }

  const count = selected.jobs.length;
  return (
    <main>
      <h1>
        {count} new {count === 1 ? "job" : "jobs"} · {formatWhen(selected.sentAt, now, false)}
      </h1>
      <p className="sub">The same list as the 08:00 email. Updates every morning at 08:00.</p>
      <nav className="days">
        {days.map((d) => (
          <a key={d.day} href={`/?day=${d.day}`} aria-current={d.day === selected.day ? "page" : undefined}>
            {formatWhen(d.sentAt, now, false)} ({d.jobs.length})
          </a>
        ))}
      </nav>
      {count === 0 && <p className="sub">No new jobs in the 24 hours before this email.</p>}
      {groupBySite(selected.jobs).map((group) => (
        <section key={group.site}>
          <h2>
            {group.site} ({group.jobs.length})
          </h2>
          <ul>
            {group.jobs.map((job) => {
              const posted = postedLine(job, now);
              return (
                <li key={job.url}>
                  <a href={job.url} target="_blank" rel="noreferrer">
                    {job.title}
                  </a>
                  <div className="meta">
                    {job.employer || job.company.name}
                    {job.location ? ` · ${job.location}` : ""}
                  </div>
                  {posted && <div className="posted">{posted}</div>}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </main>
  );
}
