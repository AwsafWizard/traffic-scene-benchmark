import Link from "next/link";
import { notFound } from "next/navigation";
import { adminStatement } from "@/server/adminPages";
import { sql } from "@/server/db";
import { getSprintSql, sprintGroundingRowsSql, sprintTeamSql, type GroundingRow, type Sprint, type TeamMember } from "@/server/sprints";
import { sprintOpAction } from "../../../../actions/admin";
import { Notice, PageHeader, StatusBadge, VBadge } from "../../../../ui/components";
import SubmitButton from "../../../../ui/SubmitButton";
import { buttonSecondary, card, select, td, th } from "../../../../ui/styles";
import ActionForm from "../../../ActionForm";

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

/** Every C and I question's two checkers, for the admin to check and change after the draw. */
export default async function GroundingPage({ params, searchParams }: PageProps<"/admin/sprints/[id]/grounding">) {
  const [{ id: rawId }, query] = await Promise.all([params, searchParams]);
  const id = Number(rawId);
  if (!Number.isInteger(id)) notFound();
  const checker = one(query.checker);
  const show = one(query.show);

  // One statement: the admin check, the sprint and every read (see server/adminPages).
  const r = await adminStatement({
    sprint: getSprintSql(id),
    rows: sprintGroundingRowsSql(id),
    team: sprintTeamSql(id),
    load: sql`
      select c.checker_id, count(*)::int as total, count(*) filter (where c.blind_choice is not null)::int as answered
      from checks c join questions q on q.id = c.question_id
      where q.sprint_id = ${id} group by c.checker_id`,
  });
  const sprint = (r.rows.sprint[0] as Sprint | undefined) ?? null;
  if (!sprint) notFound();
  const rows = r.rows.rows as GroundingRow[];
  const team = r.rows.team as TeamMember[];
  const load = r.rows.load as { checker_id: string; total: number; answered: number }[];
  const stage = sprint.status === "paused" ? sprint.paused_from : sprint.status;
  const editable = stage === "writing" || stage === "verifying";
  const loadOf = new Map(load.map((l) => [l.checker_id, l]));
  const missing = rows.filter((r) => r.checkers.length < 2 && r.status === "written").length;

  const shown = rows.filter(
    (r) =>
      (!checker || r.checkers.some((c) => c.id === checker)) &&
      (show !== "missing" || r.checkers.length < 2) &&
      (show !== "open" || r.checkers.some((c) => !c.answered)),
  );
  const href = (p: Record<string, string>) => `/admin/sprints/${id}/grounding?${new URLSearchParams({ checker, show, ...p })}`;
  const hidden = <input type="hidden" name="sprint_id" value={id} />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Checkers"
        sub={<>{sprint.name} · <StatusBadge status={sprint.status} /> · {rows.length} C and I question{rows.length === 1 ? "" : "s"}</>}
        actions={<Link href={`/admin/sprints/${id}`} className={buttonSecondary}>Back to sprint</Link>}
      />

      {!editable && <Notice>Checkers can only be changed while the sprint is being written or verified.</Notice>}
      {stage === "writing" && missing > 0 && (
        <Notice tone="warn">
          {missing} question{missing === 1 ? " doesn't" : "s don't"} have two checkers yet. Assign them at random from the{" "}
          <Link href={`/admin/sprints/${id}`} className="underline">sprint page</Link>, or pick them below.
        </Notice>
      )}
      {stage === "verifying" && (
        <p className="text-sm text-muted">
          Changing a checker moves their check on that question to the new person, as long as they haven&apos;t answered it yet. Answered checks stay
          with whoever answered them.
        </p>
      )}

      <section className={`${card} overflow-x-auto`}>
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th className={th}>Team member</th>
              <th className={th}>Questions</th>
              <th className={th}>Answered</th>
            </tr>
          </thead>
          <tbody>
            {team.length === 0 && <tr><td className={`${td} text-muted`} colSpan={3}>No team picked yet. Pick it on the sprint page.</td></tr>}
            {team.map((m) => {
              const l = loadOf.get(m.id);
              return (
                <tr key={m.id} className={checker === m.id ? "bg-accent/5" : ""}>
                  <td className={td}>
                    <Link href={href({ checker: checker === m.id ? "" : m.id })} className="hover:underline">{m.display_name}</Link>
                    {m.grounder && <span className="ml-1.5 rounded border border-line px-1.5 text-xs text-muted">grounder</span>}
                  </td>
                  <td className={`${td} tabular-nums`}>{m.questions}</td>
                  <td className={`${td} tabular-nums`}>{l ? `${l.answered}/${l.total}` : <span className="text-muted">—</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted">Show:</span>
        {[
          { key: "", label: "All" },
          { key: "missing", label: "Missing a checker" },
          { key: "open", label: "Not answered yet" },
        ].map((f) => (
          <Link key={f.key} href={href({ show: f.key })} className={`rounded-md border px-2 py-0.5 ${show === f.key ? "border-accent text-accent" : "border-line"}`}>
            {f.label}
          </Link>
        ))}
        {checker && (
          <Link href={href({ checker: "" })} className="text-accent hover:underline">
            Clear filter: {team.find((m) => m.id === checker)?.display_name ?? "checker"} ×
          </Link>
        )}
        <span className="ml-auto text-xs text-muted">{shown.length} shown</span>
      </div>

      <section className={`${card} overflow-x-auto`}>
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th className={th}>Question</th>
              <th className={th}>Setter</th>
              <th className={th}>Status</th>
              <th className={th}>Checker 1</th>
              <th className={th}>Checker 2</th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && <tr><td className={`${td} text-muted`} colSpan={5}>No questions here.</td></tr>}
            {shown.map((r) => (
              <tr key={r.id}>
                <td className={`${td} whitespace-nowrap`}>
                  <Link href={`/admin/questions/${r.id}`} className="font-mono text-xs hover:underline">{r.code}</Link>{" "}
                  <VBadge v={r.verifiability} />
                </td>
                <td className={`${td} whitespace-nowrap`}>{r.author_name}</td>
                <td className={td}><StatusBadge status={r.status} /></td>
                {[1, 2].map((slot) => {
                  const current = r.checkers.find((c) => c.slot === slot);
                  if (!editable || current?.answered) {
                    return (
                      <td key={slot} className={`${td} whitespace-nowrap`}>
                        {current ? current.name : <span className="text-muted">—</span>}
                        {current?.answered && <span className="ml-1 text-xs text-emerald-700 dark:text-emerald-400">answered</span>}
                      </td>
                    );
                  }
                  const other = r.checkers.find((c) => c.slot !== slot)?.id;
                  const choices = team.filter((m) => m.id !== r.author_id && m.id !== other);
                  return (
                    <td key={slot} className={td}>
                      <ActionForm action={sprintOpAction} className="flex items-center gap-1">
                        {hidden}
                        <input type="hidden" name="op" value="set_checker" />
                        <input type="hidden" name="question_id" value={r.id} />
                        <input type="hidden" name="slot" value={slot} />
                        <select name="checker_id" defaultValue={current?.id ?? ""} required className={`${select} w-auto py-1 text-xs`} aria-label={`Checker ${slot}`}>
                          {!current && <option value="" disabled>Pick…</option>}
                          {current && !choices.some((m) => m.id === current.id) && <option value={current.id}>{current.name} (off the team)</option>}
                          {choices.map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}
                        </select>
                        <SubmitButton className="text-xs text-accent" pending="…">{current ? "Change" : "Set"}</SubmitButton>
                      </ActionForm>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
