"use client";

import { useActionState, useRef, useState } from "react";
import { reviewAction, type AdminState } from "../../../actions/admin";
import { buttonSecondary, input, label } from "../../../ui/styles";

const LETTERS = "ABCDE";

const STATUS_NOTE: Record<string, string> = {
  written: "Not sent for checking yet.",
  checking: "Still being checked. You can decide now without waiting for the checkers.",
  flagged: "Flagged by the checks.",
  returned: "Sent back to the setter. You can still decide it yourself.",
  accepted: "Accepted. You can still fix it or reject it.",
  dropped: "Rejected and out of the benchmark. The setter sees your feedback and can fix it and send it back for review.",
};

const accept =
  "inline-flex items-center justify-center rounded-md bg-emerald-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-emerald-700 disabled:opacity-50";
const reject =
  "inline-flex items-center justify-center rounded-md bg-red-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-red-700 disabled:opacity-50";
const toggle = (on: boolean) =>
  `rounded-md border px-2.5 py-1 text-xs transition ${on ? "border-accent bg-accent/10 text-accent" : "border-line hover:bg-background"}`;

type Action = "accept" | "fix" | "drop" | "send_back" | "restore";

/**
 * The admin's decision on a question: accept or reject, with optional feedback
 * for the setter and optional edits to the question. Edits are saved with Accept.
 */
export default function ReviewPanel({
  questionId,
  status,
  prompt,
  options,
  correctOption,
}: {
  questionId: string;
  status: string;
  prompt: string;
  options: { id: string; text: string }[];
  correctOption: string;
}) {
  const [fixing, setFixing] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [needFeedback, setNeedFeedback] = useState<string | null>(null);
  const [clicked, setClicked] = useState<Action | null>(null);
  const [state, formAction, pending] = useActionState(
    async (prev: AdminState, form: FormData) => {
      const result = await reviewAction(prev, form);
      if (result?.ok) {
        setFixing(false);
        setFeedbackOpen(false);
        setNeedFeedback(null);
      }
      return result;
    },
    undefined,
  );
  const feedback = useRef<HTMLTextAreaElement>(null);

  const dropped = status === "dropped";
  const canAccept = ["flagged", "returned", "checking"].includes(status);
  const acceptValue: Action = fixing ? "fix" : "accept";
  const acceptLabel = !fixing ? "Accept" : status === "accepted" ? "Save fix" : "Save fix and accept";

  // Reject and Send back need a reason the setter can act on.
  const requireFeedback = (event: React.MouseEvent, why: string) => {
    if (feedback.current?.value.trim()) return;
    event.preventDefault();
    setFeedbackOpen(true);
    setNeedFeedback(why);
    requestAnimationFrame(() => feedback.current?.focus());
  };

  const busy = (action: Action, label: string) => (pending && clicked === action ? "Saving…" : label);

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="question_id" value={questionId} />
      <p className="text-sm text-muted">{STATUS_NOTE[status] ?? ""}</p>

      {dropped ? (
        <button type="submit" name="action" value="restore" disabled={pending} className={buttonSecondary} onClick={() => setClicked("restore")}>
          {busy("restore", "Restore")}
        </button>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {(canAccept || fixing) && (
              <button
                type="submit"
                name="action"
                value={acceptValue}
                disabled={pending}
                className={accept}
                onClick={() => setClicked(acceptValue)}
              >
                {busy(acceptValue, acceptLabel)}
              </button>
            )}
            <button
              type="submit"
              name="action"
              value="drop"
              disabled={pending}
              className={reject}
              onClick={(e) => {
                setClicked("drop");
                requireFeedback(e, "Say why you're rejecting it. The setter sees this and can fix it and resubmit.");
              }}
            >
              {busy("drop", "Reject")}
            </button>
            {status === "flagged" && (
              <button
                type="submit"
                name="action"
                value="send_back"
                disabled={pending}
                className={buttonSecondary}
                onClick={(e) => {
                  setClicked("send_back");
                  requireFeedback(e, "Tell the setter what to change.");
                }}
              >
                {busy("send_back", "Send back to setter")}
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={toggle(feedbackOpen)} aria-pressed={feedbackOpen} onClick={() => setFeedbackOpen((v) => !v)}>
              {feedbackOpen ? "− Feedback" : "+ Feedback"}
            </button>
            <button type="button" className={toggle(fixing)} aria-pressed={fixing} onClick={() => setFixing((v) => !v)}>
              {fixing ? "− Fix question" : "+ Fix question"}
            </button>
          </div>

          {feedbackOpen && (
            <div>
              <label htmlFor="review-feedback" className={label}>Feedback for the setter</label>
              <textarea
                id="review-feedback"
                ref={feedback}
                name="note"
                rows={2}
                className={input}
                placeholder="Optional when accepting. Needed to reject or send back."
                onChange={() => setNeedFeedback(null)}
              />
              {needFeedback && <p className="mt-1 text-sm text-red-600 dark:text-red-400">{needFeedback}</p>}
            </div>
          )}

          {fixing && (
            <fieldset className="space-y-2 rounded-lg border border-line p-3">
              <legend className="px-1 text-sm font-medium">Fix the question</legend>
              <label htmlFor="review-prompt" className="block text-xs text-muted">Question</label>
              <textarea id="review-prompt" name="prompt" rows={2} defaultValue={prompt} className={input} />
              <span className="block text-xs text-muted">Options — mark the correct one</span>
              {options.map((o, i) => (
                <div key={o.id} className="flex items-center gap-2">
                  <input type="radio" name="correct" value={i} defaultChecked={o.id === correctOption} aria-label={`Option ${LETTERS[i]} is correct`} />
                  <span className="w-3 text-sm text-muted">{LETTERS[i]}</span>
                  <input name="option" defaultValue={o.text} className={input} aria-label={`Option ${LETTERS[i]}`} />
                </div>
              ))}
              <p className="text-xs text-muted">Saved when you press {acceptLabel}.</p>
            </fieldset>
          )}
        </>
      )}

      {state?.error && <p className="text-sm text-red-600 dark:text-red-400">{state.error}</p>}
      {state?.ok && <p className="text-sm text-emerald-700 dark:text-emerald-400">{state.ok}</p>}
    </form>
  );
}
