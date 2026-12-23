"use client";

import { ArrowLeft, Undo2 } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState, type PointerEvent } from "react";
import type { ImageForReview } from "@/server/imageReviews";
import { EMPTY_REVIEW, FLAGS, isBlurred, MAX_NOTE, MIN_BOX, toggleBox, type Box, type ImageReview } from "@/server/imageReviewRules";
import { button, buttonSecondary, card, icon, input } from "../../ui/styles";

// Bright on any photo, and the same in both themes: they sit on the image, not the page.
const COLOUR = { face: "#ffe14d", plate: "#ff5cf0", mine: "#5cd6ff" };
const LENS = { width: 296, height: 160, zoom: 3 };

type Point = [number, number];

const area = (b: Box) => (b[2] - b[0]) * (b[3] - b[1]);

/** One image with its boxes: click to switch one, drag to add one. The review is saved when moving on. */
export default function Editor({
  image,
  position,
  first,
  message,
  onSave,
  onStale,
}: {
  image: ImageForReview;
  position: string;
  first: boolean;
  message: string;
  onSave: (review: ImageReview, step: number) => Promise<boolean>;
  onStale: () => void;
}) {
  const [review, setReview] = useState<ImageReview>(image.review ?? EMPTY_REVIEW);
  const [drag, setDrag] = useState<{ from: Point; box: Box | null } | null>(null);
  const [pointer, setPointer] = useState<Point | null>(null);
  const [busy, setBusy] = useState(false);
  const [broken, setBroken] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const { width, height, boxes } = image;

  async function go(step: number) {
    if (busy) return;
    setBusy(true);
    await onSave({ ...review, done: step > 0 || review.done }, step);
    // Still here when the save failed, or this was the last image in the view.
    setBusy(false);
  }
  const undo = () => setReview((r) => ({ ...r, added: r.added.slice(0, -1) }));

  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    const on = e.target as HTMLElement;
    // Leave typing, menus, links and the other buttons to themselves. Checkboxes are fine.
    if (on.closest("textarea, select, a, summary, button, input:not([type=checkbox])")) return;
    if (e.key === "Enter") {
      e.preventDefault();
      void go(1);
    } else if (e.key === "ArrowLeft" && !first) {
      void go(-1);
    } else if (e.key.toLowerCase() === "z") {
      undo();
    }
  });
  useEffect(() => {
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  /** Where the pointer is, in image pixels, and how many screen pixels one of those takes. */
  function locate(e: PointerEvent): { at: Point; scale: number } {
    const r = stage.current!.getBoundingClientRect();
    const scale = r.width / width;
    const within = (n: number, max: number) => Math.min(max, Math.max(0, n));
    return { at: [within((e.clientX - r.left) / scale, width), within((e.clientY - r.top) / scale, height)], scale };
  }

  function down(e: PointerEvent) {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    // Keys work straight after clicking the image, wherever the focus was.
    (document.activeElement as HTMLElement | null)?.blur();
    setDrag({ from: locate(e).at, box: null });
  }

  function move(e: PointerEvent) {
    const { at, scale } = locate(e);
    setPointer(at);
    if (!drag) return;
    const [x, y] = drag.from;
    // A few pixels of wobble is still a click.
    if (!drag.box && Math.hypot(at[0] - x, at[1] - y) * scale <= 4) return;
    setDrag({ from: drag.from, box: [Math.min(x, at[0]), Math.min(y, at[1]), Math.max(x, at[0]), Math.max(y, at[1])] });
  }

  function up(e: PointerEvent) {
    if (!drag) return;
    setDrag(null);
    if (drag.box) {
      const b = drag.box;
      if (b[2] - b[0] >= MIN_BOX && b[3] - b[1] >= MIN_BOX) setReview((r) => ({ ...r, added: [...r.added, { box: b }] }));
      return;
    }
    const margin = 5 / locate(e).scale;
    const [x, y] = drag.from;
    const hit = (b: Box) => x >= b[0] - margin && x <= b[2] + margin && y >= b[1] - margin && y <= b[3] + margin;
    const mine = review.added.findLastIndex((a) => hit(a.box));
    if (mine >= 0) {
      setReview((r) => ({ ...r, added: r.added.filter((_, i) => i !== mine) }));
      return;
    }
    // Where boxes overlap, the smallest is the one you can't reach any other way.
    const target = boxes.map((_, i) => i).filter((i) => hit(boxes[i].box)).sort((a, b) => area(boxes[a].box) - area(boxes[b].box))[0];
    if (target !== undefined) setReview((r) => toggleBox(boxes, r, target));
  }

  const outline = (b: Box, colour: string, solid: boolean, key: string) => (
    <rect
      key={key}
      x={b[0]} y={b[1]} width={b[2] - b[0]} height={b[3] - b[1]}
      fill="none" stroke={colour} strokeWidth={solid ? 2 : 1.5} strokeDasharray={solid ? undefined : "5 4"} vectorEffect="non-scaling-stroke"
    />
  );
  const blurred = boxes.filter((_, i) => isBlurred(boxes, review, i)).length + review.added.length;

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18.5rem]">
      <div className="flex items-start justify-center">
        <div
          ref={stage}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={() => setDrag(null)}
          onPointerLeave={() => setPointer(null)}
          className="relative cursor-crosshair touch-none select-none overflow-hidden rounded-lg bg-line"
          style={{ aspectRatio: `${width} / ${height}`, width: `min(100%, calc(max(100vh - 15rem, 24rem) * ${width / height}))` }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={image.src}
            alt="Scene to check for faces, plates and phone numbers"
            draggable={false}
            className="block h-full w-full"
            onError={() => setBroken(true)}
          />
          <svg viewBox={`0 0 ${width} ${height}`} className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true">
            {boxes.map((b, i) => outline(b.box, COLOUR[b.kind], isBlurred(boxes, review, i), `d${i}`))}
            {review.added.map((a, i) => outline(a.box, COLOUR.mine, true, `a${i}`))}
            {drag?.box && outline(drag.box, COLOUR.mine, true, "drag")}
          </svg>
          {broken && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-surface p-4 text-center text-sm" onPointerDown={(e) => e.stopPropagation()}>
              <p>The picture didn&apos;t load. Its link may have run out.</p>
              <button type="button" className={buttonSecondary} onClick={() => { setBroken(false); onStale(); }}>Load it again</button>
            </div>
          )}
        </div>
      </div>

      <aside className="space-y-3 text-sm">
        <div
          className="hidden overflow-hidden rounded-lg border border-line bg-black lg:block"
          style={{
            height: LENS.height,
            ...(pointer && {
              backgroundImage: `url("${image.src}")`,
              backgroundRepeat: "no-repeat",
              backgroundSize: `${width * LENS.zoom}px ${height * LENS.zoom}px`,
              backgroundPosition: `${LENS.width / 2 - pointer[0] * LENS.zoom}px ${LENS.height / 2 - pointer[1] * LENS.zoom}px`,
            }),
          }}
          aria-hidden="true"
        >
          {!pointer && <p className="flex h-full items-center justify-center text-xs text-white/70">Point at the image to magnify it</p>}
        </div>

        <div className="space-y-1 text-xs text-muted">
          <p className="flex flex-wrap gap-x-3">
            {([["face", "Face"], ["plate", "Plate"], ["mine", "Yours"]] as const).map(([k, name]) => (
              <span key={k} className="inline-flex items-center gap-1.5">
                <span className="inline-block h-3 w-3 rounded-sm bg-neutral-700" style={{ border: `2px solid ${COLOUR[k]}` }} aria-hidden="true" />
                {name}
              </span>
            ))}
          </p>
          <p>Solid boxes will be blurred, dashed ones won&apos;t. <b>Click</b> one to switch it. <b>Drag</b> over anything missed.</p>
          <p className="tabular-nums">{position} · {blurred} to blur</p>
        </div>

        {image.questions.length > 0 && (
          <div className="max-h-56 space-y-2 overflow-y-auto">
            {image.questions.map((q) => (
              <div key={q.code} className={`${card} p-2.5 text-xs`}>
                <p><span className="font-mono text-muted">{q.code}</span> {q.prompt}</p>
                <p className="mt-1 text-muted">{q.options.length > 0 && `${q.options.join(" · ")} → `}<span className="font-medium text-foreground">{q.answer}</span></p>
                {q.status !== "accepted" && <p className="mt-1 text-muted">Not accepted ({q.status})</p>}
                {q.plate && <p className="mt-1 text-amber-700 dark:text-amber-400">Asks for a plate number, which blurring hides.</p>}
              </div>
            ))}
          </div>
        )}

        <fieldset className={`${card} px-3 pb-2.5 pt-1`}>
          <legend className="px-1 text-xs text-muted">Flag for a decision</legend>
          <div className="grid grid-cols-2 gap-x-2">
            {FLAGS.map((f) => (
              <label key={f} className="flex items-center gap-1.5 py-0.5 text-xs">
                <input
                  type="checkbox"
                  checked={review.flags.includes(f)}
                  onChange={(e) => setReview((r) => ({ ...r, flags: FLAGS.filter((x) => (x === f ? e.target.checked : r.flags.includes(x))) }))}
                />
                {f[0].toUpperCase() + f.slice(1)}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={review.verdict === "drop"} onChange={(e) => setReview((r) => ({ ...r, verdict: e.target.checked ? "drop" : "keep" }))} />
          Leave this image out of the dataset
        </label>
        <textarea
          rows={2}
          maxLength={MAX_NOTE}
          value={review.note}
          onChange={(e) => setReview((r) => ({ ...r, note: e.target.value }))}
          placeholder="Note (optional)"
          aria-label="Note"
          className={input}
        />
        <div className="flex gap-2">
          <button type="button" className={buttonSecondary} disabled={first || busy} onClick={() => void go(-1)}>
            <ArrowLeft className={icon} aria-hidden="true" /> Back
          </button>
          <button type="button" className={`${button} flex-1`} disabled={busy} onClick={() => void go(1)}>
            {busy ? "Saving…" : "Done, next (Enter)"}
          </button>
        </div>
        <button type="button" className="inline-flex items-center gap-1.5 text-xs text-accent hover:underline disabled:text-muted disabled:no-underline" disabled={review.added.length === 0} onClick={undo}>
          <Undo2 className={icon} aria-hidden="true" /> Undo your last box (Z)
        </button>
        <p role="status" className="min-h-5 text-red-600 dark:text-red-400">{message}</p>
      </aside>
    </div>
  );
}
