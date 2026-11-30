import type { Gift } from "./lists";

// How a friend can sort someone's list (planning decision 69). Sorting only
// changes what's drawn: it never writes a gift's position.
export type ListSort = "default" | "price-asc" | "price-desc";

export const LIST_SORTS: { value: ListSort; label: string }[] = [
  { value: "default", label: "Default" },
  { value: "price-asc", label: "Price: low to high" },
  { value: "price-desc", label: "Price: high to low" },
];

/**
 * `gifts` in a friend's order: unclaimed first, then claimed, each group by
 * `sort`. Default puts favorites first; price ignores them. Ties keep the
 * list's own order, which is the order `gifts` arrives in. The owner never
 * sees claims (planning decision 39), so their view passes an `isClaimed`
 * that is always false.
 */
export function sortForViewer<G extends Gift>(gifts: G[], sort: ListSort, isClaimed: (gift: G) => boolean): G[] {
  const keyed = gifts.map((gift, index) => ({ gift, index, claimed: isClaimed(gift) }));
  keyed.sort((a, b) => {
    if (a.claimed !== b.claimed) return a.claimed ? 1 : -1;
    const bySort =
      sort === "price-asc"
        ? a.gift.priceCents - b.gift.priceCents
        : sort === "price-desc"
          ? b.gift.priceCents - a.gift.priceCents
          : Number(b.gift.favorite) - Number(a.gift.favorite);
    return bySort || a.index - b.index;
  });
  return keyed.map((k) => k.gift);
}
