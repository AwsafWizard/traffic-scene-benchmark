import Link from "next/link";
import { adminStatement } from "@/server/adminPages";
import { listSprintsSql, type SprintListRow } from "@/server/sprints";
import { createSprintAction } from "../../actions/admin";
import { PageHeader, StatusBadge } from "../../ui/components";
import SubmitButton from "../../ui/SubmitButton";
import { card, input, label, td, th } from "../../ui/styles";
import ActionForm from "../ActionForm";
import KindFields from "./KindFields";

export default async function SprintsPage() {
  // One statement: the admin check and every read (see server/adminPages).
  const { rows } = await adminStatement({ sprints: listSprintsSql() });
  const sprints = rows.sprints as SprintListRow[];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Sprints"
        sub="A sprint runs set up → writing → verifying → closed. Only one sprint is written at a time; any number can be verified together."
      />

      <ActionForm action={createSprintAction} className={`${card} grid gap-3 p-5 sm:grid-cols-[1fr_12rem_10rem_auto] sm:items-end`}>
        <div>
          <label className={label} htmlFor="name">New sprint</label>
          <input id="name" name="name" required className={input} placeholder="Sprint 1 — pilot" />
        </div>
        <KindFields />
        <SubmitButton pending="Creating…">Create</SubmitButton>
      </ActionForm>

      <div className={`${card} overflow-x-auto`}>
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th className={th}>Sprint</th>
              <th className={th}>Stage</th>
              <th className={`${th} text-right`}>Topics</th>
              <th className={`${th} text-right`}>Questions</th>
              <th className={th}>Created</th>
            </tr>
          </thead>
          <tbody>
            {sprints.length === 0 && <tr><td className={`${td} text-muted`} colSpan={5}>No sprints yet.</td></tr>}
            {sprints.map((s) => (
              <tr key={s.id}>
                <td className={td}>
                  <Link href={`/admin/sprints/${s.id}`} className="font-medium hover:underline">{s.name}</Link>
                  {s.kind === "expert" && <span className="ml-2 rounded-full bg-violet-500/10 px-2 py-0.5 text-xs font-medium text-violet-700 dark:text-violet-300">Expert</span>}
                </td>
                <td className={td}><StatusBadge status={s.status} /></td>
                <td className={`${td} text-right`}>{s.assignments}</td>
                <td className={`${td} text-right`}>{s.questions}</td>
                <td className={`${td} text-muted`}>{s.created_at.toLocaleDateString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
