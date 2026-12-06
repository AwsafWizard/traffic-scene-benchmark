import Link from "next/link";
import { requireAnnotator } from "@/server/auth";
import { myQueue } from "@/server/checks";
import { sql } from "@/server/db";
import { myTopics } from "@/server/questions";
import { groundingInLiveSprint } from "@/server/sprints";
import Countdown from "./ui/Countdown";
import { Notice, PageHeader, Progress, StatusBadge } from "./ui/components";
import { button, buttonSecondary, card } from "./ui/styles";

export default async function Home() {
  const user = await requireAnnotator();
  // Independent reads run together; the page waits once, not once per query.
  const [{ sprint, topics }, grounder, [{ returned }], dropped] = await Promise.all([
    myTopics(user.id),
    groundingInLiveSprint(user.id),
    sql<{ returned: number }[]>`
      select count(*)::int as returned from questions where author_id = ${user.id} and status = 'returned'`,
    sql<{ id: string; code: string; prompt: string; admin_note: string | null; updated_at: Date }[]>`
      select id, code, prompt, admin_note, updated_at from questions
      where author_id = ${user.id} and status = 'dropped' order by updated_at desc`,
  ]);
  const queue = sprint?.status === "verifying" ? await myQueue(user.id) : null;
  // With no live sprint, say whether one this person works in is only paused.
  const [paused] = sprint
    ? []
    : await sql`
        select 1 from sprints s where s.status = 'paused' and (
          exists (select 1 from assignments a where a.sprint_id = s.id and a.annotator_id = ${user.id})
          or exists (select 1 from sprint_grounders g where g.sprint_id = s.id and g.user_id = ${user.id})
          or exists (select 1 from checks c join questions q on q.id = c.question_id
                     where q.sprint_id = s.id and c.checker_id = ${user.id}))
        limit 1`;

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Hello, ${user.display_name}`}
        sub={sprint ? <>Current sprint: <b>{sprint.name}</b> <StatusBadge status={sprint.status} /></> : undefined}
      />

      {/* The deadline for the stage this person is in: writing, or checking. */}
      {sprint?.status === "writing" && !grounder && sprint.writing_deadline && (
        <Countdown label="Writing deadline" deadline={sprint.writing_deadline.toISOString()} />
      )}
      {(sprint?.status === "verifying" || (sprint?.status === "writing" && grounder)) && sprint.checking_deadline && (
        <Countdown label="Checking deadline" deadline={sprint.checking_deadline.toISOString()} />
      )}

      {returned > 0 && (
        <Notice tone="warn">
          The admin sent back {returned} of your questions to fix.{" "}
          <Link href="/questions?status=returned" className="underline">
            See what to change
          </Link>
        </Notice>
      )}

      {dropped.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">Dropped by the admin ({dropped.length})</h2>
          <ul className={`${card} divide-y divide-line`}>
            {dropped.map((q) => (
              <li key={q.id} className="flex flex-wrap items-start gap-3 p-4">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="font-mono text-xs text-muted">{q.code}</div>
                  <p className="text-sm">{q.prompt}</p>
                  {q.admin_note && (
                    <p className="rounded-md bg-red-500/10 px-2 py-1 text-sm text-red-700 dark:text-red-400">Reason: {q.admin_note}</p>
                  )}
                </div>
                <Link href={`/questions/${q.id}`} className={buttonSecondary}>
                  Fix and resubmit
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!sprint && (
        <Notice>
          {paused
            ? "Your sprint is paused for now. You can carry on writing or checking once the admin resumes it."
            : "No sprint is running right now. Your admin will start one."}
        </Notice>
      )}

      {sprint?.status === "writing" && grounder && (
        <Notice>Writing is under way. Your checks will appear here once verification starts.</Notice>
      )}

      {sprint?.status === "writing" && !grounder && (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">Your topics</h2>
          {topics.length === 0 ? (
            <Notice>You don&apos;t have a topic in this sprint yet.</Notice>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {topics.map((t) => (
                <div key={t.id} className={`${card} space-y-3 p-4`}>
                  <div>
                    <div className="text-xs text-muted">Type {t.category_code}</div>
                    <div className="font-medium">
                      {t.subtype_id ? `${t.subtype_code} ${t.subtype_name}` : `${t.category_code}. ${t.category_name} (whole type)`}
                    </div>
                  </div>
                  <Progress value={t.written} max={t.target} />
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-muted">
                      {t.written} of {t.target} written
                    </span>
                    <Link href={`/write?topic=${t.id}`} className={button}>
                      Write
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {sprint?.status === "verifying" && queue && (
        <section className={`${card} space-y-3 p-5`}>
          <h2 className="font-medium">Checking</h2>
          {queue.todo.length === 0 ? (
            <p className="text-sm text-muted">
              {queue.done > 0 ? `All done — you've checked ${queue.done} questions. Thanks!` : "Nothing to check right now."}
            </p>
          ) : (
            <>
              <p className="text-sm text-muted">
                {queue.todo.length} to go · {queue.done} done
              </p>
              <Progress value={queue.done} max={queue.done + queue.todo.length} />
              <Link href={`/check/${queue.todo[0].check_id}`} className={button}>
                {queue.done === 0 ? "Start checking" : "Continue"}
              </Link>
            </>
          )}
        </section>
      )}

      {!grounder && (
        <div className="flex gap-2">
          <Link href="/questions" className={buttonSecondary}>
            My questions
          </Link>
        </div>
      )}
    </div>
  );
}
