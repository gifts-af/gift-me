// Whether a person's on-demand idea run is still going, and how the last one ended, as the Gift
// ideas screen reads it: a signed-in user's client on the real local database (E5), so row-level
// security and the lease setting are the real thing. Skipped when the stack isn't running.
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@gifts-af/core";
import { LOCAL_DB, localStack } from "../../../test/local-db";

vi.mock("server-only", () => ({}));
const { onDemandRun } = await import("../ideas/read");

const stack = await localStack({ api: true });

describe.skipIf(stack === null)("onDemandRun (real local database)", () => {
  const s = stack?.supabase;
  const admin = s ? createClient<Database>(s.url, s.serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
  const password = "local-only-password";
  const users: string[] = [];
  let pg: Client;
  let lease: number;

  beforeAll(async () => {
    pg = new Client({ connectionString: LOCAL_DB });
    await pg.connect();
    lease = Number((await pg.query("select value::text as v from concierge.app_settings where key = 'idea_run_lease_ms'")).rows[0].v);
  });
  afterAll(async () => {
    for (const id of users) await admin!.auth.admin.deleteUser(id);
    await pg.end();
  });

  async function newUser() {
    const email = `run-state-${randomUUID()}@example.test`;
    const { data, error } = await admin!.auth.admin.createUser({ email, password, email_confirm: true });
    if (error) throw error;
    users.push(data.user.id);
    const db = createClient<Database>(s!.url, s!.publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const r = await db.auth.signInWithPassword({ email, password });
    if (r.error) throw r.error;
    const person = await pg.query("insert into public.people (user_id, name, relationship) values ($1, 'Ike', 'father') returning id", [data.user.id]);
    return { id: data.user.id, db, personId: person.rows[0].id as string };
  }

  /** One idea_runs row, started `agoMs` ago; `outcome` set means it finished. */
  async function run(u: { id: string; personId: string }, o: { agoMs: number; outcome?: string; round?: boolean }) {
    let roundId: string | null = null;
    if (o.round) {
      const occasion = await pg.query("insert into concierge.occasions (user_id, person_id, kind) values ($1, $2, 'christmas') returning id", [u.id, u.personId]);
      const r = await pg.query(
        `insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline, status)
         values ($1, $2, $3, 2030, '2030-12-25', '2030-12-15', 'awaiting_approval') returning id`,
        [u.id, u.personId, occasion.rows[0].id],
      );
      roundId = r.rows[0].id as string;
    }
    await pg.query(
      `insert into concierge.idea_runs (user_id, person_id, round_id, started_at, finished_at, outcome)
       values ($1, $2, $3, now() - make_interval(secs => $4::float / 1000), case when $5::text is null then null else now() end, $5::text)`,
      [u.id, u.personId, roundId, o.agoMs, o.outcome ?? null],
    );
  }

  it("is null before any on-demand run", async () => {
    const u = await newUser();
    expect(await onDemandRun(u.db, u.personId)).toBeNull();
    // A round's run isn't the screen's.
    await run(u, { agoMs: 1000, round: true });
    expect(await onDemandRun(u.db, u.personId)).toBeNull();
  });

  it("an unfinished run inside the lease is running", async () => {
    const u = await newUser();
    await run(u, { agoMs: 60_000, outcome: "saved" });
    await run(u, { agoMs: 1000 });
    expect(await onDemandRun(u.db, u.personId)).toEqual({ running: true });
  });

  it("an unfinished run past the lease is a failed one, so the button comes back", async () => {
    const u = await newUser();
    await run(u, { agoMs: lease + 60_000 });
    expect(await onDemandRun(u.db, u.personId)).toEqual({ running: false, outcome: "failed" });
  });

  it.each([
    ["saved", "saved"],
    ["none", "none"],
    ["failed", "failed"],
    ["deadline", "failed"],
    ["cost_cap", "failed"],
    ["no_credit", "failed"],
  ])("the latest run's %s reads as %s", async (outcome, shown) => {
    const u = await newUser();
    await run(u, { agoMs: 120_000, outcome: "saved" });
    await run(u, { agoMs: 1000, outcome });
    expect(await onDemandRun(u.db, u.personId)).toEqual({ running: false, outcome: shown });
  });

  it("another buyer's runs are never seen", async () => {
    const owner = await newUser();
    const other = await newUser();
    await run(owner, { agoMs: 1000 });
    expect(await onDemandRun(other.db, owner.personId)).toBeNull();
  });
});
