import { redirect } from "next/navigation";
import { homeFor, meQuery } from "@/server/auth";
import { baselinePageData } from "@/server/baseline";
import { imageSrc, warmImageConnections } from "@/server/storage";
import { CircleCheckBig } from "lucide-react";
import { Notice, PageHeader, Progress } from "../ui/components";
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
      <div className="space-y-2">
        <div className="flex items-center justify-between text-sm text-muted">
          <span>Look at the picture and pick the answer you think is right.</span>
          <span className="shrink-0 tabular-nums">
            {answered} of {total} answered
          </span>
        </div>
        <Progress value={answered} max={total} />
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <div className="lg:sticky lg:top-6 lg:self-start">
          <ZoomImage src={imageSrc(task.image)} alt="Traffic scene" marks={task.marks} />
        </div>
        {/* Keyed by question, so the next one starts with nothing picked. */}
        <BaselineTask
          key={task.question_id}
          questionId={task.question_id}
          prompt={task.prompt}
          options={task.options}
        />
      </div>
    </div>
  );
}
