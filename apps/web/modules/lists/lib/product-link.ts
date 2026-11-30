import { cleanLink, extractAsin, isAmazonHost, storeName } from "@gifts-af/core/store-page/link";
export { storeName };
import { AMAZON_FIXTURES } from "./fixtures";

// Turns a pasted product link into gift details. Client-only, best effort.
//
// ─── SWAP POINT ──────────────────────────────────────────────────────────────
// Store pages (Amazon, Walmart, Target...) serve a captcha to any automated
// fetch, often with HTTP 200, so a status check will not detect the block.
// The PRICE therefore can't be read from a URL alone. Server-side reads now
// run as separate steps after this one (planning decision 50, T52), and a
// short link is expanded on the server first (T108).
//
// What works with no server at all:
//   * Amazon: the image, via the ASIN image CDN pattern in buildImageUrl();
//     the name, de-slugified from the URL path; the name AND price for the
//     demo ASINs in ./fixtures.js
//   * Any other store (ALL-10): the name, de-slugified from the URL path,
//     and the link itself, minus tracking tags and any username/password
//
// To use a real lookup later (Zinc, ALL-88), replace the body of
// lookupProductLink() with a fetch to your backend and map its response onto
// a LookupResult. Keep the signature and the return shape -- the UI depends
// on nothing else.
// ─────────────────────────────────────────────────────────────────────────────

/** Where a looked-up product's details came from. */
export type ProductSource = "store-url" | "amazon-fixture" | "amazon-url";

/** A product read from a pasted link. `store` is set for non-Amazon links only. */
export type LinkedProduct = {
  name: string | null;
  priceCents: number | null;
  imageUrl: string | null;
  productUrl: string;
  asin: string | null;
  source: ProductSource;
  store?: string | null;
};

/** A product field the person still has to fill in. */
export type MissingField = "name" | "priceCents";

export type LookupErrorCode = keyof typeof ERROR_MESSAGES;

/** `shortLink` is set on a US Amazon short link only: the cleaned link, for the server to expand (T108). */
export type LookupError = { code: LookupErrorCode; message: string; shortLink?: string };

export type LookupResult =
  | { status: "complete" | "partial"; product: LinkedProduct; missing: MissingField[]; error: null }
  | { status: "error"; product: null; missing: MissingField[]; error: LookupError };

const SHORT_LINK_HOST_RE = /^(a\.co|amzn\.to|amzn\.eu|amzn\.asia)$/i;
// The ones our server expands (T108). amzn.eu and amzn.asia lead to non-US
// Amazon stores, and the PRD is US only.
const US_SHORT_LINK_HOST_RE = /^(a\.co|amzn\.to)$/i;

const ERROR_MESSAGES = {
  EMPTY_INPUT: "Paste a product link first.",
  INVALID_URL: "That doesn't look like a web address. Check the link and try again.",
  SHORT_LINK:
    "Short links like a.co and amzn.to can't be followed from the browser. Open the link in a new tab, then paste the full amazon.com/.../dp/... address.",
  NO_ASIN: "Couldn't find a product ID in that link. Open the product's own page and copy the URL from the address bar.",
  NETWORK_ERROR: "That lookup failed. Check your connection and try again.",
};

// Path segments that are Amazon's URL scaffolding rather than the product name.
const STRUCTURAL_SEGMENTS = new Set(["dp", "gp", "product", "aw", "d", "exec", "obidos", "asin", "s", "b", "stores", "ref", "-"]);

function normalizeUrl(raw: unknown): { url: URL; error?: undefined } | { url?: undefined; error: LookupErrorCode } {
  // Copying a link out of a chat app often brings a newline or zero-width char.
  const cleaned = String(raw ?? "")
    .replace(/[​-‍﻿]/g, "")
    .trim();
  if (!cleaned) return { error: "EMPTY_INPUT" };
  // new URL() throws without a scheme, and people paste "amazon.com/dp/...".
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return { error: "INVALID_URL" };
  }
  // Only web pages: the link ends up in an href, and a host with no dot
  // (localhost, a typo'd word) is never a store.
  if (
    !/^https?:$/.test(url.protocol) ||
    !url.hostname.includes(".") ||
    /^\d{1,3}(\.\d{1,3}){3}$/.test(url.hostname) // an IP address, never a store
  ) {
    return { error: "INVALID_URL" };
  }
  // A pasted link can carry a username and password (me:secret@shop.com). The
  // link is shown on shared lists, so they are dropped before anything else.
  url.username = "";
  url.password = "";
  return { url };
}

/**
 * Any store but Amazon (ALL-10). Our server and the browser can't read these
 * pages (decision 49), so only what's in the link itself is used: the name,
 * when the link carries one. The price is always typed by the person.
 */
function storeLinkResult(url: URL): LookupResult {
  const product: LinkedProduct = {
    name: deslugifyName(url.pathname, null),
    priceCents: null,
    imageUrl: null,
    productUrl: cleanLink(url.href),
    asin: null,
    source: "store-url",
    store: storeName(url.href),
  };
  return {
    status: "partial",
    product,
    missing: product.name ? ["priceCents"] : ["name", "priceCents"],
    error: null,
  };
}

export { extractAsin };

export function buildImageUrl(asin: string): string {
  return `https://images-na.ssl-images-amazon.com/images/P/${asin}.01._SCLZZZZZZZ_.jpg`;
}

export function deslugifyName(pathname: string, asin: string | null): string | null {
  const candidates = pathname
    .split("/")
    .filter(Boolean)
    .filter((segment) => {
      const lower = segment.toLowerCase();
      if (STRUCTURAL_SEGMENTS.has(lower)) return false;
      if (asin && lower === asin.toLowerCase()) return false;
      if (/^ref=/i.test(segment)) return false;
      if (/^[a-z]{2}(-[a-z]{2})?$/i.test(segment)) return false; // locale, as in /-/en/dp/
      if (/^\d+$/.test(segment)) return false;
      return true;
    });

  // A real slug carries word separators; this rejects stray one-off tokens.
  const slug = candidates
    .filter((segment) => segment.length >= 4 && /[-_+]/.test(segment))
    .sort((a, b) => b.length - a.length)[0];
  if (!slug) return null;

  let decoded: string;
  try {
    decoded = decodeURIComponent(slug); // a lone '%' throws URIError
  } catch {
    decoded = slug;
  }

  const words = decoded
    .replace(/[-_+]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ");
  // Some slugs repeat the ASIN or trail a stray initial.
  while (words.length > 1) {
    const last = words[words.length - 1];
    if (last.toUpperCase() === asin || last.length === 1) words.pop();
    else break;
  }

  // Capitalize only all-lowercase words, so USB, 4th and iPhone survive intact.
  let name = words.map((word) => (/[A-Z0-9]/.test(word) ? word : word.charAt(0).toUpperCase() + word.slice(1))).join(" ");

  if (name.length > 80) {
    const cut = name.slice(0, 80);
    const lastSpace = cut.lastIndexOf(" ");
    name = (lastSpace > 20 ? cut.slice(0, lastSpace) : cut).trim();
  }

  return name || null;
}

const LOOKUP_DELAY_MS = 200;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function fail(code: LookupErrorCode): LookupResult {
  return {
    status: "error",
    product: null,
    missing: [],
    error: { code, message: ERROR_MESSAGES[code] },
  };
}

/**
 * Resolves for every expected condition, including bad input; it rejects only on
 * a genuine fault (which is what the real API swap would introduce).
 */
export async function lookupProductLink(rawUrl: unknown): Promise<LookupResult> {
  const { url, error } = normalizeUrl(rawUrl);
  if (error) return fail(error);

  if (SHORT_LINK_HOST_RE.test(url.hostname)) {
    const result = fail("SHORT_LINK");
    if (result.error && US_SHORT_LINK_HOST_RE.test(url.hostname)) result.error.shortLink = url.href;
    return result;
  }
  if (!isAmazonHost(url.hostname)) return storeLinkResult(url);

  // Match against the path only, so #fragments and &query params can't confuse
  // the trailing boundary.
  const asin = extractAsin(url.pathname);
  if (!asin) return fail("NO_ASIN");

  // Stands in for a network round trip, so the pending state and the caller's
  // race guard are genuinely exercised. Replace at the swap point above.
  await sleep(LOOKUP_DELAY_MS);

  const fixture = AMAZON_FIXTURES[asin];
  const product: LinkedProduct = {
    name: fixture ? fixture.name : deslugifyName(url.pathname, asin),
    priceCents: fixture ? fixture.priceCents : null,
    imageUrl: buildImageUrl(asin),
    // Rebuilt canonically, which drops ref= tags, affiliate codes and session junk.
    productUrl: `https://${url.hostname}/dp/${asin}`,
    asin,
    source: fixture ? "amazon-fixture" : "amazon-url",
  };

  const missing: MissingField[] = [];
  if (!product.name) missing.push("name");
  if (product.priceCents === null) missing.push("priceCents");

  return {
    status: missing.length === 0 ? "complete" : "partial",
    product,
    missing,
    error: null,
  };
}
