"use client";

import { Eraser, Maximize2, Minimize2, PenLine, Square, Undo2, ZoomIn, ZoomOut } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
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
const MAX_ZOOM = 8;
/** One press of + or −. */
const ZOOM_STEP = 1.5;
/** Where a double-click zooms to. */
const DOUBLE_CLICK_ZOOM = 2.5;

/**
 * How far in, and where: the scale, and the picture's top-left corner as a
 * fraction of the frame it's shown in. Fractions, so the view survives the
 * frame being resized or going full screen.
 */
type View = { s: number; x: number; y: number };
type Gesture =
  | { kind: "draw" }
  | { kind: "pan"; from: [number, number]; view: View }
  | { kind: "pinch"; dist: number; mid: [number, number]; view: View };

const IDENTITY: View = { s: 1, x: 0, y: 0 };
const clamp = (n: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, n));
const clampScale = (s: number) => clamp(s, 1, MAX_ZOOM);
/**
 * Keeps the picture filling the frame, so it can't be dragged off its edge, and
 * centred along a side it doesn't fill yet. `bars` is the share of the frame's
 * width and height on each side that object-contain leaves empty (full screen).
 */
function clampView({ s, x, y }: View, [bx, by]: [number, number]): View {
  const axis = (t: number, bar: number) => (s * (1 - 2 * bar) < 1 ? (1 - s) / 2 : clamp(t, 1 - s * (1 - bar), -s * bar));
  return { s, x: axis(x, bx), y: axis(y, by) };
}

/** Marking (Box and Pen) is off for now: set true to bring the tools back. Zoom stays either way. */
const MARKING = false;

const pill = (on: boolean) =>
  `inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs transition disabled:opacity-50 ${
    on ? "border-accent bg-accent/5 text-accent" : "border-line hover:bg-background"
  }`;

/**
 * The selected scene with tools to mark it up: drag a box around an object, or
 * draw freehand with the pen. The marks belong to the question being written.
 *
 * The setter can zoom in to read small details (pinch, Ctrl + scroll, or the
 * buttons) and keep marking while zoomed, inline or full screen.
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
  const root = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const size = useNaturalSize(img, src);
  // No tool to start with, so the image doesn't swallow touches meant for scrolling.
  const [tool, setTool] = useState<Tool | null>(null);
  const [color, setColor] = useState<MarkColor>("red");
  const [draft, setDraft] = useState<Mark | null>(null);
  const start = useRef<[number, number] | null>(null);
  const atMax = marks.length >= MAX_MARKS;
  const canDraw = tool !== null && !atMax;

  // Tagged with its image, so a newly selected frame starts zoomed out.
  const [viewState, setViewState] = useState({ ...IDENTITY, src });
  const view: View = viewState.src === src ? viewState : IDENTITY;
  const setView = (v: View) => setViewState({ ...clampView(v, bars()), src });
  const zoomed = view.s > 1;

  const [expanded, setExpanded] = useState(false);
  const pointers = useRef(new Map<number, [number, number]>());
  const gesture = useRef<Gesture | null>(null);

  /** The empty share of the frame on each side, across and down, where the picture is letterboxed. */
  function bars(): [number, number] {
    const r = stage.current?.getBoundingClientRect();
    if (!r?.width || !r.height || !size) return [0, 0];
    const k = Math.min(r.width / size.width, r.height / size.height);
    return [Math.max(0, (1 - (size.width * k) / r.width) / 2), Math.max(0, (1 - (size.height * k) / r.height) / 2)];
  }

  /** Zooms to `s`, keeping the point at (px, py) of the frame where it is. */
  function zoomAt(s: number, px: number, py: number): View {
    const to = clampScale(s);
    const k = to / view.s;
    return { s: to, x: px - (px - view.x) * k, y: py - (py - view.y) * k };
  }

  /** Where the pointer is, as fractions of the frame (which isn't itself zoomed). */
  function inFrame(e: { clientX: number; clientY: number }): [number, number] {
    const r = stage.current!.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
  }

  /**
   * Where the pointer is, as fractions of the picture: through the zoom, and past
   * the bars object-contain leaves when the picture doesn't fill its box (full screen).
   */
  function onPicture(e: { clientX: number; clientY: number }): [number, number] {
    const r = img.current!.getBoundingClientRect();
    const k = Math.min(r.width / size!.width, r.height / size!.height);
    const w = size!.width * k;
    const h = size!.height * k;
    return [clamp((e.clientX - r.left - (r.width - w) / 2) / w), clamp((e.clientY - r.top - (r.height - h) / 2) / h)];
  }

  function beginPinch() {
    const [a, b] = [...pointers.current.values()];
    gesture.current = {
      kind: "pinch",
      dist: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1e-6,
      mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
      view,
    };
  }

  function down(e: React.PointerEvent<HTMLDivElement>) {
    if (e.pointerType === "mouse" && e.button !== 0 && e.button !== 1) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    // Pinch distances are measured in pixels; fractions of a wide frame would skew them.
    pointers.current.set(e.pointerId, [e.clientX, e.clientY]);
    if (pointers.current.size === 2) {
      // A second finger means zoom, not draw: drop the stroke the first one started.
      start.current = null;
      setDraft(null);
      beginPinch();
      return;
    }
    if (pointers.current.size > 2) return;
    if (canDraw && size && e.button === 0) {
      e.preventDefault();
      const p = onPicture(e);
      start.current = p;
      gesture.current = { kind: "draw" };
      setDraft(tool === "box" ? { kind: "box", color, x: p[0], y: p[1], w: 0, h: 0 } : { kind: "pen", color, points: [p] });
    } else if (zoomed) {
      // With no tool on, or with the middle button, dragging moves around the zoomed picture.
      e.preventDefault();
      gesture.current = { kind: "pan", from: inFrame(e), view };
    }
  }

  function move(e: React.PointerEvent<HTMLDivElement>) {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, [e.clientX, e.clientY]);
    const g = gesture.current;
    if (!g) return;
    if (g.kind === "pinch") {
      const [a, b] = [...pointers.current.values()];
      const r = stage.current!.getBoundingClientRect();
      const s = clampScale((g.view.s * Math.hypot(a[0] - b[0], a[1] - b[1])) / g.dist);
      // The picture point that was under the fingers' midpoint stays under it as they move.
      const [m0x, m0y] = [(g.mid[0] - r.left) / r.width, (g.mid[1] - r.top) / r.height];
      const [m1x, m1y] = [((a[0] + b[0]) / 2 - r.left) / r.width, ((a[1] + b[1]) / 2 - r.top) / r.height];
      setView({ s, x: m1x - ((m0x - g.view.x) / g.view.s) * s, y: m1y - ((m0y - g.view.y) / g.view.s) * s });
    } else if (g.kind === "pan") {
      const [px, py] = inFrame(e);
      setView({ ...g.view, x: g.view.x + px - g.from[0], y: g.view.y + py - g.from[1] });
    } else {
      const from = start.current;
      if (!draft || !from) return;
      const [x, y] = onPicture(e);
      if (draft.kind === "box") {
        setDraft({ ...draft, x: Math.min(x, from[0]), y: Math.min(y, from[1]), w: Math.abs(x - from[0]), h: Math.abs(y - from[1]) });
      } else {
        const [lx, ly] = draft.points[draft.points.length - 1];
        if (Math.hypot(x - lx, y - ly) < PEN_STEP || draft.points.length >= MAX_PEN_POINTS) return;
        setDraft({ ...draft, points: [...draft.points, [x, y]] });
      }
    }
  }

  function up(e: React.PointerEvent<HTMLDivElement>) {
    if (!pointers.current.delete(e.pointerId)) return;
    const g = gesture.current;
    // Lifting one finger of a pinch ends it; the other doesn't start a drag.
    if (g?.kind !== "pinch" || pointers.current.size < 2) gesture.current = null;
    if (g?.kind !== "draw") return;
    start.current = null;
    if (!draft) return;
    const keep = draft.kind === "box" ? draft.w >= MIN_BOX && draft.h >= MIN_BOX : draft.points.length >= 2;
    if (keep) onChange([...marks, draft]);
    setDraft(null);
  }

  function doubleClick(e: React.MouseEvent<HTMLDivElement>) {
    if (canDraw) return;
    const [px, py] = inFrame(e);
    setView(zoomed ? IDENTITY : zoomAt(DOUBLE_CLICK_ZOOM, px, py));
  }

  /**
   * Ctrl (or ⌘) + scroll zooms toward the pointer; a trackpad pinch arrives the
   * same way. Plain scroll moves around the zoomed picture, and scrolls the page
   * as usual once it's zoomed out or at an edge.
   */
  const onWheel = useEffectEvent((e: WheelEvent) => {
    const px = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const [x, y] = inFrame(e);
      setView(zoomAt(view.s * Math.exp(-clamp(e.deltaY * px, -50, 50) * 0.01), x, y));
      return;
    }
    if (!zoomed) return;
    const r = stage.current!.getBoundingClientRect();
    const next = clampView({ ...view, x: view.x - (e.deltaX * px) / r.width, y: view.y - (e.deltaY * px) / r.height }, bars());
    if (next.x === view.x && next.y === view.y) return;
    e.preventDefault();
    setView(next);
  });
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    // React's onWheel is passive, and a passive listener can't stop the page zooming or scrolling.
    const handler = (e: WheelEvent) => onWheel(e);
    el.addEventListener("wheel", handler, { passive: false });
    return () => el.removeEventListener("wheel", handler);
  }, []);

  // Going full screen or back, or resizing the window, reshapes the frame: keep the view inside the picture.
  const refit = useEffectEvent(() => {
    if (!zoomed) return;
    const next = clampView(view, bars());
    if (next.x !== view.x || next.y !== view.y) setView(next);
  });
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const observer = new ResizeObserver(() => refit());
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  function expand() {
    setExpanded(true);
    // Hide the browser's own bars too where it allows (not iPhone Safari, where the overlay alone covers the page).
    root.current?.requestFullscreen?.().catch(() => {});
  }

  const collapse = () => setExpanded(false);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpanded(false);
    };
    // Esc in browser full screen leaves it without a keydown, so follow it out.
    const onFullscreenChange = () => {
      if (!document.fullscreenElement) setExpanded(false);
    };
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKey);
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    };
  }, [expanded]);

  const zoomButton = "inline-flex h-6 w-6 items-center justify-center rounded-full border border-line transition hover:bg-background disabled:opacity-50";

  return (
    <div ref={root} className={expanded ? "fixed inset-0 z-[100] flex flex-col gap-2 bg-background p-3" : "space-y-2"}>
      <div
        ref={stage}
        className={`relative select-none overflow-hidden rounded-lg ${expanded ? "min-h-0 flex-1 bg-black" : "border border-line"} ${
          canDraw ? "cursor-crosshair" : zoomed ? "cursor-grab active:cursor-grabbing" : ""
        }`}
        // Let a finger scroll the page past the picture until it's being drawn on or is zoomed; a pinch always zooms it.
        style={{ touchAction: canDraw || zoomed || expanded ? "none" : "pan-x pan-y" }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onDoubleClick={doubleClick}
        onAuxClick={(e) => e.button === 1 && e.preventDefault()}
      >
        <div
          className={`relative origin-top-left ${expanded ? "h-full w-full" : ""}`}
          style={{ transform: `translate(${view.x * 100}%, ${view.y * 100}%) scale(${view.s})` }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            ref={img}
            src={src}
            alt="Selected scene"
            className={`block w-full object-contain ${expanded ? "h-full" : ""}`}
            draggable={false}
          />
          {size && <MarkLayer marks={draft ? [...marks, draft] : marks} size={size} className="pointer-events-none" />}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5" role="toolbar" aria-label={MARKING ? "Mark the image" : "Image tools"}>
        {MARKING ? (
          <>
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
          </>
        ) : (
          // Questions written before marking was turned off keep their marks; the setter can still remove them.
          marks.length > 0 && (
            <button type="button" className={pill(false)} onClick={() => onChange([])}>
              <Eraser className="h-3.5 w-3.5" aria-hidden="true" /> Clear marks
            </button>
          )
        )}

        <span className="ml-auto flex items-center gap-1" role="group" aria-label="Zoom">
          <button
            type="button"
            className={zoomButton}
            disabled={!zoomed}
            onClick={() => setView(zoomAt(view.s / ZOOM_STEP, 0.5, 0.5))}
            aria-label="Zoom out"
            title="Zoom out"
          >
            <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="min-w-12 rounded-full px-1.5 py-0.5 text-center text-xs tabular-nums text-muted transition hover:bg-background disabled:hover:bg-transparent"
            disabled={!zoomed}
            onClick={() => setView(IDENTITY)}
            title={zoomed ? "Back to the whole picture" : undefined}
            aria-label={zoomed ? `Zoomed to ${Math.round(view.s * 100)}%. Reset zoom` : "Not zoomed"}
          >
            {Math.round(view.s * 100)}%
          </button>
          <button
            type="button"
            className={zoomButton}
            disabled={view.s >= MAX_ZOOM}
            onClick={() => setView(zoomAt(view.s * ZOOM_STEP, 0.5, 0.5))}
            aria-label="Zoom in"
            title="Zoom in"
          >
            <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            className={`${zoomButton} ml-1`}
            onClick={expanded ? collapse : expand}
            aria-label={expanded ? "Exit full screen" : "Full screen"}
            title={expanded ? "Exit full screen (Esc)" : "Full screen"}
          >
            {expanded ? <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" /> : <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />}
          </button>
        </span>
      </div>
      {MARKING && (
      <p className={hint}>
        {atMax
          ? `That's the most marks one question can have (${MAX_MARKS}). Undo one to draw another.`
          : tool === "box"
            ? "Drag on the image to draw a box around an object."
            : tool === "pen"
              ? "Draw on the image to circle something, point at it, or trace a path."
              : "Optional: pick Box or Pen to mark what the question is about. Name the mark in the question (“the car in the red box”): checkers see the marks, and models get them drawn into the image."}
      </p>
      )}
      <p className="text-xs text-muted">
        Zoom in with a pinch, Ctrl + scroll, a double-click or the + button.{" "}
        {zoomed
          ? canDraw
            ? "Scroll to move around; to drag it instead, turn off Box and Pen."
            : "Drag or scroll to move around."
          : MARKING
            ? "You can keep marking while zoomed."
            : ""}
      </p>
    </div>
  );
}
