import Link from "next/link";
import { adminStatement, scopeRef } from "@/server/adminPages";
import { sql } from "@/server/db";
import { listModelsFrom, listModelsSql, modelSpendFrom, modelSpendSql } from "@/server/models";
import { listSprintsSql, type SprintListRow } from "@/server/sprints";
import { Notice, PageHeader, pct, StatusBadge } from "../../../ui/components";
import { card, td, th } from "../../../ui/styles";
import { ScopePicker } from "../../scope";
import SprintHeader from "../../sprints/SprintHeader";
import Runner from "./Runner";

// Server actions started from this page may wait on a slow model.
export const maxDuration = 300;

interface SampleRow {
  id: string;
  code: string;
  prompt: string;
  status: string;
  subtype: string;
  correct_option: string;
  answers: Record<string, string | null> | null;
}

export default async function ModelCheckPage({ searchParams }: PageProps<"/admin/models/check">) {
  // One statement: the admin check, the sprint scope and every read (see server/adminPages).
  const param = (await searchParams).sprint;
  const r = await adminStatement(
    {
      sprints: listSprintsSql(),
      models: listModelsSql({ activeOnly: true }),
      spend: modelSpendSql(),
      // Each sample question with the latest answer per model (null = an error was recorded).
      samples: sql`
        select q.id, q.code, q.prompt, q.status, st.code as subtype, q.correct_option,
          (select jsonb_object_agg(a.model_id::text, a.chosen_option) from (
            select distinct on (model_id) model_id, chosen_option from model_answers
            where question_id = q.id order by model_id, created_at desc) a) as answers
        from model_samples ms join questions q on q.id = ms.question_id join subtypes st on st.id = q.subtype_id
        where ms.sprint_id = ${scopeRef(param)}
        order by st.sort, st.code, q.created_at`,
    },
    param,
  );
  const sprints = r.rows.sprints as SprintListRow[];
  const { scopeId: sprintId, scopeValue: value } = r;
  const models = listModelsFrom(r.rows.models as Parameters<typeof listModelsFrom>[0]);
  const spend = modelSpendFrom(r.rows.spend as Parameters<typeof modelSpendFrom>[0]);

  const sprint = sprints.find((s) => s.id === sprintId);
  if (!sprint) {
    return (
      <>
        <PageHeader title="Model check" actions={<ScopePicker path="/admin/models/check" sprints={sprints} value={value} />} />
        <Notice>Pick a sprint.</Notice>
      </>
    );
  }

  const rows = r.rows.samples as SampleRow[];

  return (
    <div className="space-y-6">
      <SprintHeader sprint={sprint} sprints={sprints} tab="model-check" />
      {rows.length > 0 && (
        <p className="text-sm text-muted">
          {rows.length} questions in this sprint&apos;s sample. The models see the options in a fresh random order every time.
        </p>
      )}
      {rows.length === 0 && (
        <Notice>No sample drawn for this sprint yet. Draw it on the <Link href={`/admin/sprints/${sprintId}`} className="underline">Manage</Link> tab once verification has started.</Notice>
      )}
      {models.length === 0 && <Notice>Add models on the <Link href="/admin/models" className="underline">Models</Link> page.</Notice>}

      {rows.length > 0 && models.length > 0 && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {models.map((m) => {
              const answered = rows.filter((r) => r.answers?.[m.id] !== undefined);
              const correct = answered.filter((r) => r.answers?.[m.id] === r.correct_option).length;
              const missing = rows.filter((r) => r.answers?.[m.id] === undefined || r.answers?.[m.id] === null).map((r) => r.id);
              return (
                <div key={m.id} className={`${card} space-y-2 p-4`}>
                  <div className="font-medium">{m.name}</div>
                  <div className="text-sm">
                    Matches the setter on <b>{pct(correct, answered.length)}</b> <span className="text-muted">({correct}/{answered.length} answered)</span>
                  </div>
                  {spend.get(m.id) && (
                    <div className="text-xs text-muted">
                      {spend.get(m.id)!.calls} API calls · {(spend.get(m.id)!.tokensIn / 1000).toFixed(0)}k in / {(spend.get(m.id)!.tokensOut / 1000).toFixed(0)}k out
                      {spend.get(m.id)!.dollars !== null && ` · ≈ $${spend.get(m.id)!.dollars!.toFixed(2)}`}
                    </div>
                  )}
                  {m.api_ready ? (
                    <Runner modelId={m.id} questionIds={missing} />
                  ) : (
                    <p className="text-xs text-muted">No API connection: record answers by hand from each question&apos;s page.</p>
                  )}
                </div>
              );
            })}
          </div>

          <div className={`${card} overflow-x-auto`}>
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className={th}>Question</th>
                  <th className={th}>Status</th>
                  {models.map((m) => <th key={m.id} className={`${th} text-center`}>{m.name}</th>)}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className={`${td} max-w-md`}>
                      <Link href={`/admin/questions/${r.id}`} className="hover:underline">
                        <span className="font-mono text-muted">{r.code}</span> {r.prompt}
                      </Link>
                    </td>
                    <td className={td}><StatusBadge status={r.status} /></td>
                    {models.map((m) => {
                      const answer = r.answers?.[m.id];
                      return (
                        <td key={m.id} className={`${td} text-center`}>
                          {answer === undefined ? <span className="text-muted">·</span> : answer === null ? <span className="text-amber-600" title="Error — see the question">!</span> : answer === r.correct_option ? <span className="text-emerald-600">✓</span> : <span className="text-red-600">✗</span>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
