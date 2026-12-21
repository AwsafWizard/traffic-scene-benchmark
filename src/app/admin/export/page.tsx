import { adminStatement } from "@/server/adminPages";
import { sql } from "@/server/db";
import { listSprintsSql, type SprintListRow } from "@/server/sprints";
import { PageHeader } from "../../ui/components";
import { button, card, hint, label, link, select } from "../../ui/styles";

export default async function ExportPage({ searchParams }: PageProps<"/admin/export">) {
  // One statement: the admin check and every read (see server/adminPages).
  const [{ rows }, { sprint, list }] = await Promise.all([
    adminStatement({
      sprints: listSprintsSql(),
      lists: sql`select l.name, l.description, count(i.question_id)::int as n from question_lists l
        left join question_list_items i on i.list = l.name group by l.name order by l.created_at`,
      traces: sql`select source, count(*)::int as n from question_traces group by source`,
    }),
    searchParams,
  ]);
  const sprints = rows.sprints as SprintListRow[];
  const lists = rows.lists as { name: string; description: string; n: number }[];
  const traces = Object.fromEntries((rows.traces as { source: string; n: number }[]).map((t) => [t.source, t.n])) as Record<string, number>;
  const traceTotal = Object.values(traces).reduce((a, b) => a + b, 0);

  return (
    <div className="space-y-6">
      <PageHeader title="Export" sub="Download questions with their answers, every check, scene tags and model answers." />
      <form action="/admin/export/download" method="get" className={`${card} grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-4`}>
        <div>
          <label className={label} htmlFor="sprint">Sprint</label>
          <select id="sprint" name="sprint" defaultValue={typeof sprint === "string" ? sprint : ""} className={select}>
            <option value="">All sprints</option>
            {sprints.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
        <div>
          <label className={label} htmlFor="list">Question list</label>
          <select id="list" name="list" defaultValue={typeof list === "string" ? list : ""} className={select}>
            <option value="">Any (no list)</option>
            {lists.map((l) => <option key={l.name} value={l.name}>{l.name} ({l.n.toLocaleString()})</option>)}
          </select>
        </div>
        <div>
          <label className={label} htmlFor="status">Questions</label>
          <select id="status" name="status" className={select}>
            <option value="accepted">Accepted only (the benchmark)</option>
            <option value="">Everything except dropped</option>
            <option value="all">Every status (for a whole list)</option>
            <option value="flagged">Flagged only</option>
            <option value="dropped">Dropped only</option>
          </select>
        </div>
        <div>
          <label className={label} htmlFor="format">Format</label>
          <select id="format" name="format" className={select}>
            <option value="json">JSON (nested, full detail)</option>
            <option value="csv">CSV (one row per question)</option>
          </select>
        </div>
        {lists.length > 0 && (
          <ul className={`${hint} sm:col-span-2 lg:col-span-4`}>
            {lists.map((l) => <li key={l.name}><span className="font-medium">{l.name}</span>: {l.description}</li>)}
          </ul>
        )}
        <div className="sm:col-span-2 lg:col-span-4">
          <button type="submit" className={button}>Download</button>
          <p className={hint}>
            Image links in the file are signed, so anyone with the file can open those images. Keep exports private. Every export is logged.
          </p>
        </div>
      </form>

      <section className={`${card} space-y-3 p-5`}>
        <div>
          <h2 className="font-medium">Reasoning traces</h2>
          <p className={hint}>
            A spreadsheet (.xlsx) with one row per question: its image with the marks drawn in, the question, options, answer,
            trace and an empty human_ok column to tick while checking. It can take a minute for a few hundred images.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <a href="/admin/export/traces?source=generated" className={button} aria-disabled={!traces.generated}>
            Export generated traces ({(traces.generated ?? 0).toLocaleString()})
          </a>
          <a href="/admin/export/traces?source=all" className={`${link} text-sm`}>
            All traces ({traceTotal.toLocaleString()}: {traces.sheet ?? 0} from the checked sheet, {traces.generated ?? 0} generated, {traces.admin ?? 0} edited by you)
          </a>
        </div>
        <p className={hint}>Generated means written by a model (Claude or Qwen; the sheet says which) and not edited yet: the ones that still need a human check. Once you edit a trace it counts as yours.</p>
      </section>
    </div>
  );
}
