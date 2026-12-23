"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { DatasetOption } from "@/server/datasets";
import type { ImageForReview, QueueRow, ReviewStatus } from "@/server/imageReviews";
import { EMPTY_REVIEW, type ImageReview } from "@/server/imageReviewRules";
import { Notice, Progress, Skeleton } from "../../ui/components";
import { buttonSecondary, card, input, select } from "../../ui/styles";
import Editor, { undoLast } from "./Editor";
import Strip from "./Strip";
import { EVERY, inRange, inSet, inView, NONE, placeOf, SHOW, toNumber, widenFor, writeView, type Show, type View } from "./view";

const url = (id: string) => `/api/admin/image-reviews/${id}`;
/** How often to fetch what the others have finished. */
const REFRESH_MS = 5 * 60_000;

/** Changes to an image not saved yet, and when the review they started from was saved. */
type Draft = { review: ImageReview; seen: string | null };

/** The queue: which images are listed, which one is open, and loading and saving each. */
export default function Reviewer({ queue, datasets, start }: { queue: QueueRow[]; datasets: DatasetOption[]; start: { view: View; at: number | null } }) {
  // Changes since the page loaded, on top of what the server sent.
  const [changed, setChanged] = useState<Record<string, ReviewStatus>>({});
  const rows = queue.map((q) => ({ ...q, ...changed[q.id] }));
  const [view, setView] = useState<View>(() => {
    const known = [EVERY, NONE, ...datasets.map((d) => d.key)].includes(start.view.set);
    return known ? start.view : { ...start.view, set: EVERY };
  });
  // Fixed while you go through it, so an image you've just finished is still there to go back to.
  const [list, setList] = useState(() => queue.filter((q) => inView(q, view)).map((q) => q.id));
  const [at, setAt] = useState(() => placeOf(queue.filter((q) => inView(q, view)), start.at));
  const [images, setImages] = useState<Record<string, ImageForReview | "failed">>({});
  const [drafts, setDrafts] = useState<Record<string, Draft | undefined>>({});
  const [typed, setTyped] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [lost, setLost] = useState("");
  const loading = useRef(new Set<string>());
  const saves = useRef(0);

  const byId = new Map(rows.map((q) => [q.id, q]));
  const listed = list.flatMap((i) => byId.get(i) ?? []);
  const id = list[at] as string | undefined;
  const next = list[at + 1] as string | undefined;
  const image = id ? images[id] : undefined;
  const number = (id && byId.get(id)?.number) || null;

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

  // The address follows along, so a reload or a bookmark comes back to the same share and place.
  const address = writeView(view, number);
  useEffect(() => {
    if (window.location.search !== address) window.history.replaceState(null, "", window.location.pathname + address);
  }, [address]);

  /** Others are reviewing on the same account: picks up what they've finished. Not router.refresh(), which starts this page afresh and loses unsaved boxes. */
  async function catchUp() {
    const before = saves.current;
    try {
      const response = await fetch("/api/admin/image-reviews/progress");
      if (!response.ok) return;
      const progress: Record<string, ReviewStatus> = await response.json();
      // An answer from before a save here would undo it on screen.
      if (saves.current === before) setChanged(progress);
    } catch {
      // Only the counts are behind; the next one catches up.
    }
  }
  const onTick = useEffectEvent(() => {
    if (document.visibilityState === "visible") void catchUp();
  });
  useEffect(() => {
    const timer = setInterval(onTick, REFRESH_MS);
    return () => clearInterval(timer);
  }, []);

  function edit(target: ImageForReview, change: (review: ImageReview) => ImageReview) {
    setDrafts((all) => {
      const draft = all[target.id] ?? { review: target.review ?? EMPTY_REVIEW, seen: target.savedAt };
      return { ...all, [target.id]: { ...draft, review: change(draft.review) } };
    });
  }

  /** Saves the open image if there's anything to save. Returns the rows as they now stand, or null when it couldn't. */
  async function save(markDone: boolean): Promise<QueueRow[] | null> {
    if (!image || image === "failed") return rows;
    const draft = drafts[image.id] ?? { review: image.review ?? EMPTY_REVIEW, seen: image.savedAt };
    const review = { ...draft.review, done: markDone || draft.review.done };
    if (JSON.stringify(review) === JSON.stringify(image.review ?? EMPTY_REVIEW)) return rows;
    let saved: { review: ImageReview; savedAt: string };
    try {
      const response = await fetch(url(image.id), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ review, seen: draft.seen }) });
      if (response.status === 409) {
        setDrafts((all) => ({ ...all, [image.id]: undefined }));
        await Promise.all([load(image.id), catchUp()]);
        setMessage("Not saved: this image was reviewed on another screen while you had it open. That version is shown now, so make your changes again if it needs them.");
        return null;
      }
      if (!response.ok) throw new Error();
      saved = await response.json();
    } catch {
      setMessage("Not saved. Check your connection and that you're still signed in, then try again.");
      return null;
    }
    const status = { done: saved.review.done, flagged: saved.review.flags.length > 0, dropped: saved.review.verdict === "drop" };
    setImages((all) => ({ ...all, [image.id]: { ...image, ...saved } }));
    setDrafts((all) => ({ ...all, [image.id]: undefined }));
    saves.current++;
    setChanged((all) => ({ ...all, [image.id]: status }));
    return rows.map((q) => (q.id === image.id ? { ...q, ...status } : q));
  }

  /** Saves the open image, then moves on. Stays put when the save fails, or while another is under way. */
  async function leave(markDone: boolean, move: (now: QueueRow[]) => void) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    setLost("");
    const now = await save(markDone);
    if (now) move(now);
    setBusy(false);
  }

  function show(now: QueueRow[], newView: View, from: number | null) {
    const found = now.filter((q) => inView(q, newView));
    setView(newView);
    setList(found.map((q) => q.id));
    setAt(placeOf(found, from));
  }
  const pick = (change: Partial<View>) => void leave(false, (now) => show(now, { ...view, ...change }, null));
  const open = (index: number) => void leave(false, () => setAt(Math.min(list.length - 1, Math.max(0, index))));

  const done = () => void leave(true, (now) => {
    const status = new Map(now.map((q) => [q.id, q]));
    // Going through what's left, there's no need to stop at ones finished already.
    const onward = list.findIndex((other, i) => i > at && (view.show !== "todo" || !status.get(other)?.done));
    if (onward >= 0) setAt(onward);
    // The end of the list: anything still waiting (images stepped past) comes round again.
    else if (view.show === "todo") show(now, view, null);
    else setMessage("Saved. That was the last one here.");
  });

  function goTo(text: string) {
    const wanted = toNumber(text);
    setTyped(null);
    if (!wanted || wanted === number) return;
    void leave(false, (now) => {
      const row = now.find((q) => q.number === wanted);
      if (!row) return setLost(`There's no image ${wanted.toLocaleString()} here yet.`);
      const place = list.indexOf(row.id);
      if (place >= 0) setAt(place);
      else show(now, widenFor(row, view), wanted);
    });
  }

  // Listened to here, not in the editor, so no key is lost while one image gives way to the next.
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    // Leave typing, menus, links and buttons to themselves. Checkboxes and the strip's images are fine.
    if ((e.target as HTMLElement).closest("textarea, select, a, summary, button:not([data-image]), input:not([type=checkbox])")) return;
    if (e.key === "ArrowLeft") {
      if (at > 0) open(at - 1);
    } else if (e.key === "ArrowRight") {
      if (at < list.length - 1) open(at + 1);
    } else if (image && image !== "failed") {
      if (e.key === "Enter") {
        e.preventDefault();
        done();
      } else if (e.key.toLowerCase() === "z") {
        edit(image, undoLast);
      }
    }
  });
  useEffect(() => {
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const share = rows.filter((q) => inSet(q, view.set) && inRange(q, view));
  const reviewed = share.filter((q) => q.done).length;
  const option = (key: string, name: string) => {
    const count = rows.filter((q) => inSet(q, key)).length;
    return count > 0 || key === view.set ? <option key={key} value={key}>{name} ({count.toLocaleString()})</option> : null;
  };
  const limit = (which: "from" | "to", name: string, empty: string) => (
    <input
      // Typed freely, and used on Enter or on leaving the box.
      key={`${which} ${view[which]}`}
      defaultValue={view[which] ?? ""}
      placeholder={empty}
      inputMode="numeric"
      aria-label={name}
      className={`${input} !w-20 text-center tabular-nums`}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      onBlur={(e) => {
        const n = toNumber(e.target.value);
        if (n === null) e.target.value = "";
        if (n !== view[which]) pick({ [which]: n });
      }}
    />
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
        <div className="min-w-56 flex-1 space-y-1.5">
          <p className="text-sm tabular-nums">
            <b>{reviewed.toLocaleString()}</b> of {share.length.toLocaleString()} images reviewed
            {share.length < rows.length && <span className="text-muted"> in this {view.from || view.to ? "range" : "set"}</span>}
          </p>
          <Progress value={reviewed} max={share.length} />
        </div>
        <div className="flex max-w-full flex-wrap items-center gap-2 text-sm">
          <select aria-label="Which images" value={view.set} onChange={(e) => pick({ set: e.target.value })} className={`${select} !w-auto max-w-full`}>
            {option(EVERY, "Every image")}
            {datasets.map((d) => option(d.key, d.label))}
            {option(NONE, "In none of these")}
          </select>
          <span className="flex items-center gap-1.5">
            {limit("from", "From image number", "First")} to {limit("to", "To image number", "Last")}
          </span>
          <select aria-label="Show" value={view.show} onChange={(e) => pick({ show: e.target.value as Show })} className={`${select} !w-auto`}>
            {Object.entries(SHOW).map(([key, s]) => <option key={key} value={key}>{s.label}</option>)}
          </select>
        </div>
      </div>
      {/* Wider than the site's column: small plates need the room. */}
      <div className="space-y-3 xl:mx-[calc(50%-50vw+1.5rem)]">
        <div className="flex flex-wrap items-center gap-3">
          <form className="flex items-center gap-2 text-sm" onSubmit={(e) => { e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur(); goTo(typed ?? ""); }}>
            <label htmlFor="image-number">Image</label>
            <input
              id="image-number"
              value={typed ?? number ?? ""}
              onChange={(e) => setTyped(e.target.value)}
              onFocus={(e) => e.target.select()}
              onBlur={(e) => { if (!e.relatedTarget?.closest("form")) setTyped(null); }}
              inputMode="numeric"
              autoComplete="off"
              className={`${input} !w-20 text-center font-medium tabular-nums`}
            />
            <button type="submit" className={buttonSecondary} disabled={busy}>Go</button>
          </form>
          {listed.length > 0 && <div className="min-w-0 flex-1 basis-80"><Strip rows={listed} at={at} onOpen={open} /></div>}
        </div>
        {lost && <p role="status" className="text-sm text-red-600 dark:text-red-400">{lost}</p>}
        {!id ? (
          <Notice tone="good">{view.show === "todo" && share.length > 0 ? "Nothing left to review here." : "No images in this view."}</Notice>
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
            review={drafts[id]?.review ?? image.review ?? EMPTY_REVIEW}
            setReview={(change) => edit(image, change)}
            position={`Image ${number} · ${(at + 1).toLocaleString()} of ${list.length.toLocaleString()} in this view`}
            first={at === 0}
            last={at === list.length - 1}
            busy={busy}
            message={message}
            onDone={done}
            onStep={(step) => open(at + step)}
            onStale={() => void load(id)}
          />
        )}
      </div>
    </div>
  );
}
