import Link from "next/link";
import { preload } from "react-dom";
import { checkQueueData } from "@/server/pages";
import { imageSrc } from "@/server/storage";
import { Notice, PageHeader, Progress, VBadge } from "../ui/components";
import { ArrowRight, Play } from "lucide-react";
import { button, card, icon } from "../ui/styles";

export default async function CheckQueuePage({ searchParams }: PageProps<"/check">) {
  // The whole page in one database round trip (see server/pages).
  const [{ checking }, { done: justFinished }] = await Promise.all([checkQueueData(), searchParams]);

  if (checking.length === 0) {
    return (
      <>
        <PageHeader title="Check" />
        <Notice>There&apos;s nothing to check yet. Checking starts when the admin closes writing.</Notice>
      </>
    );
  }

  // The first task's image, fetched while the list is read (see check/[id]/page.tsx).
  const first = checking.find((c) => c.todo.length > 0)?.todo[0];
  if (first) preload(imageSrc(first.image), { as: "image", fetchPriority: "low" });
  const several = checking.length > 1;
  const count = (c: { todo: unknown[]; done: number }) => `${c.done} done, ${c.todo.length} to go`;
  return (
    <>
      <PageHeader title="Check" sub={several ? `${checking.length} sprints to check` : `${checking[0].sprint.name} · ${count(checking[0])}`} />
      <div className="space-y-8">
        {checking.map(({ sprint, todo, done }) => (
          <section key={sprint.id} className="space-y-4">
            {several && (
              <h2 className="font-medium">
                {sprint.name} <span className="text-sm font-normal text-muted">· {count({ todo, done })}</span>
              </h2>
            )}
            <Progress value={done} max={done + todo.length} />
            {todo.length === 0 ? (
              <Notice tone="good">{justFinished !== undefined || done > 0 ? "All done — thank you!" : "Nothing assigned to you."}</Notice>
            ) : (
              <>
                <Link href={`/check/${todo[0].check_id}`} className={button}>
                  <Play className={icon} aria-hidden="true" /> {done === 0 ? "Start" : "Continue"}
                </Link>
                <ul className={`${card} divide-y divide-line`}>
                  {todo.map((t) => (
                    <li key={t.check_id} className="flex items-center gap-3 px-4 py-3 text-sm">
                      <VBadge v={t.verifiability} />
                      <span className="w-12 shrink-0 text-muted">{t.subtype_code}</span>
                      <span className="min-w-0 flex-1 truncate">{t.prompt}</span>
                      {t.step === "judgment" && <span className="text-xs text-amber-600">second step</span>}
                      <Link href={`/check/${t.check_id}`} className="inline-flex items-center gap-1 text-accent">
                        Open <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </Link>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        ))}
      </div>
    </>
  );
}
