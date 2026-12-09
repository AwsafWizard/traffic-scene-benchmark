import "server-only";
import { hfConfigured, videoLink as hfVideoLink } from "./hf";
import { isR2Repo, r2Configured, r2VideoLink } from "./r2";

/**
 * Where library videos are stored. New videos come from the R2 bucket when R2
 * is configured, else from Hugging Face. Each video row says which store it's
 * in by its repo ("r2/<bucket>" or a Hugging Face "owner/name"), so both kinds
 * keep playing while videos move from one to the other.
 */

/** Which store the admin adds new videos from, if any. */
export function addStore(): "r2" | "hf" | null {
  if (r2Configured()) return "r2";
  if (hfConfigured()) return "hf";
  return null;
}

export function videosConfigured(): boolean {
  return addStore() !== null;
}

/** A link that plays one video for about an hour, and when it stops working (ms since epoch). */
export async function videoLink(repo: string, path: string): Promise<{ url: string; expiresAt: number }> {
  if (isR2Repo(repo)) return r2VideoLink(repo, path);
  if (!hfConfigured()) throw new Error("This video is still on Hugging Face, and HF_TOKEN isn't set.");
  return hfVideoLink(repo, path);
}
