// CORS and JSON helpers for the routes the Chrome extension calls (captures,
// ALL-22 and ALL-25; adding to My list, ALL-78). Only the extension's own
// origin gets an Allow-Origin header.

import { logEvent } from "@/lib/log";

/** Read at request time so a missing value fails the request, not the build. */
export function allowedOrigin(): string | null {
  const id = process.env.NEXT_PUBLIC_EXTENSION_ID;
  if (!id) {
    logEvent("extension.origin_unset", {});
    return null;
  }
  return `chrome-extension://${id}`;
}

export function respond(request: Request, allowed: string | null, body: BodyInit | null, init: ResponseInit) {
  const headers = new Headers(init.headers);
  headers.set("Vary", "Origin");
  if (allowed && request.headers.get("origin") === allowed) {
    headers.set("Access-Control-Allow-Origin", allowed);
  }
  return new Response(body, { ...init, headers });
}

export function json(request: Request, allowed: string | null, data: unknown, status: number) {
  return respond(request, allowed, JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function preflight(request: Request) {
  const allowed = process.env.NEXT_PUBLIC_EXTENSION_ID ? allowedOrigin() : null;
  return respond(request, allowed, null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "authorization, content-type",
      "Access-Control-Max-Age": "86400",
    },
  });
}

/** The token from `Authorization: Bearer …`, or null. */
export function bearer(request: Request): string | null {
  const match = /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization") ?? "");
  return match ? match[1] : null;
}

// The categories the store extension knew before it learned to skip unknown ones. That build
// refuses a whole read if any fact has another category, so it gets only these; the rest are
// still saved and shown on What we know. A build that skips unknown categories asks with
// ?facts=2 and gets every fact (E4: the extension is outside this deploy).
const FIRST_EXTENSION_CATEGORIES = new Set(["interest", "dislike", "size", "brand", "owns", "wants", "style", "avoid", "constraint"]);

/** The read as this extension can take it: every fact for ?facts=2, otherwise only the categories it knows. */
export function forExtension<T extends { facts: { category: string }[] }>(request: Request, extraction: T): T {
  if (new URL(request.url).searchParams.get("facts") === "2") return extraction;
  return { ...extraction, facts: extraction.facts.filter((f) => FIRST_EXTENSION_CATEGORIES.has(f.category)) };
}
