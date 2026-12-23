import { getSessionUser } from "@/server/auth";
import { reviewThumbs } from "@/server/imageReviews";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const MOST = 60;

/** Thumbnail links for the images in view on the review page's strip: ?ids=a,b,c. */
export async function GET(request: Request) {
  const user = await getSessionUser();
  if (user?.role !== "admin") return Response.json({ error: "Not found" }, { status: 404 });
  const ids = (new URL(request.url).searchParams.get("ids") ?? "").split(",");
  if (ids.length > MOST || !ids.every((id) => UUID.test(id))) return Response.json({ error: "Bad request" }, { status: 400 });
  return Response.json(await reviewThumbs(ids), { headers: { "Cache-Control": "no-store" } });
}
