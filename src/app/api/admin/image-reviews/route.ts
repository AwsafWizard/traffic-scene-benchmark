import { audit } from "@/server/audit";
import { getSessionUser } from "@/server/auth";
import { exportReviews, importReviews } from "@/server/imageReviews";

export const maxDuration = 60;

/** Every image's boxes and review as a file, for the script that makes the blurred copies. Admin only. */
export async function GET() {
  const user = await getSessionUser();
  if (!user || user.role !== "admin") return new Response("Not found", { status: 404 });
  const data = await exportReviews();
  await audit(user.id, "export.image_reviews", null, { count: data.images.length });
  return new Response(JSON.stringify(data), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="dhakavqa-image-reviews-${new Date().toISOString().slice(0, 10)}.json"`,
      "Cache-Control": "no-store",
    },
  });
}

/**
 * Loads a file of boxes and reviews. A route rather than a server action, whose bodies are
 * capped at 1 MB; Vercel takes 4.5 MB here, and the whole set is about 1.5.
 */
export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user || user.role !== "admin") return new Response("Not found", { status: 404 });
  const body = await request.json().catch(() => null);
  if (body === null) return Response.json({ ok: false, error: "That isn't a JSON file." }, { status: 400 });
  const result = await importReviews(body, user.id);
  if (!result.ok) return Response.json(result, { status: 400 });
  await audit(user.id, "image_reviews.import", null, { images: result.images, reviews: result.reviews, kept: result.kept, unknown: result.unknown });
  return Response.json(result);
}
