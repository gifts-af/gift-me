// Buying a gift straight from someone's list (T104): Buy (checkListGift) and Buy now (buyFromList)
// on the real local database (E5), with only Zinc and the email service faked. The money path is
// real: the counted checks, buy_list_gift's one transaction, placing, the caps, the claim.
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { addDays, chargeCents, goodsCapCents, parseDate, type Database, type FeeInputs } from "@gifts-af/core";
import { LOCAL_DB, localStack } from "../../../test/local-db";
import type { Channel } from "../notify/channels";
import { createSupabaseNotifyStore } from "../notify/store";
import { approveAndBuy } from "../purchase/approve";
import { buyFromList, checkListGift, type ListBuyDeps, type ListBuyView } from "../purchase/list-buy";
import { replaceFailedOrder, replacementMaxCents } from "../purchase/replace";
import type { EngineDeps } from "../rounds/engine";
import { tellOrdered } from "../rounds/money-path";
import { createSupabaseRoundStore } from "../rounds/store";
import { runTrackingNews } from "../tracking/news";
import { connectKey } from "../zinc/orders";
import { FakeZinc } from "./fake-zinc";

vi.mock("server-only", () => ({}));
const { giftsInProgress } = await import("../rounds/in-progress");
const { roundView } = await import("../rounds/approval");

const stack = await localStack({ api: true });
const BASE = "https://giftsaf.test";
const APP_KEY = `zn_test_app_${randomUUID()}`;
const SWITCHES = ["list_buy_enabled", "zinc_ordering_enabled", "connect_enabled"];
const ASIN = "B0BISCOFF1";
const OTHER_ASIN = "B0TESTER22";
const PASSWORD = "local-only-password";
/** Ids an event may carry (E6): never a name, an address or a link. */
const ID_FIELDS = ["event", "at", "user_id", "person_id", "round_id", "idea_id", "order_id", "list_item_id", "occasion_id", "check_id", "reason", "alert", "lookups", "cents", "name", "kind", "code", "status", "tax_source"];

describe.skipIf(!stack)("buying straight from a list (real local database, fake Zinc)", () => {
  const s = stack?.supabase;
  const admin = s ? createClient<Database>(s.url, s.serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
  let pg: Client;
  const users: string[] = [];
  let zinc: FakeZinc;
  let was: { key: string; value: string }[];
  let log: MockInstance<typeof console.log>;
  let fees: FeeInputs;
  let today: string;
  const costs: { userId: string | null; kind: string; cents: number }[] = [];
  const mail: { to: string; subject: string }[] = [];
  const advanceRound = vi.fn(async () => "advanced");

  beforeAll(async () => {
    pg = new Client({ connectionString: LOCAL_DB });
    await pg.connect();
    was = (await pg.query("select key, value::text from concierge.app_settings where key = any($1)", [SWITCHES])).rows;
    today = (await pg.query("select ((now() at time zone 'utc')::date)::text as d")).rows[0].d;
    const n = async (key: string) => Number((await pg.query("select concierge.setting_int($1) as v", [key])).rows[0].v);
    fees = {
      marginCents: (await n("fee_part_ai_cents")) + (await n("fee_part_running_cents")),
      zincFeeCents: await n("zinc_fee_cents"),
      cardFeeBps: await n("card_fee_bps"),
      cardFeeFixedCents: await n("card_fee_fixed_cents"),
    };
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
    zinc.catalog.set(`amazon:${OTHER_ASIN}`, { priceCents: 1599 });
    costs.length = 0;
    advanceRound.mockClear();
    log = vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => {
    // Every event is ids only (E6).
    for (const e of allEvents()) {
      if (!String(e.event).startsWith("list_buy.")) continue;
      for (const k of Object.keys(e)) expect(ID_FIELDS, `${String(e.event)} carries ${k}`).toContain(k);
    }
    log.mockRestore();
  });

  const setSwitch = (key: string, on: boolean) => pg.query("update concierge.app_settings set value = $1::jsonb where key = $2", [on ? "1" : "0", key]);
  const allEvents = () => log.mock.calls.map((c) => JSON.parse(String(c[0])) as Record<string, unknown>);
  const events = (name: string) => allEvents().filter((e) => e.event === name);
  const lookups = () => zinc.requests.filter((r) => r.method === "GET" && (r.path.startsWith("/products") || r.path === "/retailers/check")).length;

  const db = () => createClient<Database>(s!.url, s!.serviceRoleKey, { auth: { persistSession: false } });
  const deps = (over: Partial<ListBuyDeps> = {}): ListBuyDeps => {
    const http = { base: "https://zinc.test", timeoutMs: 1000, fetch: zinc.fetch };
    return {
      db: db(),
      http,
      env: "test",
      now: new Date(),
      settings: { marginPct: 10 },
      advanceRound,
      sleep: async () => {},
      clock: () => 0,
      connectKey: connectKey(APP_KEY),
      lookup: { http, key: APP_KEY },
      recordCost: async (c) => void costs.push(c),
      ...over,
    };
  };

  // ─── fixtures ─────────────────────────────────────────────────────────────

  type User = { id: string; email: string };
  async function newUser(o: { card?: boolean } = {}): Promise<User> {
    const email = `list-buy-${randomUUID()}@example.test`;
    const { data, error } = await admin!.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
    if (error) throw error;
    users.push(data.user.id);
    if (o.card ?? true) {
      await pg.query(
        `insert into concierge.accounts (user_id, paid_features, buyer_phone, funding_mode, stripe_customer_id, stripe_payment_method_id, over_budget_pct)
         values ($1, false, '5555550100', 'connect', $2, $3, 20)`,
        [data.user.id, `cus_${data.user.id}`, `pm_${data.user.id}`],
      );
    }
    return { id: data.user.id, email };
  }

  type Gift = { name: string; url: string; asin?: string | null; priceCents?: number };
  /** Jennifer's list, owned by her own account, with a gift on it. */
  async function jennifersList(gifts: Gift[] = [{ name: "Lotus Biscoff cookie butter", url: `https://www.amazon.com/dp/${ASIN}`, asin: ASIN }]) {
    const owner = await newUser({ card: false });
    const list = await pg.query("insert into lists.lists (owner_id, title) values ($1, 'Jennifer''s list') returning id, share_token", [owner.id]);
    const itemIds: string[] = [];
    for (const [i, g] of gifts.entries()) {
      const item = await pg.query(
        "insert into lists.list_items (list_id, position, name, price_cents, product_url, asin) values ($1, $2, $3, $4, $5, $6) returning id",
        [list.rows[0].id, i, g.name, g.priceCents ?? 1148, g.url, g.asin ?? null],
      );
      itemIds.push(item.rows[0].id);
    }
    return { owner, listId: list.rows[0].id as string, itemIds };
  }

  const dateIn = (n: number) => addDays(today, n);
  /** Jennifer, linked to her list, with a birthday 30 days out and an anniversary 45 days out. */
  async function jennifer(buyer: User, listId: string, o: { budget?: number } = {}) {
    const person = await pg.query(
      `insert into public.people (user_id, name, relationship, recipient_first_name, recipient_last_name, address_line1, city, state, zip, country)
       values ($1, 'Jennifer', 'friend', 'Jennifer', 'Allen', '12 Oak St', 'Dayton', 'OH', '45402', 'US') returning id`,
      [buyer.id],
    );
    const personId = person.rows[0].id as string;
    await pg.query(
      "insert into lists.person_links (person_id, buyer_id, list_id, share_token) select $1, $2, l.id, l.share_token from lists.lists l where l.id = $3",
      [personId, buyer.id, listId],
    );
    const occasion = async (kind: string, n: number) => {
      const d = parseDate(dateIn(n));
      return (
        await pg.query("insert into concierge.occasions (user_id, person_id, kind, month, day) values ($1, $2, $3, $4, $5) returning id", [
          buyer.id,
          personId,
          kind,
          d.month,
          d.day,
        ])
      ).rows[0].id as string;
    };
    const birthday = await occasion("birthday", 30);
    const anniversary = await occasion("anniversary", 45);
    if (o.budget !== undefined) {
      await pg.query("insert into concierge.budgets (user_id, person_id, occasion_kind, amount_cents) values ($1, $2, 'birthday', $3)", [buyer.id, personId, o.budget]);
    }
    return { personId, birthday, anniversary };
  }

  /**
   * The cake tester: this year's birthday round, bought from the round screen and placed with Zinc.
   * `spare` adds a second idea for the fix page to offer.
   */
  async function cakeTester(buyer: User, j: { personId: string; birthday: string }, o: { budget?: number; spare?: boolean } = {}) {
    const date = dateIn(30);
    const round = await pg.query(
      `insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline, budget_cents, status, next_action_at, heads_up_on)
       values ($1, $2, $3, $4, $5, $6, $7, 'awaiting_approval', now() + interval '1 day', current_date) returning id`,
      [buyer.id, j.personId, j.birthday, parseDate(date).year, date, dateIn(20), o.budget ?? 3000],
    );
    const roundId = round.rows[0].id as string;
    const ideaIds: string[] = [];
    for (const [i, title] of (o.spare ? ["Cake tester", "Whisk"] : ["Cake tester"]).entries()) {
      const idea = await pg.query(
        `insert into concierge.gift_ideas (user_id, round_id, person_id, title, product_url, price_cents, est_total_cents, goods_cents, handling_days_max, delivery_days_min, delivery_days_max, rank, source)
         values ($1, $2, $3, $4, 'https://shop.test/pending', 1800, 1800, 1800, 1, 2, 4, $5, 'generated') returning id`,
        [buyer.id, roundId, j.personId, title, i + 1],
      );
      await pg.query("update concierge.gift_ideas set product_url = 'https://shop.test/p/' || id where id = $1", [idea.rows[0].id]);
      ideaIds.push(idea.rows[0].id);
    }
    expect(await approveAndBuy({ userId: buyer.id, roundId, ideaIds: [ideaIds[0]], shownMaxCents: 1_000_000 }, deps())).toMatchObject({ ok: true });
    const orderId = (await pg.query("select id from concierge.orders where round_id = $1", [roundId])).rows[0].id as string;
    return { roundId, ideaIds, orderId };
  }
  /** Zinc says the order was placed (or failed), as the webhook settles it. */
  const settle = async (userId: string, orderId: string, status: "placed" | "failed", failure = "failed") => {
    await pg.query("select concierge.settle_order($1, $2, $3, $4, $5::jsonb)", [
      userId,
      orderId,
      status,
      failure,
      JSON.stringify(status === "placed" ? { provider_order_id: randomUUID(), total_cents: 1900 } : {}),
    ]);
  };

  const orders = async (roundId: string) =>
    (
      await pg.query(
        "select id, status, list_buy, max_price_cents, max_charge_cents, idea_id from concierge.orders where round_id = $1 order by created_at, id",
        [roundId],
      )
    ).rows;
  const roundsOf = async (personId: string) =>
    (await pg.query("select id, occasion_id, status::text as status from concierge.gift_rounds where person_id = $1", [personId])).rows;
  const claims = async (itemId: string) =>
    (await pg.query("select claimer_id, for_order from lists.gift_claims where item_id = $1", [itemId])).rows;
  const check = async (id: string) => (await pg.query("select * from concierge.list_buy_checks where id = $1", [id])).rows[0];

  async function viewFor(buyer: User, j: { personId: string }, itemId: string, over: Partial<ListBuyDeps> = {}): Promise<ListBuyView> {
    const v = await checkListGift({ userId: buyer.id, personId: j.personId, listItemId: itemId }, deps(over));
    if (!("checkId" in v)) throw new Error(`Buy refused: ${JSON.stringify(v)}`);
    return v;
  }
  const buyNow = (buyer: User, j: { personId: string }, itemId: string, v: ListBuyView, o: { occasionId?: string; confirmed?: boolean } = {}, over: Partial<ListBuyDeps> = {}) =>
    buyFromList(
      {
        userId: buyer.id,
        personId: j.personId,
        listItemId: itemId,
        occasionId: o.occasionId ?? v.occasionId,
        checkId: v.checkId,
        overBudgetConfirmed: o.confirmed ?? true,
        shipTo: { kind: "recipient" },
        giftMessage: null,
        // What the Buy page shows, as the sheet sends it.
        shownMaxCents: v.neverMoreThanCents,
      },
      deps(over),
    );

  // ─── Jennifer's case ──────────────────────────────────────────────────────

  it("Jennifer's case: the cookie butter joins the placed cake tester as its own list_buy order (AC-3, AC-7, AC-9, AC-14b, AC-21)", async () => {
    const buyer = await newUser();
    const { listId, itemIds } = await jennifersList();
    const j = await jennifer(buyer, listId);
    const cake = await cakeTester(buyer, j);
    await settle(buyer.id, cake.orderId, "placed");
    await pg.query("select concierge.reconcile_round($1)", [cake.roundId]);
    const engine = engineDeps();
    await tellOrdered(cake.roundId, engine);
    const cakeBefore = (await orders(cake.roundId))[0];
    zinc.requests = [];

    // Buy: one counted lookup, nothing written but the check.
    const v = await viewFor(buyer, j, itemIds[0]);
    expect(lookups()).toBe(1);
    expect(await orders(cake.roundId)).toHaveLength(1);
    expect(v.occasionId).toBe(j.birthday);
    expect(v.gift).toMatchObject({ source: { kind: "list", listItemId: itemIds[0] }, store: "Amazon", priced: "live" });
    const charge = chargeCents(v.quote.goodsCents, fees);
    expect(v.quote.totalCents).toBe(charge);
    // The price plus the 10% margin, plus the fee at that price.
    expect(v.neverMoreThanCents).toBe(chargeCents(Math.floor((v.quote.goodsCents * 110) / 100), fees));
    // The budget line for every offered occasion, so the picker needs no server call (AC-13).
    expect(v.occasions.map((o) => o.occasionId)).toEqual([j.birthday, j.anniversary]);
    const birthday = v.occasions[0];
    // The cake tester at what it holds: Zinc's total plus the fee (committedSpendCents).
    const held = (await pg.query("select total_cents + fee_cents as c from concierge.orders where id = $1", [cake.orderId])).rows[0].c;
    expect(birthday.budget).toEqual({ budgetCents: 3000, orderedCents: held });
    expect(birthday.overBudgetCents).toBe(Math.max(0, held + charge - 3000) || null);
    expect(birthday.firstGift).toBe(false);
    expect(birthday.roundId).toBe(cake.roundId);
    expect(v.occasions[1]).toMatchObject({ roundId: null, firstGift: true, blocked: null });
    expect((await check(v.checkId)).shown_max_cents).toBe(v.neverMoreThanCents);

    // Buy now: a second counted lookup, then one transaction and placing.
    const result = await buyNow(buyer, j, itemIds[0], v);
    expect(result).toMatchObject({ ok: true, roundId: cake.roundId, outcome: { status: "ordered", title: "Lotus Biscoff cookie butter" } });
    expect(lookups()).toBe(2);
    const [first, second] = await orders(cake.roundId);
    expect(first).toEqual(cakeBefore);
    expect(second).toMatchObject({ list_buy: true, status: "placing" });
    expect(second.max_charge_cents).toBeLessThanOrEqual(v.neverMoreThanCents);
    // One claim, by the buyer, for the order (AC-12's path).
    expect(await claims(itemIds[0])).toEqual([{ claimer_id: buyer.id, for_order: true }]);
    // Each lookup is a cost, recorded as the fix page records its own.
    expect(costs).toEqual([
      { userId: buyer.id, kind: "lookup_price_check", cents: expect.any(Number), estimated: true },
      { userId: buyer.id, kind: "lookup_price_check", cents: expect.any(Number), estimated: true },
    ]);
    expect(events("list_buy.checked")).toHaveLength(1);
    expect(events("list_buy.bought")).toEqual([expect.objectContaining({ user_id: buyer.id, round_id: cake.roundId, order_id: second.id, list_item_id: itemIds[0], idea_id: second.idea_id })]);

    // Zinc places it: its own "ordered" email, and the cake tester's isn't sent again (AC-14b).
    await settle(buyer.id, second.id, "placed");
    const sentBefore = await sends(cake.roundId);
    await tellOrdered(cake.roundId, engine);
    const sentNow = (await sends(cake.roundId)).filter((x) => !sentBefore.includes(x));
    expect(sentNow).toEqual([`ordered:${second.id}`]);
    expect(sentBefore).toContain(`ordered:${cake.orderId}`);
  });

  it("the outcome is the new gift's, ordered, even when the round's other gift failed (AC-14c)", async () => {
    const buyer = await newUser();
    const { listId, itemIds } = await jennifersList();
    const j = await jennifer(buyer, listId);
    const cake = await cakeTester(buyer, j);
    await settle(buyer.id, cake.orderId, "failed", "out_of_stock");
    await pg.query("select concierge.reconcile_round($1)", [cake.roundId]);

    const v = await viewFor(buyer, j, itemIds[0]);
    const result = await buyNow(buyer, j, itemIds[0], v);
    expect(result).toMatchObject({ ok: true, outcome: { status: "ordered" } });
    const second = (await orders(cake.roundId))[1];
    expect(second).toMatchObject({ list_buy: true, status: "placing" });

    // Gifts in progress: the round's one row, following the gift that needs the buyer.
    const rows = await asBuyer(buyer, j.personId);
    expect(rows).toHaveLength(1);
    expect(rows[0].roundId).toBe(cake.roundId);
    expect(rows[0].line).toMatchObject({ text: expect.stringMatching(/^Needs a fix · Choose by /), needsBuyer: true });
  });

  it("no round yet: one is made with the occasion's budget, the hand claim is taken over, and the tick won't make a second (AC-8, AC-12)", async () => {
    const buyer = await newUser();
    const { listId, itemIds } = await jennifersList();
    const j = await jennifer(buyer, listId, { budget: 5000 });
    await pg.query("insert into lists.gift_claims (item_id, claimer_id, claimer_name) values ($1, $2, 'Aaron')", [itemIds[0], buyer.id]);

    const v = await viewFor(buyer, j, itemIds[0]);
    expect(v.occasions[0]).toMatchObject({ roundId: null, firstGift: true, budget: { budgetCents: 5000, orderedCents: 0 }, overBudgetCents: null });
    expect(await roundsOf(j.personId)).toEqual([]);
    const result = await buyNow(buyer, j, itemIds[0], v, { confirmed: false });
    expect(result).toMatchObject({ ok: true });
    const rounds = await roundsOf(j.personId);
    expect(rounds).toEqual([{ id: expect.any(String), occasion_id: j.birthday, status: "ordered" }]);
    expect((await pg.query("select budget_cents from concierge.gift_rounds where id = $1", [rounds[0].id])).rows[0].budget_cents).toBe(5000);
    // Still the one claim, the buyer's own (claim_for_order keeps it).
    expect(await claims(itemIds[0])).toEqual([{ claimer_id: buyer.id, for_order: false }]);
    // The round's lease was given back.
    expect((await pg.query("select locked_until from concierge.gift_rounds where id = $1", [rounds[0].id])).rows[0].locked_until).toBeNull();
  });

  it("over the budget needs Buy anyway: refused with a fresh view, then bought (AC-13)", async () => {
    const buyer = await newUser();
    const { listId, itemIds } = await jennifersList();
    const j = await jennifer(buyer, listId, { budget: 1000 });
    const v = await viewFor(buyer, j, itemIds[0]);
    expect(v.occasions[0].overBudgetCents).toBe(v.quote.totalCents - 1000);
    const refused = await buyNow(buyer, j, itemIds[0], v, { confirmed: false });
    expect(refused).toMatchObject({ ok: false, error: "needs_confirmation", view: { checkId: expect.any(String) } });
    expect(await roundsOf(j.personId)).toEqual([]);
    if (refused.ok || !refused.view) throw new Error("no view");
    expect(refused.view.checkId).not.toBe(v.checkId);
    expect(await buyNow(buyer, j, itemIds[0], refused.view, { confirmed: true })).toMatchObject({ ok: true });
  });

  // ─── the price between Buy and Buy now ────────────────────────────────────

  it("a price rise inside Most you'll pay buys, capped at what was shown (AC-7)", async () => {
    const buyer = await newUser();
    const { listId, itemIds } = await jennifersList();
    const j = await jennifer(buyer, listId);
    const v = await viewFor(buyer, j, itemIds[0]);
    zinc.catalog.set(`amazon:${ASIN}`, { priceCents: 1220 });
    const result = await buyNow(buyer, j, itemIds[0], v);
    expect(result).toMatchObject({ ok: true });
    if (!result.ok) return;
    const [o] = await orders(result.roundId);
    expect(o.max_charge_cents).toBeLessThanOrEqual(v.neverMoreThanCents);
    expect(o.max_price_cents).toBe(goodsCapCents(v.neverMoreThanCents, fees));
  });

  it("a price rise above it writes nothing and offers the new figures on a fresh, uncounted check (AC-7)", async () => {
    const buyer = await newUser();
    const { listId, itemIds } = await jennifersList();
    const j = await jennifer(buyer, listId);
    const v = await viewFor(buyer, j, itemIds[0]);
    zinc.catalog.set(`amazon:${ASIN}`, { priceCents: 1600 });
    const refused = await buyNow(buyer, j, itemIds[0], v);
    expect(refused).toMatchObject({ ok: false, error: "price_changed" });
    expect(await roundsOf(j.personId)).toEqual([]);
    if (refused.ok || !refused.view) throw new Error("no view");
    expect(refused.view.checkId).not.toBe(v.checkId);
    expect(refused.view.neverMoreThanCents).toBeGreaterThan(v.neverMoreThanCents);
    expect(await check(refused.view.checkId)).toMatchObject({ lookups: 0, shown_max_cents: refused.view.neverMoreThanCents });
    expect(events("list_buy.refused")).toEqual([expect.objectContaining({ reason: "price_changed", user_id: buyer.id })]);
    // Buy at the new figures.
    expect(await buyNow(buyer, j, itemIds[0], refused.view)).toMatchObject({ ok: true });
  });

  it("the gift's link changed on the list: refused as changed, with a fresh view of the new product (wrong product)", async () => {
    const buyer = await newUser();
    const { listId, itemIds } = await jennifersList();
    const j = await jennifer(buyer, listId);
    const v = await viewFor(buyer, j, itemIds[0]);
    await pg.query("update lists.list_items set product_url = $2, asin = $3 where id = $1", [itemIds[0], `https://www.amazon.com/dp/${OTHER_ASIN}`, OTHER_ASIN]);
    const refused = await buyNow(buyer, j, itemIds[0], v);
    expect(refused).toMatchObject({ ok: false, error: "changed" });
    expect(await roundsOf(j.personId)).toEqual([]);
    if (refused.ok || !refused.view) throw new Error("no view");
    expect(refused.view.checkId).not.toBe(v.checkId);
    expect(refused.view.quote.priceCents).toBe(1599);
    expect(await check(refused.view.checkId)).toMatchObject({ retailer_product_id: OTHER_ASIN });
  });

  it("a check-only store's gift is priced from the list, and Buy now makes no second lookup (AC-15)", async () => {
    const buyer = await newUser();
    const url = "https://www.target.com/p/fuzzy-socks";
    const { listId, itemIds } = await jennifersList([{ name: "Fuzzy socks", url, priceCents: 1800 }]);
    zinc.products.set(url, { priceCents: 1800 });
    const j = await jennifer(buyer, listId);
    const v = await viewFor(buyer, j, itemIds[0]);
    expect(v.gift.priced).toBe("list");
    expect(v.quote.priceCents).toBe(1800);
    expect(lookups()).toBe(1);
    const result = await buyNow(buyer, j, itemIds[0], v);
    expect(result).toMatchObject({ ok: true });
    expect(lookups()).toBe(1);
    if (!result.ok) return;
    expect((await orders(result.roundId))[0].max_charge_cents).toBe(v.neverMoreThanCents);
  });

  it("a check-only store's gift whose link was edited between Buy and Buy now: changed, nothing written", async () => {
    const buyer = await newUser();
    const url = "https://www.target.com/p/fuzzy-socks";
    const { listId, itemIds } = await jennifersList([{ name: "Fuzzy socks", url, priceCents: 1800 }]);
    zinc.products.set(url, { priceCents: 1800 });
    const j = await jennifer(buyer, listId);
    const v = await viewFor(buyer, j, itemIds[0]);
    await pg.query("update lists.list_items set product_url = 'https://www.target.com/p/slippers' where id = $1", [itemIds[0]]);
    const refused = await buyNow(buyer, j, itemIds[0], v);
    expect(refused).toMatchObject({ ok: false, error: "changed", view: { gift: { productUrl: "https://www.target.com/p/slippers" } } });
    expect(await roundsOf(j.personId)).toEqual([]);
  });

  it("a check-only store's gift with no saved price is unsupported, with no lookup (AC-15)", async () => {
    const buyer = await newUser();
    const { listId, itemIds } = await jennifersList([{ name: "Fuzzy socks", url: "https://www.target.com/p/fuzzy-socks", priceCents: 0 }]);
    const j = await jennifer(buyer, listId);
    expect(await checkListGift({ userId: buyer.id, personId: j.personId, listItemId: itemIds[0] }, deps())).toEqual({ ok: false, error: "unsupported" });
    expect(lookups()).toBe(0);
  });

  it("a second paid call within one check (details refused, then the store check) is counted against the limit", async () => {
    const buyer = await newUser();
    const url = "https://www.etsy.com/listing/6525410/socks";
    const { listId, itemIds } = await jennifersList([{ name: "Wool socks", url, priceCents: 1800 }]);
    zinc.products.set(url, { priceCents: 1800 });
    const j = await jennifer(buyer, listId);
    const v = await viewFor(buyer, j, itemIds[0]);
    expect(lookups()).toBe(2);
    expect(v.gift.priced).toBe("list");
    expect((await check(v.checkId)).lookups).toBe(2);
    const lookupCents = Number((await pg.query("select concierge.setting_int('zinc_lookup_cents') as v")).rows[0].v);
    expect(costs).toEqual([expect.objectContaining({ cents: 2 * lookupCents })]);

    // One lookup short of the limit: the check takes it, and the second call is refused before it's made.
    const limit = Number((await pg.query("select concierge.setting_int('list_buy_checks_per_day') as v")).rows[0].v);
    await pg.query("delete from concierge.list_buy_checks where user_id = $1", [buyer.id]);
    await pg.query("insert into concierge.list_buy_checks (user_id, list_item_id) select $1, $2 from generate_series(1, $3)", [buyer.id, itemIds[0], limit - 1]);
    zinc.requests = [];
    expect(await checkListGift({ userId: buyer.id, personId: j.personId, listItemId: itemIds[0] }, deps())).toEqual({ ok: false, error: "limit_user" });
    expect(lookups()).toBe(1);
  });

  it("priced live at Buy and from the list at Buy now, same link: the same gift, bought", async () => {
    const buyer = await newUser();
    const url = "https://www.etsy.com/listing/6525410/socks";
    const { listId, itemIds } = await jennifersList([{ name: "Wool socks", url, priceCents: 1800 }]);
    zinc.catalog.set("etsy:6525410", { priceCents: 1800 });
    zinc.products.set(url, { priceCents: 1800 });
    const j = await jennifer(buyer, listId);
    const v = await viewFor(buyer, j, itemIds[0]);
    expect(v.gift.priced).toBe("live");
    // Zinc no longer prices the listing; the store check still passes.
    zinc.catalog.delete("etsy:6525410");
    expect(await buyNow(buyer, j, itemIds[0], v)).toMatchObject({ ok: true });
  });

  it("a store Zinc can't buy from: unsupported, nothing saved but the counted check", async () => {
    const buyer = await newUser();
    const { listId, itemIds } = await jennifersList([{ name: "Mystery", url: "https://example.org/thing", priceCents: 1800 }]);
    const j = await jennifer(buyer, listId);
    expect(await checkListGift({ userId: buyer.id, personId: j.personId, listItemId: itemIds[0] }, deps())).toEqual({ ok: false, error: "unsupported" });
  });

  it("a gift the store no longer sells (marked on the list): refused with no lookup, and so is Buy now after it was marked (T128)", async () => {
    const buyer = await newUser();
    const { listId, itemIds } = await jennifersList();
    const j = await jennifer(buyer, listId);
    const v = await viewFor(buyer, j, itemIds[0]);
    await pg.query("update lists.list_items set unavailable_at = now() where id = $1", [itemIds[0]]);
    zinc.requests = [];
    expect(await checkListGift({ userId: buyer.id, personId: j.personId, listItemId: itemIds[0] }, deps())).toEqual({ ok: false, error: "no_longer_sold" });
    expect(zinc.requests).toEqual([]);
    expect(await buyNow(buyer, j, itemIds[0], v)).toMatchObject({ ok: false, error: "no_longer_sold" });
    expect(await roundsOf(j.personId)).toEqual([]);
  });

  it("an Amazon gift Zinc finds with nothing new in stock: out_of_stock from Amazon, not unsupported", async () => {
    const buyer = await newUser();
    zinc.catalog.set(`amazon:${ASIN}`, { priceCents: 1148, offers: [] });
    const { listId, itemIds } = await jennifersList();
    const j = await jennifer(buyer, listId);
    expect(await checkListGift({ userId: buyer.id, personId: j.personId, listItemId: itemIds[0] }, deps())).toEqual({ ok: false, error: "out_of_stock", store: "Amazon" });
    expect(allEvents()).toEqual(expect.arrayContaining([expect.objectContaining({ event: "list_buy.lookup", reason: "no_offer" })]));
  });

  // ─── checks and limits ────────────────────────────────────────────────────

  it("a replayed check id is refused before any lookup (AC-7)", async () => {
    const buyer = await newUser();
    const { listId, itemIds } = await jennifersList([
      { name: "Cookie butter", url: `https://www.amazon.com/dp/${ASIN}`, asin: ASIN },
      { name: "Tester", url: `https://www.amazon.com/dp/${OTHER_ASIN}`, asin: OTHER_ASIN },
    ]);
    const j = await jennifer(buyer, listId);
    const v = await viewFor(buyer, j, itemIds[0]);
    expect(await buyNow(buyer, j, itemIds[0], v)).toMatchObject({ ok: true });
    await settle(buyer.id, (await pg.query("select id from concierge.orders where user_id = $1", [buyer.id])).rows[0].id, "placed");
    zinc.requests = [];
    // A double tap says it's bought; the same id on another gift is refused: no Zinc call either time.
    expect(await buyNow(buyer, j, itemIds[0], v)).toMatchObject({ ok: false, error: "already_bought" });
    expect(await buyNow(buyer, j, itemIds[1], v)).toMatchObject({ ok: false, error: "check" });
    expect(lookups()).toBe(0);
    // A check used by a Buy now that was then refused (someone holds the round's lease) can't be used again.
    const w = await viewFor(buyer, j, itemIds[1]);
    const roundId = (await roundsOf(j.personId))[0].id;
    await pg.query("update concierge.gift_rounds set locked_until = now() + interval '10 minutes' where id = $1", [roundId]);
    expect(await buyNow(buyer, j, itemIds[1], w)).toMatchObject({ ok: false, error: "busy" });
    await pg.query("update concierge.gift_rounds set locked_until = null where id = $1", [roundId]);
    zinc.requests = [];
    // Nothing holds the round now, so the spent check says so.
    expect(await buyNow(buyer, j, itemIds[1], w)).toMatchObject({ ok: false, error: "check" });
    expect(lookups()).toBe(0);
  });

  it("the 21st price check of the day is refused with no Zinc call (AC-16)", async () => {
    const buyer = await newUser();
    const { listId, itemIds } = await jennifersList();
    const j = await jennifer(buyer, listId);
    const limit = Number((await pg.query("select concierge.setting_int('list_buy_checks_per_day') as v")).rows[0].v);
    await pg.query("insert into concierge.list_buy_checks (user_id, list_item_id) select $1, $2 from generate_series(1, $3)", [buyer.id, itemIds[0], limit]);
    expect(await checkListGift({ userId: buyer.id, personId: j.personId, listItemId: itemIds[0] }, deps())).toEqual({ ok: false, error: "limit_user" });
    expect(lookups()).toBe(0);
    expect(events("list_buy.check_refused")).toEqual([expect.objectContaining({ reason: "limit_user", user_id: buyer.id })]);
  });

  it("list_buy_enabled 0 refuses Buy and Buy now with nothing written or looked up (AC-18)", async () => {
    const buyer = await newUser();
    const { listId, itemIds } = await jennifersList();
    const j = await jennifer(buyer, listId);
    const v = await viewFor(buyer, j, itemIds[0]);
    await setSwitch("list_buy_enabled", false);
    zinc.requests = [];
    expect(await checkListGift({ userId: buyer.id, personId: j.personId, listItemId: itemIds[0] }, deps())).toEqual({ ok: false, error: "off" });
    expect(await buyNow(buyer, j, itemIds[0], v)).toEqual({ ok: false, error: "off" });
    expect(lookups()).toBe(0);
    expect(await roundsOf(j.personId)).toEqual([]);
    expect((await check(v.checkId)).used_at).toBeNull();
  });

  it.each(["zinc_ordering_enabled", "connect_enabled"])("%s 0 refuses Buy as off, with no lookup", async (key) => {
    const buyer = await newUser();
    const { listId, itemIds } = await jennifersList();
    const j = await jennifer(buyer, listId);
    await setSwitch(key, false);
    expect(await checkListGift({ userId: buyer.id, personId: j.personId, listItemId: itemIds[0] }, deps())).toEqual({ ok: false, error: "off" });
    expect(lookups()).toBe(0);
  });

  it("a buyer without a saved card gets not_allowed, with no lookup (AC-2)", async () => {
    const buyer = await newUser({ card: false });
    await pg.query("insert into concierge.accounts (user_id, paid_features, funding_mode) values ($1, false, 'connect')", [buyer.id]);
    const { listId, itemIds } = await jennifersList();
    const j = await jennifer(buyer, listId);
    expect(await checkListGift({ userId: buyer.id, personId: j.personId, listItemId: itemIds[0] }, deps())).toEqual({ ok: false, error: "not_allowed" });
    expect(lookups()).toBe(0);
  });

  it("someone else's person is refused, with no lookup", async () => {
    const buyer = await newUser();
    const other = await newUser();
    const { listId, itemIds } = await jennifersList();
    const j = await jennifer(other, listId);
    expect(await checkListGift({ userId: buyer.id, personId: j.personId, listItemId: itemIds[0] }, deps())).toEqual({ ok: false, error: "not_yours" });
    expect(lookups()).toBe(0);
  });

  it("a person with no occasions: no lookup, and says so (AC-5)", async () => {
    const buyer = await newUser();
    const { listId, itemIds } = await jennifersList();
    const j = await jennifer(buyer, listId);
    await pg.query("delete from concierge.occasions where person_id = $1", [j.personId]);
    expect(await checkListGift({ userId: buyer.id, personId: j.personId, listItemId: itemIds[0] }, deps())).toEqual({ ok: false, error: "no_occasion", noOccasion: "none" });
    expect(lookups()).toBe(0);
  });

  // ─── races and the list changing ──────────────────────────────────────────

  it("two Buy nows at once for the same gift on two occasions: one order (AC-10)", async () => {
    const buyer = await newUser();
    const { listId, itemIds } = await jennifersList();
    const j = await jennifer(buyer, listId);
    const a = await viewFor(buyer, j, itemIds[0]);
    const b = await viewFor(buyer, j, itemIds[0]);
    const results = await Promise.all([
      buyNow(buyer, j, itemIds[0], a, { occasionId: j.birthday }),
      buyNow(buyer, j, itemIds[0], b, { occasionId: j.anniversary }),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const refused = results.find((r) => !r.ok);
    expect(refused).toMatchObject({ ok: false, error: expect.stringMatching(/^(already_bought|busy)$/) });
    const all = (await pg.query("select o.id from concierge.orders o where o.user_id = $1", [buyer.id])).rows;
    expect(all).toHaveLength(1);
    // The refused one left no round behind.
    expect(await roundsOf(j.personId)).toHaveLength(1);
  });

  /** A client whose buy_list_gift call runs `first` just before it: something changes mid-buy. */
  const racing = (first: () => Promise<unknown>) => racingRpc("buy_list_gift", first);
  /** A client whose concierge `fn` call runs `first` just before it (and throws if `first` does). */
  function racingRpc(fn: string, first: () => Promise<unknown>) {
    const real = db();
    return new Proxy(real, {
      get(target, prop, receiver) {
        if (prop !== "schema") return Reflect.get(target, prop, receiver);
        return (name: string) => {
          const schema = target.schema(name as "concierge");
          return new Proxy(schema, {
            get(s, p, r) {
              if (p !== "rpc") return Reflect.get(s, p, r);
              return async (called: string, args: Record<string, unknown>) => {
                if (called === fn) await first();
                return (s.rpc as (f: string, a: unknown) => PromiseLike<unknown>).call(s, called, args);
              };
            },
          });
        };
      },
    }) as ReturnType<typeof db>;
  }

  it.each([
    ["the list stops being shared", "not_shared", (listId: string) => pg.query("update lists.lists set share_token = gen_random_uuid() where id = $1", [listId])],
    [
      "someone else claims it",
      "claimed",
      async (listId: string) =>
        pg.query(
          "insert into lists.gift_claims (item_id, claimer_id, claimer_name) select i.id, l.owner_id, 'Sam' from lists.list_items i join lists.lists l on l.id = i.list_id where l.id = $1",
          [listId],
        ),
    ],
  ] as const)("%s inside Buy now: the transaction's new round is rolled back (AC-11)", async (_label, error, change) => {
    const buyer = await newUser();
    const { listId, itemIds } = await jennifersList();
    const j = await jennifer(buyer, listId);
    const v = await viewFor(buyer, j, itemIds[0]);
    expect(await buyNow(buyer, j, itemIds[0], v, {}, { db: racing(() => change(listId)) })).toMatchObject({ ok: false, error });
    expect(await roundsOf(j.personId)).toEqual([]);
    expect((await pg.query("select count(*)::int as n from concierge.gift_ideas where person_id = $1", [j.personId])).rows[0].n).toBe(0);
  });

  it("the list stops being shared between Buy and Buy now: nothing written (AC-11)", async () => {
    const buyer = await newUser();
    const { listId, itemIds } = await jennifersList();
    const j = await jennifer(buyer, listId);
    const v = await viewFor(buyer, j, itemIds[0]);
    await pg.query("update lists.lists set share_token = gen_random_uuid() where id = $1", [listId]);
    expect(await buyNow(buyer, j, itemIds[0], v)).toMatchObject({ ok: false, error: "not_shared" });
    expect(await roundsOf(j.personId)).toEqual([]);
    expect(await claims(itemIds[0])).toEqual([]);
  });

  it("someone else claims it between Buy and Buy now: nothing written (AC-11)", async () => {
    const buyer = await newUser();
    const { owner, listId, itemIds } = await jennifersList();
    const j = await jennifer(buyer, listId);
    const v = await viewFor(buyer, j, itemIds[0]);
    await pg.query("insert into lists.gift_claims (item_id, claimer_id, claimer_name) values ($1, $2, 'Sam')", [itemIds[0], owner.id]);
    expect(await buyNow(buyer, j, itemIds[0], v)).toMatchObject({ ok: false, error: "claimed" });
    expect(await roundsOf(j.personId)).toEqual([]);
  });

  it("the other gift paused by our switch: busy, try again, not the buyer's to fix (AC-6)", async () => {
    const buyer = await newUser();
    const { listId, itemIds } = await jennifersList();
    const j = await jennifer(buyer, listId);
    await setSwitch("zinc_ordering_enabled", false);
    const cake = await cakeTester(buyer, j);
    await setSwitch("zinc_ordering_enabled", true);
    expect((await pg.query("select status, hold_reason from concierge.orders where id = $1", [cake.orderId])).rows[0]).toEqual({ status: "held", hold_reason: "paused" });
    const v = await viewFor(buyer, j, itemIds[0]);
    expect(v.occasions[0]).toMatchObject({ occasionId: j.birthday, blocked: "busy", roundId: cake.roundId });
    expect(await buyNow(buyer, j, itemIds[0], v)).toEqual({ ok: false, error: "busy" });
    expect(await orders(cake.roundId)).toHaveLength(1);
  });

  it("the other gift held for an address only the buyer can give: needs_you with the round (AC-6)", async () => {
    const buyer = await newUser();
    const { listId, itemIds } = await jennifersList();
    const j = await jennifer(buyer, listId);
    await setSwitch("zinc_ordering_enabled", false);
    const cake = await cakeTester(buyer, j);
    await setSwitch("zinc_ordering_enabled", true);
    await pg.query("update concierge.orders set hold_reason = 'address' where id = $1", [cake.orderId]);
    const v = await viewFor(buyer, j, itemIds[0]);
    expect(v.occasions[0]).toMatchObject({ occasionId: j.birthday, blocked: "needs_you", roundId: cake.roundId });
    expect(await buyNow(buyer, j, itemIds[0], v)).toEqual({ ok: false, error: "needs_you", roundId: cake.roundId });
    expect(await orders(cake.roundId)).toHaveLength(1);
  });

  it("the same check tapped twice while the first is still buying: busy, and one order (AC-10)", async () => {
    const buyer = await newUser();
    const { listId, itemIds } = await jennifersList();
    const j = await jennifer(buyer, listId);
    const v = await viewFor(buyer, j, itemIds[0]);
    // The first tap has used the check and holds the round's lease while it buys.
    const cake = await cakeTester(buyer, j);
    await settle(buyer.id, cake.orderId, "placed");
    await pg.query("select concierge.use_list_buy_check($1, $2, $3)", [buyer.id, itemIds[0], v.checkId]);
    await pg.query("update concierge.gift_rounds set locked_until = now() + interval '10 minutes' where id = $1", [cake.roundId]);
    zinc.requests = [];
    expect(await buyNow(buyer, j, itemIds[0], v)).toEqual({ ok: false, error: "busy" });
    expect(lookups()).toBe(0);
    expect(await orders(cake.roundId)).toHaveLength(1);
  });

  it("a Buy now refused after its check was used (the phone went): the same check again is spent, not busy", async () => {
    const buyer = await newUser();
    const { listId, itemIds } = await jennifersList();
    const j = await jennifer(buyer, listId);
    const v = await viewFor(buyer, j, itemIds[0]);
    const phoneGone = racingRpc("buy_list_gift", () => pg.query("update concierge.accounts set buyer_phone = null where user_id = $1", [buyer.id]));
    expect(await buyNow(buyer, j, itemIds[0], v, {}, { db: phoneGone })).toEqual({ ok: false, error: "no_card" });
    await pg.query("update concierge.accounts set buyer_phone = '5555550100' where user_id = $1", [buyer.id]);
    zinc.requests = [];
    expect(await buyNow(buyer, j, itemIds[0], v)).toEqual({ ok: false, error: "check" });
    expect(lookups()).toBe(0);
  });

  it("two tabs for the same occasion at once: one order (AC-10)", async () => {
    const buyer = await newUser();
    const { listId, itemIds } = await jennifersList();
    const j = await jennifer(buyer, listId);
    const a = await viewFor(buyer, j, itemIds[0]);
    const b = await viewFor(buyer, j, itemIds[0]);
    const results = await Promise.all([buyNow(buyer, j, itemIds[0], a), buyNow(buyer, j, itemIds[0], b)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toMatchObject({ ok: false, error: expect.stringMatching(/^(already_bought|busy)$/) });
    expect((await pg.query("select id from concierge.orders where user_id = $1", [buyer.id])).rows).toHaveLength(1);
    expect(await roundsOf(j.personId)).toHaveLength(1);
  });

  it("a fee changed during Buy now: nothing written, new figures at today's fee (fees_changed)", async () => {
    const buyer = await newUser();
    const { listId, itemIds } = await jennifersList();
    const j = await jennifer(buyer, listId);
    const v = await viewFor(buyer, j, itemIds[0]);
    const was = (await pg.query("select value::text from concierge.app_settings where key = 'zinc_fee_cents'")).rows[0].value;
    try {
      // The fee goes up after the app read it, just before the transaction checks it.
      const bump = racingRpc("buy_list_gift", () =>
        pg.query("update concierge.app_settings set value = to_jsonb(concierge.setting_int('zinc_fee_cents') + 50) where key = 'zinc_fee_cents'"),
      );
      const refused = await buyNow(buyer, j, itemIds[0], v, {}, { db: bump });
      expect(refused).toMatchObject({ ok: false, error: "price_changed" });
      if (refused.ok || !refused.view) throw new Error("no view");
      expect(refused.view.quote.feeCents).toBeGreaterThan(v.quote.feeCents);
      expect(await roundsOf(j.personId)).toEqual([]);
    } finally {
      await pg.query("update concierge.app_settings set value = $1::jsonb where key = 'zinc_fee_cents'", [was]);
    }
  });

  // ─── after the commit: nothing surfaces as a failed purchase ──────────────

  it("placing throws after the buy committed: ok, the order held, the lease given back, the owner alerted", async () => {
    const buyer = await newUser();
    const { listId, itemIds } = await jennifersList();
    const j = await jennifer(buyer, listId);
    const v = await viewFor(buyer, j, itemIds[0]);
    const broken = racingRpc("begin_placing", async () => {
      throw new Error("connection reset");
    });
    const result = await buyNow(buyer, j, itemIds[0], v, {}, { db: broken });
    expect(result).toMatchObject({ ok: true, outcome: { status: "held" } });
    if (!result.ok) return;
    expect((await orders(result.roundId))[0]).toMatchObject({ status: "held", list_buy: true });
    expect((await pg.query("select locked_until from concierge.gift_rounds where id = $1", [result.roundId])).rows[0].locked_until).toBeNull();
    expect(events("list_buy.place_failed")).toEqual([expect.objectContaining({ round_id: result.roundId, alert: true })]);
    expect(events("list_buy.bought")).toHaveLength(1);
  });

  it("saving the address to the person fails after the buy: the gift is still placed", async () => {
    const buyer = await newUser();
    const { listId, itemIds } = await jennifersList();
    const j = await jennifer(buyer, listId);
    const v = await viewFor(buyer, j, itemIds[0]);
    const real = db();
    const failingSave = new Proxy(real, {
      get(target, prop, receiver) {
        if (prop !== "from") return Reflect.get(target, prop, receiver);
        return (table: string) => {
          const q = target.from(table as "people");
          if (table !== "people") return q;
          return new Proxy(q, {
            get(t, p, r) {
              if (p !== "update") return Reflect.get(t, p, r);
              return () => {
                throw new Error("save failed");
              };
            },
          });
        };
      },
    }) as ReturnType<typeof db>;
    const result = await buyFromList(
      {
        userId: buyer.id,
        personId: j.personId,
        listItemId: itemIds[0],
        occasionId: v.occasionId,
        checkId: v.checkId,
        overBudgetConfirmed: true,
        shipTo: { kind: "other", address: { firstName: "Jen", lastName: "Allen", line1: "9 Elm St", line2: "", city: "Dayton", state: "OH", zip: "45402" }, saveToPerson: true },
        giftMessage: null,
        shownMaxCents: v.neverMoreThanCents,
      },
      deps({ db: failingSave }),
    );
    expect(result).toMatchObject({ ok: true, outcome: { status: "ordered" } });
    expect(zinc.posts).toHaveLength(1);
    expect(events("list_buy.place_failed")).toEqual([]);
  });

  it("telling the buyer fails after placing: ok, logged as tell_failed without an alert", async () => {
    const buyer = await newUser();
    const { listId, itemIds } = await jennifersList();
    const j = await jennifer(buyer, listId);
    const v = await viewFor(buyer, j, itemIds[0]);
    // The store refuses the order, so the round needs the buyer and telling reads its failures.
    zinc.plan.set(`https://www.amazon.com/dp/${ASIN}`, [{ status: 400, code: "product_unavailable" }]);
    const broken = racingRpc("untold_failures", async () => {
      throw new Error("read failed");
    });
    const result = await buyNow(buyer, j, itemIds[0], v, {}, { db: broken });
    expect(result).toMatchObject({ ok: true });
    expect(events("list_buy.place_failed")).toEqual([]);
    expect(events("list_buy.tell_failed")).toEqual([expect.not.objectContaining({ alert: true })]);
  });

  // ─── the cake tester's own cap and re-buy ignore the list buy (AC-21) ─────

  it("the fix page's Most you'll pay and replaceFailedOrder don't count the list-bought gift (AC-21)", async () => {
    const buyer = await newUser();
    const { listId, itemIds } = await jennifersList();
    const j = await jennifer(buyer, listId);
    const cake = await cakeTester(buyer, j, { spare: true });
    await settle(buyer.id, cake.orderId, "failed", "out_of_stock");
    await pg.query("select concierge.reconcile_round($1)", [cake.roundId]);
    const whiskTotal = chargeCents(1800, fees);
    const v = await viewFor(buyer, j, itemIds[0]);
    // A budget the whisk fits alone, but not beside the list buy: counting it would lower the whisk's cap.
    await pg.query("update concierge.gift_rounds set budget_cents = $2 where id = $1", [cake.roundId, whiskTotal + v.quote.totalCents - 1]);
    const input = { userId: buyer.id, roundId: cake.roundId, failedOrderId: cake.orderId, totalCents: whiskTotal };
    const own = chargeCents(Math.floor((1800 * 110) / 100), fees);
    const before = await replacementMaxCents(deps(), input);
    expect(before).toBe(own);

    expect(await buyNow(buyer, j, itemIds[0], v)).toMatchObject({ ok: true });
    expect(await replacementMaxCents(deps(), input)).toBe(own);
    const replaced = await replaceFailedOrder(
      { userId: buyer.id, roundId: cake.roundId, failedOrderId: cake.orderId, ideaId: cake.ideaIds[1], shownMaxCents: before! },
      { ...deps(), lookup: null },
    );
    expect(replaced).toMatchObject({ ok: true });
    const whisk = (await orders(cake.roundId)).find((o) => o.idea_id === cake.ideaIds[1]);
    expect(whisk).toMatchObject({ list_buy: false });
    expect(whisk!.max_charge_cents).toBe(own);
  });

  it("a failed list-bought gift is re-bought on its own cap, not the round's budget, and stays list_buy (AC-21, AC-23)", async () => {
    const buyer = await newUser();
    const { listId, itemIds } = await jennifersList();
    // A $5 budget: a round gift couldn't be re-bought at all without Buy anyway.
    const j = await jennifer(buyer, listId, { budget: 500 });
    const v = await viewFor(buyer, j, itemIds[0]);
    const result = await buyNow(buyer, j, itemIds[0], v);
    if (!result.ok) throw new Error(result.error);
    const [o] = await orders(result.roundId);
    await settle(buyer.id, o.id, "failed", "card_declined");
    await pg.query("select concierge.reconcile_round($1)", [result.roundId]);
    // The declined card was cleared; the buyer saves a new one.
    await pg.query("update concierge.accounts set stripe_payment_method_id = $2 where user_id = $1", [buyer.id, `pm_new_${buyer.id}`]);
    const total = v.quote.totalCents;
    const max = await replacementMaxCents(deps(), { userId: buyer.id, roundId: result.roundId, failedOrderId: o.id, totalCents: total });
    expect(max).toBe(chargeCents(Math.floor((v.quote.goodsCents * 110) / 100), fees));
    const replaced = await replaceFailedOrder(
      { userId: buyer.id, roundId: result.roundId, failedOrderId: o.id, ideaId: o.idea_id, shownTotalCents: total, shownMaxCents: max! },
      { ...deps(), lookup: null },
    );
    expect(replaced).toMatchObject({ ok: true });
    const again = (await orders(result.roundId)).filter((x) => x.id !== o.id);
    expect(again).toEqual([expect.objectContaining({ list_buy: true, max_charge_cents: max })]);
  });

  // ─── after the buy: late news per gift (AC-14d) ───────────────────────────

  it("late news is per gift: late:<id> for the list-bought gift only (AC-14d)", async () => {
    const buyer = await newUser();
    const { listId, itemIds } = await jennifersList();
    const j = await jennifer(buyer, listId);
    const cake = await cakeTester(buyer, j);
    await settle(buyer.id, cake.orderId, "placed");
    const v = await viewFor(buyer, j, itemIds[0]);
    const result = await buyNow(buyer, j, itemIds[0], v);
    if (!result.ok) throw new Error(result.error);
    const listOrder = (await orders(cake.roundId))[1].id as string;
    await settle(buyer.id, listOrder, "placed");
    // The cookie butter is now expected after the birthday; the cake tester is on time.
    await pg.query("select concierge.record_tracking($1, $2, true, '[]'::jsonb, current_date + 40, now())", [buyer.id, listOrder]);
    await pg.query("select concierge.record_tracking($1, $2, true, '[]'::jsonb, current_date + 10, now())", [buyer.id, cake.orderId]);
    const engine = engineDeps();
    await runTrackingNews({
      store: engine.store,
      notify: engine.notify,
      today,
      setting: async (key) => Number((await pg.query("select concierge.setting_int($1) as v", [key])).rows[0].v),
    });
    const news = () =>
      runTrackingNews({
        store: engine.store,
        notify: engine.notify,
        today,
        setting: async (key) => Number((await pg.query("select concierge.setting_int($1) as v", [key])).rows[0].v),
      });
    const sent = await sends(cake.roundId);
    expect(sent).toContain(`late:${listOrder}`);
    expect(sent).not.toContain(`late:${cake.orderId}`);

    // Back on time: told for that gift only.
    await pg.query("select concierge.record_tracking($1, $2, true, '[]'::jsonb, current_date + 12, now() + interval '1 minute')", [buyer.id, listOrder]);
    await news();
    expect(await sends(cake.roundId)).toContain(`ontime:${listOrder}`);
    expect(await sends(cake.roundId)).not.toContain(`ontime:${cake.orderId}`);

    // Delivered only when every gift has arrived.
    const status = async () => (await pg.query("select status::text as s from concierge.gift_rounds where id = $1", [cake.roundId])).rows[0].s;
    await pg.query("select concierge.mark_delivered($1, $2, 'zinc')", [buyer.id, listOrder]);
    expect(await status()).not.toBe("delivered");
    await pg.query("select concierge.mark_delivered($1, $2, 'zinc')", [buyer.id, cake.orderId]);
    expect(await status()).toBe("delivered");
  });

  it("the round page lists both gifts (AC-14c)", async () => {
    const buyer = await newUser();
    const { listId, itemIds } = await jennifersList();
    const j = await jennifer(buyer, listId);
    const cake = await cakeTester(buyer, j);
    await settle(buyer.id, cake.orderId, "placed");
    const v = await viewFor(buyer, j, itemIds[0]);
    expect(await buyNow(buyer, j, itemIds[0], v)).toMatchObject({ ok: true });
    const view = await roundView(cake.roundId, await signedIn(buyer), new Date());
    expect(view?.liveOrders.map((o) => [o.title, o.listBuy])).toEqual([
      ["Cake tester", false],
      ["Lotus Biscoff cookie butter", true],
    ]);
  });

  // ─── tax ──────────────────────────────────────────────────────────────────

  // The Buy sheet prices at where the gift ships: Buy at the person's address, Buy now at the
  // destination it ships to, so a gift shipped somewhere dearer is never capped below its price.
  it("AC-12: the Buy sheet's check and Buy now's re-check tax at the person's state, not the flat rate", async () => {
    const buyer = await newUser();
    const { listId, itemIds } = await jennifersList();
    const j = await jennifer(buyer, listId);
    await pg.query("update public.people set city = 'Nashville', state = 'TN', zip = '37203' where id = $1", [j.personId]);
    const flatBps = Number((await pg.query("select concierge.setting_int('idea_tax_estimate_pct') as v")).rows[0].v) * 100;
    const stateBps = (await pg.query("select rate_bps from concierge.tax_rate_bps($1, 'TN', '37203', null)", [buyer.id])).rows[0].rate_bps;
    // Tennessee's 961 plus the estimate buffer.
    expect(stateBps).toBe(1061);
    const state = Math.floor((1148 * stateBps + 5000) / 10000);
    // Otherwise this would prove nothing.
    expect(Math.floor((1148 * flatBps + 5000) / 10000)).not.toBe(state);

    const v = await viewFor(buyer, j, itemIds[0]);
    expect(v.quote.taxCents).toBe(state);
    const result = await buyNow(buyer, j, itemIds[0], v);
    expect(result).toMatchObject({ ok: true });
    if (!result.ok) return;
    const [o] = await orders(result.roundId);
    // The bought idea keeps Buy now's own re-check.
    expect((await pg.query("select est_tax_cents from concierge.gift_ideas where id = $1", [o.idea_id])).rows[0].est_tax_cents).toBe(state);
  });

  // ─── helpers that need the engine or the buyer's own client ───────────────

  const sends = async (roundId: string) =>
    (await pg.query("select step from concierge.round_sends where round_id = $1 order by created_at, step", [roundId])).rows.map((r) => r.step as string);

  function engineDeps(): EngineDeps {
    const channel: Channel = {
      name: "email",
      send: async (email) => {
        mail.push({ to: email.to, subject: email.subject });
        return { ok: true as const, id: `msg-${mail.length}` };
      },
    };
    const d = db();
    const now = new Date();
    return {
      clock: () => 0,
      store: createSupabaseRoundStore(d),
      notify: { store: createSupabaseNotifyStore(d), channels: [channel], baseUrl: BASE, now },
      now,
      generateIdeas: async () => ({ status: "off" }),
      zinc: null,
    };
  }

  async function signedIn(u: User) {
    const userDb = createClient<Database>(s!.url, s!.publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const r = await userDb.auth.signInWithPassword({ email: u.email, password: PASSWORD });
    if (r.error) throw r.error;
    return userDb;
  }

  async function asBuyer(u: User, personId: string) {
    const userDb = await signedIn(u);
    return giftsInProgress(userDb,{ now: new Date(), leaveAfterDays: 14, personId, gate: async () => ({ orderingOn: true, paid: true, setUp: true }) });
  }
});
