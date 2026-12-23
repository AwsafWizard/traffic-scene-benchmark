import Link from "next/link";
import { adminStatement } from "@/server/adminPages";
import { datasetsSql, type DatasetGroup, type DatasetOption } from "@/server/datasets";
import { sql } from "@/server/db";
import { listSprintsSql, type SprintListRow } from "@/server/sprints";
import { PageHeader } from "../../ui/components";
import { button, card, hint, label, link, select } from "../../ui/styles";

const GROUPS: Record<DatasetGroup, string> = { dataset: "Datasets", results: "By benchmark results", status: "By status" };

export default async function ExportPage({ searchParams }: PageProps<"/admin/export">) {
  // One statement: the admin check and every read (see server/adminPages).
  const [{ rows }, params] = await Promise.all([
    adminStatement({
      sprints: listSprintsSql(),
      datasets: datasetsSql(["dataset", "results", "status"]),
      images: sql`select count(*)::int as total, count(d.image_id)::int as found, count(*) filter (where r.done)::int as reviewed
        from images i left join image_detections d on d.image_id = i.id left join image_reviews r on r.image_id = i.id
        where exists (select 1 from questions q where q.image_id = i.id and q.status <> 'dropped')`,
      traces: sql`select source, count(*)::int as n from question_traces group by source`,
    }),
    searchParams,
  ]);
  const sprints = rows.sprints as SprintListRow[];
  const datasets = rows.datasets as DatasetOption[];
  const images = rows.images[0] as { total: number; found: number; reviewed: number };
  const traces = Object.fromEntries((rows.traces as { source: string; n: number }[]).map((t) => [t.source, t.n])) as Record<string, number>;
  const traceTotal = Object.values(traces).reduce((a, b) => a + b, 0);
  const sprint = typeof params.sprint === "string" ? params.sprint : "";
  // A sprint's Export button asks for that sprint, whose questions may not have been in a benchmark run.
  const start = datasets.some((d) => d.key === params.dataset) ? (params.dataset as string) : sprint ? "accepted" : datasets[0].key;

  return (
    <div className="space-y-6">
      <PageHeader title="Export" sub="Download questions with their original and blurred images, answers, checks, scene tags and benchmark results." />
      <form action="/admin/export/download" method="get" className={`${card} grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-4`}>
        <div className="sm:col-span-2">
          <label className={label} htmlFor="dataset">Which questions</label>
          <select id="dataset" name="dataset" defaultValue={start} className={select}>
            {(Object.keys(GROUPS) as DatasetGroup[]).map((group) => (
              <optgroup key={group} label={GROUPS[group]}>
                {datasets.filter((d) => d.group === group).map((d) => (
                  <option key={d.key} value={d.key}>{d.label} ({d.questions.toLocaleString()})</option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
        <div>
          <label className={label} htmlFor="sprint">Sprint</label>
          <select id="sprint" name="sprint" defaultValue={sprint} className={select}>
            <option value="">All sprints</option>
            {sprints.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
        <div>
          <label className={label} htmlFor="format">Format</label>
          <select id="format" name="format" className={select}>
            <option value="json">JSON (full detail)</option>
            <option value="csv">CSV (one row per question)</option>
          </select>
        </div>
        <div className="space-y-2 sm:col-span-2 lg:col-span-4">
          <button type="submit" className={button}>Download</button>
          <p className={hint}>
            Each question has a link to its original image and one to its blurred copy. The links work for about six days, and anyone with the
            file can open them, so keep exports private. Every export is logged.
          </p>
          <p className={hint}>
            {images.found === 0
              ? <>No blurred images yet: import the boxes on the <Link href="/admin/images" className={link}>Images</Link> tab first.</>
              : <>{images.found.toLocaleString()} of {images.total.toLocaleString()} question images have a blurred copy, and {images.reviewed.toLocaleString()} of those have been <Link href="/admin/images" className={link}>reviewed</Link>. The file says which.</>}
          </p>
        </div>
        <details className="text-sm sm:col-span-2 lg:col-span-4">
          <summary className="w-fit cursor-pointer select-none text-xs text-accent hover:underline">What each choice includes</summary>
          <dl className="mt-2 space-y-1.5 text-xs text-muted">
            {datasets.map((d) => (
              <div key={d.key}><dt className="inline font-medium text-foreground">{d.label}:</dt> <dd className="inline">{d.about}</dd></div>
            ))}
          </dl>
        </details>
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
        <p className={hint}>Generated means written by a model (Claude, Gemini or GPT) and not edited yet: the ones that still need a human check. Once you edit a trace it counts as yours.</p>
      </section>
    </div>
  );
}
