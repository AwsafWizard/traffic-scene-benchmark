/**
 * Longest side we upload. Models get at most 1600 px (see imageBytes), so a 4K
 * frame would cost about 4× the upload for detail nobody uses, and uploads go
 * to Cloudinary in the US, which is slow on a weak connection from Dhaka.
 */
export const MAX_SIDE = 1920;

/** The size to draw a width × height picture at so neither side passes MAX_SIDE. */
export function fitted(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/**
 * Encodes a canvas as WebP at quality 0.9: about 7× smaller than PNG with no
 * visible loss. Falls back to JPEG where a browser can't write WebP.
 */
export async function encodeCanvas(canvas: HTMLCanvasElement): Promise<Blob | null> {
  const encode = (type: string) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.9));
  const webp = await encode("image/webp");
  return webp?.type === "image/webp" ? webp : encode("image/jpeg");
}

/** "frame.webp" or "frame.jpg", to match what encodeCanvas produced. */
export function extensionOf(blob: Blob): string {
  return blob.type === "image/webp" ? "webp" : blob.type === "image/png" ? "png" : "jpg";
}
