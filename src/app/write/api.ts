import type { UploadTicket } from "@/server/storage";

/**
 * Requests from the write page to its own /api/write routes. Plain fetches, not
 * server actions, so they run side by side instead of in Next.js's one-at-a-time
 * action queue: an upload never holds up a tag click, a save or opening a video.
 */

/** The JSON a route answered with. Throws a readable error when the network or server fails outright. */
export async function api<T>(url: string, init?: { method?: string; body?: unknown }): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: init?.method ?? "GET",
      headers: init?.body === undefined ? undefined : { "Content-Type": "application/json" },
      body: init?.body === undefined ? undefined : JSON.stringify(init.body),
      cache: "no-store",
    });
  } catch {
    throw new Error("Couldn't reach the server. Check your connection.");
  }
  const body = await response.json().catch(() => null);
  if (body === null) throw new Error(`The server answered ${response.status}.`);
  return body as T;
}

/**
 * Sends a form (POST) or a file (PUT) with upload progress (0 to 1), which fetch
 * can't report. Resolves with the status and parsed JSON body, if any; rejects
 * only when the connection fails.
 */
export function sendWithProgress(
  method: "POST" | "PUT",
  url: string,
  body: FormData | Blob,
  onProgress: (fraction: number) => void,
): Promise<{ ok: boolean; status: number; body: Record<string, unknown> | null }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, url);
    if (body instanceof Blob) xhr.setRequestHeader("Content-Type", body.type);
    xhr.timeout = 180_000;
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    xhr.onload = () => {
      let body = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {}
      resolve({ ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status, body });
    };
    xhr.onerror = () => reject(new Error("The upload was interrupted. Check your connection, then retry."));
    xhr.ontimeout = () => reject(new Error("The upload took too long. Check your connection, then retry."));
    xhr.send(body);
  });
}

// An upload ticket fetched ahead of time, so an image goes straight to storage
// instead of first asking our server for permission. Tickets are good for 15
// minutes; one older than 10 is replaced. Module-level: one per browser tab.
let heldTicket: { at: number; promise: Promise<UploadTicket | { error: string }> } | null = null;

export function prefetchTicket(): void {
  const promise = api<UploadTicket | { error: string }>("/api/write/uploads");
  promise.catch(() => {}); // a failed prefetch is retried when it's needed
  heldTicket = { at: Date.now(), promise };
}

/** The ready ticket (or a fresh one), and starts fetching the next. */
export async function takeTicket(): Promise<UploadTicket> {
  const held = heldTicket && Date.now() - heldTicket.at < 10 * 60_000 ? heldTicket : null;
  prefetchTicket();
  let got = held ? await held.promise.catch(() => null) : null;
  if (!got || "error" in got) got = await api<UploadTicket | { error: string }>("/api/write/uploads");
  if ("error" in got) throw new Error(got.error);
  return got;
}
