"use server";

import { cookies } from "next/headers";
import { refresh } from "next/cache";
import { actionUser } from "@/server/auth";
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
