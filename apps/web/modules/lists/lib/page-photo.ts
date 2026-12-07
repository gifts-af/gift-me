import { lookup } from "node:dns/promises";
import { readPagePhoto, type PagePhotoResult, type StorePageLimits } from "./store-page-fetch";

/**
 * The store-page photo reader with its real parts (the web's fetch and DNS), for the concierge's
 * idea runs (T125): a free read of a product's own page, with the reader's guards (public
 * addresses only, every redirect checked, capped in size and time).
 */
export function storePagePhoto(url: string, limits: StorePageLimits): Promise<PagePhotoResult> {
  return readPagePhoto(url, limits, {
    fetch: (target, init) => fetch(target, init),
    resolve: async (hostname) => (await lookup(hostname, { all: true })).map((entry) => entry.address),
  });
}
