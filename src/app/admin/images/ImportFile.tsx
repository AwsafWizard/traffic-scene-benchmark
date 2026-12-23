"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { ImportResult } from "@/server/imageReviews";
import { Spinner } from "../../ui/components";
import { button, card, hint, input, label } from "../../ui/styles";

const n = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString()} ${count === 1 ? one : many}`;

/** Loads a file of the detector's boxes, with any reviews made elsewhere. */
export default function ImportFile() {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);

  async function load() {
    if (!file || busy) return;
    setBusy(true);
    setResult(null);
    try {
      const response = await fetch("/api/admin/image-reviews", { method: "POST", headers: { "Content-Type": "application/json" }, body: file });
      const body = (await response.json()) as ImportResult;
      setResult(body);
      if (body.ok) router.refresh();
    } catch {
      setResult({ ok: false, error: "The import didn't finish. Try again: it's safe to load the same file twice." });
    }
    setBusy(false);
  }

  return (
    <div className={`${card} max-w-xl space-y-3 p-5`}>
      <div>
        <label className={label} htmlFor="review-file">Boxes and reviews (.json)</label>
        <input id="review-file" type="file" accept=".json,application/json" className={input} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        <p className={hint}>Images you have already reviewed here are left alone, unless the file has a newer review of them.</p>
      </div>
      <button type="button" className={button} disabled={!file || busy} onClick={load}>
        {busy ? <><Spinner /> Importing…</> : "Import"}
      </button>
      {result && (
        <p role="status" className={`text-sm ${result.ok ? "text-emerald-700 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}>
          {result.ok
            ? `Loaded ${n(result.images, "image")}, ${n(result.reviews, "review")} among them.` +
              (result.kept ? ` ${n(result.kept, "reviewed image")} left as ${result.kept === 1 ? "it was" : "they were"}.` : "") +
              (result.unknown ? ` ${n(result.unknown, "image")} in the file ${result.unknown === 1 ? "isn't" : "aren't"} on this site.` : "")
            : result.error}
        </p>
      )}
    </div>
  );
}
