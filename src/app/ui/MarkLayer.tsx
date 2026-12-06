"use client";

import { useEffect, useState, type RefObject, type SVGProps } from "react";
import { HALO, markShapes, shapePath, strokeWidth, type Mark } from "@/server/marks";

/**
 * The setter's marks, drawn over an image. Laid over the image's whole box and
 * fitted the way object-contain fits the image, so it lines up both inline and
 * letterboxed full screen. Sized in the image's own pixels, so lines scale with it.
 */
export default function MarkLayer({
  marks,
  size,
  className = "",
  ...props
}: { marks: Mark[]; size: { width: number; height: number } } & Omit<SVGProps<SVGSVGElement>, "viewBox">) {
  const { width, height } = size;
  const sw = strokeWidth(width, height);
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="xMidYMid meet"
      className={`absolute inset-0 h-full w-full ${className}`}
      aria-hidden="true"
      {...props}
    >
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        {markShapes(marks, width, height).map((s, i) => {
          const d = shapePath(s);
          return (
            <g key={i}>
              <path d={d} stroke={HALO.color} strokeOpacity={HALO.opacity} strokeWidth={sw * HALO.scale} />
              <path d={d} stroke={s.color} strokeWidth={sw} />
            </g>
          );
        })}
      </g>
    </svg>
  );
}

/** An image's natural size once it has loaded, including one that loaded before React hydrated. */
export function useNaturalSize(img: RefObject<HTMLImageElement | null>, src: string) {
  const [size, setSize] = useState<{ width: number; height: number; src: string } | null>(null);
  useEffect(() => {
    const el = img.current;
    if (!el) return;
    const read = () => el.naturalWidth && setSize({ width: el.naturalWidth, height: el.naturalHeight, src });
    if (el.complete) read();
    el.addEventListener("load", read);
    return () => el.removeEventListener("load", read);
  }, [img, src]);
  // A size measured for the previous image doesn't fit the next one.
  return size?.src === src ? { width: size.width, height: size.height } : null;
}
