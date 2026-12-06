// The real local Supabase for the local-db tests (E5): Postgres for direct checks, and the API
// (PostgREST through Kong) that the module code talks to. Locally a test file skips when the
// stack isn't running; in CI (`CI` set) it must be running, so a missing stack fails loudly
// instead of every money-path test quietly skipping.
import { Client } from "pg";
import { localSupabase, type LocalSupabase } from "../e2e/local-supabase";

// Supabase's fixed local database (supabase/config.toml, db.port).
export const LOCAL_DB = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

async function postgresUp(): Promise<boolean> {
  const c = new Client({ connectionString: LOCAL_DB, connectionTimeoutMillis: 1000 });
  try {
    await c.connect();
    await c.query("select 1");
    return true;
  } catch {
    return false;
  } finally {
    await c.end().catch(() => {});
  }
}

async function apiUp(s: LocalSupabase): Promise<boolean> {
  try {
    const res = await fetch(`${s.url}/rest/v1/`, { headers: { apikey: s.serviceRoleKey }, signal: AbortSignal.timeout(2000) });
    return res.status < 500;
  } catch {
    return false;
  }
}

const STORAGE_WAIT_MS = 5000;

/** Storage can come up after the rest of the stack, so this gives it a moment. */
async function storageUp(s: LocalSupabase): Promise<boolean> {
  for (const until = Date.now() + STORAGE_WAIT_MS; Date.now() < until; await new Promise((r) => setTimeout(r, 250))) {
    try {
      const res = await fetch(`${s.url}/storage/v1/status`, { signal: AbortSignal.timeout(2000) });
      if (res.ok) return true;
    } catch {
      // Not up yet.
    }
  }
  return false;
}

/**
 * The local stack, or null to skip. `api: false` for tests that only use Postgres, `storage: true`
 * for tests that upload files. Throws in CI when it isn't reachable.
 */
export async function localStack(opts: { api: boolean; storage?: boolean }): Promise<{ supabase: LocalSupabase | null } | null> {
  let missing: string | null = null;
  let supabase: LocalSupabase | null = null;
  if (!(await postgresUp())) missing = "Postgres";
  else if (opts.api) {
    try {
      supabase = localSupabase();
    } catch {
      supabase = null;
    }
    if (!supabase || !(await apiUp(supabase))) missing = "the Supabase API";
    else if (opts.storage && !(await storageUp(supabase))) missing = "Supabase storage";
  }
  if (missing === null) return { supabase };
  if (process.env.CI) throw new Error(`Local-db tests need ${missing} running (pnpm supabase start), and CI must start it.`);
  return null;
}

/**
 * The real client, except that stale_placing_orders (what sweepStalePlacing settles),
 * tracking_candidates (what the daily news tells), delivered_rounds_untold (the delivered
 * email's retry) and reactions_due (the reaction email) list only these users' orders. Both runs are
 * global, so without this a test would settle, or email about, the orders of leftovers and of
 * other runs on the shared database. The queries themselves still run for real. `userIds` is
 * read at each call, so users added later count.
 */
export function ownStaleOrders<T extends object>(db: T, userIds: readonly string[]): T {
  return new Proxy(db, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (prop !== "schema" || typeof value !== "function") return value;
      return (name: string) => {
        const schema = value.call(target, name);
        return new Proxy(schema, {
          get(s, p, r) {
            const rpc = Reflect.get(s, p, r);
            if (p !== "rpc" || typeof rpc !== "function") return rpc;
            return (fn: string, ...rest: unknown[]) => {
              const call = rpc.call(s, fn, ...rest);
              if (fn !== "stale_placing_orders" && fn !== "tracking_candidates" && fn !== "delivered_rounds_untold" && fn !== "reactions_due" && fn !== "untold_shipped_orders") return call;
              return Promise.resolve(call).then((res: { data: { user_id: string }[] | null }) => ({
                ...res,
                data: res.data?.filter((o) => userIds.includes(o.user_id)) ?? null,
              }));
            };
          },
        });
      };
    },
  });
}
