import { NextResponse } from "next/server";
import { videoLinkAction } from "@/app/actions/annotator";

/** A signed link that plays one library video. A plain request so opening a video never waits on other work. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d+$/.test(id)) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  return NextResponse.json(await videoLinkAction(Number(id)), { headers: { "Cache-Control": "no-store" } });
}
