// A card buyer removes their card while an approved gift is held (AC-6): the tick's placing ends
// the gift card_needed (Buy again with a card), never not_allowed, and nothing is sent. The
// database, approval, Remove and placing are the real thing; only Zinc and Stripe are faked.
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@gifts-af/core";
import { LOCAL_DB, localStack, ownStaleOrders } from "../../../test/local-db";
import { approveAndBuy } from "../purchase/approve";
import { placeHeldForUser } from "../purchase/place";
import type { PurchaseDeps } from "../purchase/store";
import { connectKey } from "../zinc/orders";
import { FakeStripe } from "./fake-stripe";
import { FakeZinc } from "./fake-zinc";

vi.mock("server-only", () => ({}));
const { removeCard } = await import("../stripe/card");

const stack = await localStack({ api: true });
const supabase = stack?.supabase ?? null;

const APP_KEY = `zn_test_app_${randomUUID()}`;
const SWITCHES = ["zinc_ordering_enabled", "connect_enabled"];

describe.skipIf(!stack)("removing the card while a card gift is held (real local database, fake Zinc and Stripe)", () => {
  let pg: Client;
  const users: string[] = [];
  let zinc: FakeZinc;
  let stripe: FakeStripe;
  let was: { key: string; value: string }[];

  beforeAll(async () => {
    pg = new Client({ connectionString: LOCAL_DB });
    await pg.connect();
    was = (await pg.query("select key, value from concierge.app_settings where key = any($1)", [SWITCHES])).rows;
  });
  afterAll(async () => {
    for (const { key, value } of was) await pg.query("update concierge.app_settings set value = $1 where key = $2", [value, key]);
    if (users.length) await pg.query("delete from auth.users where id = any($1::uuid[])", [users]);
    await pg.end();
  });
  beforeEach(async () => {
    await setSwitch("zinc_ordering_enabled", true);
    await setSwitch("connect_enabled", true);
    zinc = new FakeZinc((key) => key === APP_KEY);
    stripe = new FakeStripe("test");
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  const setSwitch = (key: string, on: boolean) => pg.query("update concierge.app_settings set value = $1 where key = $2", [on ? "1" : "0", key]);
  const admin = () => createClient<Database>(supabase!.url, supabase!.serviceRoleKey, { auth: { persistSession: false } });
  const deps = (): PurchaseDeps => ({
    db: ownStaleOrders(admin(), users),
    http: { base: "https://zinc.test", timeoutMs: 1000, fetch: zinc.fetch },
    env: "test",
    webhookBaseUrl: "https://giftsaf.test",
    now: new Date(),
    settings: { feeCents: 100, marginPct: 10 },
    advanceRound: async () => "advanced",
    sleep: async () => {},
    clock: () => 0,
    connectKey: connectKey(APP_KEY),
  });

  /**
   * A card buyer: funding_mode connect and a saved card. The admin flag is set too, so the account
   * is paid both before and after paid features are worked out from the card; Remove then clears it
   * (below), which is what the card's going does once paid features follow the card.
   */
  async function cardBuyer(): Promise<string> {
    const id = randomUUID();
    users.push(id);
    await pg.query(
      `insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data, created_at, updated_at)
       values ($1, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', $2, '{}', now(), now())`,
      [id, `card-removed-${id}@example.com`],
    );
    await pg.query(
      `insert into concierge.accounts (user_id, paid_features, buyer_phone, funding_mode, stripe_customer_id, stripe_payment_method_id)
       values ($1, true, '5555550100', 'connect', $2, $3)`,
      [id, `cus_${id}`, `pm_${id}`],
    );
    stripe.customers.set(`cus_${id}`, { metadata: {} });
    stripe.cards.set(`cus_${id}`, [`pm_${id}`]);
    return id;
  }

  async function newRound(userId: string): Promise<{ roundId: string; ideaIds: string[] }> {
    const person = await pg.query(
      `insert into public.people (user_id, name, relationship, recipient_first_name, recipient_last_name, address_line1, city, state, zip, country)
       values ($1, 'Mary', 'friend', 'Mary', 'Allen', '12 Oak St', 'Dayton', 'OH', '45402', 'US') returning id`,
      [userId],
    );
    const occasion = await pg.query("insert into concierge.occasions (user_id, person_id, kind) values ($1, $2, 'christmas') returning id", [userId, person.rows[0].id]);
    const round = await pg.query(
      `insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline, budget_cents, status, next_action_at, heads_up_on)
       values ($1, $2, $3, 2030, current_date + 37, current_date + 30, 20000, 'awaiting_approval', now() + interval '1 day', current_date) returning id`,
      [userId, person.rows[0].id, occasion.rows[0].id],
    );
    const roundId = round.rows[0].id as string;
    const idea = await pg.query(
      `insert into concierge.gift_ideas (user_id, round_id, title, product_url, price_cents, est_total_cents, goods_cents, handling_days_max, delivery_days_min, delivery_days_max, rank, source)
       values ($1, $2, 'Gift', 'https://shop.test/p', 2259, 2359, 2259, 2, 3, 5, 1, 'generated') returning id`,
      [userId, roundId],
    );
    return { roundId, ideaIds: [idea.rows[0].id as string] };
  }

  const order = async (roundId: string) =>
    (await pg.query("select status, hold_reason, failure_type from concierge.orders where round_id = $1", [roundId])).rows[0];

  it("AC-6: the held card gift ends card_needed through the app's placing, with nothing sent", async () => {
    const u = await cardBuyer();
    const r = await newRound(u);
    // Approved with ordering paused, so the gift is held for a later tick.
    await setSwitch("zinc_ordering_enabled", false);
    expect(await approveAndBuy({ userId: u, roundId: r.roundId, ideaIds: r.ideaIds, shownMaxCents: 1_000_000 }, deps())).toMatchObject({ ok: true });
    await setSwitch("zinc_ordering_enabled", true);
    expect(await order(r.roundId)).toMatchObject({ status: "held" });

    expect(await removeCard({ db: admin(), now: new Date(), stripe: stripe.http(), siteUrl: "https://giftsaf.test" }, u)).toBe("ok");
    await pg.query("update concierge.accounts set paid_features = false where user_id = $1", [u]);
    expect((await pg.query("select concierge.has_paid_features($1) as paid", [u])).rows[0].paid).toBe(false);

    // The tick's placing for this buyer.
    await placeHeldForUser(u, deps());
    expect(await order(r.roundId)).toMatchObject({ status: "failed", failure_type: "card_needed" });
    expect(zinc.requests).toEqual([]);
  });
});
