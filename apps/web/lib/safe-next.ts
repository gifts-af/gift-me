// Where to go after signing in, e.g. back to a shared list to claim a gift.
// Only same-site paths, or a full URL on this site (`origin`), which email
// templates send. The value is resolved the way a browser reads it, because
// browsers drop tabs and newlines and read "\" as "/": "/\t/evil.com" and
// "/\evil.com" both load as "//evil.com", an open redirect. Dot segments
// collapse too ("/.//evil.com" is "//evil.com"), so the result is checked.
const BASE = "http://same-site.invalid";

export function safeNext(value: string | null | undefined, origin?: string): string {
  if (!value) return "/";
  const base = origin ?? BASE;
  if (!value.startsWith("/") && !(origin && value.startsWith(`${origin}/`))) return "/";
  try {
    const url = new URL(value, base);
    const path = url.pathname + url.search + url.hash;
    return url.origin === new URL(base).origin && !path.startsWith("//") ? path : "/";
  } catch {
    return "/";
  }
}

/** The path, carrying where to go afterwards, for links between the sign-in pages. */
export function withNext(path: string, next: string | null | undefined): string {
  const to = safeNext(next);
  return to === "/" ? path : `${path}${path.includes("?") ? "&" : "?"}next=${encodeURIComponent(to)}`;
}

// A shared list's link: /share/ and its token, a UUID, with nothing after it but a query or a hash.
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const SHARED_LIST = new RegExp(`^/share/${UUID}(?:[?#].*)?$`, "i");
// A person's Gift ideas or Saved gifts, which buy too.
const PERSON_BUYING = new RegExp(`^/people/${UUID}/(?:ideas|saved-gifts)(?:[?#].*)?$`, "i");

/**
 * Where an address form goes back to once saved (ALL-29): a gift's own page under /rounds/, a
 * shared list the buyer is buying from (T104, revising T80's /rounds/-only rule), or a person's
 * Gift ideas or Saved gifts (T111), checked like safeNext; undefined for anything else, which
 * saves and stays. Every page the Buy sheet runs on is one of these.
 */
export function addressReturnPath(value: string | null | undefined): string | undefined {
  const path = safeNext(value);
  return path.startsWith("/rounds/") || SHARED_LIST.test(path) || PERSON_BUYING.test(path) ? path : undefined;
}
