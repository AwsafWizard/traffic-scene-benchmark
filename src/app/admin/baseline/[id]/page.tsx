import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { adminStatement } from "@/server/adminPages";
import {
  baselineCategoriesSql,
  baselineListsSql,
  baselinerTableSql,
  groupByTypeSql,
  groupLabel,
  type BaselineCategory,
  type BaselineList,
  type BaselinerRow,
  type GroupTypeRow,
} from "@/server/baseline";
import { resetBaselinerPasswordAction, setBaselinerActiveAction, updateBaselinerAction } from "../../../actions/admin";
import { PageHeader, pct, Progress, Stat } from "../../../ui/components";
import SubmitButton from "../../../ui/SubmitButton";
import { buttonDanger, buttonSecondary, card, icon, input, label } from "../../../ui/styles";
import ActionForm from "../../ActionForm";
import { BaselinerFields, TypeTable } from "../parts";

export default async function BaselinerPage({ params }: PageProps<"/admin/baseline/[id]">) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  // One statement: the admin check and every read (see server/adminPages).
  const r = await adminStatement({ person: baselinerTableSql(id), categories: baselineCategoriesSql(), lists: baselineListsSql(), byType: groupByTypeSql(id) });
  const person = r.rows.person[0] as BaselinerRow | undefined;
  if (!person) notFound();
  const categories = r.rows.categories as BaselineCategory[];
  const lists = r.rows.lists as BaselineList[];
  const byType = r.rows.byType as GroupTypeRow[];

  return (
    <div className="space-y-6">
      <Link href="/admin/baseline" className="inline-flex items-center gap-1 text-sm text-muted hover:text-foreground">
        <ArrowLeft className={icon} aria-hidden="true" /> Human baseline
      </Link>
      <PageHeader
        title={person.display_name}
        sub={<>@{person.username} · {groupLabel(person.grp)} · {person.list ?? "every question"} · {person.active ? "active" : "revoked"} · last sign-in {person.last_login_at ? person.last_login_at.toLocaleString() : "never"}</>}
      />

      <section className="grid gap-3 sm:grid-cols-3">
        <Stat label="Answered" value={`${person.answered}/${person.pool}`} sub={<Progress value={person.answered} max={person.pool} />} />
        <Stat label="Correct" value={pct(person.correct, person.answered)} sub={`${person.correct} of ${person.answered}`} />
        <Stat label="Median time" value={person.median_seconds === null ? "—" : `${Math.round(person.median_seconds)}s`} sub="per question" />
      </section>

      <section className="space-y-3">
        <h2 className="font-medium">By question type</h2>
        <TypeTable rows={byType} groups={[person.grp]} />
      </section>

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
    </div>
  );
}
