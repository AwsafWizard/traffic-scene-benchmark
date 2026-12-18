/**
 * Longest side we upload. Models get at most 1600 px (see imageBytes), so a 4K
 * frame would cost about 4× the upload for detail nobody uses, and uploads go
 * to storage abroad, which is slow on a weak connection from Dhaka.
 */
export const MAX_SIDE = 1920;

/** Longest side of the small copy stored beside each image for lists and pickers. */
export const THUMB_SIDE = 400;

/** The size to draw a width × height picture at so neither side passes MAX_SIDE. */
export function fitted(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/**
 * Encodes a canvas as WebP at quality 0.9: about 7× smaller than PNG with no
 * visible loss. Falls back to JPEG where a browser can't write WebP.
 */
export async function encodeCanvas(canvas: HTMLCanvasElement, quality = 0.9): Promise<Blob | null> {
  const encode = (type: string) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  const webp = await encode("image/webp");
  return webp?.type === "image/webp" ? webp : encode("image/jpeg");
}

/** "frame.webp" or "frame.jpg", to match what encodeCanvas produced. */
export function extensionOf(blob: Blob): string {
  return blob.type === "image/webp" ? "webp" : blob.type === "image/png" ? "png" : "jpg";
}

/** The small copy of an image (THUMB_SIDE on its longest side), and the image's own size. */
export async function thumbnail(image: Blob): Promise<{ thumb: Blob; width: number; height: number }> {
  const bitmap = await createImageBitmap(image);
  const { width, height } = bitmap;
  const scale = Math.min(1, THUMB_SIDE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const thumb = await encodeCanvas(canvas, 0.8);
  if (!thumb) throw new Error("Couldn't make the image's preview.");
  return { thumb, width, height };
}
