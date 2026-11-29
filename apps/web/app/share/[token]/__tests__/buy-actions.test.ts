import { beforeEach, describe, expect, it, vi } from "vitest";

// Buy and Buy now's server actions on a shared list (T104). Every input is checked before any
// work (E4); the buyer is the session's user and the person is the one the list is linked to,
// never anything the page sends. The concierge's checkListGift and buyFromList are faked here;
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
const occasionKind = vi.fn(async () => ({ data: { kind: "christmas" }, error: null }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    schema: () => ({ from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: occasionKind }) }) }) }) }),
  }),
}));
const lookupWiring = vi.fn(async (): Promise<unknown> => ({ http: {}, key: "k" }));
vi.mock("@/lib/wiring", () => ({
  buyingWiring: async () => ({ purchase: { db: {}, settings: { feeCents: 100, marginPct: 10 } } }),
  lookupWiring: () => lookupWiring(),
  settingInt: async () => 200,
}));
const getSharedList = vi.fn();
vi.mock("@/modules/lists", () => ({ getSharedList }));
const checkListGift = vi.fn();
const saveCardPhone = vi.fn(async (...args: unknown[]) => (void args, "ok"));
const buyFromList = vi.fn();
vi.mock("@/modules/concierge", () => ({
  checkListGift,
  buyFromList,
  costRecorder: () => async () => {},
  saveCardPhone: (...args: unknown[]) => saveCardPhone(...args),
  listBuyRefusalText: (r: { error: string }, o: { name: string; occasion: string | null }) => `${r.error}:${o.name}:${o.occasion}`,
}));

const { buyFromListAction, checkListGiftAction } = await import("../buy-actions");

const TOKEN = "11111111-1111-4111-8111-111111111111";
const ITEM = "22222222-2222-4222-8222-222222222222";
const OCCASION = "33333333-3333-4333-8333-333333333333";
const CHECK = "44444444-4444-4444-8444-444444444444";
const PERSON = "55555555-5555-4555-8555-555555555555";

const sharedList = (over: object = {}) => ({
  isOwner: false,
  viewer: { signedIn: true, name: "Aaron" },
  linkedPerson: { id: PERSON, name: "Jennifer" },
  items: [{ id: ITEM }],
  ...over,
});
const view = { checkId: CHECK, occasions: [{ occasionId: OCCASION, kind: "christmas", blocked: "needs_you", roundId: "r1" }] };

function form(over: Record<string, string | null> = {}) {
  const f = new FormData();
  const fields: Record<string, string | null> = { token: TOKEN, itemId: ITEM, occasionId: OCCASION, checkId: CHECK, shipTo: "recipient", note: "", ...over };
  for (const [k, v] of Object.entries(fields)) if (v !== null) f.set(k, v);
  return f;
}

beforeEach(() => {
  vi.clearAllMocks();
  sessionUser = "u1";
  getSharedList.mockResolvedValue(sharedList());
  checkListGift.mockResolvedValue(view);
  buyFromList.mockResolvedValue({ ok: true, roundId: "r1", outcome: { orderId: "o1", title: "Cookie butter", status: "ordered", reason: null } });
});

describe("checkListGiftAction (Buy)", () => {
  it("checks the gift for the session's user and the list's linked person, with every blocked occasion's words", async () => {
    const r = await checkListGiftAction(TOKEN, ITEM);
    expect(checkListGift).toHaveBeenCalledWith({ userId: "u1", personId: PERSON, listItemId: ITEM }, expect.anything());
    expect(r).toEqual({ ok: true, view, personName: "Jennifer", giftMessageMax: 200, blockedText: { [OCCASION]: "needs_you:Jennifer:christmas" } });
  });

  it("passes the occasion asked for", async () => {
    await checkListGiftAction(TOKEN, ITEM, OCCASION);
    expect(checkListGift).toHaveBeenCalledWith({ userId: "u1", personId: PERSON, listItemId: ITEM, occasionId: OCCASION }, expect.anything());
  });

  it.each([
    ["a bad token", "../x", ITEM, undefined],
    ["a bad gift id", TOKEN, "1; drop", undefined],
    ["a bad occasion id", TOKEN, ITEM, "nope"],
  ])("refuses %s before any work", async (_, token, item, occasion) => {
    expect(await checkListGiftAction(token, item, occasion)).toMatchObject({ ok: false, error: "bad_form", text: "Something changed. Reload the page." });
    expect(getSharedList).not.toHaveBeenCalled();
    expect(checkListGift).not.toHaveBeenCalled();
  });

  it("refuses a signed-out caller", async () => {
    sessionUser = null;
    expect(await checkListGiftAction(TOKEN, ITEM)).toMatchObject({ ok: false, error: "session" });
    expect(checkListGift).not.toHaveBeenCalled();
  });

  it.each([
    ["the list's owner", { isOwner: true }],
    ["a list linked to nobody of theirs", { linkedPerson: null }],
    ["a gift not on the list", { items: [] }],
  ])("refuses %s with no lookup", async (_, over) => {
    getSharedList.mockResolvedValue(sharedList(over));
    expect(await checkListGiftAction(TOKEN, ITEM)).toMatchObject({ ok: false });
    expect(checkListGift).not.toHaveBeenCalled();
  });

  it("says why a refusal happened, in the AC's words", async () => {
    checkListGift.mockResolvedValue({ ok: false, error: "no_address" });
    expect(await checkListGiftAction(TOKEN, ITEM)).toEqual({ ok: false, error: "no_address", text: "no_address:Jennifer:null" });
  });
});

describe("buyFromListAction (Buy now)", () => {
  it("buys for the session's user and the linked person, with the page's choices", async () => {
    const r = await buyFromListAction(form({ over: "1", shipTo: "buyer", note: " Happy birthday " }));
    expect(buyFromList).toHaveBeenCalledWith(
      {
        userId: "u1",
        personId: PERSON,
        listItemId: ITEM,
        occasionId: OCCASION,
        checkId: CHECK,
        overBudgetConfirmed: true,
        shipTo: { kind: "buyer" },
        giftMessage: " Happy birthday ",
      },
      expect.anything(),
    );
    expect(r).toEqual({ ok: true, roundId: "r1", outcome: expect.objectContaining({ status: "ordered" }), occasion: "christmas" });
    expect(revalidatePath).toHaveBeenCalledWith(`/share/${TOKEN}`);
  });

  it("never takes a user or a person from the form", async () => {
    await buyFromListAction(form({ userId: "someone-else", personId: "66666666-6666-4666-8666-666666666666" }));
    expect(buyFromList).toHaveBeenCalledWith(expect.objectContaining({ userId: "u1", personId: PERSON }), expect.anything());
  });

  it("without Buy anyway, isn't over-budget confirmed", async () => {
    await buyFromListAction(form());
    expect(buyFromList).toHaveBeenCalledWith(expect.objectContaining({ overBudgetConfirmed: false, giftMessage: null, shipTo: { kind: "recipient" } }), expect.anything());
  });

  it.each([
    ["no check id", { checkId: null }],
    ["a bad check id", { checkId: "x" }],
    ["no occasion", { occasionId: null }],
    ["another address", { shipTo: "other" }],
    ["a huge note", { note: "x".repeat(2001) }],
  ])("refuses %s before any work", async (_, over) => {
    expect(await buyFromListAction(form(over))).toMatchObject({ ok: false, error: "bad_form" });
    expect(buyFromList).not.toHaveBeenCalled();
  });

  it("a refusal says why with the occasion picked, and keeps its fresh figures", async () => {
    buyFromList.mockResolvedValue({ ok: false, error: "price_changed", view });
    expect(await buyFromListAction(form())).toEqual({
      ok: false,
      error: "price_changed",
      text: "price_changed:Jennifer:christmas",
      opened: { ok: true, view, personName: "Jennifer", giftMessageMax: 200, blockedText: { [OCCASION]: "needs_you:Jennifer:christmas" } },
    });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("needs you first: links to the round", async () => {
    buyFromList.mockResolvedValue({ ok: false, error: "needs_you", roundId: "r9" });
    expect(await buyFromListAction(form())).toEqual({ ok: false, error: "needs_you", text: "needs_you:Jennifer:christmas", roundId: "r9" });
  });

  it("saves the phone the page asked for before buying, as the round's Buy page does", async () => {
    const order: string[] = [];
    saveCardPhone.mockImplementationOnce(async () => (order.push("phone"), "ok"));
    buyFromList.mockImplementationOnce(async () => (order.push("buy"), { ok: true, roundId: "r1", outcome: { orderId: "o1", title: "x", status: "ordered", reason: null } }));
    await buyFromListAction(form({ phone: "(555) 123-4567" }));
    expect(saveCardPhone).toHaveBeenCalledWith(expect.anything(), "u1", "(555) 123-4567");
    expect(order).toEqual(["phone", "buy"]);
  });

  it("a phone that isn't one is refused before buying", async () => {
    saveCardPhone.mockResolvedValueOnce("bad_phone");
    expect(await buyFromListAction(form({ phone: "12" }))).toEqual({ ok: false, error: "bad_phone", text: "bad_phone:Jennifer:christmas" });
    expect(buyFromList).not.toHaveBeenCalled();
  });

  it("saves no phone when the page sent none", async () => {
    await buyFromListAction(form());
    expect(saveCardPhone).not.toHaveBeenCalled();
  });

  it("a failure saving the phone says try again, since nothing was bought", async () => {
    saveCardPhone.mockRejectedValueOnce(new Error("db down"));
    expect(await buyFromListAction(form({ phone: "(555) 123-4567" }))).toEqual({ ok: false, error: "unavailable", text: "unavailable:Jennifer:christmas" });
    expect(buyFromList).not.toHaveBeenCalled();
    // Ids only (E6): never the phone.
    expect(logEvent).toHaveBeenCalledWith("list_buy.phone_failed", { user_id: "u1", list_item_id: ITEM });
    expect(JSON.stringify(logEvent.mock.calls)).not.toContain("555");
  });

  it("a failure finding the list says try again, since nothing was tried", async () => {
    getSharedList.mockRejectedValueOnce(new Error("db down"));
    expect(await buyFromListAction(form())).toMatchObject({ ok: false, error: "unavailable" });
    expect(buyFromList).not.toHaveBeenCalled();
  });

  it("refuses a huge phone field before any work", async () => {
    expect(await buyFromListAction(form({ phone: "5".repeat(41) }))).toMatchObject({ ok: false, error: "bad_form" });
    expect(saveCardPhone).not.toHaveBeenCalled();
  });

  it("a failure before anything is bought says try again, not check your gifts", async () => {
    lookupWiring.mockRejectedValueOnce(new Error("vault down"));
    expect(await buyFromListAction(form())).toEqual({ ok: false, error: "unavailable", text: "unavailable:Jennifer:null" });
    expect(buyFromList).not.toHaveBeenCalled();
  });
});
