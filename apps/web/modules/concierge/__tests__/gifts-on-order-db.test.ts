// Which AI ideas and saved gifts read "Ordered" in place of Buy (AC-10): the gift's store and
// product id on one of the buyer's orders for this person that's still on its way, however it was
// bought (a round pick saves `amazon`, a list or direct buy `Amazon`). On the real local database
// (E5); it never looks a price up.
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@gifts-af/core";
import { LOCAL_DB, localStack } from "../../../test/local-db";
import { giftsOnOrder } from "../purchase/gifts-on-order";

vi.mock("server-only", () => ({}));

const stack = await localStack({ api: true });

describe.skipIf(!stack)("giftsOnOrder (real local database)", () => {
  const s = stack?.supabase;
  const admin = s ? createClient<Database>(s.url, s.serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
  let pg: Client;
  const users: string[] = [];
  // One round per order: each a later year of the same Christmas.
  let year = 0;

  beforeAll(async () => {
    pg = new Client({ connectionString: LOCAL_DB });
    await pg.connect();
  });
  afterAll(async () => {
    for (const id of users) await admin!.auth.admin.deleteUser(id);
    await pg.end();
  });

  const deps = () => ({ db: createClient<Database>(s!.url, s!.serviceRoleKey, { auth: { persistSession: false } }), now: new Date() });

  async function newUser(): Promise<string> {
    const { data, error } = await admin!.auth.admin.createUser({ email: `gifts-on-order-${randomUUID()}@example.test`, password: "local-only-password", email_confirm: true });
    if (error) throw error;
    users.push(data.user.id);
    return data.user.id;
  }

  async function newPerson(userId: string): Promise<string> {
    const r = await pg.query("insert into public.people (user_id, name, relationship) values ($1, 'Katie', 'friend') returning id", [userId]);
    return r.rows[0].id as string;
  }

  /** One order of the buyer's for the person, of a product saved with this store and id. */
  async function order(userId: string, personId: string, o: { retailer: string | null; productId: string; status?: string; resolved?: boolean }) {
    await pg.query("insert into concierge.occasions (user_id, person_id, kind) values ($1, $2, 'christmas') on conflict do nothing", [userId, personId]);
    const occasion = await pg.query("select id from concierge.occasions where person_id = $1 and kind = 'christmas'", [personId]);
    const round = await pg.query(
      `insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline, budget_cents, status, next_action_at)
       values ($1, $2, $3, $4, current_date + 37, current_date + 30, 5000, 'ordered', now() + interval '1 day') returning id`,
      [userId, personId, occasion.rows[0].id, 2030 + year++],
    );
    const idea = await pg.query(
      `insert into concierge.gift_ideas (user_id, round_id, person_id, title, product_url, retailer, retailer_product_id, price_cents, est_total_cents, goods_cents, handling_days_max, delivery_days_min, delivery_days_max, rank, source)
       values ($1, $2, $3, 'Vise', 'https://www.amazon.com/dp/' || $5, $4, $5, 2100, 2359, 2259, 2, 3, 5, 1, 'generated') returning id`,
      [userId, round.rows[0].id, personId, o.retailer, o.productId],
    );
    await pg.query(
      `insert into concierge.orders (user_id, round_id, idea_id, funding_mode, max_price_cents, fee_cents, margin_cents, zinc_fee_cents, card_fee_bps, card_fee_fixed_cents, max_charge_cents, payment_method_id, ship_to, ship_city, ship_state, status, resolved)
       values ($1, $2, $3, 'connect', 4500, 372, 100, 100, 290, 30, 4872, 'pm_test', 'recipient', 'Dayton', 'OH', $4, $5)`,
      [userId, round.rows[0].id, idea.rows[0].id, o.status ?? "placed", o.resolved ?? false],
    );
  }

  const amazon = (id: string, productId: string | null = null) => ({ id, url: `https://www.amazon.com/dp/${id.toUpperCase()}`, productId });

  it("AC-10: a gift whose Amazon product is on an order on its way reads ordered, with or without a saved ASIN, either store spelling", async () => {
    const buyer = await newUser();
    const katie = await newPerson(buyer);
    await order(buyer, katie, { retailer: "amazon", productId: "B0ROUNDPIK" });
    await order(buyer, katie, { retailer: "Amazon", productId: "B0DIRECTBY" });
    const gifts = [amazon("b0roundpik"), amazon("b0directby", "B0DIRECTBY"), amazon("b0notbuyed")];
    expect(await giftsOnOrder(deps(), buyer, katie, gifts)).toEqual(["b0roundpik", "b0directby"]);
  });

  it("only this buyer's orders, and only for this person", async () => {
    const buyer = await newUser();
    const katie = await newPerson(buyer);
    const sam = await newPerson(buyer);
    await order(buyer, sam, { retailer: "amazon", productId: "B0FORSAMXX" });
    const other = await newUser();
    const theirs = await newPerson(other);
    await order(other, theirs, { retailer: "amazon", productId: "B0OTHERSXX" });
    expect(await giftsOnOrder(deps(), buyer, katie, [amazon("b0forsamxx"), amazon("b0othersxx")])).toEqual([]);
  });

  it.each([
    ["delivered", "delivered", false],
    ["cancelled", "cancelled", false],
    ["refunded", "refunded", false],
    ["failed and resolved", "failed", true],
  ])("a %s order doesn't count, so Buy shows again", async (_, status, resolved) => {
    const buyer = await newUser();
    const katie = await newPerson(buyer);
    await order(buyer, katie, { retailer: "amazon", productId: "B0DONEXXXX", status, resolved });
    expect(await giftsOnOrder(deps(), buyer, katie, [amazon("b0donexxxx")])).toEqual([]);
  });

  it("a failed order not yet resolved still counts", async () => {
    const buyer = await newUser();
    const katie = await newPerson(buyer);
    await order(buyer, katie, { retailer: "amazon", productId: "B0FAILEDXX", status: "failed" });
    expect(await giftsOnOrder(deps(), buyer, katie, [amazon("b0failedxx")])).toEqual(["b0failedxx"]);
  });

  it("a Walmart gift by its item id; a store we can't key reads nothing; no gifts reads nothing", async () => {
    const buyer = await newUser();
    const katie = await newPerson(buyer);
    await order(buyer, katie, { retailer: "Walmart", productId: "123456" });
    const gifts = [
      { id: "w", url: "https://www.walmart.com/ip/Thing/123456", productId: null },
      { id: "x", url: "https://shop.example/thing", productId: null },
    ];
    expect(await giftsOnOrder(deps(), buyer, katie, gifts)).toEqual(["w"]);
    expect(await giftsOnOrder(deps(), buyer, katie, [])).toEqual([]);
  });

  it("a store saved as its host (walmart.com) is the same store, as storeKey reads it", async () => {
    const buyer = await newUser();
    const katie = await newPerson(buyer);
    await order(buyer, katie, { retailer: "www.walmart.com", productId: "654321" });
    expect(await giftsOnOrder(deps(), buyer, katie, [{ id: "w", url: "https://www.walmart.com/ip/Thing/654321", productId: null }])).toEqual(["w"]);
  });
});
