// The one-off re-price of every open idea when tax by address ships (`pnpm tax:reprice-open`), on
// the real local database (E5): the same rule as an address save (repriceIdeas), so a person
// with an address moves to its rate, one without stays at the flat rate, and a second run
// changes nothing. A dry run counts and writes nothing.
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import type { Database } from "@gifts-af/core";
import { LOCAL_DB, localStack } from "../../../test/local-db";
import { repriceOpenIdeas } from "../ideas/reprice";

vi.mock("server-only", () => ({}));

const stack = await localStack({ api: true });
const supabase = stack?.supabase ?? null;
const SWITCHES = ["tax_by_address_enabled"];

describe.skipIf(!stack)("repriceOpenIdeas: every open idea at its person's rate, once (real local database)", () => {
  let pg: Client;
  const users: string[] = [];
  let was: { key: string; value: string }[];
  let log: MockInstance<typeof console.log>;

  beforeAll(async () => {
    pg = new Client({ connectionString: LOCAL_DB });
    await pg.connect();
    was = (await pg.query("select key, value::text from concierge.app_settings where key = any($1)", [SWITCHES])).rows;
    await pg.query("update concierge.app_settings set value = '1' where key = any($1)", [SWITCHES]);
  });
  afterAll(async () => {
    for (const { key, value } of was) await pg.query("update concierge.app_settings set value = $1::jsonb where key = $2", [value, key]);
    if (users.length) await pg.query("delete from auth.users where id = any($1::uuid[])", [users]);
    await pg.end();
  });
  beforeEach(() => {
    log = vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => log.mockRestore());

  const deps = () => ({ db: createClient<Database>(supabase!.url, supabase!.serviceRoleKey, { auth: { persistSession: false } }), now: new Date() });

  async function newUser(): Promise<string> {
    const id = randomUUID();
    users.push(id);
    await pg.query(
      `insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
       values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2, '{}', now(), now())`,
      [id, `reprice-open-${id}@example.com`],
    );
    await pg.query("insert into concierge.accounts (user_id, funding_mode) values ($1, 'connect')", [id]);
    return id;
  }

  async function person(userId: string, texas: boolean): Promise<string> {
    const sql = texas
      ? `insert into public.people (user_id, name, relationship, recipient_first_name, recipient_last_name, address_line1, city, state, zip, country)
         values ($1, 'Mary', 'friend', 'Mary', 'Allen', '12 Oak St', 'Austin', 'TX', '73301', 'US') returning id`
      : "insert into public.people (user_id, name, relationship) values ($1, 'Sam', 'friend') returning id";
    return (await pg.query(sql, [userId])).rows[0].id;
  }

  /** A Gift ideas idea at the flat 8%, as every open idea was priced before tax by address. */
  async function flatIdea(userId: string, personId: string): Promise<string> {
    return (
      await pg.query(
        `insert into concierge.gift_ideas (user_id, person_id, title, price_cents, est_shipping_cents, est_tax_cents, goods_cents, est_total_cents, rank, source)
         values ($1, $2, 'Gift', 5000, 0, 400, 5400, 5500, 1, 'generated') returning id`,
        [userId, personId],
      )
    ).rows[0].id;
  }

  /** A flat-rate idea left `proposed` in a round that has closed: the re-price skips it. */
  async function closedRoundIdea(userId: string, personId: string): Promise<string> {
    const occasion = await pg.query("insert into concierge.occasions (user_id, person_id, kind, month, day) values ($1, $2, 'birthday', 3, 14) returning id", [userId, personId]);
    const round = await pg.query(
      `insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline, budget_cents, status)
       values ($1, $2, $3, 2030, current_date + 44, current_date + 30, 10000, 'delivered') returning id`,
      [userId, personId, occasion.rows[0].id],
    );
    return (
      await pg.query(
        `insert into concierge.gift_ideas (user_id, person_id, round_id, title, price_cents, est_shipping_cents, est_tax_cents, goods_cents, est_total_cents, rank, source)
         values ($1, $2, $3, 'Gift', 5000, 0, 400, 5400, 5500, 1, 'generated') returning id`,
        [userId, personId, round.rows[0].id],
      )
    ).rows[0].id;
  }

  const totals = async (id: string) =>
    (await pg.query("select est_tax_cents, goods_cents, est_total_cents from concierge.gift_ideas where id = $1", [id])).rows[0];

  it("counts and re-prices no idea in a closed round: the dry run reports what the real run changes", async () => {
    const u = await newUser();
    const mary = await person(u, true);
    const closed = await closedRoundIdea(u, mary);

    const dry = await repriceOpenIdeas(deps(), { dryRun: true, userIds: [u] });
    expect(dry).toMatchObject({ changed: 0, failed: 0 });

    const real = await repriceOpenIdeas(deps(), { dryRun: false, userIds: [u] });
    expect(real).toMatchObject({ changed: 0, failed: 0 });
    expect(await totals(closed)).toEqual({ est_tax_cents: 400, goods_cents: 5400, est_total_cents: 5500 });
  });

  it("re-prices only the person with an address, and a second run changes nothing", async () => {
    const u = await newUser();
    const mary = await person(u, true);
    const sam = await person(u, false);
    const maryIdea = await flatIdea(u, mary);
    const samIdea = await flatIdea(u, sam);

    // A dry run counts what would move and writes nothing.
    const dry = await repriceOpenIdeas(deps(), { dryRun: true, userIds: [u] });
    expect(dry).toMatchObject({ people: 2, changed: 1, failed: 0 });
    expect(await totals(maryIdea)).toEqual({ est_tax_cents: 400, goods_cents: 5400, est_total_cents: 5500 });

    const first = await repriceOpenIdeas(deps(), { dryRun: false, userIds: [u] });
    expect(first).toMatchObject({ people: 2, changed: 1, failed: 0 });
    // Texas: 8.20% plus the 1-point buffer.
    expect(await totals(maryIdea)).toEqual({ est_tax_cents: 460, goods_cents: 5460, est_total_cents: 5560 });
    expect(await totals(samIdea)).toEqual({ est_tax_cents: 400, goods_cents: 5400, est_total_cents: 5500 });

    const again = await repriceOpenIdeas(deps(), { dryRun: false, userIds: [u] });
    expect(again).toMatchObject({ people: 2, changed: 0, failed: 0 });
    expect(await totals(maryIdea)).toEqual({ est_tax_cents: 460, goods_cents: 5460, est_total_cents: 5560 });

    // Ids only in what it reports (E6).
    expect(first.lines.map((l) => Object.keys(l).sort())).toEqual([
      ["changed", "personId", "userId"],
      ["changed", "personId", "userId"],
    ]);
  });
});
