import { BASELINE_GROUPS, type BaselineCategory, type BaselineList, type GroupTypeRow } from "@/server/baseline";
import { pct } from "../../ui/components";
import { card, hint, input, label, td, th } from "../../ui/styles";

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

/** Accuracy per question type, one column per group plus everyone. */
export function TypeTable({ rows, groups = BASELINE_GROUPS.map((g) => g.id) }: { rows: GroupTypeRow[]; groups?: string[] }) {
  const types = [...new Map(rows.map((r) => [r.category_id, r])).values()];
  const cell = (grp: string | null, categoryId: number | null) => {
    const hits = rows.filter((r) => (grp === null || r.grp === grp) && (categoryId === null || r.category_id === categoryId));
    return <Score right={hits.reduce((a, r) => a + r.correct, 0)} of={hits.reduce((a, r) => a + r.answered, 0)} />;
  };
  const showAll = groups.length > 1;
  return (
    <div className={`${card} overflow-x-auto`}>
      <table className="w-full text-sm">
        <thead>
          <tr>
            <th className={th}>Type</th>
            {groups.map((g) => (
              <th key={g} className={`${th} text-right`}>{BASELINE_GROUPS.find((x) => x.id === g)?.label ?? g}</th>
            ))}
            {showAll && <th className={`${th} text-right`}>Everyone</th>}
          </tr>
        </thead>
        <tbody>
          {types.length === 0 && (
            <tr>
              <td className={`${td} text-muted`} colSpan={groups.length + 2}>No answers yet.</td>
            </tr>
          )}
          {types.map((t) => (
            <tr key={t.category_id}>
              <td className={td}>
                <span className="mr-2 font-mono text-xs text-muted">{t.code}</span>
                {t.name}
              </td>
              {groups.map((g) => (
                <td key={g} className={`${td} text-right tabular-nums`}>{cell(g, t.category_id)}</td>
              ))}
              {showAll && <td className={`${td} text-right tabular-nums`}>{cell(null, t.category_id)}</td>}
            </tr>
          ))}
          {types.length > 1 && (
            <tr className="font-medium">
              <td className={td}>All types</td>
              {groups.map((g) => (
                <td key={g} className={`${td} text-right tabular-nums`}>{cell(g, null)}</td>
              ))}
              {showAll && <td className={`${td} text-right tabular-nums`}>{cell(null, null)}</td>}
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
