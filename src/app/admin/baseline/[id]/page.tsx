import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { adminStatement } from "@/server/adminPages";
import {
  analysisParts,
  ANNOTATOR_GROUPS,
  answerSet,
  baselineCategoriesSql,
  baselineListsSql,
  baselinerTableSql,
  humanGroupLabel,
  NO_BACKGROUND,
  type BaselineCategory,
  type BaselineList,
  type BaselinerRow,
  type Human,
} from "@/server/baseline";
import { answersOf, breakdown, gaps, likelyRange, medianSeconds, secondsText, tally, type AnswerCell, type Gap, type SubtypeRow } from "@/server/humanAnalysis";
import { resetBaselinerPasswordAction, setAnnotatorBackgroundAction, setBaselinerActiveAction, updateBaselinerAction } from "../../../actions/admin";
import { Notice, PageHeader, pct, Progress, Stat } from "../../../ui/components";
import SubmitButton from "../../../ui/SubmitButton";
import { buttonDanger, buttonSecondary, card, icon, input, label } from "../../../ui/styles";
import ActionForm from "../../ActionForm";
import Breakdown from "../Breakdown";
import { BaselinerFields, SetPicker, TimeNote, timeFits, wholeRow } from "../parts";
import { TimeCard } from "../TimeChart";

const share = (x: number) => `${Math.round(x * 100)}%`;
const seconds = (s: number | null) => (s === null ? "—" : secondsText(s));

function Gaps({ title, rows }: { title: string; rows: Gap[] }) {
  return (
    <div className={`${card} p-4`}>
      <h3 className="text-sm font-medium">{title}</h3>
      {rows.length === 0 ? (
        <p className="mt-2 text-sm text-muted">None with enough answers yet.</p>
      ) : (
        <ul className="mt-2 space-y-1.5 text-sm">
          {rows.map((g) => (
            <li key={g.code} className="flex items-baseline justify-between gap-3">
              <span><span className="mr-1.5 font-mono text-xs text-muted">{g.code}</span>{g.name}</span>
              <span className="shrink-0 tabular-nums">
                {pct(g.mine.right, g.mine.n)} <span className="text-xs text-muted">({g.mine.right}/{g.mine.n}) · others {pct(g.others.right, g.others.n)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default async function HumanPage({ params, searchParams }: PageProps<"/admin/baseline/[id]">) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const set = answerSet((await searchParams).set);
  // One statement: the admin check and every read (see server/adminPages).
  const r = await adminStatement({ baseliner: baselinerTableSql(id), categories: baselineCategoriesSql(), lists: baselineListsSql(), ...analysisParts(set) });
  const humans = r.rows.humans as Human[];
  const human = humans.find((h) => h.id === id);
  if (!human) notFound();
  /** Set for baseliners only; annotators' accounts are run from the Annotators page. */
  const person = r.rows.baseliner[0] as BaselinerRow | undefined;
  const categories = r.rows.categories as BaselineCategory[];
  const lists = r.rows.lists as BaselineList[];
  const taxonomy = r.rows.taxonomy as SubtypeRow[];
  const cells = r.rows.cells as AnswerCell[];
  const shown = (r.rows.shown[0]?.name as string | null) ?? null;

  const mine = cells.filter((c) => c.user_id === id);
  const answers = answersOf(mine);
  const score = tally(mine);
  const range = likelyRange(score);
  const everyone = (kind: Human["kind"]) => new Set(humans.filter((h) => h.kind === kind && h.id !== id).map((h) => h.id));
  const me = new Set([id]);
  const columns = [me, everyone("baseliner"), everyone("annotator")];
  const types = breakdown(mine, taxonomy, [me]).length ? breakdown(cells, taxonomy, columns).filter((t) => t.scores[0].n > 0) : [];
  const ranked = gaps(cells, taxonomy, id);
  const other = (kind: Human["kind"]) => (human.kind === kind ? `Other ${kind}s` : kind === "baseliner" ? "Baseliners" : "Annotators");

  return (
    <div className="space-y-6">
      <Link href={`/admin/baseline?set=${shown ?? "all"}`} className="inline-flex items-center gap-1 text-sm text-muted hover:text-foreground">
        <ArrowLeft className={icon} aria-hidden="true" /> Human baseline
      </Link>
      <PageHeader
        title={human.display_name}
        sub={
          person ? (
            <>@{human.username} · {humanGroupLabel(human.grp)} · {person.list ?? "every question"} · {person.active ? "active" : "revoked"} · last sign-in {person.last_login_at ? person.last_login_at.toLocaleString() : "never"}</>
          ) : (
            <>@{human.username} · annotator, answering blind · {humanGroupLabel(human.grp)}</>
          )
        }
        actions={person ? undefined : <Link href={`/admin/annotators/${id}`} className={buttonSecondary}>Annotator page</Link>}
      />
      {!human.in_baseline && (
        <Notice>Left out of the human baseline, so there are no scores here. Their checks still count everywhere else. You can put them back at the bottom of this page.</Notice>
      )}
      <SetPicker path={`/admin/baseline/${id}`} lists={lists} shown={shown} />

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Correct" value={pct(score.right, score.n)} sub={range ? <>{score.right} of {score.n} · likely {share(range[0])} to {share(range[1])}</> : "No answers on these questions"} />
        {person ? (
          <Stat label="Answered" value={`${person.answered}/${person.pool}`} sub={<Progress value={person.answered} max={person.pool} />} />
        ) : (
          <Stat label="Blind answers" value={score.n} sub="On these questions" />
        )}
        <Stat label="Median time" value={seconds(medianSeconds(answers))} sub="per question" />
        <Stat
          label="When right / wrong"
          value={`${seconds(medianSeconds(answers.filter((a) => a.ok)))} / ${seconds(medianSeconds(answers.filter((a) => !a.ok)))}`}
          sub="median time"
        />
      </section>

      <section className="space-y-3">
        <div>
          <h2 className="font-medium">By question type</h2>
          <p className="text-sm text-muted">Open a type to see its subtypes.</p>
        </div>
        <Breakdown
          types={types}
          all={wholeRow(cells, columns)}
          groups={[
            {
              label: "",
              columns: [
                { label: "Correct", of: 0, total: true },
                { label: other("baseliner"), of: 1 },
                { label: other("annotator"), of: 2 },
                { label: "Median time", of: 0, show: "time" },
              ],
            },
          ]}
        />
        <div className="grid gap-3 md:grid-cols-2">
          <Gaps title="Furthest ahead of everyone else" rows={ranked.filter((g) => g.points > 0).slice(0, 5)} />
          <Gaps title="Furthest behind everyone else" rows={ranked.filter((g) => g.points < 0).reverse().slice(0, 5)} />
        </div>
        <p className="text-xs text-muted">Subtypes with at least 5 answers from them and 5 from others. With so few answers, small gaps are mostly chance.</p>
      </section>

      <section className="space-y-3">
        <h2 className="font-medium">Time against accuracy</h2>
        <TimeNote />
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          <TimeCard title="All types" fits={timeFits(mine, [{ kind: human.kind, people: me }])} />
          {types.map((t) => {
            const subs = new Set(taxonomy.filter((x) => x.category_id === t.id).map((x) => x.id));
            return <TimeCard key={t.id} title={`${t.code}. ${t.name}`} fits={timeFits(mine.filter((c) => subs.has(c.subtype_id)), [{ kind: human.kind, people: me }])} />;
          })}
        </div>
      </section>

      {person ? (
        <BaselinerAccount person={person} categories={categories} lists={lists} />
      ) : (
        <ActionForm action={setAnnotatorBackgroundAction} className={`${card} space-y-3 p-5`}>
          <input type="hidden" name="user_id" value={id} />
          <label className={label} htmlFor="background">Background</label>
          {/* Keyed by what's saved: see the baseliner's form below. */}
          <select key={human.grp} id="background" name="background" className={input} defaultValue={human.grp === NO_BACKGROUND ? "" : human.grp}>
            <option value="">Not set</option>
            {ANNOTATOR_GROUPS.map((g) => (
              <option key={g.id} value={g.id}>{g.long}</option>
            ))}
          </select>
          <label className="flex items-center gap-2 text-sm">
            <input key={String(human.in_baseline)} type="checkbox" name="in_baseline" defaultChecked={human.in_baseline} />
            Count their blind answers in the human baseline
          </label>
          <SubmitButton>Save</SubmitButton>
        </ActionForm>
      )}
    </div>
  );
}

function BaselinerAccount({ person, categories, lists }: { person: BaselinerRow; categories: BaselineCategory[]; lists: BaselineList[] }) {
  return (
    <>
      <ActionForm action={updateBaselinerAction} className={`${card} space-y-3 p-5`}>
        <h2 className="font-medium">Details</h2>
        <input type="hidden" name="user_id" value={person.id} />
        {/* Keyed by what's saved: React resets a form after its action, to the defaults it was
            mounted with, so without a fresh mount the fields would show the old values. */}
        <div key={JSON.stringify([person.display_name, person.grp, person.list, person.category_ids])} className="space-y-3">
          <div>
            <label className={label} htmlFor="display_name">Name</label>
            <input id="display_name" name="display_name" required defaultValue={person.display_name} className={input} />
          </div>
          <BaselinerFields categories={categories} lists={lists} group={person.grp} categoryIds={person.category_ids} list={person.list} />
        </div>
        <p className="text-xs text-muted">
          Changing the list or types changes which questions they get from now on. Answers already given are kept, and still count.
        </p>
        <SubmitButton>Save</SubmitButton>
      </ActionForm>

      <section className="flex flex-wrap items-start gap-2">
        <ActionForm action={resetBaselinerPasswordAction}>
          <input type="hidden" name="user_id" value={person.id} />
          <input type="hidden" name="username" value={person.username} />
          <SubmitButton className={buttonSecondary} pending="Resetting…" confirm={`Reset ${person.display_name}'s password? Their current password stops working and they're signed out.`}>
            Reset password
          </SubmitButton>
        </ActionForm>
        <form action={setBaselinerActiveAction}>
          <input type="hidden" name="user_id" value={person.id} />
          <input type="hidden" name="active" value={person.active ? "false" : "true"} />
          {person.active ? (
            <SubmitButton className={buttonDanger} pending="Revoking…" confirm={`Revoke ${person.display_name}? They're signed out immediately and can't sign in. Their answers are kept.`}>
              Revoke access
            </SubmitButton>
          ) : (
            <SubmitButton className={buttonSecondary} pending="Restoring…">Restore access</SubmitButton>
          )}
        </form>
      </section>
    </>
  );
}
