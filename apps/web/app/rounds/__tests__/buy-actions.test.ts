import { beforeEach, describe, expect, it, vi } from "vitest";

// buyAction's input checks (ALL-29 Task 12): malformed input is refused before the session or
// any money path is touched. The real action runs in the round journeys (Task 13).
const { createClient, approveAndBuy, quoteFailedOrder, replaceFailedOrder, costRecorder, createAdminClient, recorder, buyingWiring, lookupWiring, replacementMaxCents, saveCardPhone, quoteRound, roundDbDeps } = vi.hoisted(() => ({
  quoteRound: vi.fn(),
  roundDbDeps: vi.fn(),
  saveCardPhone: vi.fn(),
  createClient: vi.fn(),
  approveAndBuy: vi.fn(),
  quoteFailedOrder: vi.fn(),
  replaceFailedOrder: vi.fn(),
  costRecorder: vi.fn(),
  createAdminClient: vi.fn(),
  recorder: vi.fn(),
  buyingWiring: vi.fn(),
  lookupWiring: vi.fn(),
  replacementMaxCents: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient }));
vi.mock("@/lib/wiring", () => ({ buyingWiring, lookupWiring, roundDbDeps }));
vi.mock("@/modules/concierge", () => ({ approveAndBuy, quoteFailedOrder, quoteRound, replaceFailedOrder, replacementMaxCents, costRecorder, saveCardPhone, MAX_BUDGET_CENTS: 1 }));

import { buyAction, checkPriceAction, quoteAction, replaceAction } from "../actions";

const ROUND = "00000000-0000-4000-8000-000000000001";
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function form(o: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
}

beforeEach(() => {
  vi.clearAllMocks();
  costRecorder.mockReturnValue(recorder);
});

describe("buyAction input", () => {
  it("refuses more than 50 ideas before reading the session", async () => {
    const ideas = Array.from({ length: 51 }, (_, i) => id(i + 2)).join(",");
    expect(await buyAction(ROUND, form({ ideas }))).toEqual({ ok: false, error: "bad_form" });
    expect(createClient).not.toHaveBeenCalled();
    expect(approveAndBuy).not.toHaveBeenCalled();
  });

  it("refuses a gift note over 2000 characters before reading the session", async () => {
    expect(await buyAction(ROUND, form({ ideas: id(2), note: "x".repeat(2001) }))).toEqual({ ok: false, error: "bad_form" });
    expect(createClient).not.toHaveBeenCalled();
  });
});

describe("an address typed on the buy screen (ALL-213 AC-6c, AC-6d)", () => {
  const signedIn = () => createClient.mockResolvedValue({ auth: { getClaims: async () => ({ data: { claims: { sub: "u1" } } }) } });
  const TYPED = { firstName: "Sam", lastName: "Rivera", line1: "44 Elm St", line2: "", city: "Austin", state: "TX", zip: "78701" };

  it("buyAction passes a typed address for the person and for me", async () => {
    signedIn();
    buyingWiring.mockResolvedValue({ engine: {}, purchase: {} });
    approveAndBuy.mockResolvedValue({ ok: false, error: "busy" });
    for (const shipTo of ["recipient", "buyer"] as const) {
      approveAndBuy.mockClear();
      await buyAction(ROUND, form({ ideas: id(2), shipTo, ...TYPED }));
      expect(approveAndBuy.mock.calls[0][0].shipTo).toEqual({ kind: shipTo, address: TYPED });
      // Without the fields it's the saved address, as before.
      approveAndBuy.mockClear();
      await buyAction(ROUND, form({ ideas: id(2), shipTo }));
      expect(approveAndBuy.mock.calls[0][0].shipTo).toEqual({ kind: shipTo });
    }
    // A missing field is sent empty, for the module's address check to refuse.
    approveAndBuy.mockClear();
    const noZip = form({ ideas: id(2), shipTo: "recipient", ...TYPED });
    noZip.delete("zip");
    await buyAction(ROUND, noZip);
    expect(approveAndBuy.mock.calls[0][0].shipTo).toEqual({ kind: "recipient", address: { ...TYPED, zip: "" } });
  });

  it("replaceAction refuses a forged typed address for the person or me, before the session", async () => {
    for (const shipTo of ["recipient", "buyer"]) {
      expect(await replaceAction(ROUND, id(2), form({ ideaId: id(3), shipTo, ...TYPED }))).toEqual({ ok: false, error: "bad_form" });
    }
    expect(createClient).not.toHaveBeenCalled();
    expect(replaceFailedOrder).not.toHaveBeenCalled();

    // The fix page's own choices still go through.
    signedIn();
    buyingWiring.mockResolvedValue({ engine: {}, purchase: {} });
    lookupWiring.mockResolvedValue({ key: "k" });
    replaceFailedOrder.mockResolvedValue({ ok: false, error: "busy" });
    await replaceAction(ROUND, id(2), form({ ideaId: id(3), shipTo: "recipient" }));
    await replaceAction(ROUND, id(2), form({ ideaId: id(3), shipTo: "other", ...TYPED, saveToPerson: "1" }));
    expect(replaceFailedOrder.mock.calls.map((c) => c[0].shipTo)).toEqual([
      { kind: "recipient" },
      { kind: "other", address: TYPED, saveToPerson: true },
    ]);
  });
});

// The quote itself is tested on the real database (quote-db.test.ts); this checks the action's
// input checks and what it hands on and gives back.
describe("quoteAction: a card buyer's figures for a ship-to", () => {
  const signedIn = () => createClient.mockResolvedValue({ auth: { getClaims: async () => ({ data: { claims: { sub: "u1" } } }) } });
  const TYPED = { firstName: "Sam", lastName: "Rivera", line1: "44 Elm St", line2: "", city: "Albany", state: "NY", zip: "12207" };
  const QUOTE = {
    picks: [{ ideaId: id(2), taxCents: 477, goodsCents: 5477, estTotalCents: 5577, chargeCents: 5821 }],
    totalCents: 5821,
    capGoodsCents: 5477,
    neverMoreThanCents: 5821,
    fit: "within",
    taxSource: "state",
  };

  it("refuses a malformed form before reading the session", async () => {
    for (const bad of [
      form({ ideas: "not-an-id" }),
      form({ ideas: "" }),
      form({ ideas: Array.from({ length: 51 }, (_, i) => id(i + 2)).join(",") }),
      form({ ideas: id(2), shipTo: "elsewhere" }),
      form({ ideas: id(2), shipTo: "other", line1: "1 Main St" }),
    ]) {
      expect(await quoteAction(ROUND, bad)).toEqual({ ok: false, error: "bad_form" });
    }
    expect(await quoteAction("not-a-round", form({ ideas: id(2) }))).toEqual({ ok: false, error: "bad_form" });
    expect(createClient).not.toHaveBeenCalled();
    expect(quoteRound).not.toHaveBeenCalled();
  });

  it("signed out, it says so and quotes nothing", async () => {
    createClient.mockResolvedValue({ auth: { getClaims: async () => ({ data: null }) } });
    expect(await quoteAction(ROUND, form({ ideas: id(2) }))).toEqual({ ok: false, error: "session" });
    expect(quoteRound).not.toHaveBeenCalled();
  });

  it("passes the user, the ideas (once each) and the ship-to as buyAction reads it, and returns only the figures", async () => {
    signedIn();
    roundDbDeps.mockReturnValue({ db: "admin" });
    quoteRound.mockResolvedValue(QUOTE);
    const result = await quoteAction(ROUND, form({ ideas: `${id(2)},${id(2)}`, shipTo: "recipient", ...TYPED }));
    expect(quoteRound).toHaveBeenCalledWith({ db: "admin" }, { userId: "u1", roundId: ROUND, ideaIds: [id(2)], shipTo: { kind: "recipient", address: TYPED } });
    expect(result).toEqual({ ok: true, goodsFor: { [id(2)]: 5477 }, totalCents: 5821, fit: "within", capGoodsCents: 5477, neverMoreThanCents: 5821 });

    // Another address, and with no ship-to the person's own.
    quoteRound.mockClear();
    await quoteAction(ROUND, form({ ideas: id(2), shipTo: "other", ...TYPED, saveToPerson: "1" }));
    await quoteAction(ROUND, form({ ideas: id(2) }));
    expect(quoteRound.mock.calls.map((c) => c[1].shipTo)).toEqual([{ kind: "other", address: TYPED, saveToPerson: true }, { kind: "recipient" }]);
  });

  it("gives back the module's refusal", async () => {
    signedIn();
    for (const error of ["not_found", "bad_ideas", "no_address", "not_card"]) {
      quoteRound.mockResolvedValue(error);
      expect(await quoteAction(ROUND, form({ ideas: id(2) }))).toEqual({ ok: false, error });
    }
  });
});

describe("checkPriceAction", () => {
  it("with buying off here (no Zinc wiring) it says zinc_off and looks nothing up", async () => {
    createClient.mockResolvedValue({ auth: { getClaims: async () => ({ data: { claims: { sub: "u1" } } }) } });
    buyingWiring.mockResolvedValue({ engine: {}, purchase: null });
    expect(await checkPriceAction(ROUND, id(2))).toEqual({ ok: false, error: "zinc_off" });
    expect(lookupWiring).not.toHaveBeenCalled();
    expect(quoteFailedOrder).not.toHaveBeenCalled();
  });

  it("works out a Most you'll pay only for a card buyer: a wallet buyer's check reads nothing more", async () => {
    createClient.mockResolvedValue({ auth: { getClaims: async () => ({ data: { claims: { sub: "u1" } } }) } });
    buyingWiring.mockResolvedValue({ engine: {}, purchase: {} });
    lookupWiring.mockResolvedValue({ key: "k" });
    quoteFailedOrder.mockResolvedValue({ oldCents: 1, newCents: 2, byCard: false });
    expect(await checkPriceAction(ROUND, id(2))).toEqual({ ok: true, oldCents: 1, newCents: 2, maxCents: null });
    expect(replacementMaxCents).not.toHaveBeenCalled();

    quoteFailedOrder.mockResolvedValue({ oldCents: 1, newCents: 2, byCard: true });
    replacementMaxCents.mockResolvedValue(3);
    expect(await checkPriceAction(ROUND, id(2))).toEqual({ ok: true, oldCents: 1, newCents: 2, maxCents: 3 });
    expect(replacementMaxCents).toHaveBeenCalledTimes(1);
  });
});

describe("price-check cost recording", () => {
  const signedIn = () => createClient.mockResolvedValue({ auth: { getClaims: async () => ({ data: { claims: { sub: "u1" } } }) } });

  it("checkPriceAction gives the quote a recorder built on the service-role client", async () => {
    signedIn();
    buyingWiring.mockResolvedValue({ engine: {}, purchase: {} });
    lookupWiring.mockResolvedValue({ key: "k" });
    quoteFailedOrder.mockResolvedValue({ oldCents: 1, newCents: 2 });
    await checkPriceAction(ROUND, id(2));
    expect(costRecorder).toHaveBeenCalledWith(createAdminClient);
    expect(quoteFailedOrder.mock.calls[0][1]).toMatchObject({ recordCost: recorder });
  });

  it("replaceAction gives the re-buy a recorder built on the service-role client", async () => {
    signedIn();
    buyingWiring.mockResolvedValue({ engine: {}, purchase: { env: "test" } });
    lookupWiring.mockResolvedValue({ key: "k" });
    replaceFailedOrder.mockResolvedValue({ ok: false, error: "once" });
    await replaceAction(ROUND, id(2), form({ ideaId: id(3), shownTotalCents: "5000" }));
    expect(costRecorder).toHaveBeenCalledWith(createAdminClient);
    expect(replaceFailedOrder.mock.calls[0][1]).toMatchObject({ env: "test", recordCost: recorder });
  });
});

describe("replaceAction without the app's lookup key", () => {
  it("still hands a re-buy with a total shown to replaceFailedOrder, which refuses only a price rise (a card re-buy goes at its saved estimate)", async () => {
    createClient.mockResolvedValue({ auth: { getClaims: async () => ({ data: { claims: { sub: "u1" } } }) } });
    buyingWiring.mockResolvedValue({ engine: {}, purchase: { env: "test" } });
    lookupWiring.mockResolvedValue(null);
    replaceFailedOrder.mockResolvedValue({ ok: true, status: "held", reason: "paused" });
    expect(await replaceAction(ROUND, id(2), form({ ideaId: id(3), shownTotalCents: "2564", shownMaxCents: "2797" }))).toEqual({ ok: true, status: "held", reason: "paused" });
    expect(replaceFailedOrder).toHaveBeenCalledTimes(1);
    expect(replaceFailedOrder.mock.calls[0][0]).toMatchObject({ shownTotalCents: 2564, shownMaxCents: 2797 });
    expect(replaceFailedOrder.mock.calls[0][1]).toMatchObject({ lookup: null });
  });
});

describe("a card buyer's Most you'll pay (AC-4)", () => {
  const signedIn = () => createClient.mockResolvedValue({ auth: { getClaims: async () => ({ data: { claims: { sub: "u1" } } }) } });

  it("buyAction passes on the Most you'll pay the page showed", async () => {
    signedIn();
    buyingWiring.mockResolvedValue({ engine: {}, purchase: {} });
    approveAndBuy.mockResolvedValue({ ok: false, error: "busy" });
    await buyAction(ROUND, form({ ideas: id(2), shownMaxCents: "2797" }));
    expect(approveAndBuy.mock.calls[0][0]).toMatchObject({ shownMaxCents: 2797 });
  });

  it("buyAction sends none when the page showed none (a wallet buyer)", async () => {
    signedIn();
    buyingWiring.mockResolvedValue({ engine: {}, purchase: {} });
    approveAndBuy.mockResolvedValue({ ok: false, error: "busy" });
    await buyAction(ROUND, form({ ideas: id(2) }));
    expect(approveAndBuy.mock.calls[0][0]).not.toHaveProperty("shownMaxCents");
  });

  it("a malformed one is refused before the session", async () => {
    for (const bad of ["-1", "2.5", "abc"]) {
      expect(await buyAction(ROUND, form({ ideas: id(2), shownMaxCents: bad }))).toEqual({ ok: false, error: "bad_form" });
      expect(await replaceAction(ROUND, id(2), form({ ideaId: id(3), shownMaxCents: bad }))).toEqual({ ok: false, error: "bad_form" });
    }
    expect(createClient).not.toHaveBeenCalled();
  });

  it("replaceAction passes it on too", async () => {
    signedIn();
    buyingWiring.mockResolvedValue({ engine: {}, purchase: {} });
    lookupWiring.mockResolvedValue({ key: "k" });
    replaceFailedOrder.mockResolvedValue({ ok: false, error: "busy" });
    await replaceAction(ROUND, id(2), form({ ideaId: id(3), shownMaxCents: "3380" }));
    expect(replaceFailedOrder.mock.calls[0][0]).toMatchObject({ shownMaxCents: 3380 });
  });

  it("ALL-193 AC-5: the phone asked above Buy now is saved first, then the buy goes ahead", async () => {
    signedIn();
    buyingWiring.mockResolvedValue({ engine: {}, purchase: {} });
    saveCardPhone.mockResolvedValue("ok");
    approveAndBuy.mockResolvedValue({ ok: false, error: "busy" });
    await buyAction(ROUND, form({ ideas: id(2), phone: "(555) 123-4567" }));
    expect(saveCardPhone.mock.calls[0].slice(1)).toEqual(["u1", "(555) 123-4567"]);
    expect(saveCardPhone.mock.invocationCallOrder[0]).toBeLessThan(approveAndBuy.mock.invocationCallOrder[0]);
  });

  it("ALL-193 AC-5: a phone that isn't 10 digits buys nothing and says what to fix", async () => {
    signedIn();
    buyingWiring.mockResolvedValue({ engine: {}, purchase: {} });
    saveCardPhone.mockResolvedValue("bad_phone");
    expect(await buyAction(ROUND, form({ ideas: id(2), phone: "555" }))).toEqual({ ok: false, error: "bad_phone" });
    expect(approveAndBuy).not.toHaveBeenCalled();
    // Without a phone field nothing is saved.
    await buyAction(ROUND, form({ ideas: id(2) }));
    expect(saveCardPhone).toHaveBeenCalledTimes(1);
  });

  it("a failure saving the phone buys nothing and says try again, not check the gift's page", async () => {
    signedIn();
    buyingWiring.mockResolvedValue({ engine: {}, purchase: {} });
    saveCardPhone.mockRejectedValue(new Error("db down"));
    expect(await buyAction(ROUND, form({ ideas: id(2), phone: "(555) 123-4567" }))).toEqual({ ok: false, error: "try_again" });
    expect(approveAndBuy).not.toHaveBeenCalled();
  });

  it("checkPriceAction returns the Most you'll pay at today's price", async () => {
    signedIn();
    buyingWiring.mockResolvedValue({ engine: {}, purchase: {} });
    lookupWiring.mockResolvedValue({ key: "k" });
    quoteFailedOrder.mockResolvedValue({ oldCents: 2564, newCents: 2600, byCard: true });
    replacementMaxCents.mockResolvedValue(2840);
    expect(await checkPriceAction(ROUND, id(2))).toEqual({ ok: true, oldCents: 2564, newCents: 2600, maxCents: 2840 });
    expect(replacementMaxCents.mock.calls[0][1]).toEqual({ userId: "u1", roundId: ROUND, failedOrderId: id(2), totalCents: 2600 });
  });
});
