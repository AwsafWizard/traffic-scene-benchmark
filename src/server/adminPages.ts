import "server-only";
import { redirect } from "next/navigation";
import type { Fragment } from "postgres";
import { homeFor, meQuery, meSql, type SessionUser } from "./auth";
import { sql } from "./db";
import { oneStatement, type Row } from "./one";

/**
 * Admin pages read everything in one SQL statement: the admin check, the sprint
 * the page is scoped to, and every list the page shows, each a JSON column (see
 * oneStatement). Opening an admin page costs one database round trip.
 */

type ScopeParam = string | string[] | undefined;
const scopeValue = (param: ScopeParam) => (Array.isArray(param) ? param[0] : param);

/**
 * The page's sprint as SQL, for loaders that take a SprintRef: the `scope` CTE that
 * adminStatement adds. Null for "all sprints".
 */
export function scopeRef(param: ScopeParam): Fragment | null {
  return scopeValue(param) === "all" ? null : sql`(select id from scope)`;
}

/**
 * Runs the page's parts as one statement, with `me` and `scope` CTEs they can use.
 * Redirects like requireAdmin when nobody, or a non-admin, is signed in. `scope`
 * resolves the sprint picker the way it always has: the chosen sprint, else the
 * newest live one, else the newest.
 */
export async function adminStatement<K extends string>(parts: Record<K, Fragment>, scope?: ScopeParam) {
  const value = scopeValue(scope);
  const chosen = /^\d+$/.test(value ?? "") ? Number(value) : null;
  const r = await oneStatement(
    { ...parts, admin_me: sql`select * from me`, admin_scope: sql`select id from scope` } as Record<K | "admin_me" | "admin_scope", Fragment>,
    sql`with me as (${meSql(await meQuery())}), scope as (
      select coalesce(
        (select id from sprints where id = ${chosen}::int),
        (select id from sprints where status in ('writing', 'verifying') order by id desc limit 1),
        (select max(id) from sprints)) as id)`,
  );
  const me = r.admin_me[0] as SessionUser | undefined;
  if (!me) redirect("/login");
  if (me.role !== "admin") redirect(homeFor(me.role));
  const scopeId = value === "all" ? null : ((r.admin_scope[0]?.id as number | null) ?? null);
  return {
    rows: r as Record<K, Row[]>,
    me,
    /** The resolved sprint id, or null for all sprints (or when there are none). */
    scopeId,
    /** The picker's value: the sprint id as text, or "all". */
    scopeValue: scopeId === null ? "all" : String(scopeId),
  };
}
