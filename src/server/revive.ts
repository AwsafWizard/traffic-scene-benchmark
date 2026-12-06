/** A timestamptz as Postgres writes it in JSON, e.g. 2026-12-06T23:54:16.971+06:00. */
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?([+-]\d{2}:\d{2}|Z)$/;

/**
 * Turns timestamps inside JSON-shaped data back into Dates, the way postgres.js
 * returns them outside JSON. Everything else is left as it is.
 */
export function revive(value: unknown): unknown {
  if (typeof value === "string") return TIMESTAMP.test(value) ? new Date(value) : value;
  if (Array.isArray(value)) return value.map(revive);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, revive(inner)]));
  }
  return value;
}
