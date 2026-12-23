import { getSessionUser } from "@/server/auth";
import { reviewProgress } from "@/server/imageReviews";

/** Where every reviewed image stands, for the review page to pick up what other people have finished. */
export async function GET() {
  const user = await getSessionUser();
  if (user?.role !== "admin") return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json(await reviewProgress(), { headers: { "Cache-Control": "no-store" } });
}
