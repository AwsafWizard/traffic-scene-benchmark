"use client";

import { Star } from "lucide-react";
import { useEffect, useRef, useState, useTransition } from "react";
import { starQuestionAction } from "../../actions/admin";
import { input } from "../../ui/styles";

/**
 * The admin's private star on a question, with a note. Clicking an empty star
 * stars it and opens the note; clicking a filled one opens the note with the
 * option to unstar. The note saves when the popover closes. Annotators never see either.
 */
export default function StarButton({
  questionId,
  starred: initialStarred,
  note: initialNote,
  className = "relative",
}: {
  questionId: string;
  starred: boolean;
  note: string | null;
  /** Positioning for the wrapper; it must be relative or absolute (default relative). */
  className?: string;
}) {
  const [starred, setStarred] = useState(initialStarred);
  const [saved, setSaved] = useState(initialNote ?? "");
  const [draft, setDraft] = useState(initialNote ?? "");
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const box = useRef<HTMLDivElement>(null);

  const save = (nextStarred: boolean, nextNote: string) => {
    const prevStarred = starred;
    const prevNote = saved;
    setStarred(nextStarred);
    setSaved(nextNote);
    setError(null);
    startTransition(async () => {
      const result = await starQuestionAction(questionId, nextStarred, nextNote);
      if (result?.error) {
        setStarred(prevStarred);
        setSaved(prevNote);
        setError(result.error);
        setOpen(true);
      }
    });
  };

  const close = () => {
    setOpen(false);
    if (draft.trim() !== saved.trim()) save(starred, draft);
  };

  // Close (and save) on a click outside or Escape.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  });

  const title = starred ? (saved ? `Starred — ${saved}` : "Starred") : saved ? `Note: ${saved}` : "Star this question";

  return (
    <div ref={box} className={className}>
      <button
        type="button"
        title={title}
        aria-label={starred ? "Starred: open note" : "Star this question"}
        aria-expanded={open}
        onClick={() => {
          if (open) return close();
          if (!starred) save(true, saved);
          setDraft(saved);
          setOpen(true);
        }}
        className="relative grid size-7 place-items-center rounded-md transition hover:bg-background"
      >
        <Star
          className={`h-4 w-4 ${starred ? "fill-amber-400 text-amber-500" : "text-muted"}`}
          aria-hidden="true"
        />
        {saved && <span className="absolute right-0.5 top-0.5 size-1.5 rounded-full bg-accent" aria-hidden="true" />}
      </button>
      {open && (
        <div className="absolute right-0 top-8 z-30 w-72 space-y-2 rounded-lg border border-line bg-surface p-3 text-left shadow-lg">
          <div className="flex items-center justify-between text-xs text-muted">
            <span>Private note · only admins see it</span>
            {pending && <span>Saving…</span>}
          </div>
          <textarea
            autoFocus
            rows={4}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) close();
            }}
            placeholder="Why it's starred, what to come back to…"
            className={`${input} resize-y`}
            maxLength={2000}
            aria-label="Note"
          />
          {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                save(!starred, draft);
                if (starred) setOpen(false);
              }}
              className="text-xs text-muted hover:text-foreground hover:underline"
            >
              {starred ? "Remove star" : "Star it"}
            </button>
            <button
              type="button"
              onClick={close}
              className="rounded-md bg-accent px-3 py-1 text-xs font-medium text-white transition hover:opacity-90"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
