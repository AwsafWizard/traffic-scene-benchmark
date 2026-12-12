"use client";

import { Maximize2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Mark } from "@/server/marks";
import MarkLayer, { useNaturalSize } from "./MarkLayer";

/**
 * A scene image that opens full screen, fitted to the display, for reading small
 * details. The setter's marks, if any, are drawn over it in both views.
 */
export default function ZoomImage({
  src,
  alt,
  marks = [],
  caption,
}: {
  src: string;
  alt: string;
  marks?: Mark[];
  /** Shown under the image in full screen, e.g. the question and its answer. */
  caption?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const overlay = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const size = useNaturalSize(img, src);
  const layer = size && marks.length > 0 && <MarkLayer marks={marks} size={size} className="pointer-events-none" />;

  const close = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    setOpen(false);
  }, []);

  useEffect(() => {
    if (!open) return;
    // Hide the browser's own bars too where the browser allows it (not on iPhone Safari,
    // where the overlay alone still covers the page).
    overlay.current?.requestFullscreen?.().catch(() => {});
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    // Esc in browser full screen leaves it without a keydown, so close the overlay with it.
    const onFullscreenChange = () => {
      if (!document.fullscreenElement) setOpen(false);
    };
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKey);
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("fullscreenchange", onFullscreenChange);
    };
  }, [open, close]);

  return (
    <div className="space-y-1">
      <div className="relative overflow-hidden rounded-xl border border-line bg-surface">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img ref={img} src={src} alt={alt} loading="lazy" decoding="async" onClick={() => setOpen(true)} className="block w-full cursor-zoom-in object-contain" />
        {layer}
      </div>
      <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
        {marks.length > 0 && <span>The coloured marks were drawn by the question&apos;s setter.</span>}
        {/* A visible control too: tapping the image isn't obvious on an iPad. */}
        <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-1 text-accent hover:underline">
          <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" /> Full screen
        </button>
      </p>
      {open &&
        createPortal(
          <div
            ref={overlay}
            role="dialog"
            aria-modal="true"
            aria-label={alt}
            onClick={close}
            className="fixed inset-0 z-[100] flex cursor-zoom-out flex-col bg-black"
          >
            {/* The marks fill their nearest positioned box, so the image and marks share this one. */}
            <div className="relative min-h-0 w-full flex-1">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={src} alt={alt} className="h-full w-full object-contain" />
              {layer}
            </div>
            {caption && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="max-h-[35vh] shrink-0 cursor-auto overflow-y-auto border-t border-white/10 bg-neutral-950 px-4 py-3 text-sm text-white"
              >
                {caption}
              </div>
            )}
            <button
              type="button"
              onClick={close}
              aria-label="Close full screen"
              className="absolute right-3 top-3 rounded-full bg-black/60 px-3 py-1 text-sm text-white hover:bg-black/80"
            >
              ✕ Close
            </button>
          </div>,
          document.body,
        )}
    </div>
  );
}
