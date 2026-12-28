"use client";

import { useState } from "react";
import { goToNextTaskAction, submitBlindAction, submitJudgmentAction } from "../../actions/annotator";
import type { CheckView } from "@/server/checks";
import { Spinner, VBadge } from "../../ui/components";
import SubmitButton from "../../ui/SubmitButton";
import { ArrowRight, Send } from "lucide-react";
import { button, card, icon, input, label } from "../../ui/styles";

type View = CheckView;

function describe(task: View, choice: string, note: string | null): string {
  if (choice === "typed") return note ?? "";
  if (choice === "none") return `None of these — "${note}"`;
  if (choice === "cant_tell") return `Can't tell from the image — "${note}"`;
  return task.options.find((o) => o.id === choice)?.text ?? "?";
}

function Answer({ who, text, highlight }: { who: string; text: string; highlight?: boolean }) {
  return (
    <div className={`rounded-lg border px-3 py-2 ${highlight ? "border-accent bg-accent/5" : "border-line"}`}>
      <div className="text-xs text-muted">{who}</div>
      <div className="text-sm font-medium">{text}</div>
    </div>
  );
}

/** What a checker can say once they see the setter's answer. */
function judgmentChoices(role: View["role"], open: boolean, mine: string): { id: string; text: string }[] {
  if (role === "v" && open) {
    return [
      // A "can't tell" answer can't mean the same as the setter's.
      ...(mine === "typed" ? [{ id: "same", text: "Our answers mean the same" }] : []),
      { id: "setter_mistake", text: "The setter made a mistake" },
      { id: "misread", text: "I was wrong — the setter is right" },
    ];
  }
  switch (role) {
    case "v":
      return [
        { id: "setter_mistake", text: "The setter made a mistake" },
        { id: "misread", text: "I misread it — the setter is right" },
      ];
    case "c":
      return [
        { id: "agree", text: "The setter's answer is right" },
        { id: "disagree", text: "I disagree" },
      ];
    case "second":
      return [
        { id: "agree", text: "I agree with the setter's answer" },
        { id: "disagree", text: "I disagree" },
      ];
    default:
      return [
        { id: "all_agree", text: "Yes, all three agree" },
        { id: "not_all_agree", text: "No, they don't all agree" },
      ];
  }
}

function judgmentPrompt(role: View["role"], open: boolean): string {
  if (role === "v") {
    return open
      ? "Compare the two answers. Do they mean the same thing? If not, who is right?"
      : "Your answer differs from the setter's. Look again: who is right?";
  }
  if (role === "c") return "Does the setter's answer mean the same as yours, or is it otherwise right?";
  if (role === "second") return "Is the setter's answer reasonable? It doesn't have to be the option you picked.";
  return "Do all three answers agree? Judge whether they're reasonable, not just whether the options match.";
}

export default function CheckTask({ task: initial, done, todo }: { task: View; done: number; todo: number }) {
  // Each save answers with the task as it now stands, so the next step shows without reloading the page.
  const [task, setTask] = useState(initial);
  const finishedHere = task.step === "done" && initial.step !== "done";
  const [choice, setChoice] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [judgment, setJudgment] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [oddOne, setOddOne] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Saves one step. The action re-renders this page in its response, so the next step arrives with it. */
  async function run(action: () => Promise<{ ok: boolean; error?: string; task?: View }>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await action();
      if (!result.ok) return setError(result.error ?? "Couldn't save.");
      if (result.task) setTask(result.task);
      setChoice(null);
      setNote("");
      setJudgment(null);
      setReason("");
      setOddOne(null);
    } catch {
      // Network drop or server crash: the answer typed so far stays on screen to resend.
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  const saving = (
    <>
      <Spinner /> <span className="ml-2">Saving…</span>
    </>
  );

  const question = (
    <>
      <div className="flex items-center justify-between gap-3 text-xs text-muted">
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-foreground">{task.code}</span> <VBadge v={task.verifiability} long /> {task.subtype}
        </span>
        <span className="shrink-0 tabular-nums">
          {done + (finishedHere ? 1 : 0)} done · {todo - (finishedHere ? 1 : 0)} to go
        </span>
      </div>
      <div className={`${card} p-5`}>
        <p className="text-base leading-relaxed">{task.prompt}</p>
      </div>
    </>
  );
  const errorBox = error && (
    <p className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-600 dark:text-red-400">{error}</p>
  );

  if (task.step === "blind" && task.question_type === "description") {
    const cantTell = choice === "cant_tell";
    return (
      <div className="space-y-4">
        {question}
        <p className="text-sm text-muted">
          Answer in your own words, from the image alone. You&apos;ll see the setter&apos;s answer only after you commit yours.
        </p>
        <div>
          <label className={label} htmlFor="note">{cantTell ? "Why can't it be told?" : "Your answer"}</label>
          <textarea id="note" rows={3} autoFocus className={input} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <label
          className={`flex cursor-pointer items-center gap-2 rounded-lg border border-dashed p-2.5 text-sm transition ${
            cantTell ? "border-amber-500 bg-amber-500/10" : "border-line hover:bg-background"
          }`}
        >
          <input type="checkbox" checked={cantTell} onChange={(e) => setChoice(e.target.checked ? "cant_tell" : null)} />
          Can&apos;t tell from the image
        </label>
        {errorBox}
        <button
          type="button"
          className={button}
          disabled={busy || !note.trim()}
          onClick={() => run(() => submitBlindAction(task.check_id, cantTell ? "cant_tell" : "typed", note))}
        >
          {busy ? saving : <><Send className={icon} aria-hidden="true" /> Submit answer</>}
        </button>
      </div>
    );
  }

  if (task.step === "blind") {
    const special = choice === "none" || choice === "cant_tell";
    // "None of these" makes no sense when the options are True and False.
    const extras = [
      ...(task.question_type === "true_false" ? [] : [{ id: "none", text: "None of these is correct" }]),
      { id: "cant_tell", text: "Can't tell from the image" },
    ];
    return (
      <div className="space-y-4">
        {question}
        <p className="text-sm text-muted">Answer from the image alone. You&apos;ll see other answers only after you commit yours.</p>
        <div className="space-y-2">
          {task.options.map((o) => (
            <label
              key={o.id}
              className={`flex cursor-pointer items-center gap-3 rounded-lg border p-3 text-sm transition ${
                choice === o.id ? "border-accent bg-accent/5" : "border-line bg-surface hover:bg-background"
              }`}
            >
              <input type="radio" name="choice" checked={choice === o.id} onChange={() => setChoice(o.id)} className="accent-[var(--accent)]" />
              {o.text}
            </label>
          ))}
          <div className="grid gap-2 pt-1 sm:grid-cols-2">
            {extras.map((o) => (
              <label
                key={o.id}
                className={`flex cursor-pointer items-center gap-2 rounded-lg border border-dashed p-2.5 text-sm transition ${
                  choice === o.id ? "border-amber-500 bg-amber-500/10" : "border-line hover:bg-background"
                }`}
              >
                <input type="radio" name="choice" checked={choice === o.id} onChange={() => setChoice(o.id)} />
                {o.text}
              </label>
            ))}
          </div>
          {special && (
            <div>
              <label className={label} htmlFor="note">
                {choice === "none" ? "What is the correct answer?" : "Why can't it be told?"}
              </label>
              <textarea id="note" rows={2} className={input} value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          )}
        </div>
        {errorBox}
        <button
          type="button"
          className={button}
          disabled={busy || !choice || (special && !note.trim())}
          onClick={() => run(() => submitBlindAction(task.check_id, choice!, note))}
        >
          {busy ? saving : <><Send className={icon} aria-hidden="true" /> Submit answer</>}
        </button>
      </div>
    );
  }

  if (task.step === "judgment") {
    const mine = describe(task, task.mine.choice, task.mine.note);
    const setter = describe(task, task.setter, null);
    const needsReason = judgment === "setter_mistake" || judgment === "disagree" || judgment === "not_all_agree";
    const open = task.question_type === "description";
    const choices = judgmentChoices(task.role, open, task.mine.choice);
    const prompt = judgmentPrompt(task.role, open);

    return (
      <div className="space-y-4">
        {question}
        <div className="space-y-2">
          <Answer who="Your answer" text={mine} highlight />
          <Answer who="The setter's answer" text={setter} />
          {task.second && <Answer who="The other checker's answer" text={describe(task, task.second.choice, task.second.note)} />}
        </div>
        <p className="text-sm font-medium">{prompt}</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {choices.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setJudgment(c.id)}
              className={`rounded-lg border p-3 text-left text-sm transition ${
                judgment === c.id ? "border-accent bg-accent/5" : "border-line bg-surface hover:bg-background"
              }`}
            >
              {c.text}
            </button>
          ))}
        </div>
        {judgment === "not_all_agree" && (
          <div>
            <span className={label}>Which answer is the odd one out?</span>
            <div className="flex flex-wrap gap-2">
              {[
                { id: "setter", text: "The setter's" },
                { id: "second", text: "The other checker's" },
                { id: "mine", text: "Mine" },
              ].map((o) => (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => setOddOne(o.id)}
                  aria-pressed={oddOne === o.id}
                  // Own classes rather than buttonSecondary: its border-line/bg-surface would outrank the selected colours.
                  className={`rounded-lg border px-3 py-1.5 text-sm transition ${
                    oddOne === o.id ? "border-accent bg-accent/5 font-medium" : "border-line bg-surface hover:bg-background"
                  }`}
                >
                  {o.text}
                </button>
              ))}
            </div>
          </div>
        )}
        {needsReason && (
          <div>
            <label className={label} htmlFor="reason">
              Why?
            </label>
            <textarea id="reason" rows={2} className={input} value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
        )}
        {errorBox}
        <button
          type="button"
          className={button}
          disabled={busy || !judgment || (needsReason && !reason.trim()) || (judgment === "not_all_agree" && !oddOne)}
          onClick={() => run(() => submitJudgmentAction(task.check_id, judgment!, reason, oddOne))}
        >
          {busy ? saving : <><Send className={icon} aria-hidden="true" /> Submit</>}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {question}
      <p className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-400">
        {task.summary}
      </p>
      <form action={goToNextTaskAction.bind(null, task.check_id)}>
        {/* Focused as soon as the step is done, so Enter moves straight on. */}
        <SubmitButton pending="Opening the next question…" autoFocus>
          Next question <ArrowRight className={icon} aria-hidden="true" />
        </SubmitButton>
      </form>
    </div>
  );
}
