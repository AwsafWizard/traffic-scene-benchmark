import { NextResponse } from "next/server";
import { saveImageTagsAction } from "@/app/actions/annotator";

/** Replaces one image's tags. A plain request so tag clicks never queue behind other work (see ../../../uploads). */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await request.json().catch(() => null);
  if (!/^[0-9a-f-]{36}$/.test(id) || !Array.isArray(body?.tagIds)) {
    return NextResponse.json({ ok: false, error: "Bad request." }, { status: 400 });
  }
  return NextResponse.json(await saveImageTagsAction(id, body.tagIds.map(Number)));
}
