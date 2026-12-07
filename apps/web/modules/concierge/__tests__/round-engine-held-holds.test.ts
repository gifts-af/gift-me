import { describe, expect, it, vi } from "vitest";
import { localStack } from "../../../test/local-db";
import { confirmActionLink } from "../notify/links";
import { createSupabaseNotifyStore } from "../notify/store";
import { approveAndBuy } from "../purchase/approve";
import { sweepStalePlacing } from "../purchase/place";
import { advanceRound } from "../rounds/engine";
import type { OrderedMessage, QueuedJob } from "../rounds/fanout";
import { retryOrderedEmails, runOrderedMessage, tellOrdered } from "../rounds/money-path";
import { heldRounds, type User } from "./round-engine-held";
import { BASE, captureLog } from "./round-engine-fakes";

vi.mock("server-only", () => ({}));

// Held rounds: holds, placing, reminders and the deadline. Every buyer pays by card (planning 72),
// so the hold the buyer is emailed about and the engine keeps trying to place is setup: the
// phone was removed after approving. Approval itself needs a phone.

captureLog();

const stack = await localStack({ api: true });

describe.skipIf(!stack)("held rounds: holds and the deadline (real local database, fake Zinc; AC-19, AC-22 to AC-24)", () => {
  const held = heldRounds(stack?.supabase ?? null);
  const { mail, client, dayAt, wiring, engine, advance, approve, newUser, setPhone, newRound, approvedRound, roundRow, orderRows, sends, inbox } = held;

  const NO_PHONE = "Add your phone number to buy Mary's gift";

  /** Approved with a phone, which is then removed: the next day's look holds it for setup and emails the notice (on day 1). */
  async function setupHold(u: User, o: Parameters<typeof approvedRound>[1] = {}) {
    const r = await approvedRound(u, o);
    await setPhone(u.userId, null);
    expect(await advance(r.roundId, 1)).toBe("advanced");
    expect(await roundRow(r.roundId)).toMatchObject({ status: "needs_attention", attention_reason: "setup" });
    return r;
  }
  const holdCount = async (roundId: string) => (await roundRow(roundId)).hold_count as number;
  /** The person's own address, cleared: placing holds the gift for an address. */
  const clearAddress = (roundId: string) =>
    held.pg.query(
      "update public.people set address_line1 = null, city = null, state = null, zip = null where id = (select person_id from concierge.gift_rounds where id = $1)",
      [roundId],
    );

  it("tells the buyer on the hold day, tries placing daily, reminds at -7 and -2, then skips at the deadline", async () => {
    const u = await newUser();
    const r = await setupHold(u);
    for (let day = 2; day < 30; day++) expect(await advance(r.roundId, day)).toBe("advanced");
    expect(inbox(u)).toEqual([`${NO_PHONE}@1`, `${NO_PHONE}@23`, `${NO_PHONE}@28`]);
    const n = await holdCount(r.roundId);
    expect(await sends(r.roundId)).toEqual(expect.arrayContaining([`hold:${n}:notice`, `hold:${n}:reminder`, `hold:${n}:final`]));
    // Nothing ever sent to Zinc without a phone.
    expect(held.zinc.posts).toEqual([]);
    expect(await roundRow(r.roundId)).toMatchObject({ status: "needs_attention", attention_reason: "setup", locked_until: null });

    expect(await advance(r.roundId, 30)).toBe("advanced");
    expect(await roundRow(r.roundId)).toMatchObject({ status: "skipped", next_action_at: null, locked_until: null });
    expect(await orderRows(r.roundId)).toEqual([{ status: "cancelled", hold_reason: "setup", failure_type: "held_expired" }]);
    const last = mail.filter((m) => m.to === u.email).at(-1)!;
    expect(last.subject).toBe("Sorry, we couldn't buy Mary's gift in time");
    expect(last.text).toContain("couldn't be bought in time, so we didn't buy it and you haven't been charged.");
  }, 60_000);

  // S1: the app builds its wiring (and its `now`) when the request starts; reconcile_round then
  // makes the round due at the database's later now(). The hold notice must still go out in the
  // same request, not wait for the next tick.
  it("approving into an address hold emails the buyer in the same request, with the wiring's clock behind the database's", async () => {
    const u = await newUser();
    const r = await newRound(u);
    // The store refuses the address: the gift is held for a new one (the buyer has a phone and a card).
    held.zinc.plan.set(`https://shop.test/p/${r.ideaIds[0]}`, [{ status: 400, code: "invalid_shipping_address" }]);
    const { purchase } = wiring(new Date(Date.now() - 5000));
    expect(await approveAndBuy({ userId: u.userId, roundId: r.roundId, ideaIds: r.ideaIds, shownMaxCents: 1_000_000 }, purchase)).toEqual({
      ok: true,
      status: "held",
      reason: "address",
    });
    expect(await sends(r.roundId)).toContain(`hold:${await holdCount(r.roundId)}:notice`);
    expect(inbox(u)).toEqual(["Sorry, Mary's gift needs an address@0"]);
    expect(await roundRow(r.roundId)).toMatchObject({ locked_until: null });
  });

  // S6 (owner): the round engine switch doesn't stop a customer hearing about their purchase.
  it("with the round engine switched off, a hold from approval is still emailed at once", async () => {
    await held.pg.query("update concierge.app_settings set value = '0' where key = 'round_engine_enabled'");
    const u = await newUser();
    const r = await newRound(u);
    // The store refuses the address: the gift is held for a new one (the buyer has a phone and a card).
    held.zinc.plan.set(`https://shop.test/p/${r.ideaIds[0]}`, [{ status: 400, code: "invalid_shipping_address" }]);
    expect(await approve(u, r)).toEqual({ ok: true, status: "held", reason: "address" });
    expect(inbox(u)).toEqual(["Sorry, Mary's gift needs an address@0"]);
    expect(await roundRow(r.roundId)).toMatchObject({ locked_until: null });
    // The ordinary path stays off: nothing but the money path moves.
    expect(await advance(r.roundId, 23)).toBe("off");
  });

  // S3: one placing budget per run, set by the engine when the run (the tick) starts and shared
  // by every round it places; once it's spent nothing more is sent to Zinc, and the round still
  // gets what's due (the next tick tries placing again). Here the run's clock is already past it.
  it("stops placing once the run's placing budget is spent", async () => {
    const u = await newUser();
    const r = await approvedRound(u);
    let calls = 0;
    // The budget is set on the run's first look at the clock; every later look is past it.
    const engineClock = () => (calls++ === 0 ? 0 : 10_000_000);
    const log = vi.spyOn(console, "log");
    expect(await advanceRound(r.roundId, wiring(dayAt(1), { engineClock }).engine)).toBe("advanced");
    expect(held.zinc.posts).toEqual([]);
    const spent = log.mock.calls.map((c) => JSON.parse(String(c[0]))).filter((e) => e.event === "order.place_budget_spent");
    expect(spent).toEqual([expect.objectContaining({ round_id: r.roundId })]);
    expect(await roundRow(r.roundId)).toMatchObject({ status: "needs_attention", attention_reason: "retry", locked_until: null });
    // Within the budget it places.
    expect(await advanceRound(r.roundId, wiring(dayAt(2)).engine)).toBe("advanced");
    expect(held.zinc.posts).toHaveLength(1);
  });

  it("asks for the phone, says the cost plainly (no Alpha label) and carries the cancel link in the hold email", async () => {
    const u = await newUser();
    await setupHold(u);
    const [m] = mail.filter((x) => x.to === u.email);
    expect(m.subject).toBe(NO_PHONE);
    expect(m.text).toContain("What happens next: stores need a phone number for delivery. Add yours and we'll buy it on our next daily run.");
    expect(m.text).toContain("Once it's sorted, we'll buy the gift: its price plus the GiftsAF fee.");
    expect(m.text).not.toMatch(/zinc|wallet|balance|alpha/i);
    expect(m.text).toMatch(/Cancel this gift: https:\/\/giftsaf\.test\/a\/\S+/);
  });

  it("sends a new notice when the reason changes from setup to address", async () => {
    const u = await newUser();
    const r = await setupHold(u);
    const first = await holdCount(r.roundId);
    await setPhone(u.userId, "5555550100");
    await clearAddress(r.roundId);
    await advance(r.roundId, 2);
    expect(await roundRow(r.roundId)).toMatchObject({ attention_reason: "address", hold_count: first + 1 });
    expect(inbox(u)).toEqual([`${NO_PHONE}@1`, "Sorry, Mary's gift needs an address@2"]);
    expect(await sends(r.roundId)).toEqual(expect.arrayContaining([`hold:${first}:notice`, `hold:${first + 1}:notice`]));
  });

  it("buys it once the phone is added, and stops emailing", async () => {
    const u = await newUser();
    const r = await setupHold(u);
    await setPhone(u.userId, "5555550100");
    await advance(r.roundId, 23); // the reminder day: placing comes first, so no reminder goes out
    expect(await roundRow(r.roundId)).toMatchObject({ status: "ordered", locked_until: null });
    expect(held.zinc.posts).toHaveLength(1);
    expect(inbox(u)).toEqual([`${NO_PHONE}@1`]);
  });

  it("at the deadline, one placing and one held → the cancel email first (retried if refused), then ordered", async () => {
    const u = await newUser();
    const r = await newRound(u, { totals: [4200, 3000] });
    // Zinc doesn't answer for the first, so it stays placing and the second is left held to retry.
    held.zinc.plan.set(`https://shop.test/p/${r.ideaIds[0]}`, ["timeout"]);
    await approve(u, r);
    expect((await orderRows(r.roundId)).map((o) => o.status)).toEqual(["placing", "held"]);
    const before = inbox(u).length;
    // Refused: nothing is cancelled or closed, and the next look tries again.
    held.refuse = true;
    expect(await advance(r.roundId, 30)).toBe("failed");
    expect((await orderRows(r.roundId)).map((o) => o.status)).toEqual(["placing", "held"]);
    held.refuse = false;
    await held.pg.query("update concierge.gift_rounds set locked_until = null where id = $1", [r.roundId]);
    await advance(r.roundId, 31);
    expect(await roundRow(r.roundId)).toMatchObject({ status: "ordered", locked_until: null });
    expect((await orderRows(r.roundId)).map((o) => o.status)).toEqual(["placing", "cancelled"]);
    expect(inbox(u).slice(before)).toEqual(["Sorry, we couldn't buy all of Mary's gifts in time@31"]);
    const last = mail.filter((m) => m.to === u.email).at(-1)!;
    expect(last.text).toContain("We couldn't buy the Linen apron for Mary's Christmas in time, so we cancelled it. You haven't been charged for it.");
    expect(last.text).toMatch(new RegExp(`^See Mary's gift: ${BASE}/rounds/${r.roundId}$`, "m"));
    // The placing one isn't confirmed yet: its own emails say what happens to it.
    expect(last.text).not.toContain("on its way");
    expect(last.text).not.toContain("No gift");
  });

  it("at the deadline, one unconfirmed and one held → the cancel email, then 'still confirming' on the next look", async () => {
    const u = await newUser();
    const r = await newRound(u, { totals: [4200, 3000] });
    held.zinc.plan.set(`https://shop.test/p/${r.ideaIds[0]}`, ["timeout"]);
    await approve(u, r);
    const [first] = (await held.pg.query("select o.id from concierge.orders o join concierge.gift_ideas i on i.id = o.idea_id where o.round_id = $1 order by i.rank", [r.roundId])).rows;
    await held.pg.query("select concierge.mark_unconfirmed($1)", [first.id]);
    const before = inbox(u).length;
    await advance(r.roundId, 30);
    await advance(r.roundId, 31);
    expect(inbox(u).slice(before)).toEqual([
      "Sorry, we couldn't buy all of Mary's gifts in time@30",
      "We're confirming Mary's gift with the store@31",
    ]);
    expect((await orderRows(r.roundId)).map((o) => o.status)).toEqual(["unconfirmed", "cancelled"]);
    expect(await roundRow(r.roundId)).toMatchObject({ status: "needs_attention", attention_reason: "unconfirmed" });
  });

  it("at the deadline, with the placed one already confirmed: the same email, sent before closing", async () => {
    const u = await newUser();
    const r = await newRound(u, { totals: [4200, 3000] });
    held.zinc.plan.set(`https://shop.test/p/${r.ideaIds[0]}`, ["timeout"]);
    await approve(u, r);
    const [first] = (await held.pg.query("select o.id from concierge.orders o join concierge.gift_ideas i on i.id = o.idea_id where o.round_id = $1 order by i.rank", [r.roundId])).rows;
    await held.pg.query("select concierge.settle_order($1, $2, 'placed', null, '{}')", [u.userId, first.id]);
    // The email service is down at the deadline: nothing closes, and the next look tries again.
    held.refuse = true;
    expect(await advance(r.roundId, 30)).toBe("failed");
    expect(await roundRow(r.roundId)).toMatchObject({ status: "needs_attention" });
    held.refuse = false;
    await held.pg.query("update concierge.gift_rounds set locked_until = null where id = $1", [r.roundId]);
    expect(await advance(r.roundId, 31)).toBe("advanced");
    expect(await roundRow(r.roundId)).toMatchObject({ status: "ordered" });
    expect(inbox(u).filter((m) => m.startsWith("Sorry, we couldn't buy all of Mary's gifts"))).toEqual(["Sorry, we couldn't buy all of Mary's gifts in time@31"]);
  });

  it("tells the buyer it was on us when our switch kept the gift back past the deadline (missed_on_us)", async () => {
    const u = await newUser();
    const r = await approvedRound(u);
    // What placeRound does when zinc_ordering_enabled is 0 (set here, not flipped: the switch is shared).
    await held.pg.query("select concierge.gate_held_orders($1, 'paused')", [r.roundId]);
    await advance(r.roundId, 30);
    expect(await roundRow(r.roundId)).toMatchObject({ status: "skipped" });
    const [m] = mail.filter((x) => x.to === u.email);
    expect(m.subject).toBe("We're sorry, we couldn't send Mary's gift in time");
    expect(m.text).toContain("That's on us, and we're sorry. Nothing was bought and you haven't been charged.");
  });

  // S8: ordering switched off while a gift waits on the phone: the gift is held as paused (ours),
  // so no more reminders, and the deadline says it was on us, not "skipped".
  it("with ordering switched off, a setup hold turns paused: no reminders, and the deadline sends missed_on_us", async () => {
    const u = await newUser();
    const r = await setupHold(u);
    await held.pg.query("update concierge.app_settings set value = '0' where key = 'zinc_ordering_enabled'");
    for (const day of [1, 23, 28]) expect(await advance(r.roundId, day)).toBe("advanced");
    expect(await roundRow(r.roundId)).toMatchObject({ attention_reason: "paused" });
    expect(await advance(r.roundId, 30)).toBe("advanced");
    expect(await roundRow(r.roundId)).toMatchObject({ status: "skipped" });
    expect(inbox(u)).toEqual([`${NO_PHONE}@1`, "We're sorry, we couldn't send Mary's gift in time@30"]);
    expect(held.zinc.posts).toEqual([]);
  });

  // Re-review: the sweep marks an order unconfirmed and the buyer hears "still confirming" in the
  // same run (owner: customers are always told), and the owner gets an alert (E8).
  it("the sweep tells the buyer at once when Zinc can't find an order, and alerts the owner", async () => {
    const u = await newUser();
    const r = await newRound(u);
    held.zinc.plan.set(`https://shop.test/p/${r.ideaIds[0]}`, ["timeout"]);
    await approve(u, r);
    const [o] = (await held.pg.query("select id from concierge.orders where round_id = $1", [r.roundId])).rows;
    const log = vi.spyOn(console, "log");
    await sweepStalePlacing(wiring(new Date(Date.now() + 31 * 60_000)).purchase);
    expect((await held.pg.query("select status from concierge.orders where id = $1", [o.id])).rows[0].status).toBe("unconfirmed");
    expect(await sends(r.roundId)).toContain(`hold:${await holdCount(r.roundId)}:notice`);
    expect(mail.filter((m) => m.to === u.email).map((m) => m.subject)).toEqual(["We're confirming Mary's gift with the store"]);
    const alerts = log.mock.calls.map((c) => JSON.parse(String(c[0]))).filter((e) => e.event === "order.unconfirmed" && e.order_id === o.id);
    expect(alerts).toEqual([expect.objectContaining({ round_id: r.roundId, user_id: u.userId, alert: true })]);
  });

  it("an unconfirmed order: told at once, again at the deadline, never skipped", async () => {
    const u = await newUser();
    const r = await newRound(u);
    held.zinc.plan.set(`https://shop.test/p/${r.ideaIds[0]}`, ["timeout"]);
    await approve(u, r);
    expect(await roundRow(r.roundId)).toMatchObject({ status: "ordered" });
    // The sweep couldn't find it at Zinc.
    const [order] = (await held.pg.query("select id from concierge.orders where round_id = $1", [r.roundId])).rows;
    await held.pg.query("select concierge.mark_unconfirmed($1)", [order.id]);

    await advance(r.roundId, 1);
    await advance(r.roundId, 10);
    await advance(r.roundId, 30);
    await advance(r.roundId, 31);
    const confirming = "We're confirming Mary's gift with the store";
    expect(inbox(u)).toEqual([`${confirming}@1`, `${confirming}@30`]);
    expect(await roundRow(r.roundId)).toMatchObject({ status: "needs_attention", attention_reason: "unconfirmed" });
    expect(mail.filter((m) => m.to === u.email).every((m) => !m.text.includes("nothing was bought"))).toBe(true);
  });

  it("a hold that starts 5 days before the deadline: one email that run; the reminder and final come on later days", async () => {
    const u = await newUser();
    const r = await setupHold(u, { deadlineIn: 5 });
    const n = await holdCount(r.roundId);
    expect(inbox(u)).toEqual([`${NO_PHONE}@1`]);
    expect(await sends(r.roundId)).toEqual([`hold:${n}:notice`]);
    await advance(r.roundId, 2);
    await advance(r.roundId, 3);
    await advance(r.roundId, 4);
    expect(inbox(u)).toEqual([`${NO_PHONE}@1`, `${NO_PHONE}@2`, `${NO_PHONE}@3`]);
    expect(await sends(r.roundId)).toEqual(expect.arrayContaining([`hold:${n}:notice`, `hold:${n}:reminder`, `hold:${n}:final`]));
  });

  it("a deadline email the email service refuses is tried again on the next look; the round closes only once it went", async () => {
    const u = await newUser();
    const r = await setupHold(u);
    held.refuse = true;
    expect(await advance(r.roundId, 30)).toBe("failed");
    expect(await roundRow(r.roundId)).toMatchObject({ status: "needs_attention", attention_reason: "setup" });
    expect(await sends(r.roundId)).not.toContain("skipped");
    held.refuse = false;
    // The failed run's lease runs out by itself; here it's given back so the next look can claim it.
    await held.pg.query("update concierge.gift_rounds set locked_until = null where id = $1", [r.roundId]);
    expect(await advance(r.roundId, 31)).toBe("advanced");
    expect(await roundRow(r.roundId)).toMatchObject({ status: "skipped" });
    expect(inbox(u).at(-1)).toBe("Sorry, we couldn't buy Mary's gift in time@31");
  });

  it("tells the buyer once per order when Zinc confirms it placed: gifts placed together share one email (ALL-219)", async () => {
    const u = await newUser();
    const r = await newRound(u, { totals: [4200, 3000] });
    await approve(u, r);
    const placed = (await held.pg.query("select id from concierge.orders where round_id = $1", [r.roundId])).rows;
    for (const o of placed) await held.pg.query("select concierge.settle_order($1, $2, 'placed', null, '{}')", [u.userId, o.id]);
    const deps = engine(dayAt(1));
    await tellOrdered(r.roundId, deps);
    await tellOrdered(r.roundId, deps);
    expect(inbox(u)).toEqual(["Mary's gifts are ordered@1"]);
    const [text] = mail.filter((m) => m.to === u.email).map((m) => m.text);
    expect(text).toContain("We ordered two gifts for Mary's Christmas");
    expect(text).toContain("They're on their way to Dayton.");
    expect(text).toContain("Stoneware mug set");
    expect(text).toContain("Linen apron");
    expect(text).not.toContain("12 Oak St");
    expect(text).toMatch(new RegExp(`^See Mary's gifts: ${BASE}/rounds/${r.roundId}$`, "m"));
    expect((await sends(r.roundId)).filter((s: string) => s.startsWith("ordered:"))).toHaveLength(2);
  });

  /** A two-gift round approved today, both still placing (Zinc hasn't answered); its orders by rank. */
  async function placingPair(u: User) {
    const r = await newRound(u, { totals: [4200, 3000] });
    for (const id of r.ideaIds) held.zinc.plan.set(`https://shop.test/p/${id}`, ["timeout"]);
    await approve(u, r);
    const [a, b] = (await held.pg.query("select o.id from concierge.orders o join concierge.gift_ideas i on i.id = o.idea_id where o.round_id = $1 order by i.rank", [r.roundId])).rows;
    // The first send timed out, so the run held the second; as if both had gone, they're placing.
    await held.pg.query("update concierge.orders set status = 'placing', hold_reason = null where round_id = $1", [r.roundId]);
    return { r, a: a.id as string, b: b.id as string };
  }
  /** What Zinc's order.placed webhook does: settles the order placed, then tells (tellOrdered). */
  async function placedEvent(u: User, roundId: string, orderId: string, n: number) {
    await held.pg.query("select concierge.settle_order($1, $2, 'placed', null, '{}')", [u.userId, orderId]);
    await tellOrdered(roundId, engine(dayAt(n)));
  }
  const ordered = (u: User) => inbox(u).filter((m) => m.includes("ordered"));

  it("two order.placed events one after the other: the first waits for its sibling, the second sends one email naming both (T122)", async () => {
    const u = await newUser();
    const { r, a, b } = await placingPair(u);
    await placedEvent(u, r.roundId, a, 0);
    expect(ordered(u)).toEqual([]);
    expect(await sends(r.roundId)).not.toContain(`ordered:${a}`);
    await placedEvent(u, r.roundId, b, 0);
    expect(ordered(u)).toEqual(["Mary's gifts are ordered@0"]);
    const text = mail.filter((m) => m.to === u.email).at(-1)!.text;
    expect(text).toContain("We ordered two gifts for Mary's Christmas");
    expect(text).toContain("Stoneware mug set");
    expect(text).toContain("Linen apron");
  });

  it("a sibling that fails: one 'ordered' email for the placed gift, and the failure its own email", async () => {
    const u = await newUser();
    const { r, a, b } = await placingPair(u);
    await placedEvent(u, r.roundId, a, 0);
    expect(ordered(u)).toEqual([]);
    // Zinc's order.failed: settled failed, then the webhook tells the failure and the ordered news.
    await held.pg.query("select concierge.settle_order($1, $2, 'failed', 'failed', '{}')", [u.userId, b]);
    await advance(r.roundId, 0);
    await tellOrdered(r.roundId, engine(dayAt(0)));
    expect(ordered(u)).toEqual(["Mary's gift is ordered@0"]);
    const texts = mail.filter((m) => m.to === u.email).map((m) => m.text);
    expect(texts.find((t) => t.includes("We ordered the Stoneware mug set"))).toBeDefined();
    expect(texts.filter((t) => t.includes("We ordered") && t.includes("Linen apron"))).toEqual([]);
    expect(await sends(r.roundId)).toContain(`fail:${b}`);
    expect(inbox(u).length).toBe(2);
  });

  it("a sibling stuck placing: the tick sends the placed gift once ordered_email_wait_minutes has passed", async () => {
    const u = await newUser();
    const { r, a } = await placingPair(u);
    await placedEvent(u, r.roundId, a, 0);
    await retryOrderedEmails(engine(dayAt(0)));
    expect(ordered(u)).toEqual([]);
    await retryOrderedEmails(engine(dayAt(1)));
    expect(ordered(u)).toEqual(["Mary's gift is ordered@1"]);
    expect(mail.filter((m) => m.to === u.email).at(-1)!.text).toContain("We ordered the Stoneware mug set");
  });

  it("3 gifts, 2 confirmed and 1 still placing: the delayed job sends one email for the 2; the third's confirmation sends its own; a replayed job sends nothing (T122)", async () => {
    const u = await newUser();
    const r = await newRound(u, { totals: [4200, 3000, 2500] });
    for (const id of r.ideaIds) held.zinc.plan.set(`https://shop.test/p/${id}`, ["timeout"]);
    await approve(u, r);
    const [a, b, c] = (await held.pg.query("select o.id from concierge.orders o join concierge.gift_ideas i on i.id = o.idea_id where o.round_id = $1 order by i.rank", [r.roundId])).rows.map((x: { id: string }) => x.id);
    await held.pg.query("update concierge.orders set status = 'placing', hold_reason = null where round_id = $1", [r.roundId]);
    const queued: QueuedJob[] = [];
    const withQueue = (n: number) => ({ ...engine(dayAt(n)), sendJobs: async (jobs: QueuedJob[]) => (queued.push(...jobs), { sent: jobs.length, failed: 0 }) });
    for (const id of [a, b]) {
      await held.pg.query("select concierge.settle_order($1, $2, 'placed', null, '{}')", [u.userId, id]);
      await tellOrdered(r.roundId, withQueue(0));
    }
    expect(ordered(u)).toEqual([]);
    // Each hold queued the round's job, delayed by ordered_email_wait_minutes.
    expect(queued.map((j) => [j.message, j.delaySeconds])).toEqual([
      [{ kind: "ordered", roundId: r.roundId }, 1800],
      [{ kind: "ordered", roundId: r.roundId }, 1800],
    ]);
    expect(new Set(queued.map((j) => j.idempotencyKey)).size).toBe(2);
    // The job runs after the wait, while the third is still placing.
    for (const job of queued) await runOrderedMessage(job.message as OrderedMessage, engine(dayAt(0)));
    expect(ordered(u)).toEqual(["Mary's gifts are ordered@0"]);
    const both = mail.filter((m) => m.to === u.email).at(-1)!.text;
    expect(both).toContain("We ordered two gifts");
    // The third is confirmed later: its own email; a replayed job then sends nothing.
    await placedEvent(u, r.roundId, c, 0);
    await runOrderedMessage(queued[0].message as OrderedMessage, engine(dayAt(0)));
    expect(ordered(u)).toEqual(["Mary's gifts are ordered@0", "Mary's gift is ordered@0"]);
    expect((await sends(r.roundId)).filter((s: string) => s.startsWith("ordered:"))).toHaveLength(3);
  });

  it("the sweep settles a round's orders first, then tells once: one 'ordered' email for both", async () => {
    const u = await newUser();
    const { r, a, b } = await placingPair(u);
    const placedAtZinc = { status: "order_placed", job_result: { success: true, price_components: { subtotal: 2100, shipping: 0, tax: 159, total: 2259 } } };
    held.zinc.orders.set(a, { id: `zn_a_${a.slice(0, 8)}`, ...placedAtZinc });
    held.zinc.orders.set(b, { id: `zn_b_${b.slice(0, 8)}`, ...placedAtZinc });
    const w = wiring(new Date(Date.now() + 31 * 60_000));
    // Bound as the app binds it (lib/wiring.ts): the sweep's teller is tellOrdered.
    await sweepStalePlacing({ ...w.purchase, orderPlaced: (roundId) => tellOrdered(roundId, w.engine) });
    expect((await orderRows(r.roundId)).map((o: { status: string }) => o.status)).toEqual(["placed", "placed"]);
    expect(ordered(u)).toHaveLength(1);
    expect(ordered(u)[0]).toMatch(/^Mary's gifts are ordered@/);
  });

  it("two 'ordered' runs at once: each gift is in exactly one email", async () => {
    const u = await newUser();
    const r = await newRound(u, { totals: [4200, 3000] });
    await approve(u, r);
    const placed = (await held.pg.query("select id from concierge.orders where round_id = $1", [r.roundId])).rows;
    for (const o of placed) await held.pg.query("select concierge.settle_order($1, $2, 'placed', null, '{}')", [u.userId, o.id]);
    await Promise.all([tellOrdered(r.roundId, engine(dayAt(1))), tellOrdered(r.roundId, engine(dayAt(1))), retryOrderedEmails(engine(dayAt(1)))]);
    const texts = mail.filter((m) => m.to === u.email).map((m) => m.text);
    expect(texts.filter((t) => t.includes("Stoneware mug set"))).toHaveLength(1);
    expect(texts.filter((t) => t.includes("Linen apron"))).toHaveLength(1);
  });

  it("if the placing gift fails while the round closes, the late email tells it, not 'skipped' (ALL-116 AC-6)", async () => {
    const u = await newUser();
    const r = await newRound(u, { totals: [4200, 3000] });
    // The first stays placing; the second is left held.
    held.zinc.plan.set(`https://shop.test/p/${r.ideaIds[0]}`, ["timeout"]);
    await approve(u, r);
    const [first] = (await held.pg.query("select o.id from concierge.orders o join concierge.gift_ideas i on i.id = o.idea_id where o.round_id = $1 order by i.rank", [r.roundId])).rows;
    const deps = engine(dayAt(30));
    const real = deps.store;
    // Zinc reports the placing one failed just as the deadline closes the round.
    deps.store = {
      ...real,
      cancelHeld: async (roundId) => {
        await held.pg.query("select concierge.settle_order($1, $2, 'failed', 'out_of_stock', '{}')", [u.userId, first.id]);
        return real.cancelHeld(roundId);
      },
    };
    const before = inbox(u).length;
    await advanceRound(r.roundId, deps);
    expect(await roundRow(r.roundId)).toMatchObject({ status: "skipped" });
    expect(inbox(u).slice(before)).toEqual(["Sorry, we couldn't buy all of Mary's gifts in time@30", "We're sorry, we couldn't buy Mary's gift@30"]);
  });

  it("alerts the owner when a refused deadline email keeps a round open past its deadline", async () => {
    const u = await newUser();
    const r = await setupHold(u);
    held.refuse = true;
    const log = vi.spyOn(console, "log");
    await advance(r.roundId, 30);
    expect(log.mock.calls.map((c) => JSON.parse(String(c[0]))).filter((e) => e.event === "round_deadline_email_held_open")).toEqual([]);
    await held.pg.query("update concierge.gift_rounds set locked_until = null where id = $1", [r.roundId]);
    await advance(r.roundId, 31);
    const alerts = log.mock.calls.map((c) => JSON.parse(String(c[0]))).filter((e) => e.event === "round_deadline_email_held_open");
    expect(alerts).toEqual([expect.objectContaining({ round_id: r.roundId, user_id: u.userId, alert: true })]);
    expect(Object.keys(alerts[0]).sort()).toEqual(["alert", "at", "event", "round_id", "user_id"]);
  });

  // S2 (owner: customers are always told): a gift still placing at the deadline fails afterwards,
  // or the owner settles an unconfirmed one as failed. The round is closed, so the engine never
  // looks at it again; the buyer still hears, once.
  it("a failure settled after the round closed is emailed (at once, or on the next tick), and only once", async () => {
    const u = await newUser();
    const r = await newRound(u, { totals: [4200, 3000] });
    // The first times out (placing); the second is never sent and stays held.
    held.zinc.plan.set(`https://shop.test/p/${r.ideaIds[0]}`, ["timeout"]);
    await approve(u, r);
    const [first] = (
      await held.pg.query("select o.id from concierge.orders o join concierge.gift_ideas i on i.id = o.idea_id where o.round_id = $1 order by i.rank", [r.roundId])
    ).rows;
    // The deadline cancels the held one (its own email) and closes the round with the first still placing.
    await held.pg.query("update concierge.gift_rounds set locked_until = null where id = $1", [r.roundId]);
    await advance(r.roundId, 30);
    expect(await roundRow(r.roundId)).toMatchObject({ status: "ordered" });
    const before = inbox(u).length;

    // Zinc's webhook: it failed. The round ends skipped, and the engine never looks at it again.
    await held.pg.query("select concierge.settle_order($1, $2, 'failed', 'out_of_stock', '{}')", [u.userId, first.id]);
    expect(await roundRow(r.roundId)).toMatchObject({ status: "skipped" });
    // The webhook tells the buyer at once (orderPlaced → tellOrdered); refused that time...
    held.refuse = true;
    await tellOrdered(r.roundId, engine(dayAt(31)));
    expect(await sends(r.roundId)).not.toContain(`late_fail:${first.id}`);
    held.refuse = false;
    // ...so the tick sends it, once.
    await retryOrderedEmails(engine(dayAt(32)));
    await retryOrderedEmails(engine(dayAt(33)));
    expect(inbox(u).slice(before)).toEqual(["We're sorry, we couldn't buy Mary's gift@32"]);
    const text = mail.filter((m) => m.to === u.email && m.subject.startsWith("We're sorry, we couldn't buy")).map((m) => m.text)[0];
    expect(text).toContain(
      "We know you were counting on the Stoneware mug set for Mary's Christmas on",
    );
    expect(text).toContain("It isn't available to buy any more. You haven't been charged for it.");
    expect(text).not.toContain("on its way");
  });

  it("an unconfirmed order the owner settles as failed after the deadline is emailed, and the round ends skipped", async () => {
    const u = await newUser();
    const r = await newRound(u);
    held.zinc.plan.set(`https://shop.test/p/${r.ideaIds[0]}`, ["timeout"]);
    await approve(u, r);
    const [o] = (await held.pg.query("select id from concierge.orders where round_id = $1", [r.roundId])).rows;
    await held.pg.query("select concierge.mark_unconfirmed($1)", [o.id]);
    await advance(r.roundId, 1);
    await advance(r.roundId, 30);
    // Runbook in design/operations.md: Zinc has no such order, so the owner settles it as failed.
    await held.pg.query("select concierge.settle_order($1, $2, 'failed', 'failed', null)", [u.userId, o.id]);
    expect(await roundRow(r.roundId)).toMatchObject({ status: "skipped" });
    await retryOrderedEmails(engine(dayAt(31)));
    expect(inbox(u).at(-1)).toBe("We're sorry, we couldn't buy Mary's gift@31");
    expect(await sends(r.roundId)).toContain(`late_fail:${o.id}`);
  });

  it("a refused 'ordered' email gives back every key it claimed; the next tick sends one email with both", async () => {
    const u = await newUser();
    const r = await newRound(u, { totals: [4200, 3000] });
    await approve(u, r);
    const placed = (await held.pg.query("select id from concierge.orders where round_id = $1", [r.roundId])).rows;
    for (const o of placed) await held.pg.query("select concierge.settle_order($1, $2, 'placed', null, '{}')", [u.userId, o.id]);
    held.refuse = true;
    await tellOrdered(r.roundId, engine(dayAt(1)));
    held.refuse = false;
    expect((await sends(r.roundId)).filter((s: string) => s.startsWith("ordered:"))).toEqual([]);
    await retryOrderedEmails(engine(dayAt(2)));
    expect(inbox(u).filter((m) => m.includes("ordered"))).toEqual(["Mary's gifts are ordered@2"]);
  });

  it("a refused 'ordered' email goes out on the next tick, and never twice", async () => {
    const u = await newUser();
    const r = await newRound(u);
    await approve(u, r);
    const [o] = (await held.pg.query("select id from concierge.orders where round_id = $1", [r.roundId])).rows;
    await held.pg.query("select concierge.settle_order($1, $2, 'placed', null, '{}')", [u.userId, o.id]);
    held.refuse = true;
    await tellOrdered(r.roundId, engine(dayAt(1)));
    expect(await sends(r.roundId)).not.toContain(`ordered:${o.id}`);
    held.refuse = false;
    await retryOrderedEmails(engine(dayAt(2)));
    await retryOrderedEmails(engine(dayAt(3)));
    expect(inbox(u).filter((m) => m.startsWith("Mary's gift is ordered"))).toEqual(["Mary's gift is ordered@2"]);
    expect(mail.filter((m) => m.to === u.email).at(-1)!.text).toMatch(new RegExp(`^See Mary's gift: ${BASE}/rounds/${r.roundId}$`, "m"));
  });

  it("emails a failed order at once, keyed by the order (fail:<id>, ALL-116), and only once", async () => {
    const u = await newUser();
    const r = await newRound(u);
    held.zinc.plan.set(`https://shop.test/p/${r.ideaIds[0]}`, [{ status: 400, code: "out_of_stock" }]);
    expect(await approve(u, r)).toEqual({ ok: true, status: "failed", reason: "out_of_stock" });
    await advance(r.roundId, 1);
    expect(await roundRow(r.roundId)).toMatchObject({ status: "needs_attention", attention_reason: "out_of_stock" });
    expect(inbox(u)).toEqual(["Sorry, Mary's gift isn't available any more@0"]);
    const [o] = (await held.pg.query("select id from concierge.orders where round_id = $1", [r.roundId])).rows;
    expect(await sends(r.roundId)).toEqual([`fail:${o.id}`]);
  });

  it("with Zinc unreachable all along, says so once on the final hold day", async () => {
    const u = await newUser();
    const r = await approvedRound(u);
    await advance(r.roundId, 27, { zinc: false });
    await advance(r.roundId, 28, { zinc: false });
    await advance(r.roundId, 29, { zinc: false });
    expect(inbox(u)).toEqual(["Sorry, we're having trouble ordering Mary's gift@28"]);
    expect(await roundRow(r.roundId)).toMatchObject({ status: "needs_attention", attention_reason: "retry" });
  });

  it("the cancel link cancels the held gift, skips the round and releases the list pick (AC-24)", async () => {
    const u = await newUser();
    const owner = await newUser();
    const list = await held.pg.query("insert into lists.lists (owner_id, title) values ($1, 'List') returning id", [owner.userId]);
    const item = await held.pg.query("insert into lists.list_items (list_id, position, name, price_cents) values ($1, 0, 'Vase', 4000) returning id", [list.rows[0].id]);
    const r = await setupHold(u, { listItems: [item.rows[0].id] });
    expect((await held.pg.query("select count(*)::int as n from lists.gift_claims where item_id = $1", [item.rows[0].id])).rows[0].n).toBe(1);

    const [m] = mail.filter((x) => x.to === u.email);
    const token = m.text.match(/Cancel this gift: https:\/\/giftsaf\.test\/a\/(\S+)/)![1];
    const store = createSupabaseNotifyStore(client());
    const result = await confirmActionLink(token, u.userId, { store, now: new Date() });
    expect(result).toMatchObject({
      state: "done",
      done: { title: "Cancelled", body: "We cancelled the gift that was waiting, so nothing was bought or charged for it. Nothing more will be bought for this occasion." },
    });
    expect(await roundRow(r.roundId)).toMatchObject({ status: "skipped" });
    expect(await orderRows(r.roundId)).toEqual([{ status: "cancelled", hold_reason: "setup", failure_type: "cancelled" }]);
    expect((await held.pg.query("select count(*)::int as n from lists.gift_claims where item_id = $1", [item.rows[0].id])).rows[0].n).toBe(0);
    // Someone else's round can't be cancelled through it.
    expect(await store.cancelHeldGift(r.roundId, owner.userId)).toBeNull();
  });

  // N2: the done page says what actually happened.
  it("the cancel link's done page says when the gift was already being ordered and nothing was cancelled", async () => {
    const u = await newUser();
    const r = await setupHold(u);
    const [m] = mail.filter((x) => x.to === u.email);
    const token = m.text.match(/Cancel this gift: https:\/\/giftsaf\.test\/a\/(\S+)/)![1];
    // The phone was added, and the next try sent it before the buyer tapped the link.
    await setPhone(u.userId, "5555550100");
    await advance(r.roundId, 2);
    expect(await orderRows(r.roundId)).toEqual([expect.objectContaining({ status: "placing" })]);
    const result = await confirmActionLink(token, u.userId, { store: createSupabaseNotifyStore(client()), now: new Date() });
    expect(result).toMatchObject({
      state: "done",
      done: {
        title: "Already being ordered",
        body: "The gift was already being ordered, so there was nothing left to cancel. We'll email you once the store confirms it.",
      },
    });
    expect(await orderRows(r.roundId)).toEqual([expect.objectContaining({ status: "placing" })]);
  });
});
