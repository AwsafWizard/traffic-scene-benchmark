import "server-only";
import { waitUntil } from "@vercel/functions";
import postgres from "postgres";

/**
 * The one database connection pool. Only server code imports this, and the
 * browser never talks to the database directly.
 *
 * On Supabase, DATABASE_URL is the transaction pooler (port 6543), which can't
 * keep prepared statements between requests, hence `prepare: false`.
 *
 * On Vercel, a function instance is frozen once it has no requests left, and
 * its timers stop with it. A connection still open when it freezes can be dead
 * by the time it thaws, and the next query sent on it waits on a socket nobody
 * answers until Cloudflare gives up after 100 seconds (error 524). So there,
 * idle connections close after a few seconds, and each query keeps the instance
 * awake long enough for that to happen before it freezes. It's the same idea as
 * attachDatabasePool in @vercel/functions, which doesn't support postgres.js.
 */
const onVercel = Boolean(process.env.VERCEL);
const IDLE_SECONDS = onVercel ? 5 : 20;
// Long enough for a query to finish and its connection to then sit idle and close.
const STAY_AWAKE_MS = IDLE_SECONDS * 1000 + 10_000;

let awake: { timer: ReturnType<typeof setTimeout>; release: () => void } | null = null;

/** Keeps this instance from freezing until STAY_AWAKE_MS from now. A no-op outside a Vercel request. */
function stayAwake() {
  if (!onVercel) return;
  // The newest request carries the wait; an earlier one can let go.
  if (awake) {
    clearTimeout(awake.timer);
    awake.release();
  }
  let release = () => {};
  const done = new Promise<void>((resolve) => (release = resolve));
  const timer = setTimeout(() => {
    if (awake?.timer === timer) awake = null;
    release();
  }, STAY_AWAKE_MS);
  awake = { timer, release };
  waitUntil(done);
}

const globalForSql = globalThis as unknown as { __sql?: postgres.Sql };

function connect(): postgres.Sql {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const pool = postgres(url, {
    prepare: false,
    max: onVercel ? 3 : 5,
    idle_timeout: IDLE_SECONDS,
    // Fail in seconds rather than leave a page hanging when the pooler doesn't answer.
    connect_timeout: 10,
    onnotice: () => {},
  });
  if (!onVercel) return pool;

  // Every query, whether sql`...`, sql.unsafe or a transaction, renews the wait.
  const renewing = new Set<PropertyKey>(["begin", "unsafe", "reserve", "file"]);
  return new Proxy(pool, {
    apply(target, thisArg, args) {
      stayAwake();
      return Reflect.apply(target, thisArg, args);
    },
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (typeof value !== "function" || !renewing.has(prop)) return value;
      return (...args: unknown[]) => {
        stayAwake();
        const result = value.apply(target, args);
        // A transaction can outlast the first wait, so renew it when it ends too.
        if (prop === "begin" && result instanceof Promise) result.then(stayAwake, stayAwake);
        return result;
      };
    },
  });
}

export const sql: postgres.Sql = globalForSql.__sql ?? connect();
if (process.env.NODE_ENV !== "production") globalForSql.__sql = sql;

export type Tx = postgres.TransactionSql;
