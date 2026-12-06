"use client";

import { useState } from "react";
import { HALO, markShapes, shapePath, strokeWidth, type Mark } from "@/server/marks";
import { Check, Copy } from "lucide-react";
import { buttonSecondary } from "./styles";

/**
 * Loads the scene image and re-encodes it as PNG, the image type every browser's
 * clipboard takes, with the setter's marks drawn in as a model would get them.
 */
async function pngOf(src: string, marks: Mark[]): Promise<Blob> {
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = src;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(img, 0, 0);
  const sw = strokeWidth(canvas.width, canvas.height);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const s of markShapes(marks, canvas.width, canvas.height)) {
    const path = new Path2D(shapePath(s));
    ctx.globalAlpha = HALO.opacity;
    ctx.strokeStyle = HALO.color;
    ctx.lineWidth = sw * HALO.scale;
    ctx.stroke(path);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = s.color;
    ctx.lineWidth = sw;
    ctx.stroke(path);
  }
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Couldn't read the image."))), "image/png"),
  );
}

function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * Copies the scene image and the question with its options in one go. Apps that
 * take rich paste (docs, chat apps) get both; plain-text fields get the text.
 */
export default function CopyQuestion({ src, text, marks = [] }: { src: string; text: string; marks?: Mark[] }) {
  const [status, setStatus] = useState<"idle" | "busy" | "done" | "text" | "textDone" | "failed">("idle");

  const copy = async () => {
    setStatus("busy");
    const plain = new Blob([text], { type: "text/plain" });
    // The item is built straight away, with the image still loading, so Safari
    // still counts the write as part of the click.
    const png = pngOf(src, marks);
    const html = png.then(async (blob) => {
      const body = text.split("\n").map((line) => escape(line)).join("<br>");
      return new Blob([`<img src="${await dataUrl(blob)}"><p>${body}</p>`], { type: "text/html" });
    });
    html.catch(() => {}); // a failed image load is handled below, by copying the text alone
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": png, "text/html": html, "text/plain": plain })]);
      setStatus("done");
    } catch {
      try {
        await navigator.clipboard.writeText(text);
        setStatus("text");
      } catch {
        setStatus("failed");
      }
    }
    setTimeout(() => setStatus((s) => (s === "done" ? "idle" : s)), 2500);
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" onClick={copy} disabled={status === "busy"} className={buttonSecondary}>
        {status === "done" ? <Check className="h-4 w-4 text-emerald-600" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
        {status === "busy" ? "Copying…" : status === "done" ? "Copied" : "Copy image and question"}
      </button>
      {/* Some apps (and some systems' clipboards) keep only the image of a mixed copy. */}
      <button
        type="button"
        className="text-xs text-accent hover:underline"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            setStatus("textDone");
          } catch {
            setStatus("failed");
          }
          setTimeout(() => setStatus((s) => (s === "textDone" ? "idle" : s)), 2500);
        }}
      >
        {status === "textDone" ? "Text copied" : "Copy text only"}
      </button>
      {status === "text" && <span className="text-xs text-amber-700 dark:text-amber-400">Copied the text only — this browser wouldn&apos;t copy the image.</span>}
      {status === "failed" && <span className="text-xs text-red-600 dark:text-red-400">Couldn&apos;t copy. Allow clipboard access and try again.</span>}
    </div>
  );
}
