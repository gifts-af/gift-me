import { cleanLink, extractAsin, isAmazonHost } from "@gifts-af/core/store-page/link";
import { findSharedLink, isStoreLink, linkInText, SHORT_LINK_HOSTS, type SharedLink } from "@/modules/lists/lib/shared-link";

// Getting a product from a phone's other apps onto My list without a native
// app: a shared link arriving in the address, and a copied link on the
// clipboard. Browser-only; called from the add panel's effects and taps.

/** The address's share parameters: `add` from the iPhone Shortcut, the rest from Android's share target (manifest.ts). */
const SHARE_PARAMS = ["add", "url", "text", "title"] as const;

/**
 * What was shared to this page, read once: the parameters are taken out of the
 * address straight away, so a refresh or Back doesn't add it again.
 */
export function takeSharedFromAddress(): SharedLink | null {
  const address = new URL(window.location.href);
  if (!SHARE_PARAMS.some((key) => address.searchParams.has(key))) return null;
  const shared = findSharedLink({
    add: address.searchParams.get("add"),
    url: address.searchParams.get("url"),
    text: address.searchParams.get("text"),
    title: address.searchParams.get("title"),
  });
  for (const key of SHARE_PARAMS) address.searchParams.delete(key);
  window.history.replaceState(window.history.state, "", `${address.pathname}${address.search}${address.hash}`);
  return shared;
}

/**
 * How this browser can read a copied link. "auto": it already may (Android
 * Chrome after a one-time Allow), so the page can look on its own. "button":
 * only on a tap (iPhone Safari), so a Paste link button asks. "none": it can't.
 * Never prompts: asking the permission's state doesn't, and nothing is read here.
 */
export async function clipboardMode(): Promise<"auto" | "button" | "none"> {
  if (typeof navigator.clipboard?.readText !== "function") return "none";
  try {
    const status = await navigator.permissions?.query({ name: "clipboard-read" as PermissionName });
    return status?.state === "granted" ? "auto" : "button";
  } catch {
    // Safari and Firefox don't know the clipboard-read permission.
    return "button";
  }
}

/** The copied text, or null when it can't be read (refused, or the page isn't focused). */
export async function readCopied(): Promise<string | null> {
  try {
    return await navigator.clipboard.readText();
  } catch {
    return null;
  }
}

// Two links to the same product: an Amazon product by its ASIN (its links
// carry ref= and th= tags), anything else without its tracking tags.
function productKey(link: string): string {
  try {
    const url = new URL(link);
    const asin = isAmazonHost(url.hostname) ? extractAsin(url.pathname) : null;
    if (asin) return `amazon:${asin}`;
  } catch {
    return link;
  }
  return cleanLink(link);
}

/** Whether a link is already on the list, tracking tags aside. */
export function isOnList(link: string, onList: (string | null)[]): boolean {
  const key = productKey(link);
  return onList.some((url) => !!url && productKey(url) === key);
}

/**
 * A copied store product link worth offering: one that isn't already on the
 * list. Anything else (a sign-in link, a document, a GiftsAF page) is never
 * offered or remembered. Null otherwise.
 */
export function copiedProductLink(copied: string, onList: (string | null)[], ownHost: string): string | null {
  const link = linkInText(copied);
  if (!link || !isStoreLink(link)) return null;
  try {
    if (new URL(link).hostname.toLowerCase() === ownHost.toLowerCase()) return null;
  } catch {
    return null;
  }
  return isOnList(link, onList) ? null : link;
}

// One link, without its tracking tags: offering a different one later is
// fine, the same one again isn't.
const DISMISSED_KEY = "giftsaf.copied-link-dismissed";

export function wasDismissed(link: string): boolean {
  try {
    return window.localStorage.getItem(DISMISSED_KEY) === cleanLink(link);
  } catch {
    return false;
  }
}

export function rememberDismissed(link: string): void {
  try {
    window.localStorage.setItem(DISMISSED_KEY, cleanLink(link));
  } catch {
    // Private browsing can refuse storage; the banner may come back, nothing worse.
  }
}

/** "Amazon link", "target.com link": what the banner calls a link it has no name for. */
export function linkLabel(link: string): string {
  try {
    const host = new URL(link).hostname.toLowerCase();
    if (SHORT_LINK_HOSTS.has(host) || isAmazonHost(host)) return "Amazon link";
    return `${host.replace(/^www\./, "")} link`;
  } catch {
    return "this link";
  }
}
