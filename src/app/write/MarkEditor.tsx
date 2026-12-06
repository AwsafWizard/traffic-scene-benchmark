"use client";

import { Eraser, PenLine, Square, Undo2 } from "lucide-react";
import { useRef, useState } from "react";
import {
  MARK_COLOR_NAMES,
  MARK_COLORS,
  MAX_MARKS,
  MAX_PEN_POINTS,
  MIN_BOX,
  type Mark,
  type MarkColor,
} from "@/server/marks";
import MarkLayer, { useNaturalSize } from "../ui/MarkLayer";
import { hint } from "../ui/styles";

type Tool = "box" | "pen";
/** A pen point closer than this to the last one (as a fraction of the image) adds nothing. */
const PEN_STEP = 0.004;

const clamp = (n: number) => Math.min(1, Math.max(0, n));
const pill = (on: boolean) =>
  `inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs transition disabled:opacity-50 ${
    on ? "border-accent bg-accent/5 text-accent" : "border-line hover:bg-background"
  }`;

/**
 * The selected scene with tools to mark it up: drag a box around an object, or
 * draw freehand with the pen. The marks belong to the question being written.
 */
export default function MarkEditor({
  src,
  marks,
  onChange,
}: {
  src: string;
  marks: Mark[];
  onChange: (marks: Mark[]) => void;
}) {
  const img = useRef<HTMLImageElement>(null);
  const size = useNaturalSize(img, src);
  // No tool to start with, so the image doesn't swallow touches meant for scrolling.
  const [tool, setTool] = useState<Tool | null>(null);
  const [color, setColor] = useState<MarkColor>("red");
  const [draft, setDraft] = useState<Mark | null>(null);
  const start = useRef<[number, number] | null>(null);
  const full = marks.length >= MAX_MARKS;

  /** Where the pointer is, as fractions of the image (the layer covers exactly the image). */
  function point(e: React.PointerEvent<SVGSVGElement>): [number, number] {
    const r = e.currentTarget.getBoundingClientRect();
    return [clamp((e.clientX - r.left) / r.width), clamp((e.clientY - r.top) / r.height)];
  }

  function down(e: React.PointerEvent<SVGSVGElement>) {
    if (!tool || full || e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = point(e);
    start.current = p;
    setDraft(tool === "box" ? { kind: "box", color, x: p[0], y: p[1], w: 0, h: 0 } : { kind: "pen", color, points: [p] });
  }

  function move(e: React.PointerEvent<SVGSVGElement>) {
    const from = start.current;
    if (!draft || !from) return;
    const [x, y] = point(e);
    if (draft.kind === "box") {
      setDraft({ ...draft, x: Math.min(x, from[0]), y: Math.min(y, from[1]), w: Math.abs(x - from[0]), h: Math.abs(y - from[1]) });
    } else {
      const [lx, ly] = draft.points[draft.points.length - 1];
      if (Math.hypot(x - lx, y - ly) < PEN_STEP || draft.points.length >= MAX_PEN_POINTS) return;
      setDraft({ ...draft, points: [...draft.points, [x, y]] });
    }
  }

  function up() {
    start.current = null;
    if (!draft) return;
    const keep = draft.kind === "box" ? draft.w >= MIN_BOX && draft.h >= MIN_BOX : draft.points.length >= 2;
    if (keep) onChange([...marks, draft]);
    setDraft(null);
  }

  return (
    <div className="space-y-2">
      <div className="relative overflow-hidden rounded-lg border border-line">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img ref={img} src={src} alt="Selected scene" className="block w-full select-none object-contain" draggable={false} />
        {size && (
          <MarkLayer
            marks={draft ? [...marks, draft] : marks}
            size={size}
            className={tool && !full ? "cursor-crosshair" : "pointer-events-none"}
            style={{ touchAction: tool ? "none" : "auto" }}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={up}
          />
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5" role="toolbar" aria-label="Mark the image">
        <span className="mr-1 text-xs font-medium">Mark</span>
        {(["box", "pen"] as const).map((t) => (
          <button
            key={t}
            type="button"
            aria-pressed={tool === t}
            className={pill(tool === t)}
            onClick={() => setTool(tool === t ? null : t)}
          >
            {t === "box" ? <Square className="h-3.5 w-3.5" aria-hidden="true" /> : <PenLine className="h-3.5 w-3.5" aria-hidden="true" />}
            {t === "box" ? "Box" : "Pen"}
          </button>
        ))}
        <span className="mx-1 h-4 w-px bg-line" />
        {MARK_COLOR_NAMES.map((c) => (
          <button
            key={c}
            type="button"
            aria-label={`${c[0].toUpperCase()}${c.slice(1)}`}
            aria-pressed={color === c}
            title={c}
            onClick={() => setColor(c)}
            className={`h-5 w-5 rounded-full border-2 transition ${color === c ? "border-foreground" : "border-transparent"}`}
            style={{ background: MARK_COLORS[c] }}
          />
        ))}
        <span className="mx-1 h-4 w-px bg-line" />
        <button type="button" className={pill(false)} disabled={!marks.length} onClick={() => onChange(marks.slice(0, -1))}>
          <Undo2 className="h-3.5 w-3.5" aria-hidden="true" /> Undo
        </button>
        <button type="button" className={pill(false)} disabled={!marks.length} onClick={() => onChange([])}>
          <Eraser className="h-3.5 w-3.5" aria-hidden="true" /> Clear
        </button>
      </div>
      <p className={hint}>
        {full
          ? `That's the most marks one question can have (${MAX_MARKS}). Undo one to draw another.`
          : tool === "box"
            ? "Drag on the image to draw a box around an object."
            : tool === "pen"
              ? "Draw on the image to circle something, point at it, or trace a path."
              : "Optional: pick Box or Pen to mark what the question is about. Name the mark in the question (“the car in the red box”): checkers see the marks, and models get them drawn into the image."}
      </p>
    </div>
  );
}
