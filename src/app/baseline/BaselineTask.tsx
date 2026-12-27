"use client";

import { useState } from "react";
import { Send } from "lucide-react";
import { submitBaselineAnswerAction } from "../actions/baseline";
import { Spinner } from "../ui/components";
import { button, card, icon } from "../ui/styles";

/** One question: pick an option and submit. No feedback, and an answer can't be changed. */
export default function BaselineTask({
  questionId,
  category,
  subtype,
  prompt,
  options,
}: {
  questionId: string;
  category: string;
  subtype: string;
  prompt: string;
  options: { id: string; text: string }[];
}) {
  const [choice, setChoice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (busy || !choice) return;
    setBusy(true);
    setError(null);
    try {
      // On success the page re-renders with the next question, which replaces this one.
      const result = await submitBaselineAnswerAction(questionId, choice);
      if (!result.ok) setError(result.error ?? "Couldn't save.");
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="text-xs text-muted">
        <p>{category}</p>
        <p className="mt-0.5 text-sm font-medium text-foreground">{subtype}</p>
      </div>
      <div className={`${card} p-5`}>
        <p className="text-base leading-relaxed">{prompt}</p>
      </div>
      <div className="space-y-2" role="radiogroup" aria-label="Options">
        {options.map((o, i) => (
          <label
            key={o.id}
            className={`flex cursor-pointer items-center gap-3 rounded-lg border p-3 text-sm transition ${
              choice === o.id ? "border-accent bg-accent/5" : "border-line bg-surface hover:bg-background"
            }`}
          >
            <input
              type="radio"
              name="choice"
              checked={choice === o.id}
              onChange={() => setChoice(o.id)}
              className="accent-[var(--accent)]"
            />
            <span className="w-4 shrink-0 font-mono text-xs text-muted">{String.fromCharCode(65 + i)}</span>
            {o.text}
          </label>
        ))}
      </div>
      {error && (
        <p className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-600 dark:text-red-400">{error}</p>
      )}
      <button type="button" className={button} disabled={busy || !choice} onClick={submit}>
        {busy ? (
          <>
            <Spinner /> <span className="ml-2">Saving…</span>
          </>
        ) : (
          <>
            <Send className={icon} aria-hidden="true" /> Submit and next
          </>
        )}
      </button>
      <p className="text-xs text-muted">Once you submit, you can&apos;t change your answer.</p>
    </div>
  );
}
