import "server-only";
import sharp from "sharp";
import { marksSvg, type Mark } from "./marks";

/**
 * The image with the setter's marks drawn into it, for sending to a model: a model
 * sees exactly what checkers see over the image. Without marks it's returned as is.
 */
export async function withMarks(
  image: { data: Buffer; type: string },
  marks: Mark[],
): Promise<{ data: Buffer; type: string }> {
  if (marks.length === 0) return image;
  // Turned upright first, as browsers show it, so marks land where the setter drew them.
  const upright = await sharp(image.data).rotate().toBuffer({ resolveWithObject: true });
  const { width, height } = upright.info;
  const data = await sharp(upright.data)
    .composite([{ input: Buffer.from(marksSvg(marks, width, height)), top: 0, left: 0 }])
    .jpeg({ quality: 90 })
    .toBuffer();
  return { data, type: "image/jpeg" };
}
