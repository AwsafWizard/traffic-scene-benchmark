import Link from "next/link";
import { myQuestionsData } from "@/server/pages";
import { editRestartsChecking, setterCanEdit } from "@/server/questions";
import { imageSrc, warmImageConnections } from "@/server/storage";
import { Notice, PageHeader, StatusBadge, VBadge } from "../ui/components";
import { LIVE_STATUSES, STATUS_COLOR, STATUS_NAME, StackedBar, type StatusKey } from "../ui/charts";
import { Eye, Pencil, Wrench } from "lucide-react";
import { buttonSecondary, card, icon } from "../ui/styles";

const STATUS_ORDER: StatusKey[] = [...LIVE_STATUSES, "dropped"];
const isStatus = (s: unknown): s is StatusKey => typeof s === "string" && (STATUS_ORDER as string[]).includes(s);

export default async function MyQuestionsPage({ searchParams }: PageProps<"/questions">) {
  warmImageConnections();
  // The whole page in one database round trip (see server/pages).
  const [{ questions: all }, params] = await Promise.all([myQuestionsData(), searchParams]);
  const status = isStatus(params.status) ? params.status : null;
  const questions = status ? all.filter((q) => q.status === status) : all;
  const counts: Partial<Record<StatusKey, number>> = {};
  for (const q of all) if (isStatus(q.status)) counts[q.status] = (counts[q.status] ?? 0) + 1;
  const chip = (on: boolean) =>
    `inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm ${on ? "border-accent bg-accent/10 text-foreground" : "border-line text-muted hover:border-accent hover:text-foreground"}`;

  return (
    <div className="space-y-4">
      <PageHeader title="My questions" sub={`${all.length} written, across all sprints`} />
      {all.length > 0 && (
        // Where everything stands, and the filter: one chip per status you have.
        <section className={`${card} space-y-3 p-4`}>
          <div className="overflow-hidden rounded-full bg-background">
            <StackedBar counts={counts} keys={STATUS_ORDER} max={all.length} className="h-3" />
          </div>
          <nav aria-label="Filter by status" className="flex flex-wrap gap-2">
            <Link href="/questions" aria-current={!status ? "page" : undefined} className={chip(!status)}>
              All <b className="tabular-nums">{all.length}</b>
            </Link>
            {STATUS_ORDER.filter((k) => counts[k]).map((k) => (
              <Link key={k} href={`/questions?status=${k}`} aria-current={status === k ? "page" : undefined} className={chip(status === k)}>
                <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-[3px] ${STATUS_COLOR[k]}`} />
                {STATUS_NAME[k]} <b className="tabular-nums">{counts[k]}</b>
              </Link>
            ))}
          </nav>
        </section>
      )}
      {questions.length === 0 ? (
        <Notice>{status ? `None of your questions are ${STATUS_NAME[status].toLowerCase()} right now.` : "No questions here yet."}</Notice>
      ) : (
        <ul className="space-y-3">
          {questions.map((q) => {
            const editable = setterCanEdit(q.status, q.sprint_status);
            const toFix = q.status === "returned" || q.status === "dropped";
            return (
              <li key={q.id} className={`${card} flex gap-4 p-4`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img loading="lazy" decoding="async" src={imageSrc(q.image, 300)} alt="" className="h-20 w-28 shrink-0 rounded object-cover" />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                    <StatusBadge status={q.status} />
                    <VBadge v={q.verifiability} />
                    <span className="font-mono text-foreground">{q.code}</span>
                    <span>{q.subtype_name}</span>
                    <span>· {q.sprint_name}</span>
                  </div>
                  <p className="text-sm">{q.prompt}</p>
                  {toFix && q.admin_note && (
                    <p className="rounded-md bg-amber-500/10 px-2 py-1 text-sm text-amber-700 dark:text-amber-400">
                      {q.status === "dropped" ? "Dropped: " : "Admin: "}
                      {q.admin_note}
                    </p>
                  )}
                </div>
                <Link href={`/questions/${q.id}`} className={`${buttonSecondary} self-start`}>
                  {!editable ? <Eye className={icon} aria-hidden="true" /> : toFix ? <Wrench className={icon} aria-hidden="true" /> : <Pencil className={icon} aria-hidden="true" />}
                  {!editable ? "View" : toFix ? "Fix" : editRestartsChecking(q.status) ? "Edit and resubmit" : "Edit"}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
