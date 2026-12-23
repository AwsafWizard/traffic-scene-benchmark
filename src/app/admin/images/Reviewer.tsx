"use client";

import { useEffect, useRef, useState } from "react";
import type { ImageForReview, QueueRow } from "@/server/imageReviews";
import type { ImageReview } from "@/server/imageReviewRules";
import { Notice, Progress, Skeleton } from "../../ui/components";
import { card, select } from "../../ui/styles";
import Editor from "./Editor";

type Show = "todo" | "reviewed" | "flagged" | "dropped" | "all";
type Which = "all" | "benchmark" | "rest";

const SHOW: Record<Show, { label: string; test: (q: QueueRow) => boolean }> = {
  todo: { label: "To review", test: (q) => !q.done },
  reviewed: { label: "Reviewed", test: (q) => q.done },
  flagged: { label: "Flagged", test: (q) => q.flagged },
  dropped: { label: "Dropped", test: (q) => q.dropped },
  all: { label: "All", test: () => true },
};
const WHICH: Record<Which, { label: string; test: (q: QueueRow) => boolean }> = {
  all: { label: "Every image", test: () => true },
  benchmark: { label: "With an accepted question", test: (q) => q.accepted },
  rest: { label: "Without one", test: (q) => !q.accepted },
};

const url = (id: string) => `/api/admin/image-reviews/${id}`;

/** The queue: which images are listed, which one is open, and loading and saving each. */
export default function Reviewer({ queue }: { queue: QueueRow[] }) {
  // Changes since the page loaded, on top of what the server sent.
  const [changed, setChanged] = useState<Record<string, Partial<QueueRow>>>({});
  const rows = queue.map((q) => ({ ...q, ...changed[q.id] }));
  const [show, setShow] = useState<Show>("todo");
  const [which, setWhich] = useState<Which>("all");
  // Fixed while you go through it, so an image you've just finished is still there to go back to.
  const [list, setList] = useState(() => queue.filter(SHOW.todo.test).map((q) => q.id));
  const [at, setAt] = useState(0);
  const [images, setImages] = useState<Record<string, ImageForReview | "failed">>({});
  const [message, setMessage] = useState("");
  const loading = useRef(new Set<string>());

  const id = list[at] as string | undefined;
  const next = list[at + 1] as string | undefined;
  const image = id ? images[id] : undefined;

  async function load(target: string) {
    if (loading.current.has(target)) return;
    loading.current.add(target);
    let loaded: ImageForReview | "failed" = "failed";
    try {
      const response = await fetch(url(target));
      if (response.ok) loaded = await response.json();
    } catch {
      // Shown as failed, with a button to try again.
    }
    loading.current.delete(target);
    // The browser fetches the picture now, so the next image opens at once.
    if (loaded !== "failed") new Image().src = loaded.src;
    setImages((all) => ({ ...all, [target]: loaded }));
  }

  const haveId = Boolean(image);
  const haveNext = Boolean(next && images[next]);
  useEffect(() => {
    if (id && !haveId) void load(id);
    if (next && !haveNext) void load(next);
  }, [id, next, haveId, haveNext]);

  function pick(newShow: Show, newWhich: Which) {
    setShow(newShow);
    setWhich(newWhich);
    setList(rows.filter((q) => SHOW[newShow].test(q) && WHICH[newWhich].test(q)).map((q) => q.id));
    setAt(0);
    setMessage("");
  }

  /** Saves the open image, then moves by `step`. Returns false, staying put, when the save fails. */
  async function save(review: ImageReview, step: number): Promise<boolean> {
    const open = images[id!] as ImageForReview;
    const same = open.review ? JSON.stringify(open.review) === JSON.stringify(review) : !review.done && untouched(review);
    setMessage("");
    let saved = review;
    if (!same) {
      try {
        const response = await fetch(url(open.id), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(review) });
        if (!response.ok) throw new Error();
        saved = await response.json();
      } catch {
        setMessage("Not saved. Check your connection and that you're still signed in, then try again.");
        return false;
      }
      setImages((all) => ({ ...all, [open.id]: { ...open, review: saved } }));
    }
    const status = { done: saved.done, flagged: saved.flags.length > 0, dropped: saved.verdict === "drop" };
    if (!same) setChanged((all) => ({ ...all, [open.id]: status }));

    if (at + step < list.length) {
      setAt(Math.max(0, at + step));
    } else {
      // The end of the list: anything still waiting in this view (images stepped past) comes round again.
      const left = rows.filter((q) => {
        const now = q.id === open.id ? { ...q, ...status } : q;
        return SHOW[show].test(now) && WHICH[which].test(now);
      });
      if (show === "todo") {
        setList(left.map((q) => q.id));
        setAt(0);
      } else {
        setMessage("Saved. That was the last one here.");
      }
    }
    return true;
  }

  const done = rows.filter((q) => q.done).length;
  const benchmark = rows.filter((q) => q.accepted);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <div className="min-w-56 flex-1 space-y-1.5">
          <p className="text-sm tabular-nums">
            <b>{done.toLocaleString()}</b> of {rows.length.toLocaleString()} reviewed
            <span className="text-muted"> · {benchmark.filter((q) => q.done).length.toLocaleString()} of the {benchmark.length.toLocaleString()} with an accepted question</span>
          </p>
          <Progress value={done} max={rows.length} />
        </div>
        <div className="flex gap-2">
          <select aria-label="Show" value={show} onChange={(e) => pick(e.target.value as Show, which)} className={`${select} !w-auto`}>
            {Object.entries(SHOW).map(([key, s]) => <option key={key} value={key}>{s.label}</option>)}
          </select>
          <select aria-label="Which images" value={which} onChange={(e) => pick(show, e.target.value as Which)} className={`${select} !w-auto`}>
            {Object.entries(WHICH).map(([key, s]) => <option key={key} value={key}>{s.label}</option>)}
          </select>
        </div>
      </div>
      {/* Wider than the site's column: small plates need the room. */}
      <div className="xl:mx-[calc(50%-50vw+1.5rem)]">
        {!id ? (
          <Notice tone="good">{show === "todo" ? "Nothing left to review here." : "No images in this view."}</Notice>
        ) : !image ? (
          <Skeleton className="h-[70vh]" />
        ) : image === "failed" ? (
          <div className={`${card} p-5 text-sm`}>
            This image didn&apos;t load.{" "}
            <button type="button" className="text-accent hover:underline" onClick={() => void load(id)}>Try again</button>
          </div>
        ) : (
          <Editor
            // A fresh editor per image, and per link: a link lasts an hour or two, then the image is loaded again.
            key={`${id} ${image.src}`}
            image={image}
            position={`${(at + 1).toLocaleString()} of ${list.length.toLocaleString()} in this view`}
            first={at === 0}
            message={message}
            onSave={save}
            onStale={() => void load(id)}
          />
        )}
      </div>
    </div>
  );
}

/** A review nobody has changed, so there's nothing to save when it's stepped past. */
function untouched(r: ImageReview): boolean {
  return r.off.length + r.on.length + r.added.length + r.flags.length === 0 && r.verdict === "keep" && r.note === "";
}
