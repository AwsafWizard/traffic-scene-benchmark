import { getSessionUser } from "@/server/auth";
import { imageForReview, saveImageReview } from "@/server/imageReviews";

/**
 * One image's review: GET to show it, POST to save it. Plain requests rather than server
 * actions, which run one at a time and re-render the page: the review page loads the next
 * image while this one is being checked.
 */

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

async function allowed(ctx: RouteContext<"/api/admin/image-reviews/[id]">) {
  const [user, { id }] = await Promise.all([getSessionUser(), ctx.params]);
  return user?.role === "admin" && UUID.test(id) ? { user, id } : null;
}

export async function GET(_request: Request, ctx: RouteContext<"/api/admin/image-reviews/[id]">) {
  const ok = await allowed(ctx);
  const image = ok && (await imageForReview(ok.id));
  if (!image) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json(image, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request, ctx: RouteContext<"/api/admin/image-reviews/[id]">) {
  const ok = await allowed(ctx);
  if (!ok) return Response.json({ error: "Not found" }, { status: 404 });
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return Response.json({ error: "Bad request" }, { status: 400 });
  const review = await saveImageReview(ok.id, body, ok.user.id);
  return review ? Response.json(review) : Response.json({ error: "Not found" }, { status: 404 });
}
