"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { actionUser, AuthError, meQuery } from "@/server/auth";
import { nextTaskId, submitBlind, submitJudgment, type CheckView } from "@/server/checks";
import {
  createQuestion,
  deleteQuestion,
  resubmitQuestion,
  setImageTags,
  updateQuestion,
  type QuestionInput,
} from "@/server/questions";
import { videoLink } from "@/server/videoStore";
import type { Result } from "@/server/sprints";
import {
  cleanVideoSource,
  imageSrc,
  registerCloudinaryUpload,
  uploadTicket,
  type CloudinaryUploadResult,
  type UploadTicket,
  type VideoSource,
} from "@/server/storage";
import { getVideo } from "@/server/videos";

/** Every action re-checks the session itself: server actions are reachable by direct POST. */
async function annotator() {
  return actionUser("annotator");
}

function failure(error: unknown): Result {
  if (error instanceof AuthError) return { ok: false, error: error.message };
  console.error(error);
  return { ok: false, error: "Something went wrong. Try again." };
}

export async function getUploadTicketAction(): Promise<UploadTicket | { error: string }> {
  try {
    return uploadTicket((await annotator()).id);
  } catch (error) {
    const result = failure(error);
    return { error: result.ok ? "Uploads are unavailable." : result.error };
  }
}

export async function registerUploadAction(
  result: CloudinaryUploadResult,
  source: VideoSource | null = null,
): Promise<{ id: string; src: string } | { error: string }> {
  try {
    const id = await registerCloudinaryUpload(await meQuery(), result, cleanVideoSource(source));
    // The verified upload result already holds everything the URL needs; no second query.
    return { id, src: imageSrc({ id, storage: "cloudinary", storage_key: result.public_id, version: String(result.version) }, 900) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Upload failed." };
  }
}

/** A link that plays one library video for about an hour. */
export async function videoLinkAction(videoId: number): Promise<{ url: string; expiresAt: number } | { error: string }> {
  try {
    // Together, not one after the other: the video row tells nothing without a valid session.
    const [, video] = await Promise.all([annotator(), getVideo(Number(videoId))]);
    if (!video?.active) return { error: "That video isn't available any more." };
    return await videoLink(video.repo, video.path);
  } catch (error) {
    if (error instanceof AuthError) return { error: error.message };
    return { error: error instanceof Error ? error.message : "Couldn't open the video." };
  }
}

export async function saveImageTagsAction(imageId: string, tagIds: number[]): Promise<Result> {
  try {
    return await setImageTags(await meQuery(), imageId, tagIds.filter(Number.isInteger));
  } catch (error) {
    return failure(error);
  }
}

function cleanInput(raw: QuestionInput): QuestionInput {
  return {
    subtypeId: Number(raw.subtypeId),
    imageId: String(raw.imageId ?? ""),
    prompt: String(raw.prompt ?? ""),
    options: Array.isArray(raw.options) ? raw.options.map(String) : [],
    correctIndex: Number(raw.correctIndex),
    marks: raw.marks,
  };
}

export async function createQuestionAction(assignmentId: number, raw: QuestionInput): Promise<Result> {
  try {
    // One statement, the session check included. No revalidation: every page here is
    // rendered per request, and revalidating would re-render the write page inside this save.
    return await createQuestion(await meQuery(), Number(assignmentId), cleanInput(raw));
  } catch (error) {
    return failure(error);
  }
}

export async function updateQuestionAction(questionId: string, raw: QuestionInput): Promise<Result> {
  try {
    const result = await updateQuestion(await meQuery(), String(questionId), cleanInput(raw));
    // Re-renders the edit page (its status notice) in this same response.
    if (result.ok) refresh();
    return result;
  } catch (error) {
    return failure(error);
  }
}

export async function deleteQuestionAction(questionId: string): Promise<void> {
  const user = await annotator();
  const result = await deleteQuestion(user.id, String(questionId));
  if (!result.ok) throw new Error(result.error);
  redirect("/questions");
}

export async function resubmitQuestionAction(questionId: string): Promise<void> {
  const user = await annotator();
  const result = await resubmitQuestion(user.id, String(questionId));
  if (!result.ok) throw new Error(result.error);
  redirect("/questions");
}

/**
 * Check steps. The session is checked inside the save's own first statement, and
 * the step answers with the task as it now stands: two database round trips in
 * all (see saveStep in server/checks).
 */
export async function submitBlindAction(checkId: string, choice: string, note: string): Promise<Result & { task?: CheckView }> {
  try {
    return await submitBlind(await meQuery(), String(checkId), String(choice), String(note ?? ""));
  } catch (error) {
    return failure(error);
  }
}

export async function submitJudgmentAction(
  checkId: string,
  judgment: string,
  reason: string,
  oddOne: string | null,
): Promise<Result & { task?: CheckView }> {
  try {
    return await submitJudgment(await meQuery(), String(checkId), String(judgment), String(reason ?? ""), oddOne ? String(oddOne) : null);
  } catch (error) {
    return failure(error);
  }
}

export async function goToNextTaskAction(): Promise<void> {
  // One statement; signed out, the queue is empty and the check page sends them to log in.
  const next = await nextTaskId(await meQuery());
  redirect(next ? `/check/${next}` : "/check?done=1");
}
