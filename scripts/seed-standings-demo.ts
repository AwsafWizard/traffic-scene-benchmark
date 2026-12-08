/**
 * Local development only: a throwaway database to try the standings on, with two
 * closed sprints of made-up work shaped like real ones (targets missed, finished
 * late, questions rejected and sent back, checks left undone).
 *
 *   DEMO_PASSWORD=something-long npx tsx scripts/seed-standings-demo.ts
 *
 * It drops and recreates the database "dhakavqa_demo" on the local server in
 * DATABASE_URL, migrates it, and makes an admin ("admin") and the annotators below,
 * all with DEMO_PASSWORD. Your own dev database is not touched. Point a dev server
 * at postgres://…/dhakavqa_demo to look at it.
 *
 * Refuses to run on Vercel or against anything but a localhost database.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import postgres from "postgres";
import { hashPassword } from "../src/server/password";

if (fs.existsSync(".env.local") && !process.env.VERCEL) process.loadEnvFile(".env.local");
const base = new URL(process.env.DATABASE_URL ?? "postgres://x@invalid/x");
if (process.env.VERCEL || !["localhost", "127.0.0.1"].includes(base.hostname)) {
  console.error("seed-standings-demo only runs against a local database.");
  process.exit(1);
}
const password = process.env.DEMO_PASSWORD ?? "";
if (password.length < 10) {
  console.error("Set DEMO_PASSWORD (10+ characters) for the demo accounts.");
  process.exit(1);
}
const DB = "dhakavqa_demo";
const demoUrl = new URL(base);
demoUrl.pathname = `/${DB}`;
const serverUrl = new URL(base);
serverUrl.pathname = "/postgres";

/** Dhaka time, as the team would write it. */
const dhaka = (s: string) => new Date(`${s}+06:00`);
const plus = (d: Date, minutes: number) => new Date(d.getTime() + minutes * 60000);

const PEOPLE = [
  ["saian", "Saian Rahman"],
  ["sabbir", "Sabbir Mahmud"],
  ["maisha", "Maisha Akhter"],
  ["trishanjit", "Trishanjit Paul Shoron"],
  // Made up, to fill the boards out.
  ["nafisa", "Nafisa Haque"],
  ["rakibul", "Rakibul Islam"],
  ["tahsin", "Tahsin Ahmed"],
] as const;
type Who = (typeof PEOPLE)[number][0];

interface Plan {
  target: number;
  /** Written by the deadline. */
  onTime: number;
  /** Minutes after the deadline of each late question. */
  late?: number[];
  /** Of the on-time ones, how many the admin rejected (dropped). */
  rejected?: number;
  /** How many times the admin sent one of their questions back. */
  sentBack?: number;
  /** Checks: given, finished in time, minutes late of each late one; the rest are never finished. */
  checks?: { given: number; onTime: number; late?: number[] };
}

const hoursAgo = (h: number) => new Date(Date.now() - h * 3600000);

const SPRINTS: {
  name: string;
  /** Still being written: no verification, checks or close yet. */
  live?: boolean;
  start: Date; deadline: Date; writingEnd: Date; checkingDeadline: Date | null; closed: Date | null;
  plans: Partial<Record<Who, Plan>>;
}[] = [
  {
    name: "Sprint 1",
    start: dhaka("2026-11-09T10:00:00"),
    deadline: dhaka("2026-11-14T22:00:00"),
    writingEnd: dhaka("2026-11-15T14:00:00"),
    checkingDeadline: dhaka("2026-11-18T22:00:00"),
    closed: dhaka("2026-11-19T12:00:00"),
    plans: {
      saian: { target: 75, onTime: 58, checks: { given: 30, onTime: 24 } },
      // ~65 in time, two hours for the rest.
      sabbir: { target: 75, onTime: 65, late: [8, 20, 31, 45, 58, 70, 84, 97, 110, 120], checks: { given: 30, onTime: 30 } },
      nafisa: { target: 60, onTime: 60, sentBack: 1, checks: { given: 30, onTime: 28, late: [25, 50] } },
      rakibul: { target: 70, onTime: 66, late: [9, 17, 26, 35], rejected: 1, sentBack: 2, checks: { given: 30, onTime: 30 } },
      // Only checked this sprint.
      tahsin: { target: 0, onTime: 0, checks: { given: 60, onTime: 60 } },
    },
  },
  {
    name: "Sprint 2",
    start: dhaka("2026-11-22T10:00:00"),
    deadline: dhaka("2026-11-28T22:00:00"),
    writingEnd: dhaka("2026-11-29T12:00:00"),
    checkingDeadline: dhaka("2026-12-03T22:00:00"),
    closed: dhaka("2026-12-04T15:00:00"),
    plans: {
      saian: { target: 80, onTime: 16, checks: { given: 30, onTime: 10 } },
      maisha: { target: 55, onTime: 47, checks: { given: 25, onTime: 25 } },
      // All 80 written in time; the admin rejected 16 of them.
      trishanjit: { target: 80, onTime: 80, rejected: 16, checks: { given: 30, onTime: 27, late: [30, 60, 90] } },
      nafisa: { target: 60, onTime: 57, late: [6, 14, 25], checks: { given: 30, onTime: 30 } },
      tahsin: { target: 50, onTime: 50, sentBack: 1, checks: { given: 30, onTime: 30 } },
    },
  },
  {
    // Live, its writing deadline three hours gone, for trying out stopping writing.
    name: "Sprint 3",
    live: true,
    start: hoursAgo(72),
    deadline: hoursAgo(3),
    writingEnd: new Date(),
    checkingDeadline: null,
    closed: null,
    plans: {
      saian: { target: 40, onTime: 31, late: [20, 75] },
      sabbir: { target: 40, onTime: 40 },
      maisha: { target: 30, onTime: 22, late: [15] },
      trishanjit: { target: 40, onTime: 36 },
      nafisa: { target: 35, onTime: 35, sentBack: 1 },
      rakibul: { target: 30, onTime: 18 },
      tahsin: { target: 0, onTime: 0 },
    },
  },
];

async function main() {
  const server = postgres(serverUrl.toString(), { max: 1, onnotice: () => {} });
  await server.unsafe(`drop database if exists ${DB} with (force)`);
  await server.unsafe(`create database ${DB}`);
  await server.end();
  execFileSync("npx", ["tsx", "scripts/migrate.ts"], {
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: demoUrl.toString(), ADMIN_USERNAME: "admin", ADMIN_PASSWORD: password },
  });

  const sql = postgres(demoUrl.toString(), { max: 1, onnotice: () => {} });
  const hash = await hashPassword(password);
  const [admin] = await sql<{ id: string }[]>`select id from users where role = 'admin'`;
  const [subtype] = await sql<{ id: number; category_id: number; verifiability: string }[]>`
    select id, category_id, verifiability from subtypes where verifiability = 'C' and active order by code limit 1`;
  const users = new Map<Who, string>();
  const images = new Map<Who, string>();
  for (const [username, name] of PEOPLE) {
    const [u] = await sql<{ id: string }[]>`
      insert into users (username, display_name, role, password_hash) values (${username}, ${name}, 'annotator', ${hash}) returning id`;
    users.set(username, u.id);
    const [img] = await sql<{ id: string }[]>`
      insert into images (uploader_id, storage, storage_key, format, width, height, bytes)
      values (${u.id}, 'local', ${`demo-${username}.webp`}, 'webp', 1280, 720, 1) returning id`;
    images.set(username, img.id);
  }

  let n = 0;
  for (const s of SPRINTS) {
    const [sprint] = await sql<{ id: number }[]>`
      insert into sprints (name, status, created_at, writing_started_at, writing_deadline, verification_started_at, checking_deadline, closed_at)
      values (${s.name}, ${s.live ? "writing" : "closed"}, ${s.start}, ${s.start}, ${s.deadline}, ${s.live ? null : s.writingEnd},
              ${s.checkingDeadline}, ${s.closed}) returning id`;
    const questions: { id: string; author: Who; correct: string }[] = [];
    for (const [who, plan] of Object.entries(s.plans) as [Who, Plan][]) {
      if (plan.target === 0) continue;
      const [a] = await sql<{ id: number }[]>`
        insert into assignments (sprint_id, annotator_id, category_id, subtype_id, target, created_at)
        values (${sprint.id}, ${users.get(who)!}, ${subtype.category_id}, ${subtype.id}, ${plan.target}, ${s.start}) returning id`;
      // On-time questions spread over the writing days, then the late ones.
      const window = s.deadline.getTime() - s.start.getTime() - 15 * 60000;
      const times = [
        ...Array.from({ length: plan.onTime }, (_, i) => new Date(s.start.getTime() + (window * (i + 1)) / plan.onTime)),
        ...(plan.late ?? []).map((m) => plus(s.deadline, m)),
      ];
      const rejected = new Set(Array.from({ length: plan.rejected ?? 0 }, (_, i) => Math.floor(((i + 0.5) * plan.onTime) / (plan.rejected ?? 1))));
      for (const [i, at] of times.entries()) {
        const status = rejected.has(i) ? "dropped" : s.live ? "written" : (n++ % 13 === 5 ? "flagged" : "accepted");
        const [q] = await sql<{ id: string }[]>`
          insert into questions (sprint_id, assignment_id, author_id, image_id, subtype_id, verifiability, prompt, options, correct_option,
                                 status, resolution, admin_note, created_at, updated_at)
          values (${sprint.id}, ${a.id}, ${users.get(who)!}, ${images.get(who)!}, ${subtype.id}, ${subtype.verifiability},
                  ${`Demo question ${i + 1} by ${who}: is the rickshaw blocking the lane?`},
                  ${sql.json([{ id: "a", text: "Yes" }, { id: "b", text: "No" }])}, 'a', ${status},
                  ${status === "dropped" ? "dropped" : status === "accepted" ? "agreed" : null},
                  ${status === "dropped" ? "Doesn't match the image." : null}, ${at}, ${at})
          returning id`;
        if (status === "dropped") {
          await sql`insert into audit_log (actor_id, action, target, details, created_at)
                    values (${admin.id}, 'question.drop', ${q.id}, ${sql.json({ note: "Doesn't match the image." })}, ${s.writingEnd})`;
        } else {
          questions.push({ id: q.id, author: who, correct: "a" });
        }
      }
      // Sent back once, fixed and resubmitted since: the question is fine now, the event stays.
      for (const q of questions.filter((x) => x.author === who).slice(0, plan.sentBack ?? 0)) {
        await sql`insert into audit_log (actor_id, action, target, details, created_at)
                  values (${admin.id}, 'question.send_back', ${q.id}, ${sql.json({ note: "Make the options clearer." })}, ${s.writingEnd})`;
      }
    }

    if (!s.live) {
      // As starting verification records it: when writing ended, and how many questions were in.
      await sql`update sprints set writing_ended_at = verification_started_at,
                  writing_ended_count = (select count(*)::int from questions where sprint_id = ${sprint.id} and status <> 'dropped')
                where id = ${sprint.id}`;
    }

    // Checks: each checker gets questions by other people, round-robin.
    let next = 0;
    const checks: Record<string, string | string[] | null>[] = [];
    const iso = (d: Date | null) => d?.toISOString() ?? null;
    for (const [who, plan] of Object.entries(s.plans) as [Who, Plan][]) {
      const c = plan.checks;
      if (!c || !s.checkingDeadline) continue;
      const mine: typeof questions = [];
      for (let tries = 0; mine.length < c.given && tries < questions.length * 2; tries++) {
        const q = questions[next++ % questions.length];
        if (q.author !== who && !mine.includes(q)) mine.push(q);
      }
      const checkingDeadline = s.checkingDeadline;
      const window = checkingDeadline.getTime() - s.writingEnd.getTime() - 30 * 60000;
      const late = c.late ?? [];
      mine.forEach((q, i) => {
        const done =
          i < c.onTime ? new Date(s.writingEnd.getTime() + (window * (i + 1)) / c.onTime)
          : i < c.onTime + late.length ? plus(checkingDeadline, late[i - c.onTime])
          : null;
        const agrees = i % 9 !== 4;
        checks.push({
          question_id: q.id,
          checker_id: users.get(who)!,
          role: "c",
          option_order: ["a", "b"],
          blind_choice: done ? (agrees ? "a" : "b") : null,
          blind_at: iso(done && plus(done, -0.2)),
          opened_at: iso(done && plus(done, -(0.6 + (i % 5) * 0.4))),
          judgment: done ? (agrees ? "agree" : "disagree") : null,
          judged_at: iso(done),
        });
      });
    }
    if (checks.length) await sql`insert into checks (question_id, checker_id, role, option_order, blind_choice, blind_at, opened_at, judgment, judged_at)
              select question_id, checker_id, role, option_order, blind_choice, blind_at, opened_at, judgment, judged_at
              from jsonb_to_recordset(${sql.json(checks)}) as r(question_id uuid, checker_id uuid, role text, option_order jsonb,
                blind_choice text, blind_at timestamptz, opened_at timestamptz, judgment text, judged_at timestamptz)`;
    console.log(`${s.name}: ${questions.length} questions kept, ${checks.length} checks.`);
  }
  await sql.end();
  console.log(`Demo ready in ${DB}. Sign in as admin or ${PEOPLE.map((p) => p[0]).join(", ")} with DEMO_PASSWORD.`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
