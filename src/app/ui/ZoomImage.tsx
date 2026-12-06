"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Mark } from "@/server/marks";
import MarkLayer, { useNaturalSize } from "./MarkLayer";

/**
 * A scene image that opens full screen, fitted to the display, for reading small
 * details. The setter's marks, if any, are drawn over it in both views.
 */
export default function ZoomImage({ src, alt, marks = [] }: { src: string; alt: string; marks?: Mark[] }) {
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
        <img ref={img} src={src} alt={alt} onClick={() => setOpen(true)} className="block w-full cursor-zoom-in object-contain" />
        {layer}
      </div>
      <p className="text-xs text-muted">
        {marks.length > 0 && "The coloured marks were drawn by the question's setter. "}
        Click the image to see it full screen.
      </p>
      {open &&
        createPortal(
          <div
            ref={overlay}
            role="dialog"
            aria-modal="true"
            aria-label={alt}
            onClick={close}
            className="fixed inset-0 z-[100] flex cursor-zoom-out items-center justify-center bg-black"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={src} alt={alt} className="h-full w-full object-contain" />
            {layer}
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
