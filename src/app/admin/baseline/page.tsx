import Link from "next/link";
import { Download } from "lucide-react";
import { adminStatement } from "@/server/adminPages";
import {
  analysisParts,
  ANNOTATOR_GROUPS,
  answerSet,
  BASELINE_GROUPS,
  baselineCategoriesSql,
  baselineListsSql,
  baselinerTableSql,
  groupLabel,
  humanGroupLabel,
  modelsVsHumansSql,
  NO_BACKGROUND,
  type BaselineCategory,
  type BaselineList,
  type BaselinerRow,
  type Human,
  type ModelVsHumanRow,
} from "@/server/baseline";
import { answersOf, breakdown, LEAST_FOR_DOTS, likelyRange, medianSeconds, peopleFit, secondsText, tally, type AnswerCell, type SubtypeRow } from "@/server/humanAnalysis";
import { createBaselinerAction } from "../../actions/admin";
import { Help, PageHeader, pct, Reveal, Stat } from "../../ui/components";
import SubmitButton from "../../ui/SubmitButton";
import { buttonSecondary, card, icon, input, label, td, th } from "../../ui/styles";
import ActionForm from "../ActionForm";
import Breakdown from "./Breakdown";
import { BaselinerFields, Score, SetPicker, TimeNote, timeFits, wholeRow } from "./parts";
import { KindLegend, PeopleCard, TimeCard } from "./TimeChart";

const Seconds = ({ value }: { value: number | null }) => <>{value === null ? "—" : secondsText(value)}</>;
const share = (x: number | null) => (x === null ? "—" : `${Math.round(x * 100)}%`);

export default async function BaselinePage({ searchParams }: PageProps<"/admin/baseline">) {
  const set = answerSet((await searchParams).set);
  // One statement: the admin check and every read (see server/adminPages).
  const r = await adminStatement({
    categories: baselineCategoriesSql(),
    lists: baselineListsSql(),
    people: baselinerTableSql(),
    models: modelsVsHumansSql(),
    ...analysisParts(set),
  });
  const categories = r.rows.categories as BaselineCategory[];
  const lists = r.rows.lists as BaselineList[];
  const people = r.rows.people as BaselinerRow[];
  const taxonomy = r.rows.taxonomy as SubtypeRow[];
  const cells = r.rows.cells as AnswerCell[];
  const shown = (r.rows.shown[0]?.name as string | null) ?? null;
  const models = r.rows.models as ModelVsHumanRow[];
  const codeOf = new Map(categories.map((c) => [c.id, c.code]));

  const setParam = `?set=${shown ?? "all"}`;
  const scored = (r.rows.humans as Human[]).map((h) => {
    const answers = answersOf(cells.filter((c) => c.user_id === h.id));
    return { ...h, right: answers.filter((a) => a.ok).length, n: answers.length, seconds: medianSeconds(answers) };
  });
  const scoreOf = new Map(scored.map((h) => [h.id, h]));
  const annotators = scored.filter((h) => h.kind === "annotator" && h.n > 0).sort((a, b) => b.n - a.n);
  const leftOut = scored.filter((h) => !h.in_baseline);
  const unset = annotators.some((a) => a.grp === NO_BACKGROUND);
  const ids = (match: (h: Human) => boolean) => new Set(scored.filter(match).map((h) => h.id));
  const sides = [
    { kind: "baseliner" as const, label: "Baseliners", groups: BASELINE_GROUPS.map((g) => ({ id: g.id as string, label: g.label as string })) },
    {
      kind: "annotator" as const, label: "Annotators, answering blind",
      groups: [...ANNOTATOR_GROUPS.map((g) => ({ id: g.id as string, label: g.label as string })), ...(unset ? [{ id: NO_BACKGROUND, label: "Not set" }] : [])],
    },
  ];
  const columns = sides.flatMap((s) => [...s.groups.map((g) => ids((h) => h.kind === s.kind && h.grp === g.id)), ids((h) => h.kind === s.kind)]);
  const types = breakdown(cells, taxonomy, columns);
  let at = 0;
  const columnGroups = sides.map((s) => ({
    label: s.label,
    columns: [...s.groups.map((g) => ({ label: g.label, of: at++ })), { label: "All", of: at++, total: true }],
  }));

  const kinds = sides.map((s) => ({ kind: s.kind, people: ids((h) => h.kind === s.kind) }));
  const dots = scored
    .filter((h) => h.n >= LEAST_FOR_DOTS && h.seconds !== null)
    .map((h) => ({ id: h.id, name: h.display_name, label: h.username, kind: h.kind, seconds: h.seconds!, right: h.right, n: h.n }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Human baseline"
        sub="How people do on the accepted multiple-choice questions: baseliners from outside the team, and the annotators' blind answers."
        actions={
          <form action="/admin/baseline/download" method="get">
            <button type="submit" className={buttonSecondary}>
              <Download className={icon} aria-hidden="true" /> Baseliner answers (CSV)
            </button>
          </form>
        }
      />

      <SetPicker path="/admin/baseline" lists={lists} shown={shown} />

      {sides.map((side) => (
        <section key={side.kind} className="space-y-3">
          <h2 className="font-medium">{side.label}</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[...side.groups, null].map((g) => {
              const people = scored.filter((h) => h.kind === side.kind && h.n > 0 && (g === null || h.grp === g.id));
              const score = tally(cells.filter((c) => people.some((h) => h.id === c.user_id)));
              const range = likelyRange(score);
              return (
                <Stat
                  key={g?.id ?? "all"}
                  label={g?.label ?? "All of them"}
                  value={pct(score.right, score.n)}
                  sub={
                    <>
                      {people.length} {people.length === 1 ? "person" : "people"} · {score.n.toLocaleString()} answers
                      {range && <> · <span title="95% confidence range, from the number of answers">likely {share(range[0])} to {share(range[1])}</span></>}
                    </>
                  }
                />
              );
            })}
          </div>
        </section>
      ))}
      <Help label="What counts">
        <p>
          Annotators&apos; scores are their blind answers: what they picked when checking someone else&apos;s question, before seeing the
          setter&apos;s answer. &ldquo;None of these&rdquo; and &ldquo;can&apos;t tell&rdquo; count as wrong. Baseliners aren&apos;t offered those two.
        </p>
        <p>
          Only accepted multiple-choice and true/false questions count. A question is more likely to be accepted when its checkers got it
          right, which lifts annotators&apos; scores a little. Annotators also wrote the dataset, so they know its style.
        </p>
      </Help>

      <section className="space-y-3">
        <h2 className="font-medium">People</h2>
        <h3 className="text-sm text-muted">Baseliners</h3>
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
                    <Link href={`/admin/baseline/${p.id}${setParam}`} className="font-medium hover:underline">{p.display_name}</Link>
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
                  <td className={`${td} text-right tabular-nums`}><Score right={scoreOf.get(p.id)?.right ?? 0} of={scoreOf.get(p.id)?.n ?? 0} /></td>
                  <td className={`${td} text-right tabular-nums`}><Seconds value={scoreOf.get(p.id)?.seconds ?? null} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <h3 className="pt-2 text-sm text-muted">Annotators</h3>
        <div className={`${card} overflow-x-auto`}>
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={th}>Annotator</th>
                <th className={th}>Group</th>
                <th className={`${th} text-right`}>Blind answers</th>
                <th className={`${th} text-right`}>Correct</th>
                <th className={`${th} text-right`}>Median time</th>
              </tr>
            </thead>
            <tbody>
              {annotators.length === 0 && (
                <tr>
                  <td className={`${td} text-muted`} colSpan={5}>No blind answers on these questions yet.</td>
                </tr>
              )}
              {annotators.map((a) => (
                <tr key={a.id} className={a.active ? "" : "opacity-50"}>
                  <td className={td}>
                    <Link href={`/admin/baseline/${a.id}${setParam}`} className="font-medium hover:underline">{a.display_name}</Link>
                    <span className="ml-2 text-xs text-muted">@{a.username}{!a.active && " · revoked"}</span>
                  </td>
                  <td className={td}>{humanGroupLabel(a.grp)}</td>
                  <td className={`${td} text-right tabular-nums`}>{a.n}</td>
                  <td className={`${td} text-right tabular-nums`}><Score right={a.right} of={a.n} /></td>
                  <td className={`${td} text-right tabular-nums`}><Seconds value={a.seconds} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {leftOut.length > 0 && (
          <details className="text-xs text-muted">
            <summary className="w-fit cursor-pointer select-none hover:underline">{leftOut.length} left out of the baseline</summary>
            <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
              {leftOut.map((h) => <Link key={h.id} href={`/admin/baseline/${h.id}${setParam}`} className="hover:underline">{h.display_name}</Link>)}
            </p>
          </details>
        )}
      </section>

      <section className="space-y-3">
        <div>
          <h2 className="font-medium">By question type</h2>
          <p className="text-sm text-muted">Open a type to see its subtypes.</p>
        </div>
        <Breakdown types={types} groups={columnGroups} all={wholeRow(cells, columns)} />
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2 className="font-medium">Time against accuracy</h2>
          <KindLegend />
        </div>
        <TimeNote />
        <div className="grid gap-3 md:grid-cols-2">
          <TimeCard title="All types" fits={timeFits(cells, kinds)} />
          <PeopleCard people={dots} {...peopleFit(dots)} />
        </div>
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {types.map((t) => {
            const subs = new Set(taxonomy.filter((x) => x.category_id === t.id).map((x) => x.id));
            return <TimeCard key={t.id} title={`${t.code}. ${t.name}`} fits={timeFits(cells.filter((c) => subs.has(c.subtype_id)), kinds)} />;
          })}
        </div>
      </section>

      <section className="space-y-3">
        <div>
          <h2 className="font-medium">Models against humans</h2>
          <p className="text-sm text-muted">
            Each model on the questions the baseliners (not the annotators) answered, in any set, that it also has an answer to (its latest). Human accuracy is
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
