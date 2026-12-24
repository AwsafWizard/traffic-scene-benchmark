import Link from "next/link";
import { BASELINE_GROUPS, type BaselineCategory, type BaselineList } from "@/server/baseline";
import { answersOf, MAX_SECONDS, medianSeconds, tally, timeFit, type AnswerCell, type BreakdownRow } from "@/server/humanAnalysis";
import { Help, pct } from "../../ui/components";
import { hint, input, label } from "../../ui/styles";
import type { Kind } from "./TimeChart";

/** A baseliner's group, question list and question types, for the create and edit forms. */
export function BaselinerFields({
  categories,
  lists,
  group,
  categoryIds,
  list,
}: {
  categories: BaselineCategory[];
  lists: BaselineList[];
  group?: string;
  categoryIds?: number[] | null;
  list?: string | null;
}) {
  return (
    <>
      <div>
        <label className={label} htmlFor="group">Group</label>
        <select id="group" name="group" required className={input} defaultValue={group ?? ""}>
          <option value="" disabled>Pick a group…</option>
          {BASELINE_GROUPS.map((g) => (
            <option key={g.id} value={g.id}>{g.long}</option>
          ))}
        </select>
      </div>
      <div>
        <label className={label} htmlFor="list">Questions from</label>
        <select id="list" name="list" className={input} defaultValue={list ?? ""}>
          <option value="">Every accepted question</option>
          {lists.map((l) => (
            <option key={l.name} value={l.name} title={l.description}>
              {l.name} ({l.questions.toLocaleString()} accepted multiple-choice questions)
            </option>
          ))}
        </select>
        <p className={hint}>
          Pick a question list, such as the final dataset, to give them only the questions on it. The types below narrow it further.
        </p>
      </div>
      <fieldset>
        <legend className={label}>Question types</legend>
        <div className="grid gap-1.5 sm:grid-cols-2">
          {categories.map((c) => (
            <label key={c.id} className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="category_ids" value={c.id} defaultChecked={categoryIds?.includes(c.id) ?? false} />
              <span className="font-mono text-xs text-muted">{c.code}</span> {c.name}
            </label>
          ))}
        </div>
        <p className={hint}>Leave every box empty to give them all types. Description questions are never shown.</p>
      </fieldset>
    </>
  );
}

/** Accuracy with the number of answers behind it. */
export function Score({ right, of }: { right: number; of: number }) {
  return (
    <>
      <span className="font-medium">{pct(right, of)}</span>
      {of > 0 && <span className="ml-1 text-xs text-muted">({right}/{of})</span>}
    </>
  );
}

/** Which questions the page covers: a question list, or every accepted question. */
export function SetPicker({ path, lists, shown }: { path: string; lists: BaselineList[]; shown: string | null }) {
  const options = [...lists.map((l) => ({ value: l.name, name: l.name, mono: true })), { value: "all", name: "Every accepted question", mono: false }];
  return (
    <div className="space-y-1">
      <nav aria-label="Questions covered" className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted">Scores on</span>
        {options.map((o) => {
          const on = o.value === (shown ?? "all");
          return (
            <Link
              key={o.value}
              href={`${path}?set=${o.value}`}
              scroll={false}
              aria-current={on ? "page" : undefined}
              className={`rounded-md border px-3 py-1.5 ${o.mono ? "font-mono text-xs leading-5" : ""} ${on ? "border-accent bg-accent/10 text-accent" : "border-line bg-surface hover:bg-background"}`}
            >
              {o.name}
            </Link>
          );
        })}
      </nav>
      {shown === null && lists.length > 0 && (
        <p className="text-xs text-muted">
          Baseliners limited to a list only answered its questions, which may be harder than the rest. Pick the list to compare them fairly with annotators.
        </p>
      )}
    </div>
  );
}

/** The breakdown's bottom row: every type together. */
export function wholeRow(cells: AnswerCell[], columns: Set<string>[]): BreakdownRow {
  const mine = columns.map((people) => cells.filter((c) => people.has(c.user_id)));
  return { id: 0, code: "", name: "All types", scores: mine.map(tally), medians: mine.map((c) => medianSeconds(answersOf(c))) };
}

/** Time against accuracy for each kind of person, from the same cells. */
export const timeFits = (cells: AnswerCell[], kinds: { kind: Kind; people: Set<string> }[]) =>
  kinds.map(({ kind, people }) => ({ kind, fit: timeFit(answersOf(cells.filter((c) => people.has(c.user_id))), kinds.length > 1 ? 8 : 10) }));

/** How to read the time charts. */
export function TimeNote() {
  return (
    <Help lead="Each dot is a group of answers that took about the same time: how long they took, and the share that were right." label="How to read these">
      <p>
        A single answer is only right or wrong, so answers are sorted by time and split into equal groups. The curve is fitted to the single
        answers (logistic regression on the logarithm of time), and r is the correlation between the two: 0 is no link, 1 or −1 a perfect one. A faint
        curve means the link isn&apos;t clear and could be chance.
      </p>
      <p>
        Time runs from the question appearing to the answer. Answers over {MAX_SECONDS / 60} minutes are left out of the charts, as the page was probably
        just left open. A downward curve doesn&apos;t mean thinking longer hurts: hard questions take longer and are missed more often.
      </p>
    </Help>
  );
}
