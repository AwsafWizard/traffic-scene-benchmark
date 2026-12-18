import crypto from "node:crypto";
import { audit } from "@/server/audit";

/**
 * The full dataset archive for outside researchers, behind one key:
 *
 *   curl -fL -C - -H "Authorization: Bearer <key>" -o DhakaDrive-VQA-v1.tar https://<host>/api/dataset
 *
 * Only the key's SHA-256 is on the server (DATASET_KEY_SHA256 in the secrets file, with an
 * optional DATASET_KEY_EXPIRES date); changing or removing it revokes the key. The archive holds
 * the answer key, so it lives outside the app in /opt/dhakadrive-vqa/datasets/ and nginx sends it
 * (X-Accel-Redirect to an internal-only location), which also handles resumed downloads.
 */
const FILE = "DhakaDrive-VQA-v1.tar";

function allowed(request: Request): boolean {
  const want = process.env.DATASET_KEY_SHA256 ?? "";
  const expires = Date.parse(process.env.DATASET_KEY_EXPIRES ?? "");
  const key = request.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!/^[0-9a-f]{64}$/.test(want) || !key || Date.now() > expires) return false;
  return crypto.timingSafeEqual(crypto.createHash("sha256").update(key).digest(), Buffer.from(want, "hex"));
}

async function serve(request: Request) {
  if (!allowed(request)) {
    return new Response("Unauthorized\n", { status: 401, headers: { "Cache-Control": "no-store", "WWW-Authenticate": "Bearer" } });
  }
  // A resumed part (Range not from byte 0) or a HEAD isn't a new download.
  const range = request.headers.get("range");
  if (request.method === "GET" && (!range || /^bytes=0-/.test(range))) await audit(null, "dataset.download", FILE, { range });
  return new Response(null, {
    headers: {
      "X-Accel-Redirect": `/protected-datasets/${FILE}`,
      "Content-Type": "application/x-tar",
      "Content-Disposition": `attachment; filename="${FILE}"`,
      "Cache-Control": "no-store, private",
    },
  });
}

export const GET = serve;
export const HEAD = serve;
