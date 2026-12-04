import { storeName } from "@gifts-af/core/store-page/link";

/**
 * A stored store name as people read it: "Amazon" from "amazon", "Etsy" from "etsy.com".
 * A plain .com shows its name; any other domain stays as it is.
 */
export function storeLabel(stored: string | null): string | null {
  if (!stored) return null;
  const name = /^([^.]+)\.com$/.exec(stored)?.[1] ?? stored;
  return name.includes(".") ? name : name.charAt(0).toUpperCase() + name.slice(1);
}

/** Where a gift comes from, as people read it ("Amazon"): its link's store, else its saved retailer. */
export function storeOf(i: { productUrl: string | null; retailer: string | null }): string | null {
  if (i.productUrl) {
    const name = storeName(i.productUrl);
    if (name) return storeLabel(name);
  }
  return storeLabel(i.retailer);
}

/** The store every gift comes from, or null when they differ or it's unknown. */
export function oneStore(gifts: { productUrl: string | null; retailer: string | null }[]): string | null {
  const stores = new Set(gifts.map(storeOf));
  return stores.size === 1 ? [...stores][0] : null;
}
