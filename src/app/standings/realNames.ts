import "server-only";
import { cookies } from "next/headers";

/**
 * The admin's choice to see real names on the standings, the overview's
 * leaderboard and each person's breakdown: one switch for all of them, kept in a
 * cookie so it holds from page to page. Off until the admin turns it on.
 */
export const REAL_NAMES_COOKIE = "standings_real_names";

/** Whether this viewer sees real names: only ever the admin, and only with the switch on. */
export async function showRealNames(role: string): Promise<boolean> {
  return role === "admin" && (await cookies()).get(REAL_NAMES_COOKIE)?.value === "1";
}
