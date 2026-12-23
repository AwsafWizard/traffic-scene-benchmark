"use client";

import { Check, Flag } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { QueueRow } from "@/server/imageReviews";

const STEP = 92;
/** Drawn past each edge, so a slow scroll never shows a gap. */
const SPARE = 6;
const MOST = 60;
/** Thumbnail links last at least an hour. */
const FRESH_MS = 50 * 60_000;

/** Every image in the view as a row of thumbnails to scroll through. Only the ones on screen exist, however long the row. */
export default function Strip({ rows, at, onOpen }: { rows: QueueRow[]; at: number; onOpen: (index: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [span, setSpan] = useState({ first: 0, last: 24 });
  const [thumbs, setThumbs] = useState<Record<string, { src: string; since: number } | null>>({});

  function measure() {
    const el = box.current;
    if (!el) return;
    const first = Math.max(0, Math.floor(el.scrollLeft / STEP) - SPARE);
    const last = Math.ceil((el.scrollLeft + el.clientWidth) / STEP) + SPARE;
    setSpan((s) => (s.first === first && s.last === last ? s : { first, last }));
  }

  // The open image stays in the middle.
  useEffect(() => {
    const el = box.current;
    if (el) el.scrollLeft = at * STEP - (el.clientWidth - STEP) / 2;
  }, [at, rows.length]);

  // A mouse wheel only turns one way, so it moves the row sideways, until the row runs out.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const turn = (e: WheelEvent) => {
      if (e.ctrlKey || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      const before = el.scrollLeft;
      el.scrollLeft += e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 40 : e.deltaY;
      if (el.scrollLeft !== before) e.preventDefault();
    };
    const resized = new ResizeObserver(measure);
    resized.observe(el);
    el.addEventListener("wheel", turn, { passive: false });
    return () => {
      resized.disconnect();
      el.removeEventListener("wheel", turn);
    };
  }, []);

  const seen = rows.slice(span.first, span.last);
  const wanted = seen.filter((q) => thumbs[q.id] === undefined).slice(0, MOST).map((q) => q.id).join(",");
  useEffect(() => {
    if (!wanted) return;
    const stop = new AbortController();
    // Once the scrolling settles, not for every image flown past.
    const timer = setTimeout(async () => {
      let found: Record<string, string> = {};
      try {
        const response = await fetch(`/api/admin/image-reviews/thumbs?ids=${wanted}`, { signal: stop.signal });
        if (response.ok) found = await response.json();
      } catch {
        if (stop.signal.aborted) return;
        // Shown as numbers alone.
      }
      const since = Date.now();
      setThumbs((all) => ({ ...all, ...Object.fromEntries(wanted.split(",").map((id) => [id, found[id] ? { src: found[id], since } : null])) }));
    }, 150);
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [wanted]);

  /** An old link has run out: ask for another. A new one that fails won't get better. */
  function failed(id: string) {
    setThumbs((all) => {
      const { [id]: thumb, ...others } = all;
      return thumb && Date.now() - thumb.since > FRESH_MS ? others : { ...all, [id]: null };
    });
  }

  return (
    <div ref={box} onScroll={measure} role="group" aria-label="Images in this view" className="overflow-x-auto overscroll-x-contain [scrollbar-width:thin] rounded-lg border border-line bg-surface">
      <div className="relative h-[4.75rem]" style={{ width: rows.length * STEP }}>
        {seen.map((q, k) => {
          const i = span.first + k;
          const thumb = thumbs[q.id];
          return (
            <button
              key={q.id}
              type="button"
              data-image
              tabIndex={i === at ? 0 : -1}
              onClick={() => onOpen(i)}
              aria-current={i === at || undefined}
              aria-label={`Image ${q.number}${q.done ? ", reviewed" : ""}${q.flagged ? ", flagged" : ""}${q.dropped ? ", dropped" : ""}`}
              className={`absolute top-1.5 rounded-md p-0.5 text-xs tabular-nums ${i === at ? "bg-accent text-white" : "text-muted hover:bg-line"}`}
              style={{ left: i * STEP + 4, width: STEP - 8 }}
            >
              <span className="block h-11 overflow-hidden rounded bg-line">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {thumb && <img src={thumb.src} alt="" draggable={false} className={`h-full w-full object-cover ${q.dropped ? "opacity-30" : ""}`} onError={() => failed(q.id)} />}
              </span>
              <span className="flex items-center justify-center gap-0.5 leading-4">
                {q.number}
                {q.done && <Check className="h-3 w-3" aria-hidden="true" />}
                {q.flagged && <Flag className="h-3 w-3" aria-hidden="true" />}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
