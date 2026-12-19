"use server";

import { refresh } from "next/cache";
import { meQuery } from "@/server/auth";
import { submitBaselineAnswer } from "@/server/baseline";

/**
 * A baseliner's answer. The statement checks the session itself (server actions are
 * reachable by direct POST), then the page re-renders in this same response with
 * the next question.
 */
export async function submitBaselineAnswerAction(questionId: string, choice: string): Promise<{ ok: boolean; error?: string }> {
  if (!/^[0-9a-f-]{36}$/.test(String(questionId)) || typeof choice !== "string" || choice.length > 20) {
    return { ok: false, error: "Pick one of the options." };
  }
  try {
    const error = await submitBaselineAnswer(await meQuery(), questionId, choice);
    refresh();
    return error ? { ok: false, error } : { ok: true };
  } catch (error) {
    console.error(error);
    return { ok: false, error: "Something went wrong. Try again." };
  }
}
