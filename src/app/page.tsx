import { Fragment } from "react";
import Link from "next/link";
import { homeData } from "@/server/pages";
import Countdown from "./ui/Countdown";
import { Notice, PageHeader, Progress, StatusBadge } from "./ui/components";
import { ChartColumnIncreasing, CircleCheckBig, CircleX, ListChecks, PenLine, Play, Target, Wrench } from "lucide-react";
import { button, buttonSecondary, card, icon } from "./ui/styles";

export default async function Home() {
  // The whole page in one database round trip (see server/pages).
  const { user, live, writing, checking, topics, grounder, returned, dropped, paused } = await homeData();
  // Next to a sprint being written, one with no checks for this person has nothing to say.
  const checks = checking.filter((c) => !writing || c.todo.length + c.done > 0);
  // Each part names its sprint once more than one is running.
  const several = live.length > 1;

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Hello, ${user.display_name}`}
        sub={live.length > 0 ? (
          <>
            Current sprint{live.length > 1 && "s"}:{" "}
            {live.map((s, i) => <Fragment key={s.id}>{i > 0 && " · "}<b>{s.name}</b> <StatusBadge status={s.status} /></Fragment>)}
          </>
        ) : undefined}
      />

      {/* The deadline for each stage this person is in: writing, checking, or both. */}
      {writing && !grounder && writing.writing_deadline && (
        <Countdown
          label={several ? `Writing deadline · ${writing.name}` : "Writing deadline"}
          deadline={writing.writing_deadline}
          endedAt={writing.writing_ended_at}
          endedLabel="writing stopped"
        />
      )}
      {[...checks.map((c) => c.sprint), ...(writing && grounder ? [writing] : [])].map((s) => s.checking_deadline && (
        <Countdown key={s.id} label={several ? `Checking deadline · ${s.name}` : "Checking deadline"} deadline={s.checking_deadline} />
      ))}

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
          <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted">
            <CircleX className={`${icon} text-red-500`} aria-hidden="true" /> Dropped by the admin ({dropped.length})
          </h2>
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
                  <Wrench className={icon} aria-hidden="true" /> Fix and resubmit
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {live.length === 0 && (
        <Notice>
          {paused
            ? "Your sprint is paused for now. You can carry on writing or checking once the admin resumes it."
            : "No sprint is running right now. Your admin will start one."}
        </Notice>
      )}

      {checks.map(({ sprint, todo, done }) => (
        <section key={sprint.id} className={`${card} space-y-3 p-5`}>
          <h2 className="flex items-center gap-2 font-medium">
            <CircleCheckBig className={`${icon} text-accent`} aria-hidden="true" /> Checking{several && ` · ${sprint.name}`}
          </h2>
          {todo.length === 0 ? (
            <p className="text-sm text-muted">
              {done > 0 ? `All done — you've checked ${done} questions. Thanks!` : "Nothing to check right now."}
            </p>
          ) : (
            <>
              <p className="text-sm text-muted">
                {todo.length} to go · {done} done
              </p>
              <Progress value={done} max={done + todo.length} />
              <Link href={`/check/${todo[0].check_id}`} className={button}>
                <Play className={icon} aria-hidden="true" /> {done === 0 ? "Start checking" : "Continue"}
              </Link>
            </>
          )}
        </section>
      ))}

      {writing && grounder && (
        <Notice>Writing is under way{several && <> in <b>{writing.name}</b></>}. Your checks will appear here once verification starts.</Notice>
      )}

      {writing && !grounder && writing.writing_stopped && (
        <Notice>
          The admin has stopped writing for {several ? <b>{writing.name}</b> : "this sprint"}. Your checks will appear here once verification starts.
        </Notice>
      )}

      {/* Someone busy checking another sprint doesn't need telling they have no topic in this one. */}
      {writing && !grounder && (topics.length > 0 || checks.length === 0) && (
        <section className="space-y-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted">
            <Target className={`${icon} text-accent`} aria-hidden="true" /> Your topics{several && ` · ${writing.name}`}
          </h2>
          {topics.length === 0 ? (
            <Notice>You don&apos;t have a topic in this sprint yet.</Notice>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {topics.map((t) => (
                <div key={t.id} className={`${card} space-y-3 p-4`}>
                  <div>
                    <div className="text-xs text-muted">{t.category_code ? `Type ${t.category_code}` : "Expert sprint"}</div>
                    <div className="font-medium">
                      {t.subtype_id
                        ? `${t.subtype_code} ${t.subtype_name}`
                        : t.category_code ? `${t.category_code}. ${t.category_name} (whole type)` : "Any type: questions the AI models get wrong"}
                    </div>
                  </div>
                  <Progress value={t.written} max={t.target} />
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-muted">
                      {t.written} of {t.target} written
                    </span>
                    {!writing.writing_stopped && (t.category_code !== null || t.written < t.target) && (
                      <Link href={`/write?topic=${t.id}`} className={button}>
                        <PenLine className={icon} aria-hidden="true" /> Write
                      </Link>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <div className="flex flex-wrap gap-2">
        {!grounder && (
          <Link href="/questions" className={buttonSecondary}>
            <ListChecks className={icon} aria-hidden="true" /> My questions
          </Link>
        )}
        <Link href="/progress" className={buttonSecondary}>
          <ChartColumnIncreasing className={icon} aria-hidden="true" /> My progress
        </Link>
      </div>
    </div>
  );
}
