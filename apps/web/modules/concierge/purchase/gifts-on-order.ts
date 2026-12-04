import { extractAsin, isAmazonHost, storeName } from "@gifts-af/core/store-page/link";
import type { DbDeps } from "../zinc/types";
import { listGiftRoute } from "../zinc/products";
import { isGiven } from "./list-buy";
import { concierge, fail } from "./store";

// Which AI ideas and saved gifts read "Ordered" in place of Buy (T111, AC-10): the gift's store and
// product id on one of the buyer's orders for this person that's still on its way, however it was
// bought. The same rule the direct buy refuses already_bought by while an order is in progress
// (product_given), so Buy shows again once the order is delivered, cancelled or failed and resolved.

/** A gift on the page: its store link and, when known, its product id (an ASIN). */
export type GiftOnPage = { id: string; url: string; productId: string | null };

/** The store names and product id a gift's order would carry, or null when we can't key it. */
function keyOf(g: GiftOnPage): { stores: Set<string>; productId: string } | null {
  const store = storeName(g.url);
  let asin = g.productId;
  if (asin === null) {
    try {
      const u = new URL(g.url);
      if (isAmazonHost(u.hostname)) asin = extractAsin(u.pathname);
    } catch {
      return null;
    }
  }
  const route = listGiftRoute(g.url, asin);
  // Round ideas save Zinc's name ("amazon"), list and direct buys the display name ("Amazon").
  if (route.kind === "offers" || route.kind === "details") {
    return { stores: new Set([store, route.retailer].filter((s): s is string => s !== null).map((s) => s.toLowerCase())), productId: route.productId.toLowerCase() };
  }
  return null;
}

/** order_is_given, and not delivered yet: the list buy's own rule (isGiven), so the two can't drift. */
const onItsWay = (o: { status: string; resolved: boolean }) => o.status !== "delivered" && isGiven(o);

/** The ids of the gifts whose product is on one of the buyer's orders for this person, still on its way. */
export async function giftsOnOrder(deps: DbDeps, userId: string, personId: string, gifts: GiftOnPage[]): Promise<string[]> {
  const keyed = gifts.flatMap((g) => {
    const k = keyOf(g);
    return k ? [{ id: g.id, ...k }] : [];
  });
  if (keyed.length === 0) return [];
  const { data, error } = await concierge(deps)
    .from("orders")
    .select("status, resolved, gift_rounds!inner(person_id), gift_ideas!inner(retailer, retailer_product_id)")
    .eq("user_id", userId)
    .eq("gift_rounds.person_id", personId)
    .not("gift_ideas.retailer_product_id", "is", null);
  if (error) fail("Loading the person's orders failed", error);
  const live = (data ?? []).filter(onItsWay).map((o) => ({
    // An idea saved without a store is Amazon's, as excluded_offers reads it.
    store: (o.gift_ideas.retailer ?? "amazon").toLowerCase(),
    productId: (o.gift_ideas.retailer_product_id as string).toLowerCase(),
  }));
  return keyed.filter((g) => live.some((o) => o.productId === g.productId && g.stores.has(o.store))).map((g) => g.id);
}
