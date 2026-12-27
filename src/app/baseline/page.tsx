import { redirect } from "next/navigation";
import { homeFor, meQuery } from "@/server/auth";
import { BASELINE_END, baselinePageData, baselineTarget } from "@/server/baseline";
import { imageSrc, warmImageConnections } from "@/server/storage";
import { CircleCheckBig } from "lucide-react";
import { Notice, PageHeader } from "../ui/components";
import { card, icon } from "../ui/styles";
import ZoomImage from "../ui/ZoomImage";
import BaselineTask from "./BaselineTask";

/** A baseliner's one page: the next question, until there are none left. */
export default async function BaselinePage() {
  warmImageConnections();
  // Who they are, their progress and the question to answer: one statement (see server/baseline).
  const { me, task, answered, left } = await baselinePageData(await meQuery());
  if (!me) redirect("/login");
  if (me.role !== "baseliner") redirect(homeFor(me.role));
  const total = answered + left;

  if (!task) {
    return (
      <div className="space-y-6">
        <PageHeader title={`Hello, ${me.display_name}`} />
        {answered > 0 ? (
          <div className={`${card} flex items-start gap-3 p-5`}>
            <CircleCheckBig className={`${icon} mt-0.5 text-accent`} aria-hidden="true" />
            <div>
              <p className="font-medium">All done. Thank you!</p>
              <p className="text-sm text-muted">You&apos;ve answered {answered} questions. You can close this page now.</p>
            </div>
          </div>
        ) : (
          <Notice>There are no questions for you yet. Check back later.</Notice>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <PaceBar answered={answered} total={total} />
      <p className="text-sm text-muted">Look at the picture and pick the answer you think is right.</p>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <div className="lg:sticky lg:top-6 lg:self-start">
          <ZoomImage src={imageSrc(task.image)} alt="Traffic scene" marks={task.marks} />
        </div>
        {/* Keyed by question, so the next one starts with nothing picked. */}
        <BaselineTask
          key={task.question_id}
          questionId={task.question_id}
          category={task.category}
          subtype={task.subtype}
          prompt={task.prompt}
          options={task.options}
        />
      </div>
    </div>
  );
}

const shortDate = (ymd: string) =>
  new Date(`${ymd}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short" });

/**
 * Their progress against the schedule: the green part is what they've answered out of
 * everything assigned to them, the red part behind it is where they should be by the end
 * of today to finish by the last day, so any red left showing is how far behind they are.
 */
function PaceBar({ answered, total }: { answered: number; total: number }) {
  const { target } = baselineTarget(total);
  const width = (n: number) => `${total > 0 ? Math.min(100, (n / total) * 100) : 0}%`;
  const gap = target - answered;
  return (
    <div className={`${card} space-y-2.5 p-4`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-sm">
          <span className="text-lg font-semibold tabular-nums">{answered}</span>
          <span className="text-muted tabular-nums"> of {total} answered</span>
        </p>
        <p
          className={`text-sm font-medium ${gap > 0 ? "text-red-600 dark:text-red-400" : "text-emerald-700 dark:text-emerald-400"}`}
        >
          {gap > 0 ? `${gap} behind today's target` : gap < 0 ? `${-gap} ahead of today's target` : "On target for today"}
        </p>
      </div>
      <div
        className="relative h-3 w-full overflow-hidden rounded-full bg-line"
        role="img"
        aria-label={`${answered} of ${total} answered; ${target} is the target by the end of today`}
      >
        <div className="absolute inset-y-0 left-0 bg-red-500/45" style={{ width: width(target) }} />
        <div className="absolute inset-y-0 left-0 rounded-full bg-emerald-500" style={{ width: width(answered) }} />
        {/* A tick at the target, so it still shows once they're ahead of it. */}
        {target > 0 && target < total && (
          <div className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-red-600 dark:bg-red-400" style={{ left: width(target) }} />
        )}
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted">
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" aria-hidden="true" />
          Answered: <span className="tabular-nums">{answered}</span>
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-red-500/45" aria-hidden="true" />
          Target by the end of today: <span className="tabular-nums">{target}</span>
        </span>
        <span>Finish all {total} by {shortDate(BASELINE_END)}</span>
      </div>
    </div>
  );
}
