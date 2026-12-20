import crypto from "node:crypto";
import { audit } from "@/server/audit";
import { datasetTar } from "@/server/dataset";

/**
 * The full dataset for outside researchers, behind one key, built from the database as it downloads:
 *
 *   curl -fL -H "Authorization: Bearer <key>" -o DhakaDrive-VQA.tar https://<host>/api/dataset
 *   (add ?images=0 for everything but the images: a few MB, in seconds)
 *
 * Only the key's SHA-256 is on the server (DATASET_KEY_SHA256 in the secrets file, with an optional
 * DATASET_KEY_EXPIRES date), compared in constant time; changing or removing it revokes the key.
 * The archive holds the answer key, so nothing about it is cached. Each download is audited.
 */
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
  const images = new URL(request.url).searchParams.get("images") !== "0";
  const name = `DhakaDrive-VQA-${new Date().toISOString().slice(0, 10)}${images ? "" : "-no-images"}.tar`;
  const headers = {
    "Content-Type": "application/x-tar",
    "Content-Disposition": `attachment; filename="${name}"`,
    "Cache-Control": "no-store, private",
  };
  if (request.method === "HEAD") return new Response(null, { headers });
  await audit(null, "dataset.download", name, { images });
  return new Response(datasetTar({ images }), { headers });
}

export const GET = serve;
export const HEAD = serve;
