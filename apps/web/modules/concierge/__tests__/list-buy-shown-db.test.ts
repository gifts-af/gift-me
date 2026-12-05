// What the shared list reads before showing Buy (T104): whether Buy shows for this buyer at all
// (listBuyOpen, AC-1, AC-2, AC-18), and which gifts are already on the buyer's orders
// (orderedListItems, AC-14a). On the real local database (E5); neither ever looks a price up.
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { addDays, parseDate, type Database } from "@gifts-af/core";
import { LOCAL_DB, localStack } from "../../../test/local-db";
import { buyFromList, checkListGift, listBuyOpen, orderedListItems, type ListBuyDeps } from "../purchase/list-buy";
import { connectKey } from "../zinc/orders";
import { FakeZinc } from "./fake-zinc";

vi.mock("server-only", () => ({}));

const stack = await localStack({ api: true });
const APP_KEY = `zn_test_app_${randomUUID()}`;
const SWITCHES = ["list_buy_enabled", "zinc_ordering_enabled", "connect_enabled"];
const ASIN = "B0SHOWNBUY";

describe.skipIf(!stack)("Buy on the shared list: who sees it, and what's ordered (real local database)", () => {
  const s = stack?.supabase;
  const admin = s ? createClient<Database>(s.url, s.serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
  let pg: Client;
  let was: { key: string; value: string }[];
  let today: string;
  const users: string[] = [];
  let zinc: FakeZinc;

  beforeAll(async () => {
    pg = new Client({ connectionString: LOCAL_DB });
    await pg.connect();
    was = (await pg.query("select key, value::text from concierge.app_settings where key = any($1)", [[...SWITCHES, "concierge_open"]])).rows;
    today = (await pg.query("select ((now() at time zone 'utc')::date)::text as d")).rows[0].d;
  });
  afterAll(async () => {
    for (const { key, value } of was) await pg.query("update concierge.app_settings set value = $1::jsonb where key = $2", [value, key]);
    for (const id of users) await admin!.auth.admin.deleteUser(id);
    await pg.end();
  });
  beforeEach(async () => {
    for (const key of SWITCHES) await setSwitch(key, true);
    zinc = new FakeZinc((key) => key === APP_KEY);
    zinc.catalog.set(`amazon:${ASIN}`, { priceCents: 1148 });
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  const setSwitch = (key: string, on: boolean) => pg.query("update concierge.app_settings set value = $1::jsonb where key = $2", [on ? "1" : "0", key]);
  const lookups = () => zinc.requests.filter((r) => r.method === "GET").length;
  const db = () => createClient<Database>(s!.url, s!.serviceRoleKey, { auth: { persistSession: false } });
  const deps = (): ListBuyDeps => {
    const http = { base: "https://zinc.test", timeoutMs: 1000, fetch: zinc.fetch };
    return {
      db: db(),
      http,
      env: "test",
      webhookBaseUrl: "https://giftsaf.test",
      now: new Date(),
      settings: { feeCents: 100, marginPct: 10 },
      advanceRound: async () => "advanced",
      sleep: async () => {},
      clock: () => 0,
      connectKey: connectKey(APP_KEY),
      lookup: { http, key: APP_KEY },
      recordCost: async () => {},
    };
  };

  type Buyer = { card?: boolean; phone?: boolean; mode?: "connect" | "zinc_wallet" };
  async function newUser(o: Buyer | null = {}): Promise<string> {
    const { data, error } = await admin!.auth.admin.createUser({ email: `list-buy-shown-${randomUUID()}@example.test`, password: "local-only-password", email_confirm: true });
    if (error) throw error;
    users.push(data.user.id);
    if (o) {
      const card = o.card ?? true;
      await pg.query(
        `insert into concierge.accounts (user_id, paid_features, buyer_phone, funding_mode, stripe_customer_id, stripe_payment_method_id, over_budget_pct)
         values ($1, $2, $3, $4, $5, $6, 20)`,
        [data.user.id, (o.mode ?? "connect") === "zinc_wallet", o.phone === false ? null : "5555550100", o.mode ?? "connect", card ? `cus_${data.user.id}` : null, card ? `pm_${data.user.id}` : null],
      );
    }
    return data.user.id;
  }

  /** A list of two gifts, linked to the buyer's Jennifer, who has a birthday 30 days out. */
  async function linkedList(buyerId: string) {
    const owner = await newUser(null);
    const list = await pg.query("insert into lists.lists (owner_id, title) values ($1, 'Jennifer''s list') returning id", [owner]);
    const itemIds: string[] = [];
    for (const [i, name] of ["Cookie butter", "Cake tester"].entries()) {
      const item = await pg.query(
        "insert into lists.list_items (list_id, position, name, price_cents, product_url, asin) values ($1, $2, $3, 1148, $4, $5) returning id",
        [list.rows[0].id, i, name, `https://www.amazon.com/dp/${ASIN}`, ASIN],
      );
      itemIds.push(item.rows[0].id);
    }
    const person = await pg.query(
      `insert into public.people (user_id, name, relationship, recipient_first_name, recipient_last_name, address_line1, city, state, zip, country)
       values ($1, 'Jennifer', 'friend', 'Jennifer', 'Allen', '12 Oak St', 'Dayton', 'OH', '45402', 'US') returning id`,
      [buyerId],
    );
    const personId = person.rows[0].id as string;
    await pg.query(
      "insert into lists.person_links (person_id, buyer_id, list_id, share_token) select $1, $2, l.id, l.share_token from lists.lists l where l.id = $3",
      [personId, buyerId, list.rows[0].id],
    );
    const d = parseDate(addDays(today, 30));
    await pg.query("insert into concierge.occasions (user_id, person_id, kind, month, day) values ($1, $2, 'birthday', $3, $4)", [buyerId, personId, d.month, d.day]);
    return { personId, itemIds };
  }

  it("AC-1: a card buyer with a card, a phone and every switch on sees Buy, with no lookup", async () => {
    const buyer = await newUser();
    expect(await listBuyOpen({ db: db(), now: new Date() }, buyer)).toBe(true);
    expect(lookups()).toBe(0);
  });

  it.each<[string, Buyer | null]>([
    ["no saved card", { card: false }],
    ["a wallet buyer", { mode: "zinc_wallet" }],
    ["no account row and no card", null],
  ])("AC-2: %s sees no Buy", async (_, o) => {
    const buyer = await newUser(o);
    expect(await listBuyOpen({ db: db(), now: new Date() }, buyer)).toBe(false);
    expect(lookups()).toBe(0);
  });

  it.each(SWITCHES)("AC-2, AC-18: %s off hides Buy", async (key) => {
    const buyer = await newUser();
    await setSwitch(key, false);
    expect(await listBuyOpen({ db: db(), now: new Date() }, buyer)).toBe(false);
  });

  // Saving a card no longer asks for a phone (ALL-193): the Buy page asks, and Buy now needs it.
  it("a card holder with no phone sees Buy, gets the Buy page asking for it, and Buy now refuses no_phone with no lookup", async () => {
    const buyer = await newUser({ phone: false });
    expect(await listBuyOpen({ db: db(), now: new Date() }, buyer)).toBe(true);
    const { personId, itemIds } = await linkedList(buyer);
    const view = await checkListGift({ userId: buyer, personId, listItemId: itemIds[0] }, deps());
    if (!("checkId" in view)) throw new Error(`Buy refused: ${JSON.stringify(view)}`);
    expect(view.needsPhone).toBe(true);
    const before = lookups();
    const r = await buyFromList(
      { userId: buyer, personId, listItemId: itemIds[0], occasionId: view.occasionId, checkId: view.checkId, overBudgetConfirmed: true, shipTo: { kind: "recipient" }, giftMessage: null, shownMaxCents: view.neverMoreThanCents },
      deps(),
    );
    expect(r).toEqual({ ok: false, error: "no_phone" });
    expect(lookups()).toBe(before);
    expect((await pg.query("select used_at from concierge.list_buy_checks where id = $1", [view.checkId])).rows[0].used_at).toBeNull();
  });

  it("a card holder with a phone gets a Buy page that doesn't ask", async () => {
    const buyer = await newUser();
    const { personId, itemIds } = await linkedList(buyer);
    const view = await checkListGift({ userId: buyer, personId, listItemId: itemIds[0] }, deps());
    expect(view).toMatchObject({ needsPhone: false });
  });

  // As approve and replace answer it (notPaidError): asked to add a card while the concierge is open.
  it.each([
    [1, "no_card"],
    [0, "not_allowed"],
  ] as const)("a card buyer without paid features, concierge_open %i: %s, with no lookup", async (open, error) => {
    await setSwitch("concierge_open", open === 1);
    const buyer = await newUser({ card: false });
    const { personId, itemIds } = await linkedList(buyer);
    expect(await checkListGift({ userId: buyer, personId, listItemId: itemIds[0] }, deps())).toEqual({ ok: false, error });
    expect(lookups()).toBe(0);
  });

  it("AC-14a: only the gift on the buyer's order reads as ordered, and only for that buyer", async () => {
    const buyer = await newUser();
    const { personId, itemIds } = await linkedList(buyer);
    expect(await orderedListItems({ db: db(), now: new Date() }, buyer, itemIds)).toEqual([]);

    const view = await checkListGift({ userId: buyer, personId, listItemId: itemIds[0] }, deps());
    if (!("checkId" in view)) throw new Error(`Buy refused: ${JSON.stringify(view)}`);
    const bought = await buyFromList(
      { userId: buyer, personId, listItemId: itemIds[0], occasionId: view.occasionId, checkId: view.checkId, overBudgetConfirmed: true, shipTo: { kind: "recipient" }, giftMessage: null, shownMaxCents: view.neverMoreThanCents },
      deps(),
    );
    expect(bought).toMatchObject({ ok: true });

    expect(await orderedListItems({ db: db(), now: new Date() }, buyer, itemIds)).toEqual([itemIds[0]]);
    expect(await orderedListItems({ db: db(), now: new Date() }, await newUser(), itemIds)).toEqual([]);
    expect(await orderedListItems({ db: db(), now: new Date() }, buyer, [])).toEqual([]);
  });
});
