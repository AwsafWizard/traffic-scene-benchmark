"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { audit } from "@/server/audit";
import { actionUser, AuthError } from "@/server/auth";
import { sql } from "@/server/db";
import { deleteConnection, listRemoteModels, saveConnection } from "@/server/connections";
import { deleteModel, recordManualAnswer, runModelApi, saveModel } from "@/server/models";
import { adminDeleteQuestion, adminQuestionIds, recordAdminAnswer, reviewQuestion, saveQuestionStar, type ReviewAction } from "@/server/questions";
import { saveTrace } from "@/server/traces";
import { transferQuestions } from "@/server/transfer";
import {
  addAssignment,
  addSprintGrounder,
  closeSprint,
  createSprint,
  drawModelSample,
  drawSprintCheckers,
  pauseSprint,
  removeAssignment,
  removeSprintGrounder,
  resumeSprint,
  setQuestionChecker,
  setSprintDeadlines,
  setSprintTeam,
  startVerification,
  startWriting,
  stopWriting,
  reopenWriting,
  syncWrittenVerifiability,
  updateAssignmentTarget,
  updateSprint,
} from "@/server/sprints";
import {
  deleteCategory,
  deleteSubtype,
  moveQuestionToSubtype,
  saveCategory,
  saveSubtype,
  saveTag,
  saveTagGroup,
} from "@/server/taxonomy";
import { listRepoVideos, parseRepo } from "@/server/hf";
import { isR2Repo, listR2Videos, r2Repo } from "@/server/r2";
import { abortUpload, completeUpload, r2UploadConfigured, startUpload, uploadKey } from "@/server/r2Upload";
import { addStore } from "@/server/videoStore";
import { addVideos, deleteVideo, listVideos, setFolderActive, setVideoActive } from "@/server/videos";
import { createBaseliner, resetBaselinerPassword, setAnnotatorBackground, setBaselinerActive, updateBaseliner } from "@/server/baseline";
import {
  changeAdminPassword,
  createAnnotator,
  renameAnnotator,
  resetAnnotatorPassword,
  setAnnotatorActive,
} from "@/server/users";

export type AdminState = { error?: string; ok?: string; secret?: { username: string; password: string } } | undefined;

/** Every action checks the role itself: server actions are reachable by direct POST. */
async function admin() {
  return actionUser("admin");
}

const text = (form: FormData, key: string) => String(form.get(key) ?? "");
const num = (form: FormData, key: string) => Number(form.get(key));
const flag = (form: FormData, key: string) => form.get(key) === "on" || form.get(key) === "true";

async function guarded(run: () => Promise<AdminState>): Promise<AdminState> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof AuthError) return { error: error.message };
    throw error;
  }
}

// Accounts -------------------------------------------------------------------------------

export async function createAnnotatorAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  return guarded(async () => {
    const me = await admin();
    const result = await createAnnotator(me.id, text(form, "username"), text(form, "display_name"));
    if (!result.ok) return { error: result.error };
    revalidatePath("/admin/annotators");
    return { ok: "Account created.", secret: { username: result.username, password: result.password } };
  });
}

export async function resetPasswordAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  return guarded(async () => {
    const me = await admin();
    const password = await resetAnnotatorPassword(me.id, text(form, "user_id"));
    if (!password) return { error: "Annotator not found." };
    return { ok: "Password reset. They've been signed out everywhere.", secret: { username: text(form, "username"), password } };
  });
}

export async function setActiveAction(form: FormData): Promise<void> {
  const me = await admin();
  await setAnnotatorActive(me.id, text(form, "user_id"), flag(form, "active"));
  revalidatePath("/admin/annotators");
}

export async function renameAnnotatorAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  return guarded(async () => {
    const me = await admin();
    const error = await renameAnnotator(me.id, text(form, "user_id"), text(form, "display_name"));
    if (error) return { error };
    revalidatePath("/admin/annotators");
    return { ok: "Saved." };
  });
}

// Human baseline -------------------------------------------------------------------------

const categoryIds = (form: FormData) => form.getAll("category_ids").map(Number);

export async function createBaselinerAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  return guarded(async () => {
    const me = await admin();
    const result = await createBaseliner(me.id, {
      username: text(form, "username"),
      displayName: text(form, "display_name"),
      group: text(form, "group"),
      categoryIds: categoryIds(form),
      list: text(form, "list"),
    });
    if (!result.ok) return { error: result.error };
    revalidatePath("/admin/baseline");
    return { ok: "Account created.", secret: { username: result.username, password: result.password } };
  });
}

export async function updateBaselinerAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  return guarded(async () => {
    const me = await admin();
    const error = await updateBaseliner(me.id, text(form, "user_id"), {
      displayName: text(form, "display_name"),
      group: text(form, "group"),
      categoryIds: categoryIds(form),
      list: text(form, "list"),
    });
    if (error) return { error };
    revalidatePath("/admin/baseline");
    return { ok: "Saved." };
  });
}

export async function resetBaselinerPasswordAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  return guarded(async () => {
    const me = await admin();
    const password = await resetBaselinerPassword(me.id, text(form, "user_id"));
    if (!password) return { error: "Baseliner not found." };
    return { ok: "Password reset. They've been signed out everywhere.", secret: { username: text(form, "username"), password } };
  });
}

export async function setBaselinerActiveAction(form: FormData): Promise<void> {
  const me = await admin();
  await setBaselinerActive(me.id, text(form, "user_id"), flag(form, "active"));
  revalidatePath("/admin/baseline");
}

export async function setAnnotatorBackgroundAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  return guarded(async () => {
    const me = await admin();
    const error = await setAnnotatorBackground(me.id, text(form, "user_id"), text(form, "background"), form.get("in_baseline") === "on");
    if (error) return { error };
    revalidatePath("/admin/baseline");
    return { ok: "Saved." };
  });
}

export async function changePasswordAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  return guarded(async () => {
    const me = await admin();
    if (text(form, "next") !== text(form, "confirm")) return { error: "The new passwords don't match." };
    const error = await changeAdminPassword(me.id, text(form, "current"), text(form, "next"));
    return error ? { error } : { ok: "Password changed. Other sessions were signed out." };
  });
}

// Videos -------------------------------------------------------------------------------------

export type RepoListing =
  | { ok: true; repo: string; folder: string; files: { path: string; size: number | null; inLibrary: boolean }[] }
  | { ok: false; error: string };

/**
 * Lists the videos the admin can add, marking the ones already in the library:
 * from the R2 bucket (under the folder typed in, if any) when R2 is set up,
 * else from the Hugging Face dataset repo typed in.
 */
export async function findRepoVideosAction(input: string): Promise<RepoListing> {
  try {
    await admin();
    let repo: string, folder = "", files;
    if (addStore() === "r2") {
      repo = r2Repo();
      folder = String(input).trim().replace(/^\/+|\/+$/g, "");
      files = await listR2Videos(repo, folder);
      if (files.length === 0) return { ok: false, error: folder ? "There are no videos in that folder." : "There are no videos in the bucket." };
    } else {
      const parsed = parseRepo(String(input));
      if (!parsed) return { ok: false, error: "Enter the repo as owner/name, or paste its link." };
      repo = parsed;
      files = await listRepoVideos(repo);
      if (files.length === 0) return { ok: false, error: "There are no videos in that repo." };
    }
    const library = await listVideos();
    const known = new Set(library.filter((v) => v.repo === repo).map((v) => v.path));
    return { ok: true, repo, folder, files: files.map((f) => ({ ...f, inLibrary: known.has(f.path) })) };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Couldn't read the videos." };
  }
}

/** Adds videos from the bucket or a repo. The paths are checked against the store itself. */
export async function addVideosAction(
  repoInput: string,
  folder: string,
  paths: string[],
): Promise<{ ok: true; added: number } | { ok: false; error: string }> {
  try {
    const me = await admin();
    const wanted = new Set(Array.isArray(paths) ? paths.map(String) : []);
    let repo: string, files;
    if (isR2Repo(String(repoInput))) {
      if (addStore() !== "r2" || repoInput !== r2Repo()) return { ok: false, error: "That isn't the app's R2 bucket." };
      repo = repoInput;
      files = await listR2Videos(repo, String(folder ?? ""));
    } else {
      const parsed = parseRepo(String(repoInput));
      if (!parsed) return { ok: false, error: "That isn't a repo name." };
      repo = parsed;
      files = await listRepoVideos(repo);
    }
    files = files.filter((f) => wanted.has(f.path));
    if (files.length === 0) return { ok: false, error: "No videos to add." };
    const added = await addVideos(me.id, repo, files);
    revalidatePath("/admin/videos");
    return { ok: true, added };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Couldn't add the videos." };
  }
}

export type UploadStart =
  | { ok: true; key: string; uploadId: string; partSize: number; urls: string[] }
  | { ok: false; error: string };

const failed = (error: unknown, fallback: string) => ({ ok: false as const, error: error instanceof Error ? error.message : fallback });

/** A key the upload box sent back, checked the same way as when it was made. */
function checkedKey(key: string): string {
  const path = String(key);
  const at = path.lastIndexOf("/");
  const made = uploadKey(at < 0 ? "" : path.slice(0, at), path.slice(at + 1));
  if (!("key" in made) || made.key !== path) throw new Error("That isn't an upload this page started.");
  return path;
}

/** Starts uploading one file into a folder of the R2 bucket; the browser then sends its parts to the signed links. */
export async function startUploadAction(folder: string, fileName: string, size: number): Promise<UploadStart> {
  try {
    await admin();
    if (!r2UploadConfigured()) return { ok: false, error: "Uploads aren't set up on the server." };
    const made = uploadKey(String(folder ?? ""), String(fileName ?? ""));
    if ("error" in made) return { ok: false, error: made.error };
    return { ok: true, key: made.key, ...(await startUpload(r2Repo(), made.key, Number(size))) };
  } catch (error) {
    return failed(error, "Couldn't start the upload.");
  }
}

/** Finishes an upload and adds the video to the library, on. */
export async function finishUploadAction(
  key: string,
  uploadId: string,
  etags: string[],
): Promise<{ ok: true; added: boolean } | { ok: false; error: string }> {
  try {
    const me = await admin();
    if (!r2UploadConfigured()) return { ok: false, error: "Uploads aren't set up on the server." };
    const path = checkedKey(key);
    const size = await completeUpload(r2Repo(), path, String(uploadId), etags);
    const added = await addVideos(me.id, r2Repo(), [{ path, size }]);
    revalidatePath("/admin/videos");
    return { ok: true, added: added > 0 };
  } catch (error) {
    return failed(error, "Couldn't finish the upload.");
  }
}

/** Drops an upload the admin cancelled or that failed part-way. */
export async function cancelUploadAction(key: string, uploadId: string): Promise<{ ok: boolean }> {
  try {
    await admin();
    await abortUpload(r2Repo(), checkedKey(key), String(uploadId));
    return { ok: true };
  } catch {
    return { ok: false };
  }
}

export async function setVideoActiveAction(form: FormData): Promise<void> {
  const me = await admin();
  await setVideoActive(me.id, num(form, "id"), flag(form, "active"));
  revalidatePath("/admin/videos");
}

export async function setFolderActiveAction(form: FormData): Promise<void> {
  const me = await admin();
  await setFolderActive(me.id, text(form, "repo"), text(form, "folder"), flag(form, "active"));
  revalidatePath("/admin/videos");
}

export async function deleteVideoAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  return guarded(async () => {
    const me = await admin();
    await deleteVideo(me.id, num(form, "id"));
    revalidatePath("/admin/videos");
    return { ok: "Removed." };
  });
}

// Taxonomy -----------------------------------------------------------------------------------

export async function saveCategoryAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  return guarded(async () => {
    const me = await admin();
    const id = num(form, "id") || undefined;
    const input = { id, code: text(form, "code"), name: text(form, "name"), description: text(form, "description"), sort: num(form, "sort") || 0, active: flag(form, "active") };
    const result = await saveCategory(input);
    if (!result.ok) return { error: result.error };
    await audit(me.id, id ? "category.update" : "category.create", id ?? input.code, input);
    revalidatePath("/admin/taxonomy");
    return { ok: "Saved." };
  });
}

export async function saveSubtypeAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  return guarded(async () => {
    const me = await admin();
    const id = num(form, "id") || undefined;
    const input = {
      id,
      category_id: num(form, "category_id"),
      code: text(form, "code"),
      name: text(form, "name"),
      keywords: text(form, "keywords"),
      verifiability: text(form, "verifiability"),
      question_type: text(form, "question_type") || "mcq",
      regional: flag(form, "regional"),
      sort: num(form, "sort") || 0,
      active: flag(form, "active"),
    };
    const result = await saveSubtype(input);
    if (!result.ok) return { error: result.error };
    await audit(me.id, id ? "subtype.update" : "subtype.create", id ?? input.code, input);
    revalidatePath("/admin/taxonomy");
    return { ok: "Saved." };
  });
}

export async function deleteSubtypeAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  return guarded(async () => {
    const me = await admin();
    const id = num(form, "id");
    const result = await deleteSubtype(id);
    if (!result.ok) return { error: result.error };
    await audit(me.id, "subtype.delete", id, { questions: result.questions, topics: result.topics });
    revalidatePath("/admin/taxonomy");
    return { ok: "Deleted." };
  });
}

export async function deleteCategoryAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  return guarded(async () => {
    const me = await admin();
    const id = num(form, "id");
    const result = await deleteCategory(id);
    if (!result.ok) return { error: result.error };
    await audit(me.id, "category.delete", id, { topics: result.topics });
    revalidatePath("/admin/taxonomy");
    return { ok: "Deleted." };
  });
}

export async function moveQuestionAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  return guarded(async () => {
    const me = await admin();
    const id = text(form, "question_id");
    const subtypeId = num(form, "subtype_id");
    const result = await moveQuestionToSubtype(id, subtypeId);
    if (!result.ok) return { error: result.error };
    await audit(me.id, "question.move", id, { subtype_id: subtypeId, from: result.from, to: result.to });
    revalidatePath(`/admin/questions/${id}`);
    revalidatePath("/admin/sprints", "layout");
    const moved = result.from === result.to ? "Moved." : `Moved. Its code is now ${result.to} (was ${result.from}).`;
    return {
      ok: result.noTopic
        ? `${moved} Its setter has no topic on this subtype in that sprint, so it still counts toward their old topic.`
        : moved,
    };
  });
}

/** Saves the admin's edit of a question's reasoning trace; a blank trace removes it. */
export async function saveTraceAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  return guarded(async () => {
    const me = await admin();
    const id = text(form, "question_id");
    const result = await saveTrace(id, text(form, "trace"), me.id);
    if (!result.ok) return { error: result.error };
    await audit(me.id, result.removed ? "trace.remove" : "trace.edit", id, { old: result.old });
    revalidatePath(`/admin/questions/${id}`);
    return { ok: result.removed ? "Trace removed." : "Trace saved." };
  });
}

export async function saveTagGroupAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  return guarded(async () => {
    const me = await admin();
    const id = num(form, "id") || undefined;
    const input = { id, name: text(form, "name"), required: flag(form, "required"), sort: num(form, "sort") || 0, active: flag(form, "active") };
    const result = await saveTagGroup(input);
    if (!result.ok) return { error: result.error };
    await audit(me.id, id ? "tag_group.update" : "tag_group.create", id ?? input.name, input);
    revalidatePath("/admin/taxonomy");
    return { ok: "Saved." };
  });
}

export async function saveTagAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  return guarded(async () => {
    const me = await admin();
    const id = num(form, "id") || undefined;
    const input = { id, group_id: num(form, "group_id"), name: text(form, "name"), sort: num(form, "sort") || 0, active: flag(form, "active") };
    const result = await saveTag(input);
    if (!result.ok) return { error: result.error };
    await audit(me.id, id ? "tag.update" : "tag.create", id ?? input.name, input);
    revalidatePath("/admin/taxonomy");
    return { ok: "Saved." };
  });
}

// Sprints --------------------------------------------------------------------------------------

export async function createSprintAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  const me = await admin();
  const expert = text(form, "kind") === "expert" ? { quota: num(form, "quota") } : null;
  const result = await createSprint(me.id, text(form, "name"), num(form, "sample_pct"), expert);
  if (!result.ok) return { error: result.error };
  redirect(`/admin/sprints/${result.id}`);
}

export async function updateSprintAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  return guarded(async () => {
    const me = await admin();
    const id = num(form, "sprint_id");
    const result = await updateSprint(me.id, id, text(form, "name"), num(form, "sample_pct"), form.has("quota") ? num(form, "quota") : undefined);
    if (!result.ok) return { error: result.error };
    revalidatePath(`/admin/sprints/${id}`);
    return { ok: "Saved." };
  });
}

export async function setDeadlinesAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  return guarded(async () => {
    const me = await admin();
    const id = num(form, "sprint_id");
    // The form sends ISO timestamps, converted from the admin's own time zone in the browser.
    const date = (key: string) => (text(form, key) ? new Date(text(form, key)) : null);
    const result = await setSprintDeadlines(me.id, id, date("writing_deadline"), date("checking_deadline"));
    if (!result.ok) return { error: result.error };
    revalidatePath(`/admin/sprints/${id}`);
    revalidatePath("/admin");
    revalidatePath("/");
    return { ok: "Deadlines saved." };
  });
}

export async function addAssignmentAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  return guarded(async () => {
    const me = await admin();
    const sprintId = num(form, "sprint_id");
    // "topic" is "c:<category id>" for a whole type, "s:<subtype id>" for one subtype,
    // or "open" for an expert in an expert sprint (any subtype).
    const [kind, rawId] = text(form, "topic").split(":");
    let categoryId: number | null = Number(rawId);
    let subtypeId: number | null = null;
    if (kind === "open") {
      categoryId = null;
    } else if (kind === "s") {
      const [row] = await sql<{ category_id: number }[]>`select category_id from subtypes where id = ${Number(rawId)}`;
      if (!row) return { error: "Pick a topic." };
      categoryId = row.category_id;
      subtypeId = Number(rawId);
    } else if (kind !== "c") {
      return { error: "Pick a topic." };
    }
    const result = await addAssignment(me.id, sprintId, {
      annotatorId: text(form, "annotator_id"),
      categoryId,
      subtypeId,
      target: num(form, "target"),
    });
    if (!result.ok) return { error: result.error };
    revalidatePath(`/admin/sprints/${sprintId}`);
    return { ok: categoryId === null ? "Expert added." : "Topic assigned." };
  });
}

/** Stage changes and small edits on the sprint page share one action, picked by "op". */
export async function sprintOpAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  return guarded(async () => {
    const me = await admin();
    const sprintId = num(form, "sprint_id");
    const op = text(form, "op");
    let result: { ok: boolean; error?: string; size?: number; drawn?: number; changed?: number; count?: number };
    switch (op) {
      case "target":
        result = await updateAssignmentTarget(me.id, num(form, "assignment_id"), num(form, "target"));
        break;
      case "remove":
        result = await removeAssignment(me.id, num(form, "assignment_id"));
        break;
      case "start_writing":
        result = await startWriting(me.id, sprintId);
        break;
      case "stop_writing":
        result = await stopWriting(me.id, sprintId);
        break;
      case "reopen_writing":
        result = await reopenWriting(me.id, sprintId);
        break;
      case "draw":
      case "draw_missing":
        result = await drawSprintCheckers(me.id, sprintId, { onlyMissing: op === "draw_missing" });
        break;
      case "set_checker":
        result = await setQuestionChecker(me.id, text(form, "question_id"), num(form, "slot"), text(form, "checker_id"));
        break;
      case "sync_verifiability":
        result = await syncWrittenVerifiability(me.id, sprintId);
        break;
      case "set_team":
        result = await setSprintTeam(me.id, sprintId, form.getAll("team").map(String));
        break;
      case "start_verification":
        result = await startVerification(me.id, sprintId);
        break;
      case "close":
        result = await closeSprint(me.id, sprintId);
        break;
      case "pause":
        result = await pauseSprint(me.id, sprintId);
        break;
      case "resume":
        result = await resumeSprint(me.id, sprintId);
        break;
      case "sample":
        result = await drawModelSample(me.id, sprintId);
        break;
      case "add_grounder":
        result = await addSprintGrounder(me.id, sprintId, text(form, "user_id"));
        break;
      case "remove_grounder":
        result = await removeSprintGrounder(me.id, sprintId, text(form, "user_id"));
        break;
      default:
        return { error: "Unknown action." };
    }
    revalidatePath(`/admin/sprints/${sprintId}`);
    revalidatePath(`/admin/sprints/${sprintId}/grounding`);
    if (!result.ok) return { error: result.error };
    if (op === "pause" || op === "resume" || op === "stop_writing" || op === "reopen_writing") {
      // Which sprint is live, or whether it can be written in, changed: the overview and every annotator's home follow it.
      revalidatePath("/admin");
      revalidatePath("/");
    }
    if (op === "pause") return { ok: "Paused. Annotators can't see this sprint until you resume it." };
    if (op === "resume") return { ok: "Resumed." };
    if (op === "stop_writing") return { ok: `Writing stopped with ${result.count} question${result.count === 1 ? "" : "s"} written.` };
    if (op === "reopen_writing") return { ok: "Writing reopened." };
    if (op === "sample") return { ok: `Sample drawn: ${result.size} questions.` };
    if (op === "draw" || op === "draw_missing") {
      return { ok: result.drawn ? `Checkers drawn for ${result.drawn} question${result.drawn === 1 ? "" : "s"}.` : "Every question already has two checkers." };
    }
    if (op === "set_team") return { ok: "Team saved." };
    if (op === "sync_verifiability") {
      return { ok: result.changed ? `Updated ${result.changed} question${result.changed === 1 ? "" : "s"} to match the taxonomy.` : "Every written question already matches the taxonomy." };
    }
    return { ok: "Done." };
  });
}

// Questions --------------------------------------------------------------------------------------

export async function reviewAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  return guarded(async () => {
    const me = await admin();
    const id = text(form, "question_id");
    const action = text(form, "action") as ReviewAction;
    if (!["accept", "fix", "send_back", "drop", "restore"].includes(action)) return { error: "Unknown action." };
    const options = form.getAll("option").map(String);
    const result = await reviewQuestion(me.id, id, action, {
      note: text(form, "note"),
      prompt: action === "fix" ? text(form, "prompt") : undefined,
      options: action === "fix" ? options : undefined,
      correctIndex: action === "fix" ? num(form, "correct") : undefined,
    });
    if (!result.ok) return { error: result.error };
    revalidatePath(`/admin/questions/${id}`);
    if (result.reviewed) {
      return { ok: action === "fix" ? "Fix saved and marked as reviewed. It still goes to grounding." : "Marked as reviewed. It still goes to grounding." };
    }
    const done = { accept: "Accepted.", fix: "Fix saved and accepted.", send_back: "Sent back to the setter.", drop: "Rejected.", restore: "Restored." };
    return { ok: done[action] };
  });
}

export async function adminAnswerAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  return guarded(async () => {
    const me = await admin();
    const id = text(form, "question_id");
    const result = await recordAdminAnswer(me.id, id, text(form, "choice"), text(form, "answer"));
    if (!result.ok) return { error: result.error };
    revalidatePath(`/admin/questions/${id}`);
    return undefined;
  });
}

export async function deleteQuestionAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  const result = await guarded(async () => {
    const me = await admin();
    const deleted = await adminDeleteQuestion(me.id, text(form, "question_id"));
    if (!deleted.ok) return { error: deleted.error };
    revalidatePath("/admin/questions");
    return { ok: `Deleted ${deleted.code}.` };
  });
  if (result?.error) return result;
  redirect("/admin/questions");
}

/**
 * Moves questions to another sprint: either the ticked ones, or every question
 * matching the filters the admin was looking at (scope "all").
 */
export async function transferQuestionsAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  return guarded(async () => {
    const me = await admin();
    const target = num(form, "target_sprint");
    if (!Number.isInteger(target) || target < 1) return { error: "Pick the sprint to move them to." };
    const author = text(form, "f_author");
    const ids =
      text(form, "scope") === "all"
        ? await adminQuestionIds({
            sprintId: num(form, "f_sprint") || null,
            status: text(form, "f_status") || undefined,
            subtypeId: num(form, "f_subtype") || undefined,
            verifiability: text(form, "f_v") || undefined,
            authorId: /^[0-9a-f-]{36}$/.test(author) ? author : undefined,
            search: text(form, "f_q") || undefined,
            starred: text(form, "f_starred") === "1",
          })
        : form.getAll("question").map(String);
    const result = await transferQuestions(me.id, ids, target);
    if (!result.ok) return { error: result.error };
    revalidatePath("/admin/questions");
    revalidatePath("/admin/sprints", "layout");
    const parts = [`Moved ${result.moved} question${result.moved === 1 ? "" : "s"}.`];
    if (result.newTopics) parts.push(`Added ${result.newTopics} topic${result.newTopics === 1 ? "" : "s"} for setters who had none on those subtypes there.`);
    if (result.skipped) parts.push(`${result.skipped} rejected question${result.skipped === 1 ? " was" : "s were"} left where ${result.skipped === 1 ? "it was" : "they were"}.`);
    return { ok: parts.join(" ") };
  });
}

// Models -------------------------------------------------------------------------------------------

export async function saveModelAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  return guarded(async () => {
    const me = await admin();
    const result = await saveModel(me.id, {
      id: num(form, "id") || undefined,
      name: text(form, "name"),
      provider: text(form, "provider"),
      family: text(form, "family"),
      funded: flag(form, "funded"),
      model_id: text(form, "model_id"),
      connection_id: num(form, "connection_id") || null,
      price_in: text(form, "price_in"),
      price_out: text(form, "price_out"),
      request_options: text(form, "request_options"),
      notes: text(form, "notes"),
      active: flag(form, "active"),
    });
    if (!result.ok) return { error: result.error };
    revalidatePath("/admin/models");
    return { ok: "Saved." };
  });
}

export async function saveConnectionAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  return guarded(async () => {
    const me = await admin();
    const result = await saveConnection(me.id, {
      id: num(form, "id") || undefined,
      name: text(form, "name"),
      kind: text(form, "kind"),
      base_url: text(form, "base_url"),
      api_key: text(form, "api_key"),
      active: flag(form, "active"),
      clear_key: flag(form, "clear_key"),
    });
    if (!result.ok) return { error: result.error };
    revalidatePath("/admin/models");
    return { ok: "Saved. The key is stored encrypted and won't be shown again." };
  });
}

export async function deleteModelAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  return guarded(async () => {
    const me = await admin();
    const result = await deleteModel(me.id, num(form, "id"));
    if (!result.ok) return { error: result.error };
    revalidatePath("/admin/models");
    return { ok: "Deleted." };
  });
}

export async function deleteConnectionAction(form: FormData): Promise<void> {
  const me = await admin();
  await deleteConnection(me.id, num(form, "id"));
  revalidatePath("/admin/models");
}

/** Checks a connection's key and returns the model IDs it can use. */
export async function listRemoteModelsAction(connectionId: number): Promise<{ ok: true; ids: string[] } | { ok: false; error: string }> {
  try {
    await admin();
    return await listRemoteModels(Number(connectionId));
  } catch (error) {
    return { ok: false, error: error instanceof AuthError ? error.message : "Couldn't reach the provider." };
  }
}

export async function manualModelAnswerAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  return guarded(async () => {
    const me = await admin();
    const questionId = text(form, "question_id");
    const order = text(form, "order").split(",").filter(Boolean);
    const result = await recordManualAnswer(me.id, questionId, num(form, "model_id"), order, text(form, "chosen"), text(form, "raw"));
    if (!result.ok) return { error: result.error };
    revalidatePath(`/admin/questions/${questionId}`);
    revalidatePath("/admin/models/check");
    return { ok: "Recorded." };
  });
}

export async function runModelAction(_prev: AdminState, form: FormData): Promise<AdminState> {
  return guarded(async () => {
    const me = await admin();
    const questionId = text(form, "question_id");
    const result = await runModelApi(me.id, questionId, num(form, "model_id"));
    revalidatePath(`/admin/questions/${questionId}`);
    revalidatePath("/admin/models/check");
    return result.ok ? { ok: "Answer recorded." } : { error: result.error };
  });
}

/** One model, one question: the client-side runner calls this repeatedly, so no request runs long. */
export async function runOneAction(questionId: string, modelId: number): Promise<{ ok: boolean; error?: string }> {
  try {
    const me = await admin();
    const result = await runModelApi(me.id, String(questionId), Number(modelId));
    return result.ok ? { ok: true } : { ok: false, error: result.error };
  } catch (error) {
    return { ok: false, error: error instanceof AuthError ? error.message : "Request failed" };
  }
}

// Stars ----------------------------------------------------------------------------------

/** The admin's private star and note on a question. Called from the star button, not a form. */
export async function starQuestionAction(questionId: string, starred: boolean, note: string): Promise<AdminState> {
  return guarded(async () => {
    await admin();
    // Reachable by direct POST with anything in it, so don't trust the types.
    const result = await saveQuestionStar(String(questionId), starred === true, typeof note === "string" ? note : "");
    if (!result.ok) return { error: result.error };
    revalidatePath("/admin/questions");
    revalidatePath(`/admin/questions/${questionId}`);
    return { ok: "Saved." };
  });
}
