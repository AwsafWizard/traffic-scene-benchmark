import { blurredLinkAllows } from "@/server/blur";
import { blurredImage } from "@/server/imageReviews";

export const maxDuration = 60;

/** One image with its faces and plates hidden, for whoever holds a signed link from an export (see server/blur.ts). */
export async function GET(request: Request, ctx: RouteContext<"/api/blurred/[id]">) {
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/.test(id) || !blurredLinkAllows(id, new URL(request.url).searchParams)) {
    return new Response("This link is wrong or has run out. Export again for fresh ones.\n", { status: 403 });
  }
  const image = await blurredImage(id);
  if (!image) return new Response("No blurred copy of this image yet.\n", { status: 404 });
  return new Response(new Uint8Array(image.data), {
    // Briefly, since a new review changes the picture behind the same link.
    headers: { "Content-Type": image.type, "Cache-Control": "private, max-age=300" },
  });
}
