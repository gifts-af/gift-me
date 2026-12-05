// approve_round saving each pick's re-priced totals, on the real local database (E5). The three
// totals are optional on an order: when sent they must add up, and they're saved as the idea turns
// selected; when absent, approve_round behaves exactly as before, so today's callers (approveAndBuy,
// buy_list_gift) keep working against the new function before and after the code that sends them.
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { type Database, type FeeInputs } from "@gifts-af/core";
import { LOCAL_DB, localStack } from "../../../test/local-db";
import { approveAndBuy } from "../purchase/approve";
import {
  buyFromList,
  checkListGift,
  type ListBuyDeps,
} from "../purchase/list-buy";
import type { PurchaseDeps } from "../purchase/store";
import { connectKey } from "../zinc/orders";
import { FakeZinc } from "./fake-zinc";

vi.mock("server-only", () => ({}));

const stack = await localStack({ api: true });
const APP_KEY = `zn_test_app_${randomUUID()}`;
const SWITCHES = [
  "connect_enabled",
  "list_buy_enabled",
  "zinc_ordering_enabled",
];
const ASIN = "B0TOTALS01";

describe.skipIf(!stack)(
  "approve_round saves each pick's re-priced totals (real local database)",
  () => {
    const s = stack?.supabase;
    const admin = s
      ? createClient<Database>(s.url, s.serviceRoleKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        })
      : null;
    let pg: Client;
    const users: string[] = [];
    let was: { key: string; value: string }[];
    let fees: FeeInputs;

    beforeAll(async () => {
      pg = new Client({ connectionString: LOCAL_DB });
      await pg.connect();
      was = (
        await pg.query(
          "select key, value::text from concierge.app_settings where key = any($1)",
          [SWITCHES],
        )
      ).rows;
      await pg.query(
        "update concierge.app_settings set value = '1' where key = any($1)",
        [SWITCHES],
      );
      const n = async (key: string) =>
        Number(
          (await pg.query("select concierge.setting_int($1) as v", [key]))
            .rows[0].v,
        );
      fees = {
        marginCents:
          (await n("fee_part_ai_cents")) + (await n("fee_part_running_cents")),
        zincFeeCents: await n("zinc_fee_cents"),
        cardFeeBps: await n("card_fee_bps"),
        cardFeeFixedCents: await n("card_fee_fixed_cents"),
      };
    });
    afterAll(async () => {
      for (const { key, value } of was)
        await pg.query(
          "update concierge.app_settings set value = $1::jsonb where key = $2",
          [value, key],
        );
      for (const id of users) await admin!.auth.admin.deleteUser(id);
      await pg.end();
    });

    // ─── fixtures (the round, lease and card setup as approval-db.test.ts has them) ──────────

    type User = { id: string };
    async function buyer(o: { card: boolean } = { card: true }): Promise<User> {
      const { data, error } = await admin!.auth.admin.createUser({
        email: `totals-${randomUUID()}@example.test`,
        password: "local-only-password",
        email_confirm: true,
      });
      if (error) throw error;
      users.push(data.user.id);
      await pg.query(
        `insert into concierge.accounts (user_id, funding_mode, paid_features, over_budget_pct, buyer_phone, stripe_customer_id, stripe_payment_method_id)
       values ($1, $2, true, 20, '5555550100', $3, $4)`,
        [
          data.user.id,
          o.card ? "connect" : "zinc_wallet",
          o.card ? `cus_test_${data.user.id}` : null,
          o.card ? `pm_test_${data.user.id}` : null,
        ],
      );
      return { id: data.user.id };
    }

    /** A round whose person has an address, with one $50.00 idea saved at the flat 8%: tax 400, goods 5400, total 5500. */
    async function round(u: User, o: { goods?: number | null } = {}) {
      const person = await pg.query(
        `insert into public.people (user_id, name, relationship, recipient_first_name, recipient_last_name, address_line1, city, state, zip, country)
       values ($1, 'Mary', 'friend', 'Mary', 'Allen', '12 Oak St', 'Dayton', 'OH', '45402', 'US') returning id`,
        [u.id],
      );
      const personId = person.rows[0].id as string;
      const occasion = await pg.query(
        "insert into concierge.occasions (user_id, person_id, kind) values ($1, $2, 'christmas') returning id",
        [u.id, personId],
      );
      const r = await pg.query(
        `insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline, budget_cents, status, next_action_at, heads_up_on)
       values ($1, $2, $3, 2030, current_date + 37, current_date + 30, 10000, 'awaiting_approval', now() + interval '1 day', current_date) returning id`,
        [u.id, personId, occasion.rows[0].id],
      );
      const roundId = r.rows[0].id as string;
      const idea = await pg.query(
        `insert into concierge.gift_ideas (user_id, round_id, person_id, title, product_url, price_cents, est_shipping_cents, est_tax_cents, goods_cents, est_total_cents,
                                         handling_days_max, delivery_days_min, delivery_days_max, rank, source)
       values ($1, $2, $3, 'Mouse pad', 'https://shop.test/p', 5000, 0, 400, $4, 5500, 2, 3, 5, 1, 'generated') returning id`,
        [u.id, roundId, personId, o.goods === undefined ? 5400 : o.goods],
      );
      return { roundId, personId, ideaId: idea.rows[0].id as string };
    }

    /** The round's lease, as claimRoundNow takes it, read back as Postgres wrote it. */
    const lease = async (roundId: string) =>
      (
        await pg.query(
          "update concierge.gift_rounds set locked_until = now() + interval '5 minutes' where id = $1 returning locked_until::text as l",
          [roundId],
        )
      ).rows[0].l as string;

    const ADDRESS = {
      recipient_first_name: "Mary",
      recipient_last_name: "Allen",
      address_line1: "12 Oak St",
      address_line2: null,
      city: "Dayton",
      state: "OH",
      zip: "45402",
      country: "US",
      phone: null,
    };

    /** One card order element, shaped as approveAndBuy sends it (moneyFields for a card buyer), plus `extra`. */
    const cardOrder = (
      ideaId: string,
      extra: Record<string, unknown> = {},
    ) => ({
      idea_id: ideaId,
      max_price_cents: 6000,
      margin_cents: fees.marginCents,
      zinc_fee_cents: fees.zincFeeCents,
      card_fee_bps: fees.cardFeeBps,
      card_fee_fixed_cents: fees.cardFeeFixedCents,
      gift_message: null,
      ship_to: "recipient",
      address_source: "own",
      address_owner_id: null,
      address: ADDRESS,
      ...extra,
    });

    const approve = async (
      u: User,
      roundId: string,
      lock: string,
      orders: unknown[],
    ) =>
      admin!
        .schema("concierge")
        .rpc("approve_round", {
          p_round_id: roundId,
          p_user_id: u.id,
          p_lock: lock,
          p_orders: orders as never,
        });

    const idea = async (id: string) =>
      (
        await pg.query(
          "select status, est_tax_cents, goods_cents, est_total_cents, over_budget from concierge.gift_ideas where id = $1",
          [id],
        )
      ).rows[0];
    const orderCount = async (roundId: string) =>
      Number(
        (
          await pg.query(
            "select count(*) as n from concierge.orders where round_id = $1",
            [roundId],
          )
        ).rows[0].n,
      );

    // ─── the totals (AC-21) ─────────────────────────────────────────────────────

    it("saves a pick's re-priced totals as the idea turns selected", async () => {
      const u = await buyer();
      const r = await round(u);
      const before = await idea(r.ideaId);
      const { error } = await approve(u, r.roundId, await lease(r.roundId), [
        cardOrder(r.ideaId, {
          est_tax_cents: 427,
          goods_cents: 5427,
          est_total_cents: 5527,
        }),
      ]);
      expect(error).toBeNull();
      expect(await idea(r.ideaId)).toEqual({
        status: "selected",
        est_tax_cents: 427,
        goods_cents: 5427,
        est_total_cents: 5527,
        over_budget: before.over_budget,
      });
      expect(await orderCount(r.roundId)).toBe(1);
    });

    const BAD: [string, Record<string, unknown>][] = [
      [
        "tax below 0",
        { est_tax_cents: -1, goods_cents: 4999, est_total_cents: 5099 },
      ],
      [
        "goods not price + shipping + tax",
        { est_tax_cents: 427, goods_cents: 5428, est_total_cents: 5528 },
      ],
      [
        "total not goods + the fee already in the idea's total",
        { est_tax_cents: 427, goods_cents: 5427, est_total_cents: 5528 },
      ],
      ["only est_tax_cents", { est_tax_cents: 427 }],
      [
        "only est_tax_cents and goods_cents",
        { est_tax_cents: 427, goods_cents: 5427 },
      ],
      [
        "goods_cents null",
        { est_tax_cents: 427, goods_cents: null, est_total_cents: 5527 },
      ],
      [
        "est_tax_cents null",
        { est_tax_cents: null, goods_cents: 5427, est_total_cents: 5527 },
      ],
      [
        "est_total_cents null",
        { est_tax_cents: 427, goods_cents: 5427, est_total_cents: null },
      ],
    ];
    for (const [name, totals] of BAD) {
      it(`refuses totals that don't add up (${name}): bad totals, no order, the idea unchanged`, async () => {
        const u = await buyer();
        const r = await round(u);
        const before = await idea(r.ideaId);
        const { error } = await approve(u, r.roundId, await lease(r.roundId), [
          cardOrder(r.ideaId, totals),
        ]);
        expect(error).toMatchObject({
          code: "P0001",
          message: "approve_round: bad totals",
        });
        expect(await orderCount(r.roundId)).toBe(0);
        expect(await idea(r.ideaId)).toEqual(before);
      });
    }

    it("refuses totals for an idea with no goods_cents saved (the fee can't be worked out)", async () => {
      const u = await buyer();
      const r = await round(u, { goods: null });
      const before = await idea(r.ideaId);
      const { error } = await approve(u, r.roundId, await lease(r.roundId), [
        cardOrder(r.ideaId, {
          est_tax_cents: 427,
          goods_cents: 5427,
          est_total_cents: 5527,
        }),
      ]);
      expect(error).toMatchObject({
        code: "P0001",
        message: "approve_round: bad totals",
      });
      expect(await orderCount(r.roundId)).toBe(0);
      expect(await idea(r.ideaId)).toEqual(before);
    });

    // ─── today's callers, unchanged (E7: this migration ships before the code that sends totals) ───

    it("no totals: ordered as today, the idea's totals unchanged", async () => {
      const u = await buyer();
      const r = await round(u);
      const { error } = await approve(u, r.roundId, await lease(r.roundId), [
        cardOrder(r.ideaId),
      ]);
      expect(error).toBeNull();
      expect(await idea(r.ideaId)).toMatchObject({
        status: "selected",
        est_tax_cents: 400,
        goods_cents: 5400,
        est_total_cents: 5500,
      });
      expect(await orderCount(r.roundId)).toBe(1);
    });

    const zincDeps = (): PurchaseDeps => ({
      db: admin!,
      http: {
        base: "https://zinc.test",
        timeoutMs: 1000,
        fetch: async () => new Response("{}", { status: 500 }),
      },
      env: "test",
      webhookBaseUrl: "https://giftsaf.test",
      now: new Date(),
      settings: { feeCents: 100, marginPct: 10 },
      advanceRound: async () => "advanced",
    });

    it("approveAndBuy orders by card and wallet; a card buyer's idea is saved at the destination's rate (AC-9h), a wallet buyer's as saved (AC-9w)", async () => {
      for (const card of [true, false]) {
        const u = await buyer({ card });
        const r = await round(u);
        const result = await approveAndBuy(
          {
            userId: u.id,
            roundId: r.roundId,
            ideaIds: [r.ideaId],
            shownMaxCents: card ? 1_000_000 : undefined,
          },
          zincDeps(),
        );
        expect(result).toMatchObject({ ok: true });
        expect(await orderCount(r.roundId)).toBe(1);
        // Card: re-priced at the person's Ohio address (7.29% plus the 1-point buffer: $4.15 on $50.00).
        // Wallet: bought at the saved flat 8%.
        expect(await idea(r.ideaId)).toMatchObject(
          card
            ? { status: "selected", est_tax_cents: 415, goods_cents: 5415, est_total_cents: 5515 }
            : { status: "selected", est_tax_cents: 400, goods_cents: 5400, est_total_cents: 5500 },
        );
      }
    });

    it("today's list buy (buy_list_gift, as list-buy-db.test.ts calls it) still orders", async () => {
      const u = await buyer();
      const owner = await buyer({ card: false });
      const list = await pg.query(
        "insert into lists.lists (owner_id, title) values ($1, 'Mary''s list') returning id",
        [owner.id],
      );
      const item = await pg.query(
        "insert into lists.list_items (list_id, position, name, price_cents, product_url, asin) values ($1, 0, 'Cookie butter', 1148, $2, $3) returning id",
        [list.rows[0].id, `https://www.amazon.com/dp/${ASIN}`, ASIN],
      );
      const itemId = item.rows[0].id as string;
      const person = await pg.query(
        `insert into public.people (user_id, name, relationship, recipient_first_name, recipient_last_name, address_line1, city, state, zip, country)
       values ($1, 'Mary', 'friend', 'Mary', 'Allen', '12 Oak St', 'Dayton', 'OH', '45402', 'US') returning id`,
        [u.id],
      );
      const personId = person.rows[0].id as string;
      await pg.query(
        "insert into lists.person_links (person_id, buyer_id, list_id, share_token) select $1, $2, l.id, l.share_token from lists.lists l where l.id = $3",
        [personId, u.id, list.rows[0].id],
      );
      const today = (
        await pg.query("select (now() at time zone 'utc')::date + 30 as d")
      ).rows[0].d as Date;
      await pg.query(
        "insert into concierge.occasions (user_id, person_id, kind, month, day) values ($1, $2, 'birthday', $3, $4)",
        [u.id, personId, today.getMonth() + 1, today.getDate()],
      );

      const zinc = new FakeZinc((key) => key === APP_KEY);
      zinc.catalog.set(`amazon:${ASIN}`, { priceCents: 1148 });
      const http = {
        base: "https://zinc.test",
        timeoutMs: 1000,
        fetch: zinc.fetch,
      };
      const deps: ListBuyDeps = {
        ...zincDeps(),
        http,
        sleep: async () => {},
        clock: () => 0,
        connectKey: connectKey(APP_KEY),
        lookup: { http, key: APP_KEY },
        recordCost: async () => {},
      };
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      try {
        const v = await checkListGift(
          { userId: u.id, personId, listItemId: itemId },
          deps,
        );
        if (!("checkId" in v))
          throw new Error(`Buy refused: ${JSON.stringify(v)}`);
        const result = await buyFromList(
          {
            userId: u.id,
            personId,
            listItemId: itemId,
            occasionId: v.occasionId,
            checkId: v.checkId,
            overBudgetConfirmed: true,
            shipTo: { kind: "recipient" },
            giftMessage: null,
            shownMaxCents: v.neverMoreThanCents,
          },
          deps,
        );
        expect(result).toMatchObject({ ok: true });
        const orders = (
          await pg.query(
            "select o.list_buy from concierge.orders o join concierge.gift_rounds r on r.id = o.round_id where r.person_id = $1",
            [personId],
          )
        ).rows;
        expect(orders).toEqual([{ list_buy: true }]);
      } finally {
        log.mockRestore();
      }
    });
  },
);
