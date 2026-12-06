"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import {
  createQuestionAction,
  getUploadTicketAction,
  registerUploadAction,
  saveImageTagsAction,
  updateQuestionAction,
} from "../actions/annotator";
import type { Mark } from "@/server/marks";
import { TypeBadge, VBadge } from "../ui/components";
import CopyQuestion from "../ui/CopyQuestion";
import { questionText } from "../ui/questionText";
import { button, buttonSecondary, card, hint, input, label, select } from "../ui/styles";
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
  subtypes: { id: number; code: string; name: string; verifiability: string; question_type: QuestionType }[];
}

export type QuestionType = "mcq" | "true_false" | "description";

export interface FormImage {
  id: string;
  src: string;
  tagIds: number[];
  /** The video and second a captured frame came from. */
  sourceVideo?: string | null;
  sourceTime?: number | null;
}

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
/**
 * Longest side we upload. Models get at most 1600 px (see imageBytes), so a 4K
 * frame would cost about 4× the upload for detail nobody uses, and uploads go
 * to Cloudinary in the US, which is slow on a weak connection from Dhaka.
 */
const MAX_SIDE = 1920;
const STORED_TYPES = ["image/jpeg", "image/png", "image/webp"];
/** The tag group that changes from frame to frame of one video, matched by name. */
const ROAD_TYPE = /road/i;

/**
 * Re-encodes an image as WebP (quality 0.9), scaled down to MAX_SIDE, before
 * upload. That's about 7× smaller than the PNG frames we tested, with no visible loss.
 * Falls back to JPEG where a browser can't write WebP, and keeps the original
 * if re-encoding wouldn't make it smaller. Formats we don't store (a pasted BMP
 * or GIF, say) are always re-encoded.
 */
async function compress(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const encode = (type: string) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.9));
  let blob = await encode("image/webp");
  if (!blob || blob.type !== "image/webp") blob = await encode("image/jpeg");
  if (!blob) return file;
  return blob.size < file.size || scale < 1 || !STORED_TYPES.includes(file.type) ? blob : file;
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
  const router = useRouter();
  const fileInput = useRef<HTMLInputElement>(null);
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
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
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
  const missingTags = useMemo(() => {
    if (!image) return [];
    return tagGroups.filter((g) => g.required && !g.tags.some((t) => image.tagIds.includes(t.id))).map((g) => g.name);
  }, [image, tagGroups]);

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

  /** Uploads an image and selects it. Resolves true once it's saved. */
  async function upload(file: File, source: VideoFrame["source"] | null = null): Promise<boolean> {
    setError(null);
    if (!file.type.startsWith("image/")) {
      setError("That isn't an image.");
      return false;
    }
    setUploading(true);
    try {
      const blob = await compress(file);
      if (blob.size > MAX_BYTES) throw new Error("That image is over 10 MB even after compression.");
      const ticket = await getUploadTicketAction();
      if ("error" in ticket) throw new Error(ticket.error);

      const form = new FormData();
      for (const [key, value] of Object.entries(ticket.fields)) form.append(key, value);
      const ext = blob.type === "image/webp" ? "webp" : blob.type === "image/png" ? "png" : "jpg";
      form.append("file", new File([blob], `scene.${ext}`, { type: blob.type }));
      if (ticket.mode === "local" && source) form.append("source", JSON.stringify(source));
      const response = await fetch(ticket.url, { method: "POST", body: form });
      const body = await response.json();
      if (!response.ok) throw new Error(body?.error?.message ?? body?.error ?? "Upload failed.");

      let added: FormImage;
      if (ticket.mode === "local") {
        added = { id: body.id, src: `/api/local-images/${body.id}`, tagIds: [] };
      } else {
        const registered = await registerUploadAction({
          public_id: body.public_id,
          version: body.version,
          signature: body.signature,
          width: body.width,
          height: body.height,
          bytes: body.bytes,
          format: body.format,
        }, source);
        if ("error" in registered) throw new Error(registered.error);
        added = { id: registered.id, src: registered.src, tagIds: [] };
      }
      added.sourceVideo = source?.video ?? null;
      added.sourceTime = source?.time ?? null;
      if (source) {
        added.tagIds = carriedTags(source.video);
        if (added.tagIds.length) await saveImageTagsAction(added.id, added.tagIds);
      }
      setImages((list) => [added, ...list]);
      selectImage(added.id);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  /** One tag per group: picking a tag replaces the group's other one. Null clears an optional group. */
  async function chooseTag(group: TagGroupView, tagId: number | null) {
    if (!image) return;
    const others = image.tagIds.filter((t) => !group.tags.some((g) => g.id === t));
    const tagIds = tagId === null ? others : [...others, tagId];
    setImages((list) => list.map((i) => (i.id === image.id ? { ...i, tagIds } : i)));
    await saveImageTagsAction(image.id, tagIds);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setSaved(null);
    if (!imageId) return setError("Choose or upload the image first.");
    if (missingTags.length) return setError(`Tag the image first: ${missingTags.join(", ")}.`);
    if (resubmit && !window.confirm(resubmit)) return;
    if (type === "true_false" && truth < 0) return setError("Mark whether the statement is true or false.");
    if (type === "description" && !answer.trim()) return setError("Write the answer.");
    setSaving(true);
    const payload =
      type === "true_false"
        ? { subtypeId, imageId, prompt, options: ["True", "False"], correctIndex: truth, marks }
        : type === "description"
          ? { subtypeId, imageId, prompt, options: [answer], correctIndex: 0, marks }
          : { subtypeId, imageId, prompt, options, correctIndex: correct, marks };
    const result =
      mode === "create"
        ? await createQuestionAction(assignmentId, payload)
        : await updateQuestionAction(initial.questionId!, payload);
    setSaving(false);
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
      router.refresh();
      return;
    }
    setSaved("Saved. Write the next one — the same image and subtype are still selected (the marks start fresh).");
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
    if (!file || uploading) return;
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
              {topic.subtypes.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} {s.name}
                </option>
              ))}
            </select>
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
                      ✕
                    </button>
                  )}
                </div>
              ))}
              {options.length < 5 && (
                <button type="button" className={buttonSecondary} onClick={() => setOptions((list) => [...list, ""])}>
                  Add option
                </button>
              )}
              <p className={hint}>
                2–5 options. Yes/no questions are just two options. Checkers see the options in a shuffled order.
              </p>
            </div>
          )}
        </section>

        {error && <p className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-600 dark:text-red-400">{error}</p>}
        {saved && <p className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-400">{saved}</p>}
        <button type="submit" disabled={saving || uploading} className={button}>
          {saving ? "Saving…" : mode === "create" ? "Save question" : resubmit ? "Save and resubmit" : "Save changes"}
        </button>
      </div>

      {/* Full width above both columns on large screens, so the video is big enough to pick a frame from. */}
      <div className="lg:order-first lg:col-span-2">
        <VideoFramePicker
          enabled={videosEnabled}
          videos={videos}
          busy={uploading}
          onCapture={(frame) => upload(frame.file, frame.source)}
        />
      </div>

      <div className="space-y-4 lg:sticky lg:top-6 lg:self-start">
        <section className={`${card} space-y-3 p-5`}>
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">Image</span>
            <span className="flex gap-2">
              <button type="button" className={buttonSecondary} disabled={uploading} onClick={pasteFromClipboard}>
                Paste image
              </button>
              <button type="button" className={buttonSecondary} disabled={uploading} onClick={() => fileInput.current?.click()}>
                {uploading ? "Uploading…" : "Upload new"}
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
              <MarkEditor src={image.src} marks={marks} onChange={setMarks} />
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
              Capture a frame from a video, upload a scene, paste one with Ctrl+V (⌘V on a Mac), or pick one you uploaded before.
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
                  <div role="radiogroup" aria-label={g.name} className="mt-1 flex flex-wrap gap-1.5">
                    {[...(g.required ? [] : [{ id: null, name: "None" }]), ...g.tags].map((t) => {
                      const groupIds = g.tags.filter((x) => image.tagIds.includes(x.id)).map((x) => x.id);
                      const on = t.id === null ? groupIds.length === 0 : groupIds.includes(t.id);
                      return (
                        <label
                          key={t.id ?? "none"}
                          className={`flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition ${
                            on ? "border-accent bg-accent/5 text-accent" : "border-line hover:bg-background"
                          }`}
                        >
                          <input
                            type="radio"
                            name={`tag-group-${g.id}`}
                            checked={on}
                            onChange={() => chooseTag(g, t.id)}
                            className="h-3 w-3 accent-[var(--accent)]"
                          />
                          {t.name}
                        </label>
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
                    className={`overflow-hidden rounded border-2 ${i.id === imageId ? "border-accent" : "border-transparent"}`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={i.src} alt="" className="h-14 w-full object-cover" />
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
