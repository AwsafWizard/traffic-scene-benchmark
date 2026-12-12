import { NextResponse, type NextRequest } from "next/server";
import { standingsVersion } from "@/server/pages";

/**
 * The standings' version, polled by the standings pages to know when to refresh
 * (see LiveRefresh). Only a hash that says something changed, so it only asks for
 * a session cookie instead of spending a database round trip per poll checking it:
 * the pages it triggers still check the session themselves.
 */
export async function GET(request: NextRequest) {
  if (!request.cookies.get("dvqa_session")?.value) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  return NextResponse.json({ v: await standingsVersion() }, { headers: { "Cache-Control": "no-store" } });
}
