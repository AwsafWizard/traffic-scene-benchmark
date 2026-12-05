"use client";

import { useState, useSyncExternalStore } from "react";
import { setDeadlinesAction } from "../actions/admin";
import SubmitButton from "../ui/SubmitButton";
import { input, label } from "../ui/styles";
import ActionForm from "./ActionForm";

/**
 * Sets a sprint's writing and checking deadlines. The admin picks times in
 * their own time zone; the form sends them as ISO timestamps. Leaving a field
 * empty clears that deadline.
 */
export default function DeadlineForm({
  sprintId,
  writing,
  checking,
}: {
  sprintId: number;
  writing: string | null;
  checking: string | null;
}) {
  // The browser's time zone is only known on the client, so the fields mount there.
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );

  return (
    <ActionForm action={setDeadlinesAction} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
      <input type="hidden" name="sprint_id" value={sprintId} />
      {mounted ? (
        <>
          <DeadlineField name="writing_deadline" title="Writing deadline" initial={writing} />
          <DeadlineField name="checking_deadline" title="Checking deadline" initial={checking} />
        </>
      ) : (
        <>
          <div className="h-16" />
          <div className="h-16" />
        </>
      )}
      <SubmitButton pending="Saving…">Save deadlines</SubmitButton>
    </ActionForm>
  );
}

/** "2026-12-10T18:00" in the browser's time zone, for a datetime-local input. */
function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function DeadlineField({ name, title, initial }: { name: string; title: string; initial: string | null }) {
  const [local, setLocal] = useState(() => toLocalInput(initial));
  const id = `${name}_input`;
  return (
    <div>
      <label className={label} htmlFor={id}>{title}</label>
      <input id={id} type="datetime-local" value={local} onChange={(e) => setLocal(e.target.value)} className={input} />
      {/* A datetime-local value has no time zone; the browser reads it as local time. */}
      <input type="hidden" name={name} value={local ? new Date(local).toISOString() : ""} />
    </div>
  );
}
