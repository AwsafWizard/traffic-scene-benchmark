"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { cancelUploadAction, finishUploadAction, startUploadAction } from "../../actions/admin";
import { button, buttonSecondary, card, hint, input } from "../../ui/styles";
import { blobReader, readVideoCodec, type VideoCodec } from "./videoCodec";

const EXTENSIONS = ["mp4", "m4v", "mov"];
const PARALLEL_PARTS = 4;
const TRIES = 3;

type Status = "checking" | "ready" | "refused" | "uploading" | "done" | "failed" | "cancelled";
type Item = { id: number; file: File; status: Status; codec?: VideoCodec; sent: number; message?: string };

function size(bytes: number): string {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}

class Cancelled extends Error {}

/** PUTs one part to its signed link and returns the part's ETag, reporting bytes sent as it goes. */
function putPart(url: string, body: Blob, onSent: (bytes: number) => void, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.upload.onprogress = (e) => onSent(e.loaded);
    xhr.onload = () => {
      const etag = xhr.getResponseHeader("ETag");
      if (xhr.status >= 200 && xhr.status < 300 && etag) resolve(etag);
      else if (xhr.status >= 200 && xhr.status < 300)
        reject(new Error("R2 took the part but the browser can't read its ETag. The bucket's CORS rule needs ExposeHeaders: ETag."));
      else reject(new Error(`R2 answered ${xhr.status} to a part.`));
    };
    xhr.onerror = () => reject(new Error("The connection dropped, or the bucket's CORS rule doesn't allow PUT from this site."));
    xhr.onabort = () => reject(new Cancelled());
    signal.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(body);
  });
}

/**
 * Uploads videos from this computer into the R2 bucket and adds them to the
 * library. Each file's header is read first, and anything that isn't 8-bit
 * H.264 is turned away: some setters' browsers can't play H.265.
 */
export default function UploadVideos({ bucket, folders }: { bucket: string; folders: string[] }) {
  const router = useRouter();
  const [folder, setFolder] = useState("");
  const [items, setItems] = useState<Item[]>([]);
  const [running, setRunning] = useState(false);
  const nextId = useRef(1);
  const abort = useRef<AbortController | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  const patch = (id: number, change: Partial<Item>) => setItems((list) => list.map((it) => (it.id === id ? { ...it, ...change } : it)));

  // Leaving the page would stop the upload half-way.
  useEffect(() => {
    if (!running) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [running]);

  function pick(files: FileList | null) {
    if (!files) return;
    const added: Item[] = [...files].map((file) => ({ id: nextId.current++, file, status: "checking", sent: 0 }));
    setItems((list) => [...list.filter((it) => it.status !== "done" && it.status !== "cancelled"), ...added]);
    for (const it of added) {
      const ext = it.file.name.split(".").pop()?.toLowerCase() ?? "";
      if (!EXTENSIONS.includes(ext)) {
        patch(it.id, { status: "refused", message: `Only ${EXTENSIONS.join(", ")} files can be uploaded.` });
        continue;
      }
      readVideoCodec(blobReader(it.file), it.file.size).then((codec) =>
        patch(it.id, codec.ok ? { status: "ready", codec } : { status: "refused", codec, message: codec.reason }),
      );
    }
    if (picker.current) picker.current.value = "";
  }

  async function uploadOne(it: Item, signal: AbortSignal): Promise<void> {
    patch(it.id, { status: "uploading", sent: 0, message: undefined });
    const started = await startUploadAction(folder, it.file.name, it.file.size);
    if (!started.ok) return patch(it.id, { status: "failed", message: started.error });
    const { key, uploadId, partSize, urls } = started;

    const sentByPart = new Array<number>(urls.length).fill(0);
    const etags = new Array<string>(urls.length);
    const report = () => patch(it.id, { sent: sentByPart.reduce((a, b) => a + b, 0) });
    let next = 0;
    const worker = async () => {
      while (next < urls.length) {
        const n = next++;
        const body = it.file.slice(n * partSize, Math.min((n + 1) * partSize, it.file.size));
        for (let attempt = 1; ; attempt++) {
          try {
            etags[n] = await putPart(urls[n], body, (bytes) => ((sentByPart[n] = bytes), report()), signal);
            break;
          } catch (error) {
            sentByPart[n] = 0;
            if (error instanceof Cancelled || signal.aborted || attempt >= TRIES) throw error;
            await new Promise((r) => setTimeout(r, 2000 * attempt));
          }
        }
      }
    };

    try {
      await Promise.all(Array.from({ length: Math.min(PARALLEL_PARTS, urls.length) }, worker));
    } catch (error) {
      await cancelUploadAction(key, uploadId);
      if (error instanceof Cancelled || signal.aborted) return patch(it.id, { status: "cancelled", message: "Cancelled." });
      return patch(it.id, { status: "failed", message: error instanceof Error ? error.message : "The upload failed." });
    }

    const finished = await finishUploadAction(key, uploadId, etags);
    if (!finished.ok) return patch(it.id, { status: "failed", message: finished.error });
    patch(it.id, { status: "done", sent: it.file.size, message: finished.added ? `Added as ${key}.` : `Uploaded as ${key}; it was already in the library.` });
    router.refresh();
  }

  async function uploadAll() {
    const queue = items.filter((it) => it.status === "ready" || it.status === "failed");
    if (queue.length === 0) return;
    const controller = new AbortController();
    abort.current = controller;
    setRunning(true);
    for (const it of queue) {
      if (controller.signal.aborted) {
        patch(it.id, { status: "cancelled", message: "Cancelled." });
        continue;
      }
      if (it.status === "failed" && !it.codec?.ok) continue;
      await uploadOne(it, controller.signal);
    }
    abort.current = null;
    setRunning(false);
  }

  const waiting = items.filter((it) => it.status === "ready" || (it.status === "failed" && it.codec?.ok));
  const checking = items.some((it) => it.status === "checking");
  const total = waiting.reduce((sum, it) => sum + it.file.size, 0);

  return (
    <section className={`${card} space-y-3 p-5`}>
      <h2 className="font-medium">Upload videos</h2>
      <p className="text-sm text-muted">
        Pick videos on this computer to upload into the bucket <code>{bucket}</code>. They go into the library, on, once they
        finish. Only H.264 MP4 or MOV files are taken; convert H.265 videos first (HandBrake&rsquo;s &ldquo;Fast 1080p30&rdquo;
        preset does it).
      </p>
      <div className="flex flex-wrap gap-2">
        <input
          className={`${input} min-w-48 flex-1`}
          value={folder}
          onChange={(e) => setFolder(e.target.value)}
          list="upload-folders"
          disabled={running}
          placeholder="Folder in the bucket (empty for the top level)"
          aria-label="Folder to upload into"
        />
        <datalist id="upload-folders">
          {folders.map((f) => (
            <option key={f} value={f} />
          ))}
        </datalist>
        <input
          ref={picker}
          type="file"
          multiple
          accept=".mp4,.m4v,.mov,video/mp4,video/quicktime"
          className="hidden"
          onChange={(e) => pick(e.target.files)}
        />
        <button type="button" className={`${buttonSecondary} shrink-0`} disabled={running} onClick={() => picker.current?.click()}>
          Choose videos
        </button>
      </div>

      {items.length > 0 && (
        <ul className="divide-y divide-line rounded-md border border-line text-sm">
          {items.map((it) => {
            const pct = it.file.size ? Math.min(100, Math.floor((it.sent / it.file.size) * 100)) : 0;
            const bad = it.status === "refused" || it.status === "failed";
            return (
              <li key={it.id} className="space-y-1 px-3 py-2">
                <div className="flex items-center gap-3">
                  <span className="min-w-0 flex-1 truncate">{it.file.name}</span>
                  <span className="shrink-0 text-xs text-muted">{size(it.file.size)}</span>
                  <span
                    className={`shrink-0 text-xs font-medium ${
                      bad ? "text-red-600 dark:text-red-400" : it.status === "done" ? "text-emerald-600 dark:text-emerald-400" : "text-muted"
                    }`}
                  >
                    {it.status === "checking"
                      ? "Checking…"
                      : it.status === "uploading"
                        ? `${pct}%`
                        : it.status === "done"
                          ? "Uploaded"
                          : it.status === "cancelled"
                            ? "Cancelled"
                            : it.status === "failed"
                              ? "Failed"
                              : (it.codec?.label ?? "Can't upload")}
                  </span>
                  {!running && it.status !== "done" && (
                    <button
                      type="button"
                      className="shrink-0 text-xs text-muted hover:underline"
                      onClick={() => setItems((list) => list.filter((x) => x.id !== it.id))}
                    >
                      Remove
                    </button>
                  )}
                </div>
                {it.status === "uploading" && (
                  <div className="h-1.5 overflow-hidden rounded bg-line">
                    <div className="h-full bg-accent transition-[width]" style={{ width: `${pct}%` }} />
                  </div>
                )}
                {it.message && <p className={`text-xs ${bad ? "text-red-600 dark:text-red-400" : "text-muted"}`}>{it.message}</p>}
              </li>
            );
          })}
        </ul>
      )}

      {items.length > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          {running ? (
            <button type="button" className={buttonSecondary} onClick={() => abort.current?.abort()}>
              Cancel
            </button>
          ) : (
            <button type="button" className={button} disabled={checking || waiting.length === 0} onClick={uploadAll}>
              {checking
                ? "Checking…"
                : waiting.length === 0
                  ? "Nothing to upload"
                  : `Upload ${waiting.length} video${waiting.length === 1 ? "" : "s"} (${size(total)})`}
            </button>
          )}
          <p className={hint}>Keep this tab open until they finish.</p>
        </div>
      )}
    </section>
  );
}
