import { NextResponse } from "next/server";
import { getUploadTicketAction, registerUploadAction } from "@/app/actions/annotator";

/**
 * Upload plumbing for the write page, as plain requests rather than server actions:
 * Next.js runs a page's server actions one at a time, so a background upload would
 * hold up every tag click and save behind it. The functions keep their own checks.
 */
const json = (body: unknown) => NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });

/** A short-lived ticket to upload one image. */
export async function GET() {
  return json(await getUploadTicketAction());
}

/** Records an image the browser has uploaded. */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  if (!body?.result || typeof body.result !== "object") return json({ error: "Bad request." });
  return json(await registerUploadAction(body.result, body.source ?? null));
}
