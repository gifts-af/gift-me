import { beforeEach, describe, expect, it, vi } from "vitest";

// Buy and Buy now's server actions, for every page that buys a gift from a person's list (T104).
// Every input is checked before any work (E4): the target names a person and a gift on their
// list, and the buyer is always the session's user. The person must be the buyer's (checked here
// for the name, and again by the concierge) and the gift shared with them (the concierge's
// readContext, and buy_list_gift). checkGift and buyGift are faked here;
// list-buy-db.test.ts runs them on the real database, and list-buy.spec.ts runs this whole path.
const revalidatePath = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("server-only", () => ({}));
const logEvent = vi.fn();
vi.mock("@/lib/log", () => ({ logEvent, errorFields: () => ({}) }));
let sessionUser: string | null = "u1";
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getClaims: async () => ({ data: sessionUser ? { claims: { sub: sessionUser } } : null }) } }),
}));
// The admin client's reads, by table: the person's name and the occasion's kind, with the filters each was read by.
const occasionKind = vi.fn(async () => ({ data: { kind: "christmas" }, error: null }));
const personRow = vi.fn(async (): Promise<{ data: { name: string } | null; error: null }> => ({ data: { name: "Jennifer" }, error: null }));
const filters: Record<string, unknown[][]> = {};
function query(table: string) {
  const q = {
    select: () => q,
    eq: (...a: unknown[]) => ((filters[table] ??= []).push(["eq", ...a]), q),
    is: (...a: unknown[]) => ((filters[table] ??= []).push(["is", ...a]), q),
    maybeSingle: () => (table === "people" ? personRow() : occasionKind()),
  };
  return q;
}
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: (table: string) => query(table), schema: () => ({ from: (table: string) => query(table) }) }),
}));
const lookupWiring = vi.fn(async (): Promise<unknown> => ({ http: {}, key: "k" }));
vi.mock("@/lib/wiring", () => ({
  buyingWiring: async () => ({ purchase: { db: {}, settings: { feeCents: 100, marginPct: 10 } } }),
  lookupWiring: () => lookupWiring(),
  settingInt: async () => 200,
}));
const checkGift = vi.fn();
const saveCardPhone = vi.fn(async (...args: unknown[]) => (void args, "ok"));
const buyGift = vi.fn();
const quoteGift = vi.fn();
vi.mock("@/modules/concierge", () => ({
  checkGift,
  buyGift,
  quoteGift,
  costRecorder: () => async () => {},
  saveCardPhone: (...args: unknown[]) => saveCardPhone(...args),
  listBuyRefusalText: (r: { error: string }, o: { name: string; occasion: string | null }) => `${r.error}:${o.name}:${o.occasion}`,
}));

const { buyGiftAction, checkGiftAction, quoteGiftAction } = await import("../actions");

const TOKEN = "11111111-1111-4111-8111-111111111111";
const ITEM = "22222222-2222-4222-8222-222222222222";
const OCCASION = "33333333-3333-4333-8333-333333333333";
const CHECK = "44444444-4444-4444-8444-444444444444";
const PERSON = "55555555-5555-4555-8555-555555555555";
const OTHER_PERSON = "66666666-6666-4666-8666-666666666666";
const TARGET = { kind: "list" as const, personId: PERSON, itemId: ITEM };
const SHARE = `/share/${TOKEN}`;

const view = { checkId: CHECK, gift: { source: { kind: "list", listItemId: ITEM } }, occasions: [{ occasionId: OCCASION, kind: "christmas", blocked: "needs_you", roundId: "r1" }] };

function form(over: Record<string, string | null> = {}) {
  const f = new FormData();
  const fields: Record<string, string | null> = {
    kind: "list",
    personId: PERSON,
    itemId: ITEM,
    entry: "share",
    path: SHARE,
    occasionId: OCCASION,
    checkId: CHECK,
    shownMaxCents: "6400",
    shipTo: "recipient",
    note: "",
    ...over,
  };
  for (const [k, v] of Object.entries(fields)) if (v !== null) f.set(k, v);
  return f;
}

/** The one event each tap logs. */
const tapEvent = (name: string) => logEvent.mock.calls.find(([n]) => n === name)?.[1];

beforeEach(() => {
  vi.clearAllMocks();
  for (const k of Object.keys(filters)) delete filters[k];
  sessionUser = "u1";
  personRow.mockResolvedValue({ data: { name: "Jennifer" }, error: null });
  checkGift.mockResolvedValue(view);
  buyGift.mockResolvedValue({ ok: true, roundId: "r1", outcome: { orderId: "o1", title: "Cookie butter", status: "ordered", reason: null } });
  quoteGift.mockResolvedValue({ ok: true, quote: QUOTE, neverMoreThanCents: 6400, taxSource: "state" });
});

const QUOTE = { priceCents: 5000, shippingCents: 0, taxCents: 477, goodsCents: 5477, feeCents: 344, totalCents: 5821 };

describe("checkGiftAction (Buy)", () => {
  it("checks the gift for the session's user and the target's person, with every blocked occasion's words", async () => {
    const r = await checkGiftAction(TARGET, undefined, "share");
    expect(checkGift).toHaveBeenCalledWith({ userId: "u1", personId: PERSON, source: { kind: "list", listItemId: ITEM } }, expect.anything());
    expect(r).toEqual({ ok: true, view, personName: "Jennifer", giftMessageMax: 200, blockedText: { [OCCASION]: "needs_you:Jennifer:christmas" } });
  });

  it("reads the person's name only from the buyer's own people", async () => {
    await checkGiftAction(TARGET, undefined, "share");
    expect(filters.people).toEqual(expect.arrayContaining([["eq", "id", PERSON], ["eq", "user_id", "u1"], ["is", "deleted_at", null]]));
  });

  it("passes the occasion asked for", async () => {
    await checkGiftAction(TARGET, OCCASION, "round");
    expect(checkGift).toHaveBeenCalledWith({ userId: "u1", personId: PERSON, source: { kind: "list", listItemId: ITEM }, occasionId: OCCASION }, expect.anything());
  });

  it.each([
    ["a bad person id", { ...TARGET, personId: "../x" }, undefined, "share"],
    ["a bad gift id", { ...TARGET, itemId: "1; drop" }, undefined, "share"],
    ["a bad occasion id", TARGET, "nope", "share"],
    ["an unknown kind", { kind: "round", personId: PERSON, itemId: ITEM }, undefined, "share"],
    ["a saved gift named by a list gift's field", { kind: "saved", personId: PERSON, itemId: ITEM }, undefined, "saved"],
    ["a bad saved gift id", { kind: "saved", personId: PERSON, savedGiftId: "x" }, undefined, "saved"],
    ["an idea with an extra field", { kind: "idea", personId: PERSON, ideaId: ITEM, itemId: ITEM }, undefined, "ideas"],
    ["a token for a target", { kind: "list", token: TOKEN, itemId: ITEM }, undefined, "share"],
    ["no target", null, undefined, "share"],
    ["an unknown entry point", TARGET, undefined, "email"],
    ["no entry point", TARGET, undefined, undefined],
  ])("refuses %s before any work", async (_, target, occasion, entry) => {
    expect(await checkGiftAction(target as never, occasion, entry as never)).toMatchObject({ ok: false, error: "bad_form", text: "Something changed. Reload the page." });
    expect(personRow).not.toHaveBeenCalled();
    expect(checkGift).not.toHaveBeenCalled();
  });

  it("an AI idea and a saved gift are checked as the direct buy, logged by source", async () => {
    await checkGiftAction({ kind: "idea", personId: PERSON, ideaId: ITEM }, undefined, "ideas");
    expect(checkGift).toHaveBeenLastCalledWith({ userId: "u1", personId: PERSON, source: { kind: "idea", ideaId: ITEM } }, expect.anything());
    expect(tapEvent("buy.check")).toEqual({ user_id: "u1", person_id: PERSON, source_id: ITEM, entry: "ideas", source: "idea", result: "opened" });
    vi.clearAllMocks();
    checkGift.mockResolvedValue(view);
    await checkGiftAction({ kind: "saved", personId: PERSON, savedGiftId: ITEM }, OCCASION, "saved");
    expect(checkGift).toHaveBeenLastCalledWith({ userId: "u1", personId: PERSON, source: { kind: "saved", savedGiftId: ITEM }, occasionId: OCCASION }, expect.anything());
    expect(tapEvent("buy.check")).toEqual({ user_id: "u1", person_id: PERSON, source_id: ITEM, entry: "saved", source: "saved", result: "opened" });
  });

  it("another user's saved gift is refused as not yours, by the concierge", async () => {
    checkGift.mockResolvedValue({ ok: false, error: "not_yours" });
    expect(await checkGiftAction({ kind: "saved", personId: PERSON, savedGiftId: ITEM }, undefined, "saved")).toEqual({ ok: false, error: "not_yours", text: "not_yours:Jennifer:null" });
  });

  it("refuses a signed-out caller", async () => {
    sessionUser = null;
    expect(await checkGiftAction(TARGET, undefined, "share")).toMatchObject({ ok: false, error: "session" });
    expect(checkGift).not.toHaveBeenCalled();
  });

  it("a forged person id (another user's person) is refused as not yours, with no lookup", async () => {
    personRow.mockResolvedValue({ data: null, error: null });
    expect(await checkGiftAction({ ...TARGET, personId: OTHER_PERSON }, undefined, "share")).toEqual({ ok: false, error: "not_yours", text: "not_yours::null" });
    expect(checkGift).not.toHaveBeenCalled();
  });

  it("a person of theirs whose list doesn't share this gift is refused as not shared, by the concierge", async () => {
    checkGift.mockResolvedValue({ ok: false, error: "not_shared" });
    expect(await checkGiftAction({ ...TARGET, personId: OTHER_PERSON }, undefined, "share")).toEqual({ ok: false, error: "not_shared", text: "not_shared:Jennifer:null" });
  });

  it("says why a refusal happened, in the AC's words", async () => {
    checkGift.mockResolvedValue({ ok: false, error: "no_address" });
    expect(await checkGiftAction(TARGET, undefined, "share")).toEqual({ ok: false, error: "no_address", text: "no_address:Jennifer:null" });
  });

  it("AC-15: logs one event with the entry point and source, ids and codes only", async () => {
    await checkGiftAction(TARGET, OCCASION, "round");
    expect(tapEvent("buy.check")).toEqual({ user_id: "u1", person_id: PERSON, list_item_id: ITEM, entry: "round", source: "list", result: "opened" });
    vi.clearAllMocks();
    checkGift.mockResolvedValue({ ok: false, error: "unsupported" });
    await checkGiftAction(TARGET, undefined, "box");
    expect(tapEvent("buy.check")).toEqual({ user_id: "u1", person_id: PERSON, list_item_id: ITEM, entry: "box", source: "list", result: "unsupported" });
  });

  it("a failure says try again, logged with the entry point", async () => {
    checkGift.mockRejectedValueOnce(new Error("db down"));
    expect(await checkGiftAction(TARGET, undefined, "share")).toEqual({ ok: false, error: "unavailable", text: "unavailable:Jennifer:null" });
    expect(logEvent).toHaveBeenCalledWith("list_buy.check_failed", { user_id: "u1", person_id: PERSON, list_item_id: ITEM, entry: "share" });
  });
});

describe("buyGiftAction (Buy now)", () => {
  it("buys for the session's user and the target's person, with the page's choices, and refreshes the page it came from", async () => {
    const r = await buyGiftAction(form({ over: "1", shipTo: "buyer", note: " Happy birthday " }));
    expect(buyGift).toHaveBeenCalledWith(
      {
        userId: "u1",
        personId: PERSON,
        source: { kind: "list", listItemId: ITEM },
        occasionId: OCCASION,
        checkId: CHECK,
        overBudgetConfirmed: true,
        shownMaxCents: 6400,
        shipTo: { kind: "buyer" },
        giftMessage: " Happy birthday ",
      },
      expect.anything(),
    );
    expect(r).toEqual({ ok: true, roundId: "r1", outcome: expect.objectContaining({ status: "ordered" }), occasion: "christmas" });
    expect(revalidatePath).toHaveBeenCalledWith(SHARE);
  });

  it("refreshes only a page that buys: any other path is ignored", async () => {
    await buyGiftAction(form({ path: "/settings" }));
    expect(buyGift).toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("never takes a user from the form", async () => {
    await buyGiftAction(form({ userId: "someone-else" }));
    expect(buyGift).toHaveBeenCalledWith(expect.objectContaining({ userId: "u1", personId: PERSON }), expect.anything());
  });

  it("a forged person id (another user's person) is refused as not yours, with nothing bought", async () => {
    personRow.mockResolvedValue({ data: null, error: null });
    expect(await buyGiftAction(form({ personId: OTHER_PERSON }))).toEqual({ ok: false, error: "not_yours", text: "not_yours::null" });
    expect(buyGift).not.toHaveBeenCalled();
  });

  it("a person of theirs whose list doesn't share this gift is refused as not shared, by the concierge", async () => {
    buyGift.mockResolvedValue({ ok: false, error: "not_shared" });
    expect(await buyGiftAction(form({ personId: OTHER_PERSON }))).toEqual({ ok: false, error: "not_shared", text: "not_shared:Jennifer:christmas" });
  });

  it.each([
    ["idea", { kind: "idea", ideaId: ITEM }],
    ["saved", { kind: "saved", savedGiftId: ITEM }],
  ])("buys a %s target as the direct buy, logged by source", async (kind, source) => {
    await buyGiftAction(form({ kind, entry: kind === "idea" ? "ideas" : "saved", path: `/people/${PERSON}/${kind === "idea" ? "ideas" : "saved-gifts"}` }));
    expect(buyGift).toHaveBeenCalledWith(expect.objectContaining({ userId: "u1", personId: PERSON, source }), expect.anything());
    expect(tapEvent("buy.buy_now")).toMatchObject({ source_id: ITEM, source: kind, result: "ordered" });
    expect(revalidatePath).toHaveBeenCalledWith(`/people/${PERSON}/${kind === "idea" ? "ideas" : "saved-gifts"}`);
  });

  it("another user's saved gift is refused as not yours by the concierge, with nothing bought", async () => {
    buyGift.mockResolvedValue({ ok: false, error: "not_yours" });
    expect(await buyGiftAction(form({ kind: "saved" }))).toEqual({ ok: false, error: "not_yours", text: "not_yours:Jennifer:christmas" });
  });

  it("without Buy anyway, isn't over-budget confirmed", async () => {
    await buyGiftAction(form());
    expect(buyGift).toHaveBeenCalledWith(expect.objectContaining({ overBudgetConfirmed: false, giftMessage: null, shipTo: { kind: "recipient" } }), expect.anything());
  });

  it.each([
    ["no check id", { checkId: null }],
    ["a bad check id", { checkId: "x" }],
    ["no occasion", { occasionId: null }],
    ["another address", { shipTo: "other" }],
    ["a huge note", { note: "x".repeat(2001) }],
    ["an unknown kind", { kind: "round" }],
    ["no gift id", { itemId: null }],
    ["no person", { personId: null }],
    ["a bad person id", { personId: "x" }],
    ["no entry point", { entry: null }],
    ["an unknown entry point", { entry: "email" }],
  ])("refuses %s before any work", async (_, over) => {
    expect(await buyGiftAction(form(over))).toMatchObject({ ok: false, error: "bad_form" });
    expect(buyGift).not.toHaveBeenCalled();
  });

  // An address typed in the sheet's "Where should it go?" dialog, as putShipTo writes it.
  const TYPED = { firstName: "Jordan", lastName: "Lee", line1: "12 Elm St", line2: "", city: "Portland", state: "OR", zip: "97201" };

  it.each(["recipient", "buyer"] as const)("buyGiftAction passes a typed address for the person and for me (%s)", async (kind) => {
    await buyGiftAction(form({ shipTo: kind, ...TYPED }));
    expect(buyGift).toHaveBeenCalledWith(expect.objectContaining({ shipTo: { kind, address: TYPED } }), expect.anything());
  });

  it("without line1 it sends no address", async () => {
    await buyGiftAction(form({ shipTo: "buyer" }));
    expect(buyGift).toHaveBeenCalledWith(expect.objectContaining({ shipTo: { kind: "buyer" } }), expect.anything());
  });

  it.each([
    ["shipTo=other with an address", { shipTo: "other", ...TYPED }],
    ["address fields with no line1", { ...TYPED, line1: null }],
    ["a typed address asking to save to the person", { ...TYPED, saveToPerson: "1" }],
    ["a huge address field", { ...TYPED, city: "x".repeat(201) }],
  ])("refuses %s as bad_form before any work", async (_, over) => {
    expect(await buyGiftAction(form(over))).toMatchObject({ ok: false, error: "bad_form" });
    expect(personRow).not.toHaveBeenCalled();
    expect(buyGift).not.toHaveBeenCalled();
  });

  it("the address is never logged", async () => {
    await buyGiftAction(form({ ...TYPED }));
    buyGift.mockResolvedValueOnce({ ok: false, error: "no_address" });
    await buyGiftAction(form({ ...TYPED }));
    expect(tapEvent("buy.buy_now")).toEqual({ user_id: "u1", person_id: PERSON, list_item_id: ITEM, entry: "share", source: "list", result: "ordered", round_id: "r1" });
    const logged = JSON.stringify(logEvent.mock.calls);
    for (const text of ["Jordan", "Lee", "Elm", "Portland", "97201"]) expect(logged).not.toContain(text);
  });

  it("a refusal says why with the occasion picked, and keeps its fresh figures", async () => {
    buyGift.mockResolvedValue({ ok: false, error: "price_changed", view });
    expect(await buyGiftAction(form())).toEqual({
      ok: false,
      error: "price_changed",
      text: "price_changed:Jennifer:christmas",
      opened: { ok: true, view, personName: "Jennifer", giftMessageMax: 200, blockedText: { [OCCASION]: "needs_you:Jennifer:christmas" } },
    });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("needs you first: links to the round", async () => {
    buyGift.mockResolvedValue({ ok: false, error: "needs_you", roundId: "r9" });
    expect(await buyGiftAction(form())).toEqual({ ok: false, error: "needs_you", text: "needs_you:Jennifer:christmas", roundId: "r9" });
  });

  it("AC-15: logs one event with the entry point and source, ids and codes only, never the note", async () => {
    await buyGiftAction(form({ entry: "ideas", path: `/people/${PERSON}/ideas`, note: "Love you" }));
    expect(tapEvent("buy.buy_now")).toEqual({ user_id: "u1", person_id: PERSON, list_item_id: ITEM, entry: "ideas", source: "list", result: "ordered", round_id: "r1" });
    vi.clearAllMocks();
    buyGift.mockResolvedValue({ ok: false, error: "claimed" });
    await buyGiftAction(form({ entry: "round" }));
    expect(tapEvent("buy.buy_now")).toEqual({ user_id: "u1", person_id: PERSON, list_item_id: ITEM, entry: "round", source: "list", result: "claimed" });
    expect(JSON.stringify(logEvent.mock.calls)).not.toContain("Love you");
  });

  it("saves the phone the page asked for before buying, as the round's Buy page does", async () => {
    const order: string[] = [];
    saveCardPhone.mockImplementationOnce(async () => (order.push("phone"), "ok"));
    buyGift.mockImplementationOnce(async () => (order.push("buy"), { ok: true, roundId: "r1", outcome: { orderId: "o1", title: "x", status: "ordered", reason: null } }));
    await buyGiftAction(form({ phone: "(555) 123-4567" }));
    expect(saveCardPhone).toHaveBeenCalledWith(expect.anything(), "u1", "(555) 123-4567");
    expect(order).toEqual(["phone", "buy"]);
  });

  it("a phone that isn't one is refused before buying", async () => {
    saveCardPhone.mockResolvedValueOnce("bad_phone");
    expect(await buyGiftAction(form({ phone: "12" }))).toEqual({ ok: false, error: "bad_phone", text: "bad_phone:Jennifer:christmas" });
    expect(buyGift).not.toHaveBeenCalled();
  });

  it("saves no phone when the page sent none", async () => {
    await buyGiftAction(form());
    expect(saveCardPhone).not.toHaveBeenCalled();
  });

  it("a failure saving the phone says try again, since nothing was bought", async () => {
    saveCardPhone.mockRejectedValueOnce(new Error("db down"));
    expect(await buyGiftAction(form({ phone: "(555) 123-4567" }))).toEqual({ ok: false, error: "unavailable", text: "unavailable:Jennifer:christmas" });
    expect(buyGift).not.toHaveBeenCalled();
    // Ids only (E6): never the phone.
    expect(logEvent).toHaveBeenCalledWith("list_buy.phone_failed", { user_id: "u1", person_id: PERSON, list_item_id: ITEM, entry: "share" });
    expect(JSON.stringify(logEvent.mock.calls)).not.toContain("123-4567");
  });

  it("a failure finding the person says try again, since nothing was tried", async () => {
    personRow.mockRejectedValueOnce(new Error("db down"));
    expect(await buyGiftAction(form())).toMatchObject({ ok: false, error: "unavailable" });
    expect(buyGift).not.toHaveBeenCalled();
  });

  it("refuses a huge phone field before any work", async () => {
    expect(await buyGiftAction(form({ phone: "5".repeat(41) }))).toMatchObject({ ok: false, error: "bad_form" });
    expect(saveCardPhone).not.toHaveBeenCalled();
  });

  it("a failure before anything is bought says try again, not check your gifts", async () => {
    lookupWiring.mockRejectedValueOnce(new Error("vault down"));
    expect(await buyGiftAction(form())).toEqual({ ok: false, error: "unavailable", text: "unavailable:Jennifer:null" });
    expect(buyGift).not.toHaveBeenCalled();
  });
});

describe("quoteGiftAction (the Buy page's figures at another ship-to)", () => {
  const TYPED = { firstName: "Rowan", lastName: "Quill", line1: "7 Juniper Ave", line2: "", city: "New York", state: "NY", zip: "10001" };
  /** What the sheet sends: the gift, the check, and putShipTo's fields. */
  function quoteForm(over: Record<string, string | null> = {}) {
    const f = new FormData();
    const fields: Record<string, string | null> = { kind: "list", personId: PERSON, itemId: ITEM, checkId: CHECK, shipTo: "recipient", ...over };
    for (const [k, v] of Object.entries(fields)) if (v !== null) f.set(k, v);
    return f;
  }

  it("quoteGiftAction validates the form, needs a session, and returns the quote", async () => {
    const r = await quoteGiftAction(quoteForm({ ...TYPED }));
    expect(quoteGift).toHaveBeenCalledWith(
      { userId: "u1", personId: PERSON, source: { kind: "list", listItemId: ITEM }, checkId: CHECK, shipTo: { kind: "recipient", address: TYPED } },
      expect.anything(),
    );
    // No tax source: the page never needs to know how the rate was found.
    expect(r).toEqual({ ok: true, quote: QUOTE, neverMoreThanCents: 6400 });

    await quoteGiftAction(quoteForm({ kind: "saved", shipTo: "buyer" }));
    expect(quoteGift).toHaveBeenLastCalledWith(expect.objectContaining({ source: { kind: "saved", savedGiftId: ITEM }, shipTo: { kind: "buyer" } }), expect.anything());

    sessionUser = null;
    expect(await quoteGiftAction(quoteForm())).toMatchObject({ ok: false, error: "session" });
  });

  it.each([
    ["no check id", { checkId: null }],
    ["a bad check id", { checkId: "x" }],
    ["another address", { shipTo: "other" }],
    ["address fields with no line1", { ...TYPED, line1: null }],
    ["a huge address field", { ...TYPED, city: "x".repeat(201) }],
    ["an unknown kind", { kind: "round" }],
    ["a bad person id", { personId: "x" }],
  ])("refuses %s as bad_form before any work", async (_, over) => {
    expect(await quoteGiftAction(quoteForm(over))).toMatchObject({ ok: false, error: "bad_form" });
    expect(personRow).not.toHaveBeenCalled();
    expect(quoteGift).not.toHaveBeenCalled();
  });

  it("a forged person id is refused as not yours, with nothing quoted", async () => {
    personRow.mockResolvedValue({ data: null, error: null });
    expect(await quoteGiftAction(quoteForm({ personId: OTHER_PERSON }))).toMatchObject({ ok: false, error: "not_yours" });
    expect(quoteGift).not.toHaveBeenCalled();
  });

  it("quoteGiftAction gives a refusal its words", async () => {
    quoteGift.mockResolvedValue({ ok: false, error: "no_address" });
    expect(await quoteGiftAction(quoteForm())).toEqual({ ok: false, error: "no_address", text: "no_address:Jennifer:null" });
  });

  it("a failure says try again, logged with ids only, never as a price change", async () => {
    quoteGift.mockRejectedValueOnce(new Error("Re-saving the price shown failed: reshow_list_buy_check: too_high"));
    expect(await quoteGiftAction(quoteForm({ ...TYPED }))).toEqual({ ok: false, error: "unavailable", text: "We couldn't price it for that address just now. Try again." });
    expect(logEvent).toHaveBeenCalledWith("list_buy.quote_failed", { user_id: "u1", person_id: PERSON, list_item_id: ITEM, check_id: CHECK });
    const logged = JSON.stringify(logEvent.mock.calls);
    for (const text of ["Rowan", "Juniper", "New York", "10001"]) expect(logged).not.toContain(text);
  });
});

describe("buyGiftAction sends the M the page shows", () => {
  it("buyGiftAction passes shownMaxCents", async () => {
    await buyGiftAction(form({ shownMaxCents: "6400" }));
    expect(buyGift).toHaveBeenCalledWith(expect.objectContaining({ shownMaxCents: 6400 }), expect.anything());
  });

  it("a form without shownMaxCents (a page from before the deploy) is bad_form, Reload the page, and buys nothing", async () => {
    expect(await buyGiftAction(form({ shownMaxCents: null }))).toEqual({ ok: false, error: "bad_form", text: "Something changed. Reload the page." });
    expect(buyGift).not.toHaveBeenCalled();
  });

  it.each(["0", "-1", "12.5", "abc", "9".repeat(12)])("refuses shownMaxCents %s as bad_form", async (v) => {
    expect(await buyGiftAction(form({ shownMaxCents: v }))).toMatchObject({ ok: false, error: "bad_form" });
    expect(buyGift).not.toHaveBeenCalled();
  });
});
