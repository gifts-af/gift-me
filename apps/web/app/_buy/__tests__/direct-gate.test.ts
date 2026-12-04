import { describe, expect, it, vi } from "vitest";
import { directBuyFor, type DirectGift } from "../direct-gate";

// Which AI ideas and saved gifts show Buy (T111, AC-7, AC-10, AC-13). The two reads are faked here;
// directBuyOpen runs on the real database in direct-buy-db.test.ts and giftsOnOrder in
// gifts-on-order-db.test.ts (E5). Neither looks a price up: that waits for a tap on Buy (T80).

const USER = "11111111-2222-4333-8444-555555555555";
const PERSON = "22222222-3333-4444-8555-666666666666";

const gift = (id: string, o: Partial<DirectGift> = {}): DirectGift => ({
  id,
  name: `Gift ${id}`,
  imageUrl: null,
  productUrl: `https://www.amazon.com/dp/${id}`,
  productId: null,
  ...o,
});

function reads(o: { open?: boolean; ordered?: string[] } = {}) {
  return {
    open: vi.fn(async () => o.open ?? true),
    onOrder: vi.fn(async (_u: string, _p: string, gifts: { id: string }[]) => (o.ordered ?? []).filter((id) => gifts.some((g) => g.id === id))),
  };
}

describe("directBuyFor", () => {
  it("AC-7: Buy on every gift with a store link, as a direct buy of its kind", async () => {
    const r = await directBuyFor("saved", [gift("a"), gift("b", { imageUrl: "https://img.test/b.jpg" })], PERSON, USER, reads());
    expect(r).toEqual({
      gifts: [
        { id: "a", name: "Gift a", imageUrl: null, productUrl: "https://www.amazon.com/dp/a", kind: "saved" },
        { id: "b", name: "Gift b", imageUrl: "https://img.test/b.jpg", productUrl: "https://www.amazon.com/dp/b", kind: "saved" },
      ],
      buyable: ["a", "b"],
      ordered: [],
    });
  });

  it("decision D: no Buy on a gift with no link, and nothing read when no gift has one", async () => {
    const r = reads();
    expect(await directBuyFor("idea", [gift("x", { productUrl: null })], PERSON, USER, r)).toBeNull();
    expect(r.open).not.toHaveBeenCalled();
    const some = await directBuyFor("idea", [gift("x", { productUrl: null }), gift("y")], PERSON, USER, reads());
    expect(some?.buyable).toEqual(["y"]);
  });

  it("AC-10: a gift whose product is on one of the buyer's orders on its way reads Ordered, with no Buy", async () => {
    const r = reads({ ordered: ["b"] });
    const shown = await directBuyFor("idea", [gift("a"), gift("b", { productId: "B0B" })], PERSON, USER, r);
    expect(shown?.buyable).toEqual(["a"]);
    expect(shown?.ordered).toEqual(["b"]);
    expect(r.onOrder).toHaveBeenCalledWith(USER, PERSON, [
      { id: "a", url: "https://www.amazon.com/dp/a", productId: null },
      { id: "b", url: "https://www.amazon.com/dp/b", productId: "B0B" },
    ]);
  });

  it("AC-13: nothing, not even Ordered, while the direct buy is off or the buyer can't buy", async () => {
    const r = reads({ open: false, ordered: ["a"] });
    expect(await directBuyFor("saved", [gift("a")], PERSON, USER, r)).toBeNull();
    expect(r.open).toHaveBeenCalledWith(USER);
    expect(r.onOrder).not.toHaveBeenCalled();
  });

  it("no Buy signed out", async () => {
    const r = reads();
    expect(await directBuyFor("saved", [gift("a")], PERSON, null, r)).toBeNull();
    expect(r.open).not.toHaveBeenCalled();
  });

  it("a read that fails shows the screen without Buy", async () => {
    const r = reads();
    r.onOrder.mockRejectedValueOnce(new Error("down"));
    vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await directBuyFor("saved", [gift("a")], PERSON, USER, r)).toBeNull();
  });
});
