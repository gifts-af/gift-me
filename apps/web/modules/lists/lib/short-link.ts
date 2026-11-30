// Expands a pasted US Amazon short link (a.co, amzn.to) to the amazon.com
// address it points to (T108). The browser can't read a cross-site redirect,
// so the server asks the short-link host once and reads only its Location
// header, never a page. Everything it uses arrives as an argument (E3).
//
// A person chooses the link, so only these two hosts are ever requested, and
// only an amazon.com store address is accepted as the answer: no other site
// can be reached through it, and non-US stores are left out (the PRD is US
// only). An http answer is upgraded to https: the host is still amazon.com,
// and amzn.to is run by Bitly, whose answer we haven't seen.

export type ShortLinkInput = { url: unknown; userId: string };
export type ShortLinkSettings = { enabled: boolean; timeoutMs: number };
export type ShortLinkDeps = {
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  log: (event: string, fields: Record<string, string | number>) => void;
  now: () => number;
};

export type ShortLinkFailure = "bad_url" | "off" | "not_redirect" | "not_amazon" | "timeout" | "network";
export type ShortLinkResult = { ok: true; url: string } | { ok: false; reason: ShortLinkFailure };

const SHORT_HOSTS = new Set(["a.co", "amzn.to"]);
const AMAZON_US_HOSTS = new Set(["amazon.com", "www.amazon.com", "smile.amazon.com"]);

function shortLinkUrl(raw: unknown): URL | null {
  if (typeof raw !== "string") return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.port || url.username || url.password) return null;
  if (!SHORT_HOSTS.has(url.hostname)) return null;
  url.protocol = "https:";
  return url;
}

/** Which short-link host it was, a fixed word and never the link (E6). */
export function shortHost(raw: unknown): string {
  const url = shortLinkUrl(raw);
  return url ? url.hostname : "other";
}

function amazonUsAddress(location: string | null): string | null {
  if (!location) return null;
  let url: URL;
  try {
    url = new URL(location); // a relative address has no host to trust
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.port || url.username || url.password || !AMAZON_US_HOSTS.has(url.hostname)) return null;
  url.protocol = "https:";
  return url.href;
}

// A body that's never read keeps its connection open until garbage collection.
async function discard(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // already closed
  }
}

export async function expandAmazonShortLink(
  input: ShortLinkInput,
  settings: ShortLinkSettings,
  deps: ShortLinkDeps,
): Promise<ShortLinkResult> {
  const started = deps.now();
  const result = await expand(input.url, settings, deps);
  deps.log("lists.short_link_expanded", {
    user_id: input.userId,
    host: shortHost(input.url),
    outcome: result.ok ? "ok" : result.reason,
    ms: deps.now() - started,
  });
  return result;
}

async function expand(raw: unknown, settings: ShortLinkSettings, deps: ShortLinkDeps): Promise<ShortLinkResult> {
  const url = shortLinkUrl(raw);
  if (!url) return { ok: false, reason: "bad_url" };
  if (!settings.enabled) return { ok: false, reason: "off" };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), settings.timeoutMs);
  try {
    // GET, because a.co answers HEAD with 404 (checked 2026-11-30).
    const response = await deps.fetch(url.href, { method: "GET", redirect: "manual", signal: controller.signal });
    await discard(response);
    if (response.status < 300 || response.status >= 400) return { ok: false, reason: "not_redirect" };
    const target = amazonUsAddress(response.headers.get("location"));
    return target ? { ok: true, url: target } : { ok: false, reason: "not_amazon" };
  } catch {
    return { ok: false, reason: controller.signal.aborted ? "timeout" : "network" };
  } finally {
    clearTimeout(timer);
  }
}
