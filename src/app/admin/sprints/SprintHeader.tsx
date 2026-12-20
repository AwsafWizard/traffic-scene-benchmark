import Link from "next/link";
import type { ReactNode } from "react";
import type { Sprint, SprintListRow } from "@/server/sprints";
import { StatusBadge } from "../../ui/components";
import { buttonSecondary } from "../../ui/styles";
import SprintMenu from "../SprintMenu";

/** The pages that make up one sprint, in tab order. */
export const SPRINT_TABS = [
  { key: "stats", label: "Statistics", href: (id: number) => `/admin?sprint=${id}` },
  { key: "manage", label: "Manage", href: (id: number) => `/admin/sprints/${id}` },
  { key: "checkers", label: "Checkers", href: (id: number) => `/admin/sprints/${id}/grounding` },
  { key: "model-check", label: "Model check", href: (id: number) => `/admin/models/check?sprint=${id}` },
] as const;

export type SprintTab = (typeof SPRINT_TABS)[number]["key"];

/**
 * The top of every page about one sprint: its name and stage, a switcher that
 * keeps you on the same tab in another sprint, links to its questions and
 * standings, and the tabs between its pages.
 */
export default function SprintHeader({
  sprint,
  sprints,
  tab,
}: {
  sprint: Sprint;
  sprints: SprintListRow[];
  tab: SprintTab;
}) {
  const current = SPRINT_TABS.find((t) => t.key === tab)!;
  // "All sprints" in the switcher: totals across sprints on Statistics, the sprint list anywhere else.
  const hrefs: Record<string, string> = Object.fromEntries(sprints.map((s) => [s.id, current.href(s.id)]));
  hrefs.all = tab === "stats" ? "/admin?sprint=all" : "/admin/sprints";
  const options = sprints.map(({ id, name, status, questions }) => ({ id, name, status, questions }));
  const expert = sprint.kind === "expert";

  const meta: ReactNode = (
    <>
      <StatusBadge status={sprint.status} />
      {sprint.paused_from && <> during {sprint.paused_from}</>} · created {sprint.created_at.toLocaleDateString()} ·{" "}
      {expert ? <>expert sprint · {sprint.expert_quota} questions per expert</> : <>model-check sample {sprint.model_sample_pct}%</>}
    </>
  );

  return (
    <div className="mb-6 space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link href="/admin/sprints" className="text-xs text-muted hover:text-foreground">
            All sprints /
          </Link>
          <h1 className="text-xl font-semibold">{sprint.name}</h1>
          <p className="mt-1 text-sm text-muted">{meta}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href={`/admin/questions?sprint=${sprint.id}`} className={buttonSecondary}>Questions</Link>
          <Link href={`/standings?board=${sprint.id}`} className={buttonSecondary}>Standings</Link>
          <SprintMenu sprints={options} value={String(sprint.id)} hrefs={hrefs} />
        </div>
      </div>
      <nav aria-label="Sprint" className="flex gap-1 overflow-x-auto shadow-[inset_0_-1px_0_var(--color-line)]">
        {SPRINT_TABS.map((t) => {
          const on = t.key === tab;
          return (
            <Link
              key={t.key}
              href={t.href(sprint.id)}
              aria-current={on ? "page" : undefined}
              className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm transition ${
                on ? "border-accent font-medium text-foreground" : "border-transparent text-muted hover:text-foreground"
              }`}
            >
              {t.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
