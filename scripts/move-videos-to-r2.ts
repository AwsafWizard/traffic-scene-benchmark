/**
 * Switches library videos from Hugging Face to the R2 bucket, once the files
 * have been copied there under the same paths.
 *
 *   npm run videos:move-to-r2                   check every Hugging Face video is in R2
 *   npm run videos:move-to-r2 -- --apply        check, then switch them
 *   npm run videos:move-to-r2 -- --repo owner/name [--apply]   only videos from that repo
 *
 * Each video must be in the bucket at the same path, with the same size the
 * library recorded. If any is missing or differs, nothing is switched. On
 * --apply, in one transaction, each video's repo becomes "r2/<bucket>", and so
 * does the source of every frame captured from it, so frame counts and each
 * frame's record of where it came from still line up. Frames from videos
 * already removed from the library keep pointing at Hugging Face.
 *
 * Needs DATABASE_URL and the R2_* variables (.env.local locally). Against
 * production, run it with the production values in the environment.
 */
import fs from "node:fs";
import postgres from "postgres";
import { r2Configured, r2ObjectSize, r2Repo } from "../src/server/r2";

if (fs.existsSync(".env.local") && !process.env.VERCEL) process.loadEnvFile(".env.local");

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const onlyRepo = args.includes("--repo") ? args[args.indexOf("--repo") + 1] : null;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

if (!process.env.DATABASE_URL) fail("DATABASE_URL is not set.");
if (!r2Configured()) fail("R2 is not configured: set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET.");
if (args.includes("--repo") && !onlyRepo) fail("--repo needs a repo name: --repo owner/name");

const sql = postgres(process.env.DATABASE_URL, { prepare: false, max: 4, onnotice: () => {} });
const target = r2Repo();

/** Runs `work` on every item, a few at a time. */
async function eachLimited<T>(items: T[], limit: number, work: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await work(items[next++]);
  }));
}

async function main() {
  const videos = await sql<{ id: number; repo: string; path: string; size_bytes: number | null }[]>`
    select id, repo, path, size_bytes::float8 as size_bytes from videos
    where not starts_with(repo, 'r2/') and ${onlyRepo ? sql`repo = ${onlyRepo}` : sql`true`}
    order by repo, path`;
  if (videos.length === 0) {
    console.log(onlyRepo ? `No videos from ${onlyRepo} left to move.` : "Every library video is already on R2.");
    return;
  }
  console.log(`Checking ${videos.length} video${videos.length === 1 ? "" : "s"} against ${target}…`);

  const missing: string[] = [];
  const differs: string[] = [];
  let checked = 0;
  await eachLimited(videos, 8, async (v) => {
    const size = await r2ObjectSize(target, v.path);
    if (size === null) missing.push(`${v.repo}: ${v.path}`);
    else if (v.size_bytes !== null && size !== v.size_bytes) differs.push(`${v.repo}: ${v.path} (library ${v.size_bytes} bytes, R2 ${size})`);
    if (++checked % 50 === 0) console.log(`  ${checked}/${videos.length}`);
  });

  // A video already added from R2 under the same path would clash with the switched row.
  const clashes = await sql<{ path: string }[]>`
    select path from videos where repo = ${target} and path = any(${sql.array(videos.map((v) => v.path))}::text[])`;

  const show = (title: string, lines: string[]) => {
    if (lines.length === 0) return;
    console.log(`\n${title} (${lines.length}):`);
    for (const line of lines.slice(0, 30)) console.log(`  ${line}`);
    if (lines.length > 30) console.log(`  …and ${lines.length - 30} more`);
  };
  show("Not in the bucket", missing.sort());
  show("Different size in the bucket", differs.sort());
  show(`Already in the library from ${target}; remove those rows on the Videos page first`, clashes.map((c) => c.path));
  if (missing.length || differs.length || clashes.length) fail("\nNothing was switched. Fix the above and run again.");

  if (!apply) {
    console.log(`\nAll ${videos.length} are in the bucket with matching sizes. Run again with --apply to switch them.`);
    return;
  }

  type Row = (typeof videos)[number];
  const byRepo = new Map<string, Row[]>();
  for (const v of videos) byRepo.set(v.repo, [...(byRepo.get(v.repo) ?? []), v]);
  await sql.begin(async (tx) => {
    for (const [repo, list] of byRepo) {
      const paths = list.map((v) => v.path);
      const frames = await tx`
        update images set source_repo = ${target}
        where source_repo = ${repo} and source_video = any(${tx.array(paths)}::text[])`;
      await tx`update videos set repo = ${target} where id = any(${tx.array(list.map((v) => v.id))}::int[])`;
      await tx`insert into audit_log (actor_id, action, target, details)
               values (null, 'videos.move_to_r2', ${repo},
                       ${tx.json({ to: target, videos: list.length, frames: frames.count })})`;
      console.log(`Switched ${list.length} video${list.length === 1 ? "" : "s"} and ${frames.count} frame${frames.count === 1 ? "" : "s"} from ${repo} to ${target}.`);
    }
  });
}

main()
  .catch((error) => fail(error instanceof Error ? error.message : String(error)))
  .finally(() => sql.end());
