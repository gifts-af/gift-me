import { describe, expect, it } from "vitest";
import type { Gift } from "../lists";
import { LIST_SORTS, sortForViewer } from "../sort";

type G = Gift & { claimed: boolean };

function gift(name: string, priceCents: number, favorite = false, claimed = false): G {
  return {
    id: name,
    name,
    priceCents,
    imageUrl: null,
    productUrl: null,
    asin: null,
    source: "manual",
    addedAt: 0,
    note: null,
    favorite,
    claimed,
  };
}

// In the list's own order: A $20, B $5 ★, C $20, D $50 ★ claimed, E $1 claimed.
const gifts = [gift("A", 2000), gift("B", 500, true), gift("C", 2000), gift("D", 5000, true, true), gift("E", 100, false, true)];
const claimed = (g: G) => g.claimed;
const names = (list: G[]) => list.map((g) => g.name);

describe("sortForViewer", () => {
  it("AC-6, AC-8: Default puts favorites first, claimed gifts last, each in the list's own order", () => {
    expect(names(sortForViewer(gifts, "default", claimed))).toEqual(["B", "A", "C", "D", "E"]);
  });

  it("AC-7, AC-8: price low to high, ties keep the list's own order, claimed last", () => {
    expect(names(sortForViewer(gifts, "price-asc", claimed))).toEqual(["B", "A", "C", "E", "D"]);
  });

  it("AC-7, AC-8: price high to low, ties keep the list's own order, claimed last", () => {
    expect(names(sortForViewer(gifts, "price-desc", claimed))).toEqual(["A", "C", "B", "D", "E"]);
  });

  it("AC-10: with no claims seen (the owner's view), favorites first in one group", () => {
    expect(names(sortForViewer(gifts, "default", () => false))).toEqual(["B", "D", "A", "C", "E"]);
  });

  it("leaves a list with no favorites or claims in its own order, and never changes the input", () => {
    const plain = [gift("X", 300), gift("Y", 100), gift("Z", 200)];
    const copy = [...plain];
    expect(names(sortForViewer(plain, "default", () => false))).toEqual(["X", "Y", "Z"]);
    expect(plain).toEqual(copy);
  });

  it("offers Default and both price directions, in that order", () => {
    expect(LIST_SORTS).toEqual([
      { value: "default", label: "Default" },
      { value: "price-asc", label: "Price: low to high" },
      { value: "price-desc", label: "Price: high to low" },
    ]);
  });
});
