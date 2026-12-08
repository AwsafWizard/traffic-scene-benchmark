import "server-only";
import type { Fragment } from "postgres";
import { sql } from "./db";
import { revive } from "./revive";

/**
 * Several reads as one SQL statement: each SELECT comes back as a JSON array
 * column, so a page that needs ten lists still makes one database round trip.
 *
 *   const r = await oneStatement({ sprints: sprintsSql(), models: modelsSql() });
 *   r.sprints // rows of the first query, in its order
 *
 * `withs` adds CTEs (sql`with me as (...)`) the parts can refer to. Rows arrive
 * through JSON, so timestamps are turned back into Dates (see revive); counts
 * come back as numbers, as they do with ::int.
 */
export async function oneStatement<K extends string>(
  parts: Record<K, Fragment>,
  withs?: Fragment,
): Promise<Record<K, Row[]>> {
  const list = jsonColumns(parts);
  const [row] = withs ? await sql`${withs} select ${list}` : await sql`select ${list}`;
  return revive(row) as Record<K, Row[]>;
}

/**
 * The parts as a select list, each SELECT a JSON array column named by its key,
 * for a statement written by hand. Its timestamps arrive as text: revive them.
 */
export function jsonColumns(parts: Record<string, Fragment>): Fragment {
  const columns = Object.entries(parts).map(
    ([key, part]) => sql`(select coalesce(json_agg(x), '[]'::json) from (${part}) x) as ${sql(key)}`,
  );
  return columns.reduce((all, column) => sql`${all}, ${column}`);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- rows are typed by each loader's parser
export type Row = Record<string, any>;
