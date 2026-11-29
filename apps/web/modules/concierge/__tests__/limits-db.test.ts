// The app-wide idea limits on the real local database (E5), with real connections racing:
// on-demand Suggest ideas is capped per account under the account's lock, so two tabs asking
// for two different people at the last place get one run between them (AC-15); and a day's
// round runs stop at idea_round_runs_per_day for card accounts as for any other (AC-16).
// Skipped when the local database isn't running.
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LOCAL_DB, localStack } from "../../../test/local-db";

const dbUp = (await localStack({ api: false })) !== null;

// Random far-off days, so no leftover or other run of this test shares a day's counts.
const year = () => 3000 + Math.floor(Math.random() * 5000);
const ONDEMAND_DAY = `${year()}-03-10`;
const ROUND_DAY = `${year()}-07-20`;

describe.skipIf(!dbUp)("idea run limits (real connections, local Supabase)", () => {
  let admin: Client;
  const users: string[] = [];
  let perDayWas: string | null = null;

  beforeAll(async () => {
    admin = new Client({ connectionString: LOCAL_DB });
    await admin.connect();
    perDayWas = (await admin.query("select value::text as v from concierge.app_settings where key = 'idea_round_runs_per_day'")).rows[0]?.v ?? null;
    await admin.query("update concierge.app_settings set value = '5' where key = 'idea_round_runs_per_day'");
  });
  afterAll(async () => {
    if (users.length) await admin.query("delete from auth.users where id = any($1::uuid[])", [users]);
    if (perDayWas !== null) await admin.query("update concierge.app_settings set value = $1::jsonb where key = 'idea_round_runs_per_day'", [perDayWas]);
    await admin.end();
  });

  /**
   * A card account: funding_mode connect with a saved card. The admin flag is set too, so it is
   * paid both before and after paid features are worked out from the card.
   */
  async function cardAccount(): Promise<string> {
    const id = randomUUID();
    users.push(id);
    await admin.query(
      `insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
       values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2, '{}', now(), now())`,
      [id, `limits-${id}@example.com`],
    );
    await admin.query(
      `insert into concierge.accounts (user_id, paid_features, funding_mode, stripe_customer_id, stripe_payment_method_id)
       values ($1, true, 'connect', $2, $3)`,
      [id, `cus_${id}`, `pm_${id}`],
    );
    return id;
  }
  const newPerson = async (userId: string): Promise<string> =>
    (await admin.query("insert into public.people (user_id, name, relationship) values ($1, 'P', 'friend') returning id", [userId])).rows[0].id;

  async function serverClients(n: number): Promise<Client[]> {
    return Promise.all(
      Array.from({ length: n }, async () => {
        const c = new Client({ connectionString: LOCAL_DB });
        await c.connect();
        await c.query("set statement_timeout = 10000");
        await c.query("set role service_role");
        return c;
      }),
    );
  }
  type Start = { run_id: string | null; refusal: string | null };
  const start = async (c: Client, userId: string, personId: string, roundId: string | null, now: string): Promise<Start> =>
    (await c.query("select run_id, refusal from concierge.start_idea_run($1, $2, $3, $4)", [userId, personId, roundId, now])).rows[0];

  it("AC-15: two tabs suggesting ideas for two different people at the account's last run get one run", async () => {
    const u = await cardAccount();
    const [p1, p2] = [await newPerson(u), await newPerson(u)];
    const now = `${ONDEMAND_DAY}T15:00:00Z`;
    // Two runs already today, finished, so the next is the account's last (idea_ondemand_runs_per_day 3).
    for (const p of [p1, p2]) {
      await admin.query("insert into concierge.idea_runs (user_id, person_id, round_id, started_at, finished_at) values ($1, $2, null, $3, $3)", [
        u,
        p,
        `${ONDEMAND_DAY}T09:00:00Z`,
      ]);
    }
    const clients = await serverClients(2);
    try {
      const rows = await Promise.all([start(clients[0], u, p1, null, now), start(clients[1], u, p2, null, now)]);
      expect(rows.filter((r) => r.run_id !== null)).toHaveLength(1);
      expect(rows.filter((r) => r.refusal === "ondemand_limit")).toHaveLength(1);
      const { rows: count } = await admin.query(
        "select count(*)::int as n from concierge.idea_runs where user_id = $1 and round_id is null and started_at >= $2::timestamptz",
        [u, `${ONDEMAND_DAY}T00:00:00Z`],
      );
      expect(count[0].n).toBe(3);
    } finally {
      await Promise.all(clients.map((c) => c.end()));
    }
  });

  it("AC-16: six card accounts with a round due, five round runs a day: five start, the sixth is refused daily_limit", async () => {
    const rounds: { userId: string; personId: string; roundId: string }[] = [];
    for (let i = 0; i < 6; i++) {
      const userId = await cardAccount();
      const personId = await newPerson(userId);
      const occasion = await admin.query("insert into concierge.occasions (user_id, person_id, kind) values ($1, $2, 'christmas') returning id", [userId, personId]);
      const round = await admin.query(
        `insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline, budget_cents)
         values ($1, $2, $3, 2031, '2031-12-25', '2031-12-15', 5000) returning id`,
        [userId, personId, occasion.rows[0].id],
      );
      rounds.push({ userId, personId, roundId: round.rows[0].id });
    }
    const [c] = await serverClients(1);
    try {
      const rows: Start[] = [];
      for (const r of rounds) rows.push(await start(c, r.userId, r.personId, r.roundId, `${ROUND_DAY}T12:00:00Z`));
      expect(rows.slice(0, 5).every((r) => r.run_id !== null)).toBe(true);
      expect(rows[5]).toEqual({ run_id: null, refusal: "daily_limit" });
    } finally {
      await c.end();
    }
  });
});
