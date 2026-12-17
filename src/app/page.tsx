import Link from "next/link";
import { homeData } from "@/server/pages";
import Countdown from "./ui/Countdown";
import { Notice, PageHeader, Progress, StatusBadge } from "./ui/components";
import { ChartColumnIncreasing, CircleCheckBig, CircleX, ListChecks, PenLine, Play, Target, Wrench } from "lucide-react";
import { button, buttonSecondary, card, icon } from "./ui/styles";

export default async function Home() {
  // The whole page in one database round trip (see server/pages).
  const { user, sprint, topics, grounder, returned, dropped, queue, paused } = await homeData();

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Hello, ${user.display_name}`}
        sub={sprint ? <>Current sprint: <b>{sprint.name}</b> <StatusBadge status={sprint.status} /></> : undefined}
      />

      {/* The deadline for the stage this person is in: writing, or checking. */}
      {sprint?.status === "writing" && !grounder && sprint.writing_deadline && (
        <Countdown label="Writing deadline" deadline={sprint.writing_deadline} endedAt={sprint.writing_ended_at} endedLabel="writing stopped" />
      )}
      {(sprint?.status === "verifying" || (sprint?.status === "writing" && grounder)) && sprint.checking_deadline && (
        <Countdown label="Checking deadline" deadline={sprint.checking_deadline} />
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

      {sprint?.status === "writing" && !grounder && sprint.writing_stopped && (
        <Notice>The admin has stopped writing for this sprint. Your checks will appear here once verification starts.</Notice>
      )}

      {sprint?.status === "writing" && !grounder && (
        <section className="space-y-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted">
            <Target className={`${icon} text-accent`} aria-hidden="true" /> Your topics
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
                    {!sprint.writing_stopped && (t.category_code !== null || t.written < t.target) && (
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

      {sprint?.status === "verifying" && queue && (
        <section className={`${card} space-y-3 p-5`}>
          <h2 className="flex items-center gap-2 font-medium">
            <CircleCheckBig className={`${icon} text-accent`} aria-hidden="true" /> Checking
          </h2>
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
                <Play className={icon} aria-hidden="true" /> {queue.done === 0 ? "Start checking" : "Continue"}
              </Link>
            </>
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
