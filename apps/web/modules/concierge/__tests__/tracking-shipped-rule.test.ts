import { describe, expect, it } from "vitest";
import type { StepKey } from "@gifts-af/core";
import type { Channel } from "../notify/channels";
import type { RoundStore, TrackingCandidate } from "../rounds/store";
import { runShippedEmails } from "../tracking/shipped";
import { FakeStore } from "./fake-store";
import { captureLog, named } from "./round-engine-fakes";

// Who gets the shipped email and when (ALL-218): once per shipped order, never for a placed,
// failed or already-told one, and given back when the email is refused. ALL-219: one email per
// round, listing every gift in it shipped and untold. The real query, claims and
// email are covered by tracking-shipped.test.ts against the local database (E5).

captureLog();

const USER = "00000000-0000-0000-0000-000000000001";
const TODAY = "2030-12-01";

function gift(n: number, o: Partial<TrackingCandidate> = {}): TrackingCandidate {
  return {
    userId: USER,
    roundId: `00000000-0000-0000-0000-0000000001${n}0`,
    orderId: `00000000-0000-0000-0000-0000000002${n}0`,
    personName: "Mary",
    occasionKind: "christmas",
    occasionDate: "2030-12-25",
    title: "Gift",
    status: "shipped",
    estDeliveryDate: "2030-12-05",
    placedAt: null,
    handlingDaysMax: null,
    deliveryDaysMax: null,
    refundCents: null,
    failureType: null,
    resolved: false,
    store: null,
    dateChanged: false,
    sentSteps: new Set<StepKey>(),
    packages: [{ carrier: "ups", trackingNumber: "1Z999", status: null, estimatedDeliveryDate: "2030-12-05", trackingUrl: null }],
    ...o,
  };
}

/** One run over `candidates`: the emails sent (text) and the keys left claimed. */
async function run(
  candidates: TrackingCandidate[],
  o: { told?: Set<string>; setting?: (key: string) => Promise<number>; refuse?: boolean; throws?: boolean; noEmail?: boolean } = {},
) {
  const notifyStore = new FakeStore();
  notifyStore.recipients.set(USER, { email: o.noEmail ? null : "buyer@example.com", timezone: null });
  const texts: string[] = [];
  const channel: Channel = {
    name: "email",
    send: async (e) => {
      return o.refuse ? { ok: false as const, error: "refused" } : (texts.push(e.text), { ok: true as const, id: "m1" });
    },
  };
  // The email went, then recording it failed: notify throws after the send.
  if (o.throws) {
    notifyStore.finishNotification = async () => {
      throw new Error("db down after the send");
    };
  }
  const told = o.told ?? new Set<string>();
  const store = {
    shippedUntold: async () => candidates,
    claimSends: async (_r: string, _u: string, steps: StepKey[]) => steps.filter((step) => !told.has(step) && Boolean(told.add(step))),
    forgetSends: async (_r: string, steps: StepKey[]) => void steps.forEach((step) => told.delete(step)),
  } as unknown as RoundStore;
  const result = await runShippedEmails({
    store,
    notify: { store: notifyStore, channels: [channel], baseUrl: "https://giftsaf.test", now: new Date(`${TODAY}T12:00:00Z`) },
    today: TODAY,
    setting: o.setting ?? (async () => 1),
  });
  return { ...result, texts, told };
}

describe("the shipped email's send-once rule", () => {
  it("tells a shipped gift once, with its carrier, tracking link and expected day", async () => {
    const told = new Set<string>();
    const first = await run([gift(1, { title: "Blanket" })], { told });
    expect(first.sent).toBe(1);
    expect(first.texts[0]).toContain("The Blanket for Mary's Christmas on");
    expect(first.texts[0]).toContain("has shipped with UPS.");
    expect(first.texts[0]).toContain("Track the package: https://www.ups.com/track?tracknum=1Z999");
    expect(first.texts[0]).toContain("It's expected");
    expect(first.texts[0]).toContain("See Mary's gift: https://giftsaf.test/rounds/");
    expect([...told]).toEqual([`shipped:${gift(1).orderId}`]);

    // A replay: the key is already claimed, so nothing goes out.
    const again = await run([gift(1)], { told });
    expect(again.sent).toBe(0);
    expect(again.texts).toEqual([]);
  });

  it("skips a gift whose key is already in its round's sends", async () => {
    const r = await run([gift(1, { sentSteps: new Set([`shipped:${gift(1).orderId}` as StepKey]) })]);
    expect(r.sent).toBe(0);
  });

  it.each([
    ["placed (not shipped yet)", { status: "placed" }],
    ["store-cancelled after shipping", { status: "failed", failureType: "store_cancelled", resolved: true }],
    ["failed", { status: "failed", failureType: "failed" }],
    ["delivered", { status: "delivered" }],
  ] as const)("never tells a %s gift", async (_, o) => {
    const r = await run([gift(1, o)]);
    expect(r.sent).toBe(0);
    expect(r.told.size).toBe(0);
  });

  it("sends nothing with shipped_email_enabled at 0, or unreadable", async () => {
    expect((await run([gift(1)], { setting: async () => 0 })).sent).toBe(0);
    const unreadable = await run([gift(1)], {
      setting: async () => {
        throw new Error("no such setting");
      },
    });
    expect(unreadable.sent).toBe(0);
    expect(unreadable.told.size).toBe(0);
  });

  it("gives the key back when the email is refused, so the next run tries again", async () => {
    const told = new Set<string>();
    const refused = await run([gift(1)], { told, refuse: true });
    expect(refused.sent).toBe(0);
    expect(told.size).toBe(0);
    expect((await run([gift(1)], { told })).sent).toBe(1);
  });

  it("a send that throws keeps its key (a lost email beats a duplicate) and alerts", async () => {
    const told = new Set<string>();
    expect((await run([gift(1)], { told, throws: true })).texts).toHaveLength(1);
    expect([...told]).toEqual([`shipped:${gift(1).orderId}`]);
    expect((await run([gift(1)], { told })).sent).toBe(0);
    expect(named("tracking.shipped_failed").at(-1)).toMatchObject({ order_id: gift(1).orderId, alert: true });
  });

  it("a buyer with no email address: the key is claimed and nothing is sent, without an alert", async () => {
    const r = await run([gift(1)], { noEmail: true });
    expect(r.sent).toBe(0);
    expect([...r.told]).toEqual([`shipped:${gift(1).orderId}`]);
    expect(named("tracking.shipped_skipped").at(-1)).toMatchObject({ order_id: gift(1).orderId, reason: "no_email" });
    expect(named("tracking.shipped_failed")).toEqual([]);
  });

  it("every package already delivered: the key is claimed and nothing is sent", async () => {
    const delivered = { carrier: "ups", trackingNumber: "1Z1", status: "Delivered", estimatedDeliveryDate: null, trackingUrl: null };
    const r = await run([gift(1, { packages: [delivered, { ...delivered, trackingNumber: "1Z2", status: "delivered" }] })]);
    expect(r.sent).toBe(0);
    expect([...r.told]).toEqual([`shipped:${gift(1).orderId}`]);
    expect(named("tracking.shipped_skipped").at(-1)).toMatchObject({ reason: "delivered" });
    // One still on its way: told.
    expect((await run([gift(1, { packages: [delivered, { ...delivered, trackingNumber: "1Z2", status: "in_transit" }] })])).sent).toBe(1);
  });

  it("a gift expected after the occasion, or already told late, says so", async () => {
    const late = await run([gift(1, { estDeliveryDate: "2030-12-28" })]);
    expect(late.texts[0]).toContain(", after Mary's Christmas.");
    expect(late.texts[0]).not.toContain("may be late");
    const toldLate = await run([gift(1, { estDeliveryDate: null, sentSteps: new Set([`late:${gift(1).orderId}` as StepKey]) })]);
    expect(toldLate.texts[0]).toContain("It's expected to arrive after Mary's Christmas.");
    const backOnTime = await run([
      gift(1, { sentSteps: new Set([`late:${gift(1).orderId}`, `ontime:${gift(1).orderId}`] as StepKey[]) }),
    ]);
    expect(backOnTime.texts[0]).toContain("we'll let you know if it may be late");
  });

  it("a split shipment names every package once", async () => {
    const p = (n: string, carrier = "ups") => ({ carrier, trackingNumber: n, status: null, estimatedDeliveryDate: null, trackingUrl: null });
    const r = await run([gift(1, { packages: [p("1Z1"), p("9400", "usps"), p("1Z1")] })]);
    expect(r.texts[0]).toContain("has shipped in 2 packages.");
    expect(r.texts[0]).toContain("Track package 1: https://www.ups.com/track?tracknum=1Z1");
    expect(r.texts[0]).toContain("Track package 2: https://tools.usps.com/go/TrackConfirmAction?tLabels=9400");
  });

  it("one email per round: gifts of different rounds each get their own", async () => {
    const r = await run([gift(1, { title: "Blanket" }), gift(2, { title: "Lamp" })]);
    expect(r.sent).toBe(2);
    expect(r.texts.map((t) => t.match(/The (\w+) for/)![1])).toEqual(["Blanket", "Lamp"]);
  });

  /** A second gift in gift(1)'s round. */
  const sibling = (o: Partial<TrackingCandidate> = {}) => gift(1, { orderId: "00000000-0000-0000-0000-000000000299", title: "Lamp", ...o });
  const keys = () => [`shipped:${gift(1).orderId}`, `shipped:${sibling().orderId}`];

  it("two gifts of one round shipped and untold: one email listing both, both keys claimed (ALL-219)", async () => {
    const r = await run([gift(1, { title: "Blanket" }), sibling({ estDeliveryDate: "2030-12-28" })]);
    expect(r.sent).toBe(1);
    expect(r.texts[0]).toContain("Your two gifts for Mary's Christmas on");
    expect(r.texts[0]).toContain("Blanket");
    expect(r.texts[0]).toMatch(/Lamp[^]*?after Mary's Christmas/);
    expect(r.texts[0]).toContain("See Mary's gifts: https://giftsaf.test/rounds/");
    expect([...r.told].sort()).toEqual(keys().sort());
    expect(named("tracking.shipped_sent").slice(-2).map((e) => e.order_id)).toEqual([gift(1).orderId, sibling().orderId]);
  });

  it("one already told: the other gets a one-gift email", async () => {
    const told = new Set<string>([`shipped:${gift(1).orderId}`]);
    const r = await run([gift(1, { title: "Blanket" }), sibling()], { told });
    expect(r.sent).toBe(1);
    expect(r.texts[0]).toContain("The Lamp for Mary's Christmas");
  });

  it("a refused email gives back every key it claimed; a throw keeps them all", async () => {
    const told = new Set<string>();
    expect((await run([gift(1), sibling()], { told, refuse: true })).sent).toBe(0);
    expect(told.size).toBe(0);
    expect((await run([gift(1), sibling()], { told, throws: true })).texts).toHaveLength(1);
    expect([...told].sort()).toEqual(keys().sort());
    expect((await run([gift(1), sibling()], { told })).sent).toBe(0);
  });

  it("a gift with every package delivered keeps its key and is left out; the other is still told", async () => {
    const delivered = { carrier: "ups", trackingNumber: "1Z1", status: "delivered", estimatedDeliveryDate: null, trackingUrl: null };
    const r = await run([gift(1, { title: "Blanket", packages: [delivered] }), sibling()]);
    expect(r.sent).toBe(1);
    expect(r.texts[0]).toContain("The Lamp for Mary's Christmas");
    expect(r.texts[0]).not.toContain("Blanket");
    expect([...r.told].sort()).toEqual(keys().sort());
  });

  it("uses Zinc's https link, says the store's range when there's no estimate, and leaves out a day that's passed", async () => {
    const zinc = await run([
      gift(1, {
        estDeliveryDate: null,
        placedAt: "2030-11-28T15:00:00Z",
        handlingDaysMax: 2,
        deliveryDaysMax: 5,
        packages: [{ carrier: "amazon logistics", trackingNumber: "TBA1", status: null, estimatedDeliveryDate: null, trackingUrl: "https://track.zinc.test/TBA1" }],
      }),
    ]);
    expect(zinc.texts[0]).toContain("has shipped with Amazon Logistics.");
    expect(zinc.texts[0]).toContain("Track the package: https://track.zinc.test/TBA1");
    expect(zinc.texts[0]).toContain("It usually arrives by");

    const past = await run([gift(1, { estDeliveryDate: "2030-11-30" })]);
    expect(past.texts[0]).not.toContain("expected");
  });

  it("still tells a shipped gift with no tracking yet, saying so", async () => {
    const r = await run([gift(1, { packages: [] })]);
    expect(r.sent).toBe(1);
    expect(r.texts[0]).toContain("has shipped.");
    expect(r.texts[0]).toContain("There's no tracking link for it.");
  });
});
