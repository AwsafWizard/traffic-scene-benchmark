"use client";

import { useEffect, useEffectEvent, useRef, useState, type CSSProperties, type RefObject } from "react";
import { Spinner } from "../ui/components";
import { Camera, ChevronDown, ChevronUp, Keyboard, StepBack, StepForward, Video } from "lucide-react";
import {
  MediaControlBar,
  MediaController,
  MediaFullscreenButton,
  MediaLoadingIndicator,
  MediaMuteButton,
  MediaPlaybackRateButton,
  MediaPlayButton,
  MediaSeekBackwardButton,
  MediaSeekForwardButton,
  MediaTimeDisplay,
  MediaTimeRange,
  MediaVolumeRange,
} from "media-chrome/react";
import { button, buttonSecondary, card, hint, icon, select } from "../ui/styles";
import { api } from "./api";
import { encodeCanvas, extensionOf, fitted } from "./encode";

/**
 * Plays a video from the admin's library on the write page so the setter can
 * grab a frame from it.
 *
 * A frame is read off the <video> element through a canvas, which the browser
 * only allows when the video is served with CORS headers. Videos live in a
 * private R2 bucket (or, before they were moved, a private Hugging Face repo);
 * our server hands out a signed link to one video at a time (valid about an
 * hour), and both send CORS headers.
 * (YouTube can't be used: its player is a cross-origin iframe no page can read.)
 */

export interface LibraryVideo {
  id: number;
  repo: string;
  path: string;
  name: string;
  folder: string | null;
  /** Frames this setter has captured from it. */
  frames: number;
}

export interface VideoFrame {
  file: File;
  source: { repo: string; video: string; time: number };
}

const FRAME = 1 / 30;
/** The player's keys, shown under it. */
const KEYS: [string[], string][] = [
  [["Space"], "play / pause"],
  [["←", "→"], "5 s"],
  [[",", "."], "1 frame"],
  [["M"], "mute"],
  [["F"], "full screen"],
];
const VIDEO_KEY = "dhakavqa.video";
const OPEN_KEY = "dhakavqa.videoOpen";
const timeKey = (id: number) => `dhakavqa.videoTime.${id}`;

/** localStorage, where the browser allows it. Only for conveniences. */
const store = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string) {
    try {
      localStorage.setItem(key, value);
    } catch {}
  },
};

type Link = { url: string; expiresAt: number };

// Links fetched this visit, by video id. Module-level, so coming back to the write
// page or switching back to a video opens it at once while its link is still good.
const linkCache = new Map<number, Link>();

/** A playable link for one video: from the cache unless it's within 5 minutes of expiring, or `fresh` is asked. */
async function getLink(id: number, fresh = false): Promise<Link | { error: string }> {
  const hit = linkCache.get(id);
  if (!fresh && hit && hit.expiresAt - Date.now() > 5 * 60_000) return hit;
  const result = await api<Link | { error: string }>(`/api/write/videos/${id}/link`);
  if (!("error" in result)) linkCache.set(id, result);
  return result;
}

/**
 * The playback clock. Its own component, listening to the video directly, so the
 * ticks four times a second re-render only this and not the whole picker.
 */
function Clock({ videoRef }: { videoRef: RefObject<HTMLVideoElement | null> }) {
  const [time, setTime] = useState(0);
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    const update = () => setTime(v.currentTime);
    v.addEventListener("timeupdate", update);
    v.addEventListener("seeked", update);
    return () => {
      v.removeEventListener("timeupdate", update);
      v.removeEventListener("seeked", update);
    };
  }, [videoRef]);
  return <span className="ml-auto font-mono text-xs tabular-nums text-muted">{clock(time)}</span>;
}

function clock(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = (seconds % 60).toFixed(1).padStart(4, "0");
  return `${m}:${s}`;
}

export default function VideoFramePicker({
  enabled,
  videos,
  onCapture,
}: {
  /** False when the server has no Hugging Face token. */
  enabled: boolean;
  videos: LibraryVideo[];
  /**
   * Takes the frame (it shows up in the image panel at once) and uploads it in
   * the background; resolves true once it's saved. Capturing never waits on it.
   */
  onCapture: (frame: VideoFrame) => Promise<boolean>;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  // Rendered only in the browser (see QuestionForm), so storage is readable here.
  const [open, setOpen] = useState(() => store.get(OPEN_KEY) !== "0");
  const [videoId, setVideoId] = useState<number | null>(() => {
    const last = Number(store.get(VIDEO_KEY));
    return videos.some((v) => v.id === last) ? last : null;
  });
  const [link, setLink] = useState<Link | null>(null);
  const [loading, setLoading] = useState(() => videoId !== null);
  const [frames, setFrames] = useState(() => new Map(videos.map((v) => [v.id, v.frames])));
  const [error, setError] = useState<string | null>(null);
  // What the player is waiting on, for the overlay: the first frames, more data, or a seek.
  const [playerWait, setPlayerWait] = useState<"loading" | "buffering" | "seeking" | null>(null);
  // Set when the first frames take over 10 s. Every library file is checked to stream, so it's almost always the connection.
  const [slowStart, setSlowStart] = useState(false);
  useEffect(() => {
    if (playerWait !== "loading") return;
    const timer = setTimeout(() => setSlowStart(true), 10_000);
    return () => {
      clearTimeout(timer);
      setSlowStart(false);
    };
  }, [playerWait, link]);
  // The video whose link we want now, so a slow answer for an earlier choice is ignored.
  const wanted = useRef(videoId);
  const [rate, setRate] = useState(1);
  // Only the few hundred ms of encoding block the button; the upload doesn't.
  const [capturing, setCapturing] = useState(false);
  const [lastCapture, setLastCapture] = useState<{ time: number; state: "uploading" | "saved" | "failed" } | null>(null);
  // Where to pick up after a link is swapped for a fresh one, and whether this link was already retried.
  const resumeAt = useRef<number | null>(null);
  const retried = useRef(false);

  const video = videos.find((v) => v.id === videoId) ?? null;
  const src = video && link ? link.url : null;

  const folders = new Map<string | null, LibraryVideo[]>();
  for (const v of videos) folders.set(v.folder, [...(folders.get(v.folder) ?? []), v]);
  const optionLabel = (v: LibraryVideo) => {
    const n = frames.get(v.id) ?? 0;
    return n ? `${v.name} — ${n} frame${n === 1 ? "" : "s"} by you` : v.name;
  };

  /** Gets a playable link. Sets state only if the setter still wants this video when it arrives. */
  function fetchLink(id: number, fresh = false) {
    getLink(id, fresh).then(
      (result) => {
        if (wanted.current !== id) return;
        setLoading(false);
        if ("error" in result) {
          setLink(null);
          setPlayerWait(null);
          setError(result.error);
          return;
        }
        // The server hands out the same link while it has a while left, so a "fresh" one is
        // often the URL the player already has. React then leaves src alone and the player
        // would sit in its error state, so load it again ourselves.
        const v = videoRef.current;
        if (fresh && v && v.getAttribute("src") === result.url) v.load();
        setLink(result);
      },
      (e: Error) => {
        if (wanted.current !== id) return;
        setLoading(false);
        setPlayerWait(null);
        setError(e.message);
      },
    );
  }

  function choose(id: number) {
    wanted.current = id;
    setVideoId(id);
    setLink(null);
    setError(null);
    setPlayerWait(null);
    resumeAt.current = null;
    retried.current = false;
    store.set(VIDEO_KEY, String(id));
    // A cached link plays at once, with no "Opening" flash.
    const hit = linkCache.get(id);
    if (hit && hit.expiresAt - Date.now() > 5 * 60_000) {
      setLoading(false);
      setLink(hit);
      return;
    }
    setLoading(true);
    fetchLink(id);
  }

  // Reopen the video the setter last had.
  const restore = useEffectEvent(() => {
    if (enabled && videoId !== null) fetchLink(videoId);
  });
  useEffect(() => restore(), []);

  /** Moves by `by` seconds; frame steps pause, skips keep playing. */
  function seek(by: number, pause = true) {
    const v = videoRef.current;
    if (!v) return;
    if (pause) v.pause();
    v.currentTime = Math.min(Math.max(0, v.currentTime + by), v.duration || Infinity);
  }

  /**
   * The likeliest failures are the hour-long link running out while the setter
   * was paused, or the connection dropping mid-stream: get a fresh link (or
   * reload the same one) and carry on from the same spot. If that fails too,
   * say whether it's the connection or the file.
   */
  function onVideoError() {
    if (!video) return;
    if (!retried.current) {
      retried.current = true;
      resumeAt.current = videoRef.current?.currentTime || null;
      setPlayerWait("loading");
      fetchLink(video.id, true);
      return;
    }
    setPlayerWait(null);
    const code = videoRef.current?.error?.code;
    setError(
      code === MediaError.MEDIA_ERR_DECODE || code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED
        ? "This video won't play in this browser: its format may not be supported. Tell the admin which video."
        : "The connection to this video dropped. Check your internet, then reload the page.",
    );
  }

  async function capture() {
    const v = videoRef.current;
    if (!v || !video || !v.videoWidth || capturing) return;
    setError(null);
    v.pause();
    setCapturing(true);
    let blob: Blob | null = null;
    try {
      const canvas = document.createElement("canvas");
      Object.assign(canvas, fitted(v.videoWidth, v.videoHeight));
      canvas.getContext("2d")!.drawImage(v, 0, 0, canvas.width, canvas.height);
      // Encoded once, straight to WebP, scaled to MAX_SIDE; the uploader sends it as is.
      blob = await encodeCanvas(canvas);
    } catch {
      blob = null; // a canvas tainted by a video without CORS headers throws here
    } finally {
      setCapturing(false);
    }
    if (!blob) return setError("The browser wouldn't let the page read this video's pixels.");
    const t = Math.round(v.currentTime * 1000) / 1000;
    const { id } = video;
    setLastCapture({ time: t, state: "uploading" });
    // Deliberately not awaited: the setter carries on while the frame uploads.
    onCapture({
      file: new File([blob], `${video.name.replace(/\.[^.]+$/, "")}-${t}s.${extensionOf(blob)}`, { type: blob.type }),
      source: { repo: video.repo, video: video.path, time: t },
    }).then((saved) => {
      setLastCapture((c) => (c?.time === t ? { time: t, state: saved ? "saved" : "failed" } : c));
      if (saved) setFrames((m) => new Map(m).set(id, (m.get(id) ?? 0) + 1));
    });
  }

  // Player keys, anywhere on the page while a video is open, unless the setter is typing.
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    const v = videoRef.current;
    if (!src || !v || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable]")) return;
    const key = event.key.toLowerCase();
    if (key === " " || key === "k") {
      if (v.paused) v.play().catch(() => {});
      else v.pause();
    } else if (key === "arrowleft") seek(-5, false);
    else if (key === "arrowright") seek(5, false);
    else if (key === ",") seek(-FRAME);
    else if (key === ".") seek(FRAME);
    else if (key === "m") v.muted = !v.muted;
    else if (key === "f") {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      else v.closest("media-controller")?.requestFullscreen().catch(() => {});
    } else return;
    event.preventDefault();
  });
  useEffect(() => {
    const handler = (event: KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  function toggle() {
    setOpen((o) => {
      store.set(OPEN_KEY, o ? "0" : "1");
      return !o;
    });
  }

  return (
    <section className={`${card} space-y-3 p-5`}>
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-2 text-sm font-medium">
          <Video className={`${icon} text-accent`} aria-hidden="true" />
          Capture from a video
        </span>
        <button
          type="button"
          className="inline-flex items-center gap-1 text-xs text-muted hover:text-foreground"
          onClick={toggle}
          aria-expanded={open}
        >
          {open ? <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" /> : <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />}
          {open ? "Hide" : "Show"}
        </button>
      </div>

      {open &&
        (!enabled ? (
          <p className={hint}>Video playback isn&apos;t set up yet. Upload or paste images below for now.</p>
        ) : videos.length === 0 ? (
          <p className={hint}>The admin hasn&apos;t added any videos yet. Upload or paste images below for now.</p>
        ) : (
          <>
            <select className={select} aria-label="Video" value={videoId ?? ""} onChange={(e) => choose(Number(e.target.value))}>
              <option value="" disabled>
                Choose a video ({videos.length})
              </option>
              {[...folders.entries()].map(([folder, list]) =>
                folder ? (
                  <optgroup key={folder} label={folder}>
                    {list.map((v) => (
                      <option key={v.id} value={v.id}>{optionLabel(v)}</option>
                    ))}
                  </optgroup>
                ) : (
                  list.map((v) => (
                    <option key={v.id} value={v.id}>{optionLabel(v)}</option>
                  ))
                ),
              )}
            </select>

            {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
            {loading && (
              <div className="flex aspect-video max-h-[70vh] w-full items-center justify-center gap-2 rounded-lg bg-black/90 text-sm text-white/80">
                <Spinner /> Opening the video…
              </div>
            )}

            {video && src && (
              <div className="space-y-2">
                {/* Media Chrome's control bar over the page's own <video>, so frames are still read straight off it. */}
                <MediaController
                  // The page handles the keys (below), so they work without focusing the player first.
                  noHotkeys
                  defaultStreamType="on-demand"
                  className="aspect-video max-h-[70vh] w-full overflow-hidden rounded-lg bg-black"
                  style={
                    {
                      "--media-accent-color": "var(--accent)",
                      "--media-range-bar-color": "var(--accent)",
                      "--media-control-background": "transparent",
                      "--media-control-hover-background": "rgb(255 255 255 / 0.12)",
                      "--media-font-family": "inherit",
                    } as CSSProperties
                  }
                >
                  <video
                    key={video.id}
                    slot="media"
                    ref={videoRef}
                    src={src}
                    crossOrigin="anonymous"
                    playsInline
                    // Buffer ahead as soon as it opens, so play and frame steps don't wait on the network.
                    preload="auto"
                    className="h-full w-full object-contain"
                    onLoadStart={() => setPlayerWait("loading")}
                    onLoadedData={() => setPlayerWait(null)}
                    onWaiting={() => setPlayerWait("buffering")}
                    onSeeking={() => setPlayerWait("seeking")}
                    onSeeked={() => setPlayerWait(null)}
                    onCanPlay={() => setPlayerWait(null)}
                    onLoadedMetadata={(e) => {
                      setError(null);
                      const saved = resumeAt.current ?? Number(store.get(timeKey(video.id)));
                      resumeAt.current = null;
                      if (saved > 0 && saved < e.currentTarget.duration) e.currentTarget.currentTime = saved;
                      e.currentTarget.playbackRate = rate;
                    }}
                    onRateChange={(e) => setRate(e.currentTarget.playbackRate)}
                    onPause={(e) => store.set(timeKey(video.id), String(e.currentTarget.currentTime))}
                    onPlaying={() => {
                      retried.current = false;
                      setPlayerWait(null);
                    }}
                    onError={onVideoError}
                  />
                  <MediaLoadingIndicator slot="centered-chrome" noAutohide />
                  {slowStart && (
                    <p slot="top-chrome" className="m-3 rounded-md bg-black/80 px-3 py-2 text-center text-xs text-white">
                      This video is taking a while to start, likely a slow connection. It plays once enough has
                      loaded. If only this one video does it every time, tell the admin which one.
                    </p>
                  )}
                  <MediaControlBar className="w-full bg-gradient-to-t from-black/80 to-transparent px-1.5 pb-1 pt-6">
                    <MediaPlayButton />
                    <MediaSeekBackwardButton seekOffset={5} />
                    <MediaSeekForwardButton seekOffset={5} />
                    <MediaTimeRange className="flex-1" />
                    <MediaTimeDisplay showDuration />
                    <MediaMuteButton />
                    <MediaVolumeRange className="hidden sm:inline-flex" />
                    <MediaPlaybackRateButton rates={[0.25, 0.5, 1, 1.5, 2, 4]} />
                    <MediaFullscreenButton />
                  </MediaControlBar>
                </MediaController>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button type="button" className={buttonSecondary} onClick={() => seek(-FRAME)} title="Back one frame ( , )"><StepBack className={icon} aria-hidden="true" />1 frame</button>
                  <button type="button" className={buttonSecondary} onClick={() => seek(FRAME)} title="Forward one frame ( . )">1 frame<StepForward className={icon} aria-hidden="true" /></button>
                  <Clock key={video.id} videoRef={videoRef} />
                </div>
                <button type="button" className={`${button} w-full gap-2`} disabled={capturing || playerWait === "seeking" || playerWait === "loading"} onClick={capture}>
                  {capturing ? (
                    <>
                      <Spinner /> Capturing…
                    </>
                  ) : (
                    <>
                      <Camera className={icon} aria-hidden="true" /> Capture this frame
                    </>
                  )}
                </button>
                {lastCapture && (
                  <p
                    role="status"
                    className={`flex items-center gap-1.5 text-xs ${
                      lastCapture.state === "failed" ? "text-red-600 dark:text-red-400" : "text-muted"
                    }`}
                  >
                    {lastCapture.state === "uploading" && <Spinner className="h-3 w-3" />}
                    Frame at {clock(lastCapture.time)}{" "}
                    {lastCapture.state === "uploading"
                      ? "captured and selected. Uploading in the background; you can keep writing."
                      : lastCapture.state === "saved"
                        ? "saved ✓"
                        : "didn't upload. Retry it from the image panel."}
                  </p>
                )}
                <p className={`${hint} flex flex-wrap items-center gap-x-3 gap-y-1.5`}>
                  <Keyboard className="h-3.5 w-3.5" aria-label="Keyboard" />
                  {KEYS.map(([keys, what]) => (
                    <span key={what} className="inline-flex items-center gap-1">
                      {keys.map((k) => (
                        <kbd key={k} className="rounded border border-line bg-surface px-1.5 py-px font-mono text-[11px] text-foreground shadow-[0_1px_0_var(--border)]">
                          {k}
                        </kbd>
                      ))}
                      {what}
                    </span>
                  ))}
                </p>
                <p className={hint}>
                  Pause on the moment you want, fine-tune a frame at a time, then capture. The frame is selected below at
                  once and uploads while you write.
                </p>
              </div>
            )}
          </>
        ))}
    </section>
  );
}
