"use server";

import { cookies } from "next/headers";
import { refresh } from "next/cache";
import { audit } from "@/server/audit";
import { actionUser } from "@/server/auth";
import { sql } from "@/server/db";
import { REAL_NAMES_COOKIE } from "../standings/realNames";

/** Turns real names on the standings on or off for the admin (see standings/realNames). */
export async function setRealNamesAction(form: FormData): Promise<void> {
  await actionUser("admin");
  const store = await cookies();
  if (form.get("on") === "1") {
    store.set(REAL_NAMES_COOKIE, "1", { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 365 });
  } else {
    store.delete(REAL_NAMES_COOKIE);
  }
  refresh();
}

/** Puts the ticked annotators on the standings and takes everyone else off. */
export async function setRankedAction(form: FormData): Promise<void> {
  const admin = await actionUser("admin");
  const ranked = form.getAll("ranked").map(String);
  const changed = await sql<{ id: string; in_standings: boolean }[]>`
    update users set in_standings = (id::text = any(${ranked}::text[]))
    where role = 'annotator' and in_standings is distinct from (id::text = any(${ranked}::text[]))
    returning id, in_standings`;
  if (changed.length) {
    await audit(admin.id, "standings.choose_players", null, {
      added: changed.filter((u) => u.in_standings).map((u) => u.id),
      removed: changed.filter((u) => !u.in_standings).map((u) => u.id),
    });
  }
  refresh();
}
