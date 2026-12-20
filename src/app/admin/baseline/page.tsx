import Link from "next/link";
import { Download } from "lucide-react";
import { adminStatement } from "@/server/adminPages";
import {
  BASELINE_GROUPS,
  baselineCategoriesSql,
  baselineListsSql,
  baselinerTableSql,
  groupByTypeSql,
  groupLabel,
  modelsVsHumansSql,
  type BaselineCategory,
  type BaselineList,
  type BaselinerRow,
  type GroupTypeRow,
  type ModelVsHumanRow,
} from "@/server/baseline";
import { createBaselinerAction } from "../../actions/admin";
import { PageHeader, pct, Reveal, Stat } from "../../ui/components";
import SubmitButton from "../../ui/SubmitButton";
import { buttonSecondary, card, icon, input, label, td, th } from "../../ui/styles";
import ActionForm from "../ActionForm";
import { BaselinerFields, Score, TypeTable } from "./parts";

const share = (x: number | null) => (x === null ? "—" : `${Math.round(x * 100)}%`);

export default async function BaselinePage() {
  // One statement: the admin check and every read (see server/adminPages).
  const r = await adminStatement({
    categories: baselineCategoriesSql(),
    lists: baselineListsSql(),
    people: baselinerTableSql(),
    byType: groupByTypeSql(),
    models: modelsVsHumansSql(),
  });
  const categories = r.rows.categories as BaselineCategory[];
  const lists = r.rows.lists as BaselineList[];
  const people = r.rows.people as BaselinerRow[];
  const byType = r.rows.byType as GroupTypeRow[];
  const models = r.rows.models as ModelVsHumanRow[];
  const codeOf = new Map(categories.map((c) => [c.id, c.code]));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Human baseline"
        sub="People outside the team answer the accepted multiple-choice questions, so the models can be compared with ordinary humans."
        actions={
          <form action="/admin/baseline/download" method="get">
            <button type="submit" className={buttonSecondary}>
              <Download className={icon} aria-hidden="true" /> Answers (CSV)
            </button>
          </form>
        }
      />

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {BASELINE_GROUPS.map((g) => {
          const rows = byType.filter((t) => t.grp === g.id);
          const answered = rows.reduce((a, t) => a + t.answered, 0);
          const correct = rows.reduce((a, t) => a + t.correct, 0);
          const n = people.filter((p) => p.grp === g.id).length;
          return (
            <Stat key={g.id} label={g.label} value={pct(correct, answered)} sub={`${n} ${n === 1 ? "person" : "people"} · ${answered} answers`} />
          );
        })}
        <Stat
          label="Everyone"
          value={pct(byType.reduce((a, t) => a + t.correct, 0), byType.reduce((a, t) => a + t.answered, 0))}
          sub={`${people.length} people · ${byType.reduce((a, t) => a + t.answered, 0)} answers`}
        />
      </section>


      <section className="space-y-3">
        <h2 className="font-medium">People</h2>
        <Reveal label="New baseliner">
          <ActionForm action={createBaselinerAction} className={`${card} space-y-3 p-5`}>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className={label} htmlFor="display_name">Name</label>
                <input id="display_name" name="display_name" required className={input} placeholder="Rahim Uddin" />
              </div>
              <div>
                <label className={label} htmlFor="username">Username</label>
                <input id="username" name="username" required className={input} placeholder="rahim" pattern="[A-Za-z0-9._\-]{3,32}" />
              </div>
            </div>
            <BaselinerFields categories={categories} lists={lists} />
            <div className="flex items-center gap-3">
              <SubmitButton pending="Creating…">Create account</SubmitButton>
              <p className="text-xs text-muted">The app generates the password and shows it to you once.</p>
            </div>
          </ActionForm>
        </Reveal>
        <div className={`${card} overflow-x-auto`}>
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={th}>Baseliner</th>
                <th className={th}>Group</th>
                <th className={th}>Questions from</th>
                <th className={`${th} text-right`}>Answered</th>
                <th className={`${th} text-right`}>Correct</th>
                <th className={`${th} text-right`}>Median time</th>
              </tr>
            </thead>
            <tbody>
              {people.length === 0 && (
                <tr>
                  <td className={`${td} text-muted`} colSpan={6}>No baseliners yet.</td>
                </tr>
              )}
              {people.map((p) => (
                <tr key={p.id} className={p.active ? "" : "opacity-50"}>
                  <td className={td}>
                    <Link href={`/admin/baseline/${p.id}`} className="font-medium hover:underline">{p.display_name}</Link>
                    <span className="ml-2 text-xs text-muted">@{p.username}{!p.active && " · revoked"}</span>
                  </td>
                  <td className={td}>{groupLabel(p.grp)}</td>
                  <td className={td}>
                    {p.list ? <span className="font-mono text-xs">{p.list}</span> : <span className="text-muted">Every question</span>}
                    <span className="text-muted"> · </span>
                    {p.category_ids ? (
                      <span className="font-mono text-xs">types {p.category_ids.map((id) => codeOf.get(id) ?? "?").join(", ")}</span>
                    ) : (
                      <span className="text-muted">all types</span>
                    )}
                  </td>
                  <td className={`${td} text-right tabular-nums`}>{p.answered}/{p.pool}</td>
                  <td className={`${td} text-right tabular-nums`}><Score right={p.correct} of={p.answered} /></td>
                  <td className={`${td} text-right tabular-nums`}>{p.median_seconds === null ? "—" : `${Math.round(p.median_seconds)}s`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="font-medium">By question type</h2>
        <TypeTable rows={byType} />
      </section>

      <section className="space-y-3">
        <div>
          <h2 className="font-medium">Models against humans</h2>
          <p className="text-sm text-muted">
            Each model on the questions the baseliners answered that it also has an answer to (its latest). Human accuracy is
            worked out per question, then averaged, so every question counts the same for both.
          </p>
        </div>
        <div className={`${card} overflow-x-auto`}>
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={th}>Model</th>
                <th className={`${th} text-right`}>Questions</th>
                <th className={`${th} text-right`}>Model</th>
                <th className={`${th} text-right`}>Humans</th>
                {BASELINE_GROUPS.map((g) => (
                  <th key={g.id} className={`${th} text-right`}>{g.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {models.length === 0 && (
                <tr>
                  <td className={`${td} text-muted`} colSpan={4 + BASELINE_GROUPS.length}>
                    No model has answered any of the questions the baseliners did yet.
                  </td>
                </tr>
              )}
              {models.map((m) => (
                <tr key={m.model}>
                  <td className={td}>{m.model}</td>
                  <td className={`${td} text-right tabular-nums`}>{m.questions}</td>
                  <td className={`${td} text-right font-medium tabular-nums`}>{share(m.model_acc)}</td>
                  <td className={`${td} text-right font-medium tabular-nums`}>{share(m.human_acc)}</td>
                  {BASELINE_GROUPS.map((g) => (
                    <td key={g.id} className={`${td} text-right tabular-nums`}>{share(m[g.id])}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
