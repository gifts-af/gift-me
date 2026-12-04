import { describe, expect, it, vi } from "vitest";
import type { ShownIdea } from "@/modules/concierge";
import { ideasBuyFor, type IdeasListGift } from "../ideas/buy-gate";

// Which list gifts among Gift ideas show Buy (AC-6). The three reads are faked here; listBuyOpen
// and orderedListItems run on the real database in list-buy-shown-db.test.ts, and person_list in
// the lists tests (E5). None looks a price up: a price is only checked when Buy is tapped (T80).

const USER = "11111111-2222-4333-8444-555555555555";
const PERSON = "22222222-3333-4444-8555-666666666666";

const idea = (id: string, o: Partial<ShownIdea> = {}): ShownIdea => ({
  id,
  title: `Idea ${id}`,
  retailer: "Amazon",
  productUrl: `https://www.amazon.com/dp/${id}`,
  imageUrl: null,
  retailerProductId: id,
  sellerName: null,
  priceCents: 1000,
  totalCents: 1200,
  arriveBy: null,
  reason: null,
  overBudget: false,
  source: "list",
  listItemId: `item-${id}`,
  ...o,
});

const gift = (id: string, o: Partial<IdeasListGift> = {}): IdeasListGift => ({
  id,
  product_url: `https://www.amazon.com/dp/${id}`,
  claimed: false,
  claimed_by_me: false,
  ...o,
});

const IDEAS = [
  idea("open"),
  idea("mine"),
  idea("theirs"),
  idea("bought"),
  idea("nolink"),
  idea("gone"),
  idea("ai", { source: "generated", listItemId: null }),
];
const LIST = [
  gift("item-open"),
  gift("item-mine", { claimed: true, claimed_by_me: true }),
  gift("item-theirs", { claimed: true }),
  gift("item-bought", { claimed: true, claimed_by_me: true }),
  gift("item-nolink", { product_url: null }),
];

function reads(o: { open?: boolean; ordered?: string[]; list?: IdeasListGift[] | null } = {}) {
  return {
    open: vi.fn(async () => o.open ?? true),
    ordered: vi.fn(async (_userId: string, ids: string[]) => (o.ordered ?? ["item-bought"]).filter((id) => ids.includes(id))),
    list: vi.fn(async () => (o.list === undefined ? LIST : o.list)),
  };
}

describe("ideasBuyFor", () => {
  it("AC-6: Buy on a list gift that's unclaimed or claimed by the buyer, has a link and isn't on one of their orders", async () => {
    const r = await ideasBuyFor(IDEAS, PERSON, USER, reads());
    expect(r?.buyable).toEqual(["item-open", "item-mine"]);
    expect(r?.ordered).toEqual(["item-bought"]);
  });

  it("names each buyable gift as the Buy page shows it, with the list's own store link", async () => {
    const r = await ideasBuyFor([idea("open", { productUrl: "https://example.com/old" })], PERSON, USER, reads());
    expect(r?.gifts).toEqual([{ id: "item-open", name: "Idea open", imageUrl: null, productUrl: "https://www.amazon.com/dp/item-open" }]);
  });

  it("no Buy on an AI idea yet, and nothing read when there are no list gifts", async () => {
    const r = reads();
    expect(await ideasBuyFor([idea("ai", { source: "generated", listItemId: null })], PERSON, USER, r)).toBeNull();
    expect(r.open).not.toHaveBeenCalled();
    expect(r.list).not.toHaveBeenCalled();
  });

  it("no Buy for a buyer who can't buy (switch off, no card, wallet)", async () => {
    const r = reads({ open: false });
    expect(await ideasBuyFor(IDEAS, PERSON, USER, r)).toBeNull();
    expect(r.list).not.toHaveBeenCalled();
  });

  it("no Buy signed out", async () => {
    expect(await ideasBuyFor(IDEAS, PERSON, null, reads())).toBeNull();
  });

  it("no Buy when the list is no longer shared", async () => {
    const r = await ideasBuyFor(IDEAS, PERSON, USER, reads({ list: null, ordered: [] }));
    expect(r).toBeNull();
  });

  it("asks for each gift's orders once, for the buyer from the session", async () => {
    const r = reads();
    await ideasBuyFor([idea("open"), idea("open", { id: "again" })], PERSON, USER, r);
    expect(r.ordered).toHaveBeenCalledWith(USER, ["item-open"]);
    expect(r.list).toHaveBeenCalledWith(PERSON);
  });

  it("a read that fails shows the screen without Buy", async () => {
    const r = reads();
    r.list.mockRejectedValueOnce(new Error("down"));
    expect(await ideasBuyFor(IDEAS, PERSON, USER, r)).toBeNull();
  });
});
