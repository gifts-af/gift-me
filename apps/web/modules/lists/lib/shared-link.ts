import { extractAsin, isAmazonHost } from "@gifts-af/core/store-page/link";

// Finds the product link in what a phone's Share menu sends: a store app's
// share text ("Check out this deal: … 🥤 https://a.co/d/…"), a bare browser
// link, or Android's separate title, text and url. Pure, so it runs on the
// page and in tests alike.

// A link runs to the first space, double quote, angle bracket or character
// outside printable ASCII (emoji, curly quotes): store links are plain ASCII.
// An apostrophe can be inside one (Levi's); one at the end is trimmed.
const LINK_RE = /https?:\/\/[!#-;=?-~]+/gi;
// Sentence punctuation that ends a link in running text, never part of one.
const TRAILING = /[.,;:!?'*]+$/;
const BRACKETS: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

/** The address's share parameters: `add` from the iPhone Shortcut, the rest from Android's share target (manifest.ts). */
export const SHARE_PARAMS = ["add", "url", "text", "title"] as const;

/** Whether a page's search parameters carry a share, as the server reads them. */
export function cameThroughShare(params: Record<string, string | string[] | undefined>): boolean {
  return SHARE_PARAMS.some((key) => params[key] !== undefined);
}

/** Amazon's short-link hosts. */
export const SHORT_LINK_HOSTS = new Set(["a.co", "amzn.to", "amzn.eu", "amzn.asia"]);
// Path pieces that mark a product page at the big US stores: Target /p/,
// Walmart /ip/, Etsy /listing/, eBay /itm/, Best Buy /site/, Shopify /products/.
const PRODUCT_PATH = /\/(p|ip|listing|itm|site|product|products|dp)\//i;

// Trims punctuation and closing brackets stuck to the end, keeping a bracket
// the link opened itself (a Wikipedia-style "Mug_(cup)").
function trimEnd(raw: string): string {
  let link = raw;
  for (;;) {
    const before = link;
    link = link.replace(TRAILING, "");
    const last = link.at(-1);
    if (last && BRACKETS[last] && count(link, BRACKETS[last]) < count(link, last)) link = link.slice(0, -1);
    if (link === before) return link;
  }
}

function count(text: string, char: string): number {
  return text.split(char).length - 1;
}

/** A store's product page, as far as the link alone can tell. */
export function isStoreLink(link: string): boolean {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase();
  if (SHORT_LINK_HOSTS.has(host)) return true;
  if (isAmazonHost(host)) return extractAsin(url.pathname) !== null;
  return PRODUCT_PATH.test(url.pathname);
}

/**
 * The first http(s) link in some text, trimmed of what's stuck to its end. When
 * there are several, the first store link wins (an app's share text can also
 * carry a link to the app itself). Null when there's no link.
 */
export function linkInText(text: string): string | null {
  const links = [...text.matchAll(LINK_RE)]
    .map((match) => trimEnd(match[0]))
    .filter((link) => /^https?:\/\/[^/?#]+\.[^/?#]+/i.test(link));
  return links.find(isStoreLink) ?? links[0] ?? null;
}

/** What arrived on `/lists`: `add` from the iPhone Shortcut, `url`, `text` and `title` from Android's share target. */
export type SharedInput = { add?: string | null; url?: string | null; text?: string | null; title?: string | null };

/** A link to look up, or, with none, the text to put in the box as it came. */
export type SharedLink = { link: string } | { link: null; text: string };

/**
 * The link in what was shared. Each part is checked in turn (add, url, text,
 * then title) and the first with a link wins. With no link anywhere, the first
 * non-empty part comes back as text, so nothing is lost. Null when nothing was
 * shared.
 */
export function findSharedLink(input: SharedInput): SharedLink | null {
  const parts = [input.add, input.url, input.text, input.title].map((part) => (part ?? "").trim()).filter(Boolean);
  for (const part of parts) {
    const link = linkInText(part);
    if (link) return { link };
  }
  return parts.length > 0 ? { link: null, text: parts[0] } : null;
}
