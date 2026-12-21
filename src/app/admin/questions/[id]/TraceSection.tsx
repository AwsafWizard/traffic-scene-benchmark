"use client";

import { useActionState, useState } from "react";
import { Pencil } from "lucide-react";
import { saveTraceAction, type AdminState } from "../../../actions/admin";
import { buttonSecondary, button, icon, input } from "../../../ui/styles";

// Generated traces get no label; only the checked sheet and the admin's edits are named.
const SOURCE: Record<string, { label: string; tone: string }> = {
  sheet: { label: "Checked spreadsheet", tone: "border-emerald-500/40 text-emerald-700 dark:text-emerald-400" },
  admin: { label: "Edited by the admin", tone: "border-accent/40 text-accent" },
};

/**
 * The question's reasoning trace: one sentence on why its answer is correct. The admin can
 * edit it in place; a blank save removes it. Saving marks it as the admin's.
 */
export default function TraceSection({
  questionId,
  trace,
}: {
  questionId: string;
  trace: { text: string; source: string; by: string | null; at: string } | null;
}) {
  const [editing, setEditing] = useState(false);
  const [state, formAction, pending] = useActionState(async (prev: AdminState, form: FormData) => {
    const result = await saveTraceAction(prev, form);
    if (result?.ok) setEditing(false);
    return result;
  }, undefined);
  const source = trace ? SOURCE[trace.source] : undefined;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-medium">Reasoning trace</h2>
        {source && <span className={`rounded-full border px-2 py-0.5 text-xs ${source.tone}`}>{source.label}</span>}
        {!editing && (
          <button type="button" className={`${buttonSecondary} ml-auto !px-2.5 !py-1 text-xs`} onClick={() => setEditing(true)}>
            <Pencil className={icon} aria-hidden="true" /> {trace ? "Edit" : "Write one"}
          </button>
        )}
      </div>

      {editing ? (
        <form action={formAction} className="space-y-2">
          <input type="hidden" name="question_id" value={questionId} />
          <textarea
            name="trace"
            rows={3}
            maxLength={2000}
            defaultValue={trace?.text ?? ""}
            className={input}
            aria-label="Reasoning trace"
            placeholder="One sentence on why the answer is correct, naming what the image shows."
            autoFocus
          />
          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" className={button} disabled={pending}>
              {pending ? "Saving…" : "Save"}
            </button>
            <button type="button" className={buttonSecondary} disabled={pending} onClick={() => setEditing(false)}>
              Cancel
            </button>
            <span className="text-xs text-muted">Save it blank to remove the trace.</span>
          </div>
        </form>
      ) : trace ? (
        <p className="text-sm leading-relaxed">{trace.text}</p>
      ) : (
        <p className="text-sm text-muted">No trace for this question yet.</p>
      )}

      {trace && !editing && trace.source === "admin" && trace.by && (
        <p className="text-xs text-muted">
          Last edited by {trace.by}, {new Date(trace.at).toLocaleString()}
        </p>
      )}
      {state?.error && <p className="text-sm text-red-600 dark:text-red-400">{state.error}</p>}
      {state?.ok && !editing && <p className="text-sm text-emerald-700 dark:text-emerald-400">{state.ok}</p>}
    </div>
  );
}
