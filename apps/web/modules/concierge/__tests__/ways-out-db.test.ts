// A failed gift's ways out besides buying (ALL-185) on the real local database (E5):
// dropFailedOrder under the round's lease, and the skip, which is the hold emails' cancel link
// (cancel_held, through skip_failed_round). The page reads go through a signed-in user's client, so RLS
// applies. Skipped when the stack isn't running.
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Database } from "@gifts-af/core";
import { LOCAL_DB, localStack } from "../../../test/local-db";
import type { DbDeps } from "../zinc/types";

vi.mock("server-only", () => ({}));
const { dropFailedOrder, roundView, skipRound } = await import("../rounds/approval");

const stack = await localStack({ api: true });
const dbUp = stack !== null;

describe.skipIf(!dbUp)("a failed gift's ways out (real local database)", () => {
  const s = stack?.supabase;
  const admin = s ? createClient<Database>(s.url, s.serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
  const password = "local-only-password";
  let pg: Client;
  const users: string[] = [];
  const deps = (): DbDeps => ({ db: admin!, now: new Date() });

  beforeAll(async () => {
    pg = new Client({ connectionString: LOCAL_DB });
    await pg.connect();
  });
  afterAll(async () => {
    for (const id of users) await admin!.auth.admin.deleteUser(id);
    await pg.end();
  });

  type User = { id: string; email: string };
  async function newUser(): Promise<User> {
    const email = `ways-out-${randomUUID()}@example.test`;
    const { data, error } = await admin!.auth.admin.createUser({ email, password, email_confirm: true });
    if (error) throw error;
    users.push(data.user.id);
    await pg.query("insert into concierge.accounts (user_id, paid_features) values ($1, true)", [data.user.id]);
    return { id: data.user.id, email };
  }

  async function signedIn(u: User) {
    const db = createClient<Database>(s!.url, s!.publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const r = await db.auth.signInWithPassword({ email: u.email, password });
    if (r.error) throw r.error;
    return db;
  }

  /** A round needing attention for failed orders of its first ideas (one per failure), plus a proposed "Mug". */
  async function failedRound(u: User, failures: string[]) {
    const person = await pg.query("insert into public.people (user_id, name, relationship) values ($1, 'Nora', 'friend') returning id", [u.id]);
    const personId = person.rows[0].id as string;
    const occasion = await pg.query("insert into concierge.occasions (user_id, person_id, kind) values ($1, $2, 'christmas') returning id", [
      u.id,
      personId,
    ]);
    const round = await pg.query(
      `insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline, budget_cents, status, next_action_at, heads_up_on)
       values ($1, $2, $3, 2030, current_date + 37, current_date + 30, 5000, 'awaiting_approval', now() + interval '1 day', current_date) returning id`,
      [u.id, personId, occasion.rows[0].id],
    );
    const roundId = round.rows[0].id as string;
    const idea = async (title: string, status: string, rank: number) =>
      (
        await pg.query(
          `insert into concierge.gift_ideas (user_id, round_id, person_id, title, price_cents, est_total_cents, goods_cents, rank, source, status)
           values ($1, $2, $3, $4, 2000, 2259, 2259, $5, 'generated', $6) returning id`,
          [u.id, roundId, personId, title, rank, status],
        )
      ).rows[0].id as string;
    const orderIds: string[] = [];
    for (const [i, failure] of failures.entries()) {
      const ideaId = await idea(`Mouse pad ${i + 1}`, "selected", i + 1);
      const o = await pg.query(
        `insert into concierge.orders (user_id, round_id, idea_id, funding_mode, max_price_cents, fee_cents, status, failure_type, failed_at, ship_to, ship_city, ship_state,
                                       margin_cents, zinc_fee_cents, card_fee_bps, card_fee_fixed_cents, max_charge_cents, payment_method_id)
         values ($1, $2, $3, 'connect', 2300, 0, 'failed', $4, now(), 'recipient', 'Dayton', 'OH', 100, 100, 290, 30, 2700, 'pm_test') returning id`,
        [u.id, roundId, ideaId, failure],
      );
      orderIds.push(o.rows[0].id as string);
    }
    const mug = await idea("Mug", "proposed", 10);
    await pg.query("select concierge.reconcile_round($1)", [roundId]);
    return { roundId, orderIds, mug };
  }

  const roundRow = async (roundId: string) =>
    (await pg.query("select status, attention_reason, closed_at, locked_until from concierge.gift_rounds where id = $1", [roundId])).rows[0];

  it("Pick a different gift: the failure is resolved and the round is back to choosing, every other idea buyable", async () => {
    const u = await newUser();
    const r = await failedRound(u, ["price_up"]);
    expect((await roundRow(r.roundId)).status).toBe("needs_attention");

    expect(await dropFailedOrder({ userId: u.id, roundId: r.roundId, orderId: r.orderIds[0] }, deps())).toEqual({ ok: true, branch: "choosing" });

    const row = await roundRow(r.roundId);
    expect(row).toMatchObject({ status: "awaiting_approval", attention_reason: null, closed_at: null, locked_until: null });
    const view = (await roundView(r.roundId, await signedIn(u), new Date()))!;
    expect(view.closedText).toBeNull();
    expect(view.failedOrders).toEqual([]);
    expect(view.ideas.find((i) => i.id === r.mug)?.status).toBe("proposed");
    // Not twice: the round has moved on.
    expect(await dropFailedOrder({ userId: u.id, roundId: r.roundId, orderId: r.orderIds[0] }, deps())).toEqual({ ok: false, error: "not_open" });
  });

  it("with another gift still to fix, removes only this one and the round waits on the other (T104)", async () => {
    const u = await newUser();
    const r = await failedRound(u, ["price_up", "out_of_stock"]);
    expect(await dropFailedOrder({ userId: u.id, roundId: r.roundId, orderId: r.orderIds[0] }, deps())).toEqual({ ok: true, branch: "company" });
    expect(await roundRow(r.roundId)).toMatchObject({ status: "needs_attention", attention_reason: "out_of_stock", locked_until: null });
    const orders = await pg.query("select id, resolved from concierge.orders where id = any($1)", [r.orderIds]);
    expect(Object.fromEntries(orders.rows.map((o) => [o.id, o.resolved]))).toEqual({ [r.orderIds[0]]: true, [r.orderIds[1]]: false });
  });

  /**
   * A list gift bought by card from Nora's list (claimed for the order) that failed, on a round of
   * its own or next to a gift already placed: `company` adds the placed one, `otherIdea` a proposed
   * idea beside it.
   */
  async function failedListBuy(u: User, o: { company: boolean; otherIdea?: boolean }) {
    const owner = await newUser();
    const list = await pg.query("insert into lists.lists (owner_id, title) values ($1, 'Nora''s list') returning id", [owner.id]);
    const item = await pg.query(
      "insert into lists.list_items (list_id, position, name, price_cents, product_url) values ($1, 0, 'Cookie butter', 1148, 'https://www.amazon.com/dp/B000000001') returning id",
      [list.rows[0].id],
    );
    const itemId = item.rows[0].id as string;
    await pg.query("insert into lists.gift_claims (item_id, claimer_id, claimer_name, for_order) values ($1, $2, 'Aaron', true)", [itemId, u.id]);
    const person = await pg.query("insert into public.people (user_id, name, relationship) values ($1, 'Nora', 'friend') returning id", [u.id]);
    const personId = person.rows[0].id as string;
    const occasion = await pg.query("insert into concierge.occasions (user_id, person_id, kind) values ($1, $2, 'christmas') returning id", [u.id, personId]);
    const round = await pg.query(
      `insert into concierge.gift_rounds (user_id, person_id, occasion_id, occasion_year, occasion_date, ship_by_deadline, budget_cents, status, next_action_at, heads_up_on)
       values ($1, $2, $3, 2030, current_date + 60, current_date + 50, 5000, 'ordered', now() + interval '1 day', current_date) returning id`,
      [u.id, personId, occasion.rows[0].id],
    );
    const roundId = round.rows[0].id as string;
    const idea = async (title: string, source: string, listItem: string | null, status = "selected") =>
      (
        await pg.query(
          `insert into concierge.gift_ideas (user_id, round_id, person_id, title, price_cents, est_total_cents, goods_cents, rank, source, list_item_id, status)
           values ($1, $2, $3, $4, 2000, 2259, 2259, 1, $5, $6, $7) returning id`,
          [u.id, roundId, personId, title, source, listItem, status],
        )
      ).rows[0].id as string;
    const order = async (ideaId: string, status: string, listBuy: boolean) =>
      (
        await pg.query(
          `insert into concierge.orders (user_id, round_id, idea_id, funding_mode, max_price_cents, fee_cents, status, failure_type, failed_at, list_buy, ship_to, ship_city, ship_state,
                                         margin_cents, zinc_fee_cents, card_fee_bps, card_fee_fixed_cents, max_charge_cents, payment_method_id)
           values ($1, $2, $3, 'connect', 2300, 0, $4, $5, $6, $7, 'recipient', 'Dayton', 'OH', 100, 100, 290, 30, 2700, 'pm_test') returning id`,
          [u.id, roundId, ideaId, status, status === "failed" ? "out_of_stock" : null, status === "failed" ? new Date() : null, listBuy],
        )
      ).rows[0].id as string;
    const placedId = o.company ? await order(await idea("Cake tester", "generated", null), "placed", false) : null;
    if (o.otherIdea) await idea("Mug", "generated", null, "proposed");
    const listIdea = await idea("Cookie butter", "list", itemId);
    const failedId = await order(listIdea, "failed", true);
    await pg.query("select concierge.reconcile_round($1)", [roundId]);
    return { roundId, itemId, listIdea, failedId, placedId };
  }

  const claimed = async (itemId: string) => (await pg.query("select 1 from lists.gift_claims where item_id = $1", [itemId])).rowCount! > 0;

  it("Remove this gift next to a placed one: only it goes, the claim is given back, the round reads ordered and no failure email follows (AC-22)", async () => {
    const u = await newUser();
    const r = await failedListBuy(u, { company: true });
    expect((await roundRow(r.roundId)).status).toBe("needs_attention");

    expect(await dropFailedOrder({ userId: u.id, roundId: r.roundId, orderId: r.failedId }, deps())).toEqual({ ok: true, branch: "company" });

    expect(await roundRow(r.roundId)).toMatchObject({ status: "ordered", attention_reason: null, closed_at: null, locked_until: null });
    expect(await claimed(r.itemId)).toBe(false);
    expect(await stillToTell(r.roundId, r.failedId)).toBe(false);
    const placed = (await pg.query("select status, resolved from concierge.orders where id = $1", [r.placedId])).rows[0];
    expect(placed).toEqual({ status: "placed", resolved: false });
  });

  it("Remove the only gift of a round a list buy made: the round goes back to scheduled with no live order (AC-20)", async () => {
    const u = await newUser();
    const r = await failedListBuy(u, { company: false });
    expect((await roundRow(r.roundId)).status).toBe("needs_attention");

    expect(await dropFailedOrder({ userId: u.id, roundId: r.roundId, orderId: r.failedId }, deps())).toEqual({ ok: true, branch: "handed_back" });

    expect(await roundRow(r.roundId)).toMatchObject({ status: "scheduled", attention_reason: null, closed_at: null, locked_until: null });
    const live = await pg.query("select 1 from concierge.orders where round_id = $1 and status <> 'cancelled' and not (status = 'failed' and resolved)", [r.roundId]);
    expect(live.rowCount).toBe(0);
    expect((await pg.query("select status from concierge.gift_ideas where id = $1", [r.listIdea])).rows[0].status).toBe("rejected");
    expect(await claimed(r.itemId)).toBe(false);
    expect(await stillToTell(r.roundId, r.failedId)).toBe(false);
  });

  it("Remove a list buy that's the only gift of a round with other ideas: back to choosing, the other idea still on offer", async () => {
    const u = await newUser();
    const r = await failedListBuy(u, { company: false, otherIdea: true });

    expect(await dropFailedOrder({ userId: u.id, roundId: r.roundId, orderId: r.failedId }, deps())).toEqual({ ok: true, branch: "choosing" });

    expect(await roundRow(r.roundId)).toMatchObject({ status: "awaiting_approval", attention_reason: null, locked_until: null });
    expect(await claimed(r.itemId)).toBe(false);
    expect(await stillToTell(r.roundId, r.failedId)).toBe(false);
  });

  it("Remove keeps the list gift's claim while another live order of the buyer's has it", async () => {
    const u = await newUser();
    const r = await failedListBuy(u, { company: true });
    // The same list gift, bought again for another round (another occasion) and on its way.
    const other = await failedRound(u, []);
    const again = await pg.query(
      `insert into concierge.gift_ideas (user_id, round_id, person_id, title, price_cents, est_total_cents, goods_cents, rank, source, list_item_id, status)
       select user_id, $1, person_id, 'Cookie butter', 2000, 2259, 2259, 2, 'list', $2, 'selected' from concierge.gift_rounds where id = $1 returning id`,
      [other.roundId, r.itemId],
    );
    await pg.query(
      `insert into concierge.orders (user_id, round_id, idea_id, funding_mode, max_price_cents, fee_cents, status, ship_to, ship_city, ship_state,
                                     margin_cents, zinc_fee_cents, card_fee_bps, card_fee_fixed_cents, max_charge_cents, payment_method_id)
       values ($1, $2, $3, 'connect', 2300, 0, 'placed', 'recipient', 'Dayton', 'OH', 100, 100, 290, 30, 2700, 'pm_test')`,
      [u.id, other.roundId, again.rows[0].id],
    );

    expect(await dropFailedOrder({ userId: u.id, roundId: r.roundId, orderId: r.failedId }, deps())).toEqual({ ok: true, branch: "company" });
    expect(await claimed(r.itemId)).toBe(true);
  });

  it("Skip refuses a round with a failed list buy, closing nothing (it's removed instead)", async () => {
    const u = await newUser();
    const r = await failedListBuy(u, { company: false, otherIdea: true });
    expect(await skipRound({ userId: u.id, roundId: r.roundId, shownOrderIds: [r.failedId] }, deps())).toEqual({ ok: false, error: "list_gift" });
    expect(await roundRow(r.roundId)).toMatchObject({ status: "needs_attention", closed_at: null, locked_until: null });
  });

  it("refuses someone else's round", async () => {
    const u = await newUser();
    const other = await newUser();
    const r = await failedRound(u, ["price_up"]);
    expect(await dropFailedOrder({ userId: other.id, roundId: r.roundId, orderId: r.orderIds[0] }, deps())).toEqual({ ok: false, error: "not_found" });
  });

  /** Whether any email about this failure is still to come: untold while open, or the late email's sweep. */
  const stillToTell = async (roundId: string, orderId: string) => {
    const untold = await pg.query("select 1 from concierge.untold_failures($1) x where x = $2", [roundId, orderId]);
    const late = await pg.query("select 1 from concierge.rounds_missing_late_failure_email() x where x = $1", [roundId]);
    return untold.rowCount! > 0 || late.rowCount! > 0;
  };

  /** Whether the daily news will still tell this store cancel and its refund (T89). */
  const refundToTell = async (orderId: string) =>
    (await pg.query("select 1 from concierge.tracking_candidates(current_date) c where c.order_id = $1", [orderId])).rowCount! > 0;

  it("a store cancel's refund is still told after Pick a different gift or Skip", async () => {
    const u = await newUser();
    const dropped = await failedRound(u, ["store_cancelled"]);
    expect(await dropFailedOrder({ userId: u.id, roundId: dropped.roundId, orderId: dropped.orderIds[0] }, deps())).toEqual({ ok: true, branch: "choosing" });
    expect(await refundToTell(dropped.orderIds[0])).toBe(true);

    const skipped = await failedRound(u, ["store_cancelled"]);
    expect(await skipRound({ userId: u.id, roundId: skipped.roundId, shownOrderIds: skipped.orderIds }, deps())).toEqual({ ok: true });
    expect(await refundToTell(skipped.orderIds[0])).toBe(true);
  });

  it("Skip counts only the failures the page showed as told; another goes to the late email", async () => {
    const u = await newUser();
    const r = await failedRound(u, ["out_of_stock", "too_late"]);
    expect(await skipRound({ userId: u.id, roundId: r.roundId, shownOrderIds: [r.orderIds[0]] }, deps())).toEqual({ ok: true });
    const late = await pg.query("select id, failed_after_close from concierge.orders where id = any($1)", [r.orderIds]);
    expect(Object.fromEntries(late.rows.map((o) => [o.id, o.failed_after_close]))).toEqual({ [r.orderIds[0]]: false, [r.orderIds[1]]: true });
    expect(await stillToTell(r.roundId, r.orderIds[1])).toBe(true);
  });

  it("Skip closes the round through the cancel link's close, and the failure the buyer saw gets no later email", async () => {
    const u = await newUser();
    const r = await failedRound(u, ["out_of_stock"]);
    expect(await stillToTell(r.roundId, r.orderIds[0])).toBe(true);
    expect(await skipRound({ userId: u.id, roundId: r.roundId, shownOrderIds: r.orderIds }, deps())).toEqual({ ok: true });

    const row = await roundRow(r.roundId);
    expect(row.status).toBe("skipped");
    expect(row.closed_at).not.toBeNull();
    expect(row.locked_until).toBeNull();
    const order = (await pg.query("select resolved, failed_after_close from concierge.orders where id = $1", [r.orderIds[0]])).rows[0];
    expect(order).toEqual({ resolved: true, failed_after_close: false });
    expect(await stillToTell(r.roundId, r.orderIds[0])).toBe(false);
    const view = (await roundView(r.roundId, await signedIn(u), new Date()))!;
    expect(view.closedText).toBe("This gift round was stopped");
  });

  it("Skip refuses a round with a gift being bought, and one that isn't waiting on a fix, closing nothing", async () => {
    const u = await newUser();
    const r = await failedRound(u, ["out_of_stock"]);
    // A replacement bought in another tab is being placed.
    await pg.query(
      `insert into concierge.orders (user_id, round_id, idea_id, funding_mode, max_price_cents, fee_cents, status, ship_to, ship_city, ship_state,
                                     margin_cents, zinc_fee_cents, card_fee_bps, card_fee_fixed_cents, max_charge_cents, payment_method_id)
       values ($1, $2, $3, 'connect', 1800, 0, 'placing', 'recipient', 'Dayton', 'OH', 100, 100, 290, 30, 2200, 'pm_test')`,
      [u.id, r.roundId, r.mug],
    );
    expect(await skipRound({ userId: u.id, roundId: r.roundId, shownOrderIds: r.orderIds }, deps())).toEqual({ ok: false, error: "on_its_way" });
    expect((await roundRow(r.roundId)).closed_at).toBeNull();

    const choosing = await failedRound(u, ["price_up"]);
    expect(await dropFailedOrder({ userId: u.id, roundId: choosing.roundId, orderId: choosing.orderIds[0] }, deps())).toEqual({ ok: true, branch: "choosing" });
    expect(await skipRound({ userId: u.id, roundId: choosing.roundId, shownOrderIds: choosing.orderIds }, deps())).toEqual({ ok: false, error: "not_open" });
    expect(await skipRound({ userId: (await newUser()).id, roundId: r.roundId, shownOrderIds: r.orderIds }, deps())).toEqual({ ok: false, error: "not_found" });
  });

  it("a buy from a fix page in another tab is never cancelled or half-closed by a skip", async () => {
    const u = await newUser();
    const r = await failedRound(u, ["out_of_stock"]);
    // The other tab's replace holds the lease and has written its held order.
    await pg.query("select concierge.claim_round_now($1, now())", [r.roundId]);
    const held = await pg.query(
      `insert into concierge.orders (user_id, round_id, idea_id, funding_mode, max_price_cents, fee_cents, status, hold_reason, ship_to, ship_city, ship_state,
                                     margin_cents, zinc_fee_cents, card_fee_bps, card_fee_fixed_cents, max_charge_cents, payment_method_id)
       values ($1, $2, $3, 'connect', 1800, 0, 'held', 'retry', 'recipient', 'Dayton', 'OH', 100, 100, 290, 30, 2200, 'pm_test') returning id`,
      [u.id, r.roundId, r.mug],
    );
    const heldId = held.rows[0].id as string;
    const heldStatus = async () => (await pg.query("select status from concierge.orders where id = $1", [heldId])).rows[0].status;

    expect(await skipRound({ userId: u.id, roundId: r.roundId, shownOrderIds: r.orderIds }, deps())).toEqual({ ok: false, error: "busy" });
    expect((await roundRow(r.roundId)).closed_at).toBeNull();
    expect(await heldStatus()).toBe("held");

    // Its lease given back, the held gift still stops the skip.
    await pg.query("update concierge.gift_rounds set locked_until = null where id = $1", [r.roundId]);
    expect(await skipRound({ userId: u.id, roundId: r.roundId, shownOrderIds: r.orderIds }, deps())).toEqual({ ok: false, error: "on_its_way" });
    expect((await roundRow(r.roundId)).closed_at).toBeNull();
    expect(await heldStatus()).toBe("held");
  });
});
