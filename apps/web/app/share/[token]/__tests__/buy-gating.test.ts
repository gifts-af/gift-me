import { describe, expect, it, vi } from "vitest";
import type { SharedListData } from "@/modules/lists";
import { listBuyFor } from "../list-buy-gate";

// Who sees Buy on a shared list (AC-1, AC-2) and which gifts read "Ordered" (AC-14a). The two
// reads are faked here; list-buy-shown-db.test.ts runs them on the real database (E5). Neither
// looks a price up: a price is only checked when Buy is tapped.

const USER = "11111111-2222-4333-8444-555555555555";
const gift = (id: string, o: { url?: string | null; claim?: { name: string; mine: boolean } | null } = {}) => ({
  id,
  name: `Gift ${id}`,
  priceCents: 1148,
  imageUrl: null,
  productUrl: o.url === undefined ? `https://www.amazon.com/dp/${id}` : o.url,
  asin: null,
  source: "manual",
  addedAt: 0,
  note: null,
  favorite: false,
  claim: o.claim ?? null,
});

function list(over: Partial<SharedListData> = {}): SharedListData {
  return {
    title: "My list",
    cardEnabled: true,
    ownerName: "Jennifer",
    linkedPerson: { id: "person-1", name: "Jennifer" },
    isOwner: false,
    viewer: { signedIn: true, name: "Aaron" },
    items: [
      gift("open"),
      gift("theirs", { claim: { name: "Sam", mine: false } }),
      gift("mine", { claim: { name: "Aaron", mine: true } }),
      gift("bought", { claim: { name: "Aaron", mine: true } }),
      gift("nolink", { url: null }),
    ],
    ...over,
  };
}

function reads(o: { open?: boolean; ordered?: string[] } = {}) {
  return {
    open: vi.fn(async () => o.open ?? true),
    ordered: vi.fn(async (_userId: string, ids: string[]) => (o.ordered ?? ["bought"]).filter((id) => ids.includes(id))),
  };
}

describe("listBuyFor", () => {
  it("AC-1: Buy on each linked gift nobody else claimed and not already ordered, for the linked person", async () => {
    const r = reads();
    expect(await listBuyFor(list(), USER, r)).toEqual({ buy: { personId: "person-1", ids: ["open", "mine"] }, ordered: ["bought"] });
    // Only the viewer's own claims can be on their orders.
    expect(r.ordered).toHaveBeenCalledWith(USER, ["mine", "bought"]);
  });

  it("T128: no Buy on a gift the store no longer sells, claimed by the buyer or not", async () => {
    const shown = list({ items: [gift("open"), { ...gift("gone"), unavailable: true }, { ...gift("gone-mine", { claim: { name: "Aaron", mine: true } }), unavailable: true }] });
    expect(await listBuyFor(shown, USER, reads())).toEqual({ buy: { personId: "person-1", ids: ["open"] }, ordered: [] });
  });

  it("AC-2: Buy closed for this buyer (no card, a wallet, a switch off): no Buy, the page otherwise the same", async () => {
    expect(await listBuyFor(list(), USER, reads({ open: false }))).toEqual({ buy: null, ordered: ["bought"] });
  });

  it("ALL-207 AC-5: a list not linked to one of their people shows Buy by the same rule, for nobody yet", async () => {
    const r = reads();
    expect(await listBuyFor(list({ linkedPerson: null }), USER, r)).toEqual({ buy: { personId: null, ids: ["open", "mine"] }, ordered: ["bought"] });
  });

  it("ALL-207 AC-5: an unlinked list shows no Buy to a buyer who can't buy", async () => {
    expect(await listBuyFor(list({ linkedPerson: null }), USER, reads({ open: false }))).toEqual({ buy: null, ordered: ["bought"] });
  });

  it("ALL-207 AC-5: an unlinked list with the add card switched off shows no Buy, since there's no way to add them here", async () => {
    const r = reads();
    expect(await listBuyFor(list({ linkedPerson: null, cardEnabled: false }), USER, r)).toEqual({ buy: null, ordered: ["bought"] });
    expect(r.open).not.toHaveBeenCalled();
  });

  it.each<[string, Partial<SharedListData>, string | null]>([
    ["signed out", { viewer: { signedIn: false, name: null } }, null],
    ["no session id", {}, null],
    ["the list's owner", { isOwner: true }, USER],
  ])("AC-1, AC-2: %s sees no Buy and nothing is read", async (_, over, userId) => {
    const r = reads();
    expect(await listBuyFor(list(over), userId, r)).toEqual({ buy: null, ordered: [] });
    expect(r.open).not.toHaveBeenCalled();
    expect(r.ordered).not.toHaveBeenCalled();
  });

  it("a read that fails leaves the list as it was, with no Buy, and logs it", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const r = reads();
      r.open.mockRejectedValue(new Error("database down"));
      expect(await listBuyFor(list(), USER, r)).toEqual({ buy: null, ordered: [] });
      expect(log.mock.calls.map((c) => JSON.parse(String(c[0])).event)).toContain("list_buy.gate_failed");
    } finally {
      log.mockRestore();
    }
  });

  it("asks for no orders when the viewer has claimed nothing", async () => {
    const r = reads();
    const items = list().items.map((g) => ({ ...g, claim: null }));
    expect(await listBuyFor(list({ items }), USER, r)).toEqual({ buy: { personId: "person-1", ids: ["open", "theirs", "mine", "bought"] }, ordered: [] });
    expect(r.ordered).not.toHaveBeenCalled();
  });
});
