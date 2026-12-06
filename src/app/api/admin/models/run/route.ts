import { NextResponse } from "next/server";
import { runOneAction } from "@/app/actions/admin";

/**
 * Asks one model one sample question. A plain request rather than a server action:
 * Next.js runs a page's server actions one at a time, so the model-check runner's
 * three workers were really taking turns. runOneAction keeps its own admin check.
 */
export const maxDuration = 300;

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  if (typeof body?.questionId !== "string" || !Number.isInteger(body?.modelId)) {
    return NextResponse.json({ ok: false, error: "Bad request." }, { status: 400 });
  }
  return NextResponse.json(await runOneAction(body.questionId, body.modelId));
}
