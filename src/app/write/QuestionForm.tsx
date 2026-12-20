"use client";

import dynamic from "next/dynamic";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import type { Result } from "@/server/sprints";
import { createQuestionAction, updateQuestionAction } from "../actions/annotator";
import type { Mark } from "@/server/marks";
import { Spinner, TypeBadge, VBadge } from "../ui/components";
import CopyQuestion from "../ui/CopyQuestion";
import { questionText } from "../ui/questionText";
import { ClipboardPaste, Image as ImageIcon, Plus, RotateCw, Save, Trash2, Upload, X } from "lucide-react";
import { button, buttonSecondary, card, hint, icon, input, label, select } from "../ui/styles";
import { api, prefetchTicket, sendWithProgress, takeTicket } from "./api";
import { encodeCanvas, extensionOf, MAX_SIDE, thumbnail } from "./encode";
import MarkEditor from "./MarkEditor";
import { PICK_COOKIE } from "./pickCookie";
import type { LibraryVideo, VideoFrame } from "./VideoFramePicker";

// Browser-only: it reads localStorage as it renders and has nothing to show before then.
const VideoFramePicker = dynamic(() => import("./VideoFramePicker"), { ssr: false });

export interface FormTopic {
  assignmentId: number;
  label: string;
  written: number;
  target: number;
  /** An expert's open topic: any subtype, up to the sprint's quota. */
  expert?: boolean;
  /** category: the subtype's type, e.g. "3. Signs", to group a long list by. */
  subtypes: { id: number; code: string; name: string; verifiability: string; question_type: QuestionType; category?: string }[];
}

export type QuestionType = "mcq" | "true_false" | "description";

/** Subtypes grouped by their type, in the order they come. */
function byCategory(subtypes: FormTopic["subtypes"]): [string, FormTopic["subtypes"]][] {
  const groups = new Map<string, FormTopic["subtypes"]>();
  for (const s of subtypes) groups.set(s.category ?? "", [...(groups.get(s.category ?? "") ?? []), s]);
  return [...groups];
}

export interface FormImage {
  id: string;
  src: string;
  /** A small copy for the picker grid; without one the grid shows `src`. */
  thumb?: string;
  tagIds: number[];
  /** The video and second a captured frame came from. */
  sourceVideo?: string | null;
  sourceTime?: number | null;
  /** Set while an image added on this page is still on its way to storage. */
  status?: "uploading" | "failed";
  /** How far the upload is, 0 to 1; unset while the image is still being prepared. */
  progress?: number;
  /** Why the upload failed. */
  error?: string;
}

/** Id prefix of an image shown on the page but not saved yet; swapped for the real id once it is. */
const PENDING = "pending:";

interface TagGroupView {
  id: number;
  name: string;
  required: boolean;
  tags: { id: number; name: string }[];
}

interface Initial {
  assignmentId: number;
  subtypeId: number;
  imageId?: string;
  prompt?: string;
  /** The type the question was saved with, which says how to read the fields below. */
  questionType?: QuestionType;
  options?: string[];
  correctIndex?: number;
  /** Boxes and pen strokes drawn on the image for this question. */
  marks?: Mark[];
  questionId?: string;
}

const MAX_BYTES = 10 * 1024 * 1024;
/** The tag group that changes from frame to frame of one video, matched by name. */
const ROAD_TYPE = /road/i;
const STORED_TYPES = ["image/jpeg", "image/png", "image/webp"];

/**
 * Re-encodes an uploaded or pasted image as WebP (see encodeCanvas), capped at
 * MAX_SIDE. Keeps the original if re-encoding wouldn't make it smaller. Formats
 * we don't store (a pasted BMP or GIF, say) are always re-encoded.
 */
async function compress(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await encodeCanvas(canvas);
  if (!blob) return file;
  return blob.size < file.size || scale < 1 || !STORED_TYPES.includes(file.type) ? blob : file;
}

/** What an uploading image is doing: preparing, sending (with percent), or being recorded. */
function uploadLabel(progress: number | undefined): string {
  if (progress === undefined) return "Preparing…";
  if (progress >= 1) return "Finishing…";
  return `Uploading ${Math.round(progress * 100)}%`;
}

/** A thin progress bar; with no value yet it pulses to say work has started. */
function ProgressLine({ value, className = "" }: { value: number | undefined; className?: string }) {
  return (
    <span aria-hidden="true" className={`block h-1 overflow-hidden bg-black/30 ${className}`}>
      <span
        className={`block h-full bg-accent transition-[width] duration-200 ${value === undefined ? "w-1/4 animate-pulse" : ""}`}
        style={value === undefined ? undefined : { width: `${Math.max(4, Math.round(value * 100))}%` }}
      />
    </span>
  );
}

function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(1).padStart(4, "0")}`;
}

/** The first image on the clipboard of a paste event, if there is one. */
function pastedImage(data: DataTransfer | null): File | null {
  for (const item of Array.from(data?.items ?? [])) {
    if (item.kind === "file" && item.type.startsWith("image/")) return item.getAsFile();
  }
  return null;
}

export default function QuestionForm({
  mode,
  topics,
  images: initialImages,
  tagGroups,
  initial,
  resubmit,
  videosEnabled,
  videos,
}: {
  mode: "create" | "edit";
  topics: FormTopic[];
  images: FormImage[];
  tagGroups: TagGroupView[];
  initial: Initial;
  /** Saving this edit also resubmits the question; asked to confirm with this text. */
  resubmit?: string;
  /** False when the server can't play library videos (no Hugging Face token). */
  videosEnabled: boolean;
  /** The admin's video library, for capturing frames. */
  videos: LibraryVideo[];
}) {
  // Frames can only be captured once video playback is set up and the admin has turned on at least one video.
  const canCapture = videosEnabled && videos.length > 0;
  const fileInput = useRef<HTMLInputElement>(null);
  const promptBox = useRef<HTMLTextAreaElement>(null);
  const [assignmentId, setAssignmentId] = useState(initial.assignmentId);
  const [subtypeId, setSubtypeId] = useState(initial.subtypeId);
  const [images, setImages] = useState(initialImages);
  const [imageId, setImageId] = useState<string | null>(initial.imageId ?? null);
  const [marks, setMarks] = useState<Mark[]>(initial.marks ?? []);
  const [prompt, setPrompt] = useState(initial.prompt ?? "");
  // Each type keeps its own answer, so switching subtype back and forth loses nothing.
  const savedAs = initial.questionType ?? "mcq";
  const [options, setOptions] = useState<string[]>(savedAs === "mcq" ? (initial.options ?? ["", ""]) : ["", ""]);
  const [correct, setCorrect] = useState<number>(savedAs === "mcq" ? (initial.correctIndex ?? -1) : -1);
  const [truth, setTruth] = useState<number>(savedAs === "true_false" ? (initial.correctIndex ?? -1) : -1);
  const [answer, setAnswer] = useState<string>(
    savedAs === "description" ? (initial.options?.[0] ?? "") : (initial.options?.[initial.correctIndex ?? -1] ?? ""),
  );
  const [saving, setSaving] = useState(false);
  // True while a save waits for its image to finish uploading.
  const [waitingForImage, setWaitingForImage] = useState(false);
  // Per pending image: its upload (resolving to the saved id, or null), the file
  // to resend on retry, and tags picked before it had an id to save them under.
  const uploads = useRef(new Map<string, Promise<string | null>>());
  const sources = useRef(new Map<string, { file: File; source: VideoFrame["source"] | null }>());
  const pendingTags = useRef(new Map<string, number[]>());
  const pendingCount = useRef(0);
  // Fetch an upload ticket as the page opens, so the first image goes straight to storage.
  useEffect(() => prefetchTicket(), []);
  // Each image's tag saves run in order, so an earlier click can never land after a later one.
  const tagSaves = useRef(new Map<string, Promise<void>>());
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [showAllImages, setShowAllImages] = useState(false);
  // Questions written on this page since it loaded, per topic: saves skip a full page refresh.
  const [writtenHere, setWrittenHere] = useState<Record<number, number>>({});

  /** Picks a topic and subtype and remembers them for the next visit. */
  function pick(nextAssignmentId: number, nextSubtypeId: number) {
    setAssignmentId(nextAssignmentId);
    setSubtypeId(nextSubtypeId);
    if (mode === "create") {
      document.cookie = `${PICK_COOKIE}=${nextAssignmentId}.${nextSubtypeId}; path=/write; max-age=31536000; samesite=lax`;
    }
  }

  const topic = topics.find((t) => t.assignmentId === assignmentId) ?? topics[0];
  const subtype = topic.subtypes.find((s) => s.id === subtypeId);
  const type: QuestionType = subtype?.question_type ?? "mcq";
  const image = images.find((i) => i.id === imageId) ?? null;

  /** Selects an image. Marks were drawn on the old one, so they don't carry over. */
  function selectImage(id: string) {
    if (id !== imageId) setMarks([]);
    setImageId(id);
  }

  /**
   * Tags for a new frame of `video`, copied from the latest tagged frame of the same
   * video: view, time of day, weather and so on don't change within one video. Road
   * type does, so it's left for the setter to pick on every frame.
   */
  function carriedTags(video: string): number[] {
    const previous = images.find((i) => i.sourceVideo === video && i.tagIds.length > 0);
    if (!previous) return [];
    const kept = tagGroups.filter((g) => !ROAD_TYPE.test(g.name)).flatMap((g) => g.tags.map((t) => t.id));
    return previous.tagIds.filter((id) => kept.includes(id));
  }
  const missingTags = useMemo(() => {
    if (!image) return [];
    return tagGroups.filter((g) => g.required && !g.tags.some((t) => image.tagIds.includes(t.id))).map((g) => g.name);
  }, [image, tagGroups]);

  /**
   * Shows the image and selects it at once, then uploads it in the background, so
   * the setter can tag it and write the question meanwhile. Resolves true once
   * it's saved. Saving the question waits for it only if it's still uploading.
   */
  function upload(file: File, source: VideoFrame["source"] | null = null): Promise<boolean> {
    setError(null);
    setSaved(null);
    if (fileInput.current) fileInput.current.value = "";
    if (!file.type.startsWith("image/")) {
      setError("That isn't an image.");
      return Promise.resolve(false);
    }
    const tempId = `${PENDING}${++pendingCount.current}`;
    sources.current.set(tempId, { file, source });
    // shortcut: preview blob URLs live until the page closes; fine for a session's worth of images.
    // A frame takes the tags of the latest frame of its video at once; they're saved
    // with any picked meanwhile, as soon as the upload has an id.
    const carried = source ? carriedTags(source.video) : [];
    if (carried.length) pendingTags.current.set(tempId, carried);
    const preview: FormImage = {
      id: tempId,
      src: URL.createObjectURL(file),
      tagIds: carried,
      sourceVideo: source?.video ?? null,
      sourceTime: source?.time ?? null,
      status: "uploading",
    };
    setImages((list) => [preview, ...list]);
    selectImage(tempId);
    return send(tempId);
  }

  /** Uploads one pending image. Also used to retry a failed one. */
  function send(tempId: string): Promise<boolean> {
    const { file, source } = sources.current.get(tempId)!;
    const job = (async (): Promise<string | null> => {
      let id: string;
      try {
        // Captured frames arrive already encoded by the picker; files and pastes are shrunk here.
        const blob = source ? file : await compress(file);
        if (blob.size > MAX_BYTES) throw new Error("That image is over 10 MB even after compression.");
        const ticket = await takeTicket();
        const setProgress = (progress: number) =>
          setImages((list) => list.map((i) => (i.id === tempId ? { ...i, progress } : i)));

        if (ticket.mode === "local") {
          const form = new FormData();
          form.append("file", new File([blob], `scene.${extensionOf(blob)}`, { type: blob.type }));
          if (source) form.append("source", JSON.stringify(source));
          setProgress(0);
          const response = await sendWithProgress("POST", ticket.url, form, setProgress);
          const body = (response.body ?? {}) as { error?: string; id?: string };
          if (!response.ok) throw new Error(body.error ?? `Upload failed (${response.status}).`);
          id = String(body.id);
        } else {
          // The image and a small copy for lists go to R2 side by side; then our server checks both arrived.
          const { thumb, width, height } = await thumbnail(blob);
          setProgress(0);
          const [response, thumbResponse] = await Promise.all([
            sendWithProgress("PUT", ticket.url, blob, setProgress),
            sendWithProgress("PUT", ticket.thumbUrl, thumb, () => {}),
          ]);
          if (!response.ok || !thumbResponse.ok) {
            throw new Error(`Storage refused the upload (${response.ok ? thumbResponse.status : response.status}).`);
          }
          const registered = await api<{ id: string; src: string } | { error: string }>("/api/write/uploads", {
            method: "POST",
            body: { upload: { key: ticket.key, width, height }, source },
          });
          if ("error" in registered) throw new Error(registered.error);
          id = registered.id;
        }
      } catch (e) {
        const message = e instanceof Error && e.message ? e.message : "Upload failed.";
        setImages((list) => list.map((i) => (i.id === tempId ? { ...i, status: "failed", error: message } : i)));
        return null;
      }

      // Swap the placeholder for the saved image. It keeps its local preview, so nothing reloads.
      sources.current.delete(tempId);
      setImages((list) =>
        list.map((i) => (i.id === tempId ? { ...i, id, status: undefined, progress: undefined, error: undefined } : i)),
      );
      setImageId((current) => (current === tempId ? id : current));
      // Tags picked while it uploaded are saved before this resolves, so a waiting save sees them.
      const tags = pendingTags.current.get(tempId);
      pendingTags.current.delete(tempId);
      if (tags?.length) {
        try {
          await saveTags(id, tags);
        } catch (e) {
          setError(`The image uploaded, but its tags didn't save (${(e as Error).message}). Pick them again.`);
        }
      }
      return id;
    })();
    uploads.current.set(tempId, job);
    return job.then(Boolean);
  }

  /** Saves an image's tags after any save for it still in flight. Rejects if this one fails. */
  function saveTags(imageId: string, tagIds: number[]): Promise<void> {
    const run = (tagSaves.current.get(imageId) ?? Promise.resolve())
      .catch(() => {}) // an earlier failure was already reported by its own click
      .then(async () => {
        const result = await api<Result>(`/api/write/images/${imageId}/tags`, { method: "PUT", body: { tagIds } });
        // "Still needed: …" means the tags were saved and other required groups are
        // still empty, which is normal mid-tagging. Treating it as a failure rolled
        // back the first required tag picked, so View and Time of day undid each other.
        if (!result.ok && !result.error.startsWith("Still needed")) throw new Error(result.error);
      });
    tagSaves.current.set(imageId, run);
    return run;
  }

  function retry(tempId: string) {
    setError(null);
    setImages((list) =>
      list.map((i) => (i.id === tempId ? { ...i, status: "uploading", progress: undefined, error: undefined } : i)),
    );
    send(tempId);
  }

  function discard(tempId: string) {
    const gone = images.find((i) => i.id === tempId);
    if (gone) URL.revokeObjectURL(gone.src);
    for (const map of [uploads.current, sources.current, pendingTags.current]) map.delete(tempId);
    setImages((list) => list.filter((i) => i.id !== tempId));
    if (imageId === tempId) setMarks([]);
    setImageId((current) => (current === tempId ? null : current));
  }

  /** One tag per group: picking a tag replaces the group's other one. Null clears an optional group. */
  async function chooseTag(group: TagGroupView, tagId: number | null) {
    if (!image) return;
    const others = image.tagIds.filter((t) => !group.tags.some((g) => g.id === t));
    const tagIds = tagId === null ? others : [...others, tagId];
    const before = image.tagIds;
    const setTags = (ids: number[]) => setImages((list) => list.map((i) => (i.id === image.id ? { ...i, tagIds: ids } : i)));
    setTags(tagIds);
    // A "Tag the image first" from an earlier save is out of date once a tag is picked.
    setError((e) => (e?.startsWith("Tag the image first") ? null : e));
    // Not saved yet: the upload saves these once the image has an id.
    if (image.status) return void pendingTags.current.set(image.id, tagIds);
    try {
      await saveTags(image.id, tagIds);
    } catch (e) {
      // Put the old tags back, unless another click has changed them since.
      setImages((list) =>
        list.map((i) => (i.id === image.id && i.tagIds.join() === tagIds.join() ? { ...i, tagIds: before } : i)),
      );
      setError(`Couldn't save the tag: ${(e as Error).message || "network error"}. Try again.`);
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setError(null);
    setSaved(null);
    if (!imageId) return setError("Choose or upload the image first.");
    if (image?.status === "failed") return setError("The image didn't upload. Retry it, or choose another one.");
    if (missingTags.length) return setError(`Tag the image first: ${missingTags.join(", ")}.`);
    if (resubmit && !window.confirm(resubmit)) return;
    if (type === "true_false" && truth < 0) return setError("Mark whether the statement is true or false.");
    if (type === "description" && !answer.trim()) return setError("Write the answer.");
    setSaving(true);
    let result: Awaited<ReturnType<typeof createQuestionAction>>;
    try {
      // The one place that has to wait for an upload: the question needs the image's saved id.
      let savedImageId: string | null = imageId;
      if (imageId.startsWith(PENDING)) {
        setWaitingForImage(true);
        savedImageId = (await uploads.current.get(imageId)) ?? null;
        setWaitingForImage(false);
        if (!savedImageId) return setError("The image didn't upload. Retry it, or choose another one.");
      }
      // The server checks the image's tags, so let any tag save still in flight land first.
      await tagSaves.current.get(savedImageId)?.catch(() => {});
      const payload =
        type === "true_false"
          ? { subtypeId, imageId: savedImageId, prompt, options: ["True", "False"], correctIndex: truth, marks }
          : type === "description"
            ? { subtypeId, imageId: savedImageId, prompt, options: [answer], correctIndex: 0, marks }
            : { subtypeId, imageId: savedImageId, prompt, options, correctIndex: correct, marks };
      result =
        mode === "create"
          ? await createQuestionAction(assignmentId, payload)
          : await updateQuestionAction(initial.questionId!, payload);
    } catch {
      // Network drop or server crash: everything typed stays on screen to save again.
      return setError("Couldn't reach the server. Your question is still here; try saving again.");
    } finally {
      setSaving(false);
      setWaitingForImage(false);
    }
    if (!result.ok) return setError(result.error);
    if (mode === "edit") {
      const rechecking = "rechecking" in result ? result.rechecking : undefined;
      setSaved(
        rechecking === true
          ? "Saved and resubmitted. The checkers will answer it again."
          : rechecking === false
            ? "Saved and sent to the admin for review."
            : "Changes saved.",
      );
      return;
    }
    setSaved("Saved. Write the next one — the same image and subtype are still selected (the marks start fresh).");
    promptBox.current?.focus();
    setWrittenHere((w) => ({ ...w, [assignmentId]: (w[assignmentId] ?? 0) + 1 }));
    setPrompt("");
    setOptions(["", ""]);
    setCorrect(-1);
    setTruth(-1);
    setAnswer("");
    setMarks([]);
  }

  // Ctrl+V / ⌘V anywhere on the page uploads a copied image. Pastes without an
  // image (ordinary text into the question or options) are left alone.
  const onPaste = useEffectEvent((event: ClipboardEvent) => {
    const file = pastedImage(event.clipboardData);
    if (!file) return;
    event.preventDefault();
    upload(file);
  });
  useEffect(() => {
    const handler = (event: ClipboardEvent) => onPaste(event);
    window.addEventListener("paste", handler);
    return () => window.removeEventListener("paste", handler);
  }, []);

  /** For the button: reads the clipboard directly, where the browser allows it. */
  async function pasteFromClipboard() {
    setError(null);
    try {
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((t) => t.startsWith("image/"));
        if (type) return upload(new File([await item.getType(type)], `pasted.${type.split("/")[1]}`, { type }));
      }
      setError("There's no image on the clipboard. Copy one first.");
    } catch {
      setError("The browser didn't allow reading the clipboard. Press Ctrl+V (⌘V on a Mac) instead.");
    }
  }

  // The "Saved" note clears itself; errors stay until dealt with.
  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(null), 5000);
    return () => clearTimeout(timer);
  }, [saved]);

  // Leaving mid-upload would lose the image: let the browser ask first.
  const uploadsInFlight = images.some((i) => i.status === "uploading");
  useEffect(() => {
    if (!uploadsInFlight) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [uploadsInFlight]);

  const visibleImages = showAllImages ? images : images.slice(0, 11);

  return (
    <form onSubmit={submit} className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="space-y-5">
        <section className={`${card} space-y-4 p-5`}>
          {mode === "create" && topics.length > 1 && (
            <div>
              <label className={label} htmlFor="topic">Topic</label>
              <select
                id="topic"
                className={select}
                value={assignmentId}
                onChange={(e) => {
                  const next = topics.find((t) => t.assignmentId === Number(e.target.value))!;
                  pick(next.assignmentId, next.subtypes[0]?.id ?? 0);
                }}
              >
                {topics.map((t) => (
                  <option key={t.assignmentId} value={t.assignmentId}>
                    {t.label} — {t.written + (writtenHere[t.assignmentId] ?? 0)}/{t.target}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className={label} htmlFor="subtype">Subtype</label>
            <select id="subtype" className={select} value={subtypeId} onChange={(e) => pick(topic.assignmentId, Number(e.target.value))}>
              {new Set(topic.subtypes.map((s) => s.category)).size > 1
                ? // Subtypes from several types (an expert's open topic): grouped by type.
                  byCategory(topic.subtypes).map(([category, list]) => (
                    <optgroup key={category} label={category}>
                      {list.map((s) => <option key={s.id} value={s.id}>{s.code} {s.name}</option>)}
                    </optgroup>
                  ))
                : topic.subtypes.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code} {s.name}
                    </option>
                  ))}
            </select>
            {topic.expert && mode === "create" && (
              <p className={hint}>
                Any type is open to you. Question {Math.min(topic.target, topic.written + (writtenHere[topic.assignmentId] ?? 0) + 1)} of{" "}
                {topic.target}: you score for each AI model your accepted question fools, more where that model is usually right.
              </p>
            )}
            {subtype && (
              <p className={`${hint} flex flex-wrap items-center gap-2`}>
                <TypeBadge type={subtype.question_type} long />
                <VBadge v={subtype.verifiability} long />
                {subtype.verifiability === "V" && "One other annotator will check it."}
                {subtype.verifiability === "C" &&
                  (type === "description"
                    ? "Two other annotators will answer it blind, then each judge whether your answer is right."
                    : "Two other annotators will answer it blind; all three must agree.")}
                {subtype.verifiability === "I" && "Two other annotators will judge whether your answer is reasonable."}
              </p>
            )}
          </div>
        </section>

        <section className={`${card} space-y-4 p-5`}>
          <div>
            <label className={label} htmlFor="prompt">{type === "true_false" ? "Statement" : "Question"}</label>
            <textarea
              ref={promptBox}
              id="prompt"
              rows={3}
              className={input}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={
                type === "true_false"
                  ? "e.g. The bus in the right lane is blocking the crosswalk."
                  : type === "description"
                    ? "e.g. Why has the traffic on the left stopped?"
                    : "e.g. How many rickshaws are waiting at the stop line?"
              }
            />
          </div>
          {type === "true_false" && (
            <div>
              <span className={label}>Is the statement true or false?</span>
              <div className="grid grid-cols-2 gap-2">
                {["True", "False"].map((t, i) => (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={truth === i}
                    onClick={() => setTruth(i)}
                    className={`rounded-lg border p-3 text-sm font-medium transition ${
                      truth === i ? "border-accent bg-accent/5 text-accent" : "border-line bg-surface hover:bg-background"
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
              <p className={hint}>Checkers see the statement and answer True or False themselves.</p>
            </div>
          )}
          {type === "description" && (
            <div>
              <label className={label} htmlFor="answer">Answer</label>
              <textarea
                id="answer"
                rows={3}
                className={input}
                value={answer}
                onChange={(e) => setAnswer(e.target.value)}
                placeholder="The answer, in a sentence or two."
              />
              <p className={hint}>
                Checkers write their own answer without seeing yours, then judge whether the two mean the same.
              </p>
            </div>
          )}
          {type === "mcq" && (
            <div className="space-y-2">
              <span className={label}>Options — mark the correct one</span>
              {options.map((option, i) => (
                <div key={i} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="correct"
                    aria-label={`Option ${i + 1} is correct`}
                    checked={correct === i}
                    onChange={() => setCorrect(i)}
                    className="h-4 w-4 accent-[var(--accent)]"
                  />
                  <input
                    className={input}
                    value={option}
                    placeholder={`Option ${i + 1}`}
                    onChange={(e) => setOptions((list) => list.map((o, j) => (j === i ? e.target.value : o)))}
                  />
                  {options.length > 2 && (
                    <button
                      type="button"
                      className="px-2 text-muted hover:text-foreground"
                      aria-label={`Remove option ${i + 1}`}
                      onClick={() => {
                        setOptions((list) => list.filter((_, j) => j !== i));
                        setCorrect((c) => (c === i ? -1 : c > i ? c - 1 : c));
                      }}
                    >
                      <X className={icon} aria-hidden="true" />
                    </button>
                  )}
                </div>
              ))}
              {options.length < 5 && (
                <button type="button" className={buttonSecondary} onClick={() => setOptions((list) => [...list, ""])}>
                  <Plus className={icon} aria-hidden="true" /> Add option
                </button>
              )}
              <p className={hint}>
                2–5 options. Yes/no questions are just two options. Checkers see the options in a shuffled order.
              </p>
            </div>
          )}
        </section>

        {error && <p role="alert" className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-600 dark:text-red-400">{error}</p>}
        {saved && (
          <p
            role="status"
            className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 transition-opacity dark:text-emerald-400"
          >
            ✓ {saved}
          </p>
        )}
        <button type="submit" disabled={saving} className={`${button} gap-2`}>
          {saving ? <Spinner /> : <Save className={icon} aria-hidden="true" />}
          {waitingForImage
            ? "Finishing the image upload…"
            : saving
              ? "Saving…"
              : mode === "create"
                ? "Save question"
                : resubmit
                  ? "Save and resubmit"
                  : "Save changes"}
        </button>
      </div>

      {/* Full width above both columns on large screens, so the video is big enough to pick a frame from.
          Left out entirely until video is set up and the admin has turned some on. */}
      {canCapture && (
        <div className="lg:order-first lg:col-span-2">
          <VideoFramePicker
            enabled={videosEnabled}
            videos={videos}
            onCapture={(frame) => upload(frame.file, frame.source)}
          />
        </div>
      )}

      <div className="space-y-4 lg:sticky lg:top-6 lg:self-start">
        <section className={`${card} space-y-3 p-5`}>
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-sm font-medium">
              <ImageIcon className={`${icon} text-accent`} aria-hidden="true" />
              Image
            </span>
            <span className="flex gap-2">
              <button type="button" className={buttonSecondary} onClick={pasteFromClipboard}>
                <ClipboardPaste className={icon} aria-hidden="true" /> Paste image
              </button>
              <button type="button" className={buttonSecondary} onClick={() => fileInput.current?.click()}>
                <Upload className={icon} aria-hidden="true" /> Upload new
              </button>
            </span>
            <input
              ref={fileInput}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])}
            />
          </div>
          {image ? (
            <figure>
              <div className="relative">
                <MarkEditor src={image.src} marks={marks} onChange={setMarks} />
                {image.status === "uploading" && (
                  <>
                    <span
                      role="status"
                      className="absolute left-2 top-2 inline-flex items-center gap-1.5 rounded-full bg-black/70 px-2.5 py-1 text-xs tabular-nums text-white"
                    >
                      <Spinner className="h-3 w-3" /> {uploadLabel(image.progress)}
                    </span>
                    {/* Along the image's top edge: the mark tools sit below the image, inside this box. */}
                    <ProgressLine value={image.progress} className="absolute inset-x-0 top-0 rounded-t-lg" />
                  </>
                )}
              </div>
              {image.status === "failed" && (
                <div
                  role="alert"
                  className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-600 dark:text-red-400"
                >
                  <span className="min-w-0 flex-1">Upload failed: {image.error}</span>
                  <button type="button" className={buttonSecondary} onClick={() => retry(image.id)}>
                    <RotateCw className={icon} aria-hidden="true" /> Retry
                  </button>
                  <button type="button" className={buttonSecondary} onClick={() => discard(image.id)}>
                    <Trash2 className={icon} aria-hidden="true" /> Remove
                  </button>
                </div>
              )}
              {image.sourceVideo && (
                <figcaption className={hint}>
                  Frame from {image.sourceVideo} at {clock(image.sourceTime ?? 0)}
                </figcaption>
              )}
              <div className="mt-2">
                <CopyQuestion
                  src={image.src}
                  text={questionText(type, prompt.trim(), options.map((o) => o.trim()).filter(Boolean))}
                  marks={marks}
                />
              </div>
            </figure>
          ) : (
            <p className="rounded-lg border border-dashed border-line p-6 text-center text-sm text-muted">
              {canCapture ? "Capture a frame from a video, upload a scene" : "Upload a scene"}, paste one with Ctrl+V (⌘V on a Mac), or pick one you
              uploaded before.
            </p>
          )}

          {image && (
            <div className="space-y-2">
              {tagGroups.map((g) => (
                <div key={g.id}>
                  <div className="text-xs font-medium">
                    {g.name}
                    {g.required && <span className="text-red-500"> *</span>}
                  </div>
                  {/* Buttons, not radio inputs inside labels: on iPad Safari a tapped tag
                      flipped back off a moment later. A button has no native checked state
                      to disagree with React's, and type="button" can't submit the form. */}
                  <div role="radiogroup" aria-label={g.name} className="mt-1 flex flex-wrap gap-1.5">
                    {[...(g.required ? [] : [{ id: null, name: "None" }]), ...g.tags].map((t) => {
                      const groupIds = g.tags.filter((x) => image.tagIds.includes(x.id)).map((x) => x.id);
                      const on = t.id === null ? groupIds.length === 0 : groupIds.includes(t.id);
                      return (
                        <button
                          key={t.id ?? "none"}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          onClick={() => !on && chooseTag(g, t.id)}
                          className={`flex touch-manipulation items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition ${
                            on ? "border-accent bg-accent/5 text-accent" : "border-line hover:bg-background"
                          }`}
                        >
                          <span
                            aria-hidden
                            className={`h-3 w-3 shrink-0 rounded-full border ${
                              on ? "border-accent bg-accent shadow-[inset_0_0_0_2px_var(--background)]" : "border-muted"
                            }`}
                          />
                          {t.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
              {missingTags.length > 0 && <p className="text-xs text-amber-600">Still needed: {missingTags.join(", ")}</p>}
            </div>
          )}

          {images.length > 0 && (
            <div>
              <div className="mb-1.5 text-xs text-muted">Your images</div>
              <div className="grid grid-cols-4 gap-1.5">
                {visibleImages.map((i) => (
                  <button
                    key={i.id}
                    type="button"
                    onClick={() => selectImage(i.id)}
                    aria-pressed={i.id === imageId}
                    aria-label={i.status === "uploading" ? "Image, uploading" : i.status === "failed" ? "Image, upload failed" : "Image"}
                    className={`relative overflow-hidden rounded border-2 ${
                      i.status === "failed" ? "border-red-500" : i.id === imageId ? "border-accent" : "border-transparent"
                    }`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={i.thumb ?? i.src} alt="" loading="lazy" className={`h-14 w-full object-cover ${i.status ? "opacity-60" : ""}`} />
                    {i.status === "uploading" && (
                      <>
                        <span className="absolute inset-0 flex items-center justify-center text-white drop-shadow">
                          <Spinner />
                        </span>
                        <ProgressLine value={i.progress} className="absolute inset-x-0 bottom-0" />
                      </>
                    )}
                    {i.status === "failed" && (
                      <span className="absolute inset-0 flex items-center justify-center text-lg font-bold text-red-600">!</span>
                    )}
                  </button>
                ))}
                {images.length > 11 && !showAllImages && (
                  <button type="button" className="rounded border border-line text-xs text-muted" onClick={() => setShowAllImages(true)}>
                    +{images.length - 11} more
                  </button>
                )}
              </div>
            </div>
          )}
        </section>
      </div>
    </form>
  );
}
