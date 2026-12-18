import "server-only";
import crypto from "node:crypto";
import { AwsClient } from "aws4fetch";
import { VIDEO_EXTENSIONS, type RepoVideo } from "./hf";

/**
 * Videos in a private Cloudflare R2 bucket, read with an R2 API token that has
 * Object Read access to that bucket only (R2_ACCESS_KEY_ID / _SECRET_ACCESS_KEY).
 *
 * The keys never reach a browser. To play a video we sign a GET link to that
 * one object ourselves, valid for an hour. R2 serves it with byte ranges, and
 * with CORS headers once the bucket has a CORS rule for our origin (see the
 * README), so the setter's browser can seek and read frames off it.
 *
 * In the database an R2 video's "repo" is "r2/<bucket>", next to Hugging Face
 * repos ("owner/name"), and its path is the object key.
 */

export const R2_REPO_PREFIX = "r2/";
const LINK_SECONDS = 60 * 60;

export function r2Configured(): boolean {
  return Boolean(
    process.env.R2_ACCOUNT_ID && process.env.R2_ACCESS_KEY_ID && process.env.R2_SECRET_ACCESS_KEY && process.env.R2_BUCKET,
  );
}

export function isR2Repo(repo: string): boolean {
  return repo.startsWith(R2_REPO_PREFIX);
}

/** The "repo" new videos are filed under: the configured bucket. */
export function r2Repo(): string {
  return `${R2_REPO_PREFIX}${process.env.R2_BUCKET}`;
}

export function bucketOf(repo: string): string {
  const bucket = repo.slice(R2_REPO_PREFIX.length);
  if (!isR2Repo(repo) || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) throw new Error(`"${repo}" isn't an R2 bucket.`);
  return bucket;
}

let client: AwsClient | null = null;
function r2(): AwsClient {
  if (!r2Configured()) throw new Error("R2 is not configured: set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET.");
  client ??= new AwsClient({
    accessKeyId: process.env.R2_ACCESS_KEY_ID!,
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
    service: "s3",
    region: "auto",
  });
  return client;
}

export const bucketUrl = (bucket: string) => `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${bucket}`;

/** An object key as a URL path, each segment encoded the way S3 signatures expect. */
export function encodeKey(key: string): string {
  return key
    .split("/")
    .map((part) => encodeURIComponent(part).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`))
    .join("/");
}

const rfc3986 = (text: string) =>
  encodeURIComponent(text).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const hmac = (key: crypto.BinaryLike, text: string) => crypto.createHmac("sha256", key).update(text).digest();

/**
 * A presigned S3 link (SigV4 in the query string), signed synchronously so a page
 * can build image links while it renders. The same scheme aws4fetch signs video
 * links with (tests/r2.test.ts checks they agree). Signs only the host header.
 */
export function presign(o: {
  method: "GET" | "PUT" | "HEAD" | "DELETE";
  bucket: string;
  key: string;
  accessKeyId: string;
  secretAccessKey: string;
  seconds: number;
  at?: Date;
}): string {
  const host = `${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`;
  const datetime = (o.at ?? new Date()).toISOString().replace(/[:-]|\.\d{3}/g, "");
  const date = datetime.slice(0, 8);
  const scope = `${date}/auto/s3/aws4_request`;
  const path = `/${o.bucket}/${encodeKey(o.key)}`;
  const query = [
    ["X-Amz-Algorithm", "AWS4-HMAC-SHA256"],
    ["X-Amz-Credential", `${o.accessKeyId}/${scope}`],
    ["X-Amz-Date", datetime],
    ["X-Amz-Expires", String(o.seconds)],
    ["X-Amz-SignedHeaders", "host"],
  ]
    .map(([k, v]) => `${rfc3986(k)}=${rfc3986(v)}`)
    .sort()
    .join("&");
  const canonical = [o.method, path, query, `host:${host}\n`, "host", "UNSIGNED-PAYLOAD"].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", datetime, scope, crypto.createHash("sha256").update(canonical).digest("hex")].join("\n");
  const key = hmac(hmac(hmac(hmac(`AWS4${o.secretAccessKey}`, date), "auto"), "s3"), "aws4_request");
  return `https://${host}${path}?${query}&X-Amz-Signature=${hmac(key, toSign).toString("hex")}`;
}

export function r2Error(status: number): string {
  if (status === 401 || status === 403) return "R2 refused the app's key. Check R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY, and that the token can read this bucket.";
  if (status === 404) return "R2 can't find that bucket. Check R2_BUCKET and R2_ACCOUNT_ID.";
  return `R2 answered ${status}.`;
}

const unescapeXml = (text: string) =>
  text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) => {
    const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
    if (e[0] !== "#") return named[e.toLowerCase()];
    return String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
  });

export const tag = (xml: string, name: string) => {
  const match = xml.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`));
  return match ? unescapeXml(match[1]) : null;
};

/** The objects and the next page's token from one ListObjectsV2 answer. */
export function parseListing(xml: string): { objects: { key: string; size: number | null }[]; next: string | null } {
  const objects = [...xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)].map(([, body]) => {
    const size = Number(tag(body, "Size"));
    return { key: tag(body, "Key") ?? "", size: Number.isFinite(size) ? size : null };
  });
  const truncated = tag(xml, "IsTruncated") === "true";
  return { objects: objects.filter((o) => o.key), next: truncated ? tag(xml, "NextContinuationToken") : null };
}

/** Every video file in the bucket, or under one folder of it. */
export async function listR2Videos(repo: string, folder = ""): Promise<RepoVideo[]> {
  const base = bucketUrl(bucketOf(repo));
  const prefix = folder.trim().replace(/^\/+|\/+$/g, "");
  const found: RepoVideo[] = [];
  let token: string | null = null;
  do {
    const url = new URL(base);
    url.searchParams.set("list-type", "2");
    if (prefix) url.searchParams.set("prefix", `${prefix}/`);
    if (token) url.searchParams.set("continuation-token", token);
    const response = await r2().fetch(url.toString(), { cache: "no-store" });
    if (!response.ok) throw new Error(r2Error(response.status));
    const page = parseListing(await response.text());
    for (const { key, size } of page.objects) {
      const ext = key.split(".").pop()?.toLowerCase() ?? "";
      if (!key.endsWith("/") && VIDEO_EXTENSIONS.includes(ext)) found.push({ path: key, size });
    }
    token = page.next;
  } while (token);
  return found.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
}

const links = new Map<string, { url: string; expiresAt: number }>();

/**
 * A signed link that plays one video, and when it stops working (ms since
 * epoch). The same link is handed out while it has a while left, so the
 * browser's cache of it stays useful.
 */
export async function r2VideoLink(repo: string, path: string): Promise<{ url: string; expiresAt: number }> {
  const key = `${repo}/${path}`;
  const cached = links.get(key);
  if (cached && cached.expiresAt - Date.now() > 15 * 60_000) return cached;

  const url = new URL(`${bucketUrl(bucketOf(repo))}/${encodeKey(path)}`);
  url.searchParams.set("X-Amz-Expires", String(LINK_SECONDS));
  const signed = await r2().sign(url.toString(), { method: "GET", aws: { signQuery: true } });
  const link = { url: signed.url, expiresAt: Date.now() + LINK_SECONDS * 1000 };
  links.set(key, link);
  return link;
}
