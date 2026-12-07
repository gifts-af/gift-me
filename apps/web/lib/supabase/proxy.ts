import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { iphoneShortcutUrl } from "@/lib/iphone-shortcut";
import { errorFields, logEvent } from "@/lib/log";
import { hasEnvVars } from "../utils";
import { createAdminClient } from "./admin";
import { supabaseKey, supabaseUrl } from "./env";

// Paths signed-out visitors may open. /api/health checks its own cron secret
// (T87). The manifest and icons must load signed out, or "Add to Home
// Screen" breaks on the sign-in page. The home page (/welcome) and the tour
// are public (ALL-46), and so is the link-preview image (ALL-55); "/" itself is the app home, so it's not listed here:
// homeRewrite shows signed-out visitors the home page there instead. Email
// action links (/a/, ALL-23) show their own sign-in page for this link.
export function isPublicPath(pathname: string) {
  return (
    pathname === "/lists" ||
    pathname === "/manifest.webmanifest" ||
    pathname === "/robots.txt" ||
    // For search engines and AI crawlers, which are never signed in.
    pathname === "/sitemap.xml" ||
    pathname === "/llms.txt" ||
    pathname === "/llms-full.txt" ||
    pathname.startsWith("/icon") ||
    pathname.startsWith("/apple-icon") ||
    pathname.startsWith("/pwa-icon/") ||
    pathname === "/email-logo.png" ||
    pathname === "/brand-icon.png" ||
    pathname === "/api/health" ||
    // The daily round tick checks its own cron secret (ALL-28).
    pathname === "/api/rounds/tick" ||
    // The queue calls the round job route without a session (ALL-125). Vercel makes trigger
    // routes private, and the route checks the HMAC each message is signed with; the
    // @vercel/queue SDK verifies nothing itself.
    pathname === "/api/rounds/job" ||
    // Resend posts received mail here; the route checks the Svix signature (ALL-31).
    pathname === "/api/inbound/resend" ||
    // Each buyer's Zinc account posts its events here with no session; the route checks the
    // HMAC signature against that buyer's secret. The app's own Zinc account posts card orders'
    // events to /api/zinc/webhook/app the same way, checked against the app's secret.
    pathname === "/api/zinc/webhook/app" ||
    /^\/api\/zinc\/webhook\/[^/]+$/.test(pathname) ||
    // The extension calls this cross-origin with a bearer token; the route checks it (ALL-22).
    pathname === "/api/captures" ||
    /^\/api\/captures\/[^/]+\/extract$/.test(pathname) ||
    // A closing My list tab posts here with keepalive; the route checks the
    // session itself and answers 401, so nothing follows a redirect (ALL-127).
    pathname === "/api/lists/save-on-close" ||
    // The extension adds a gift to My list with a bearer token; the route checks it (ALL-78).
    pathname === "/api/lists/items" ||
    pathname.startsWith("/login") ||
    pathname.startsWith("/share/") ||
    pathname.startsWith("/auth") ||
    pathname === "/welcome" ||
    pathname === "/tour" ||
    pathname === "/tour/list" ||
    // How to get the iPhone Shortcut: My list links guests here too.
    pathname === "/iphone-shortcut" ||
    pathname === "/request-access" ||
    // Anyone can ask us to erase data, with or without an account.
    pathname === "/feedback" ||
    // The privacy policy the Chrome Web Store listing links to (ALL-65).
    pathname === "/privacy" ||
    // The terms: linked from the footer and sign-up, and set as the terms URL in Stripe's dashboard (an owner step).
    pathname === "/terms" ||
    // The link-preview image: crawlers like LinkedIn's are never signed in (ALL-55).
    pathname.startsWith("/opengraph-image") ||
    pathname.startsWith("/a/")
  );
}

// Signed out, "/" shows the home page while the address stays giftsaf.com
// (ALL-46). Signed in, it's the app home as before.
export function homeRewrite(pathname: string, signedIn: boolean): string | null {
  return pathname === "/" && !signedIn ? "/welcome" : null;
}

// Supabase may have refreshed the session cookies on `from`; a new response
// has to carry them, or the refreshed session is lost.
export function withCookies(from: NextResponse, to: NextResponse): NextResponse {
  from.cookies.getAll().forEach((cookie) => to.cookies.set(cookie));
  return to;
}

// Sign-in, then back to the page that was asked for.
export function signInRedirect(requested: URL): URL {
  const url = new URL("/auth/login", requested);
  const back = requested.pathname + requested.search;
  if (back !== "/") url.searchParams.set("next", back);
  return url;
}

/**
 * The iPhone shortcut how-to page with no Shortcut to offer: the setting is
 * empty, not an iCloud link, or unreadable. Decided here because the page
 * streams, so by the time it could call notFound() the status is already 200.
 */
export async function shortcutPageGone(pathname: string, readLink: () => Promise<string | null>): Promise<boolean> {
  if (pathname !== "/iphone-shortcut") return false;
  try {
    return !(await readLink());
  } catch (error) {
    logEvent("iphone_shortcut.unreadable", errorFields(error));
    return true;
  }
}

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  });

  // If the env vars are not set, skip proxy check. You can remove this
  // once you setup the project.
  if (!hasEnvVars) {
    return supabaseResponse;
  }

  // With Fluid compute, don't put this client in a global environment
  // variable. Always create a new one on each request.
  const supabase = createServerClient(
    supabaseUrl!,
    supabaseKey!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          supabaseResponse = NextResponse.next({
            request,
          });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  // Do not run code between createServerClient and
  // supabase.auth.getClaims(). A simple mistake could make it very hard to debug
  // issues with users being randomly logged out.

  // IMPORTANT: If you remove getClaims() and you use server-side rendering
  // with the Supabase client, your users may be randomly logged out.
  const { data } = await supabase.auth.getClaims();
  const user = data?.claims;

  const rewrite = homeRewrite(request.nextUrl.pathname, Boolean(user));
  if (rewrite) {
    return withCookies(supabaseResponse, NextResponse.rewrite(new URL(rewrite, request.url)));
  }

  if (!user && !isPublicPath(request.nextUrl.pathname)) {
    return NextResponse.redirect(signInRedirect(request.nextUrl));
  }

  // A path with no page renders the app's not-found page with a real 404.
  if (await shortcutPageGone(request.nextUrl.pathname, () => iphoneShortcutUrl(createAdminClient()))) {
    return withCookies(supabaseResponse, NextResponse.rewrite(new URL("/iphone-shortcut/not-set", request.url)));
  }

  // IMPORTANT: You *must* return the supabaseResponse object as it is.
  // If you're creating a new response object with NextResponse.next() make sure to:
  // 1. Pass the request in it, like so:
  //    const myNewResponse = NextResponse.next({ request })
  // 2. Copy over the cookies, like so:
  //    myNewResponse.cookies.setAll(supabaseResponse.cookies.getAll())
  // 3. Change the myNewResponse object to fit your needs, but avoid changing
  //    the cookies!
  // 4. Finally:
  //    return myNewResponse
  // If this is not done, you may be causing the browser and server to go out
  // of sync and terminate the user's session prematurely!

  return supabaseResponse;
}
