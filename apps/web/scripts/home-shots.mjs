// `pnpm home:shots`: captures the home page's real app screens (components/home/app-screens.tsx)
// from the owner's production account, read-only, into public/home/screens/ as WebP.
// design/operations.md > Refreshing the home page screens.
//
// It signs in the way `pnpm live-check` does (a one-time admin login through the Supabase CLI
// login, T25, T60): keys stay in this process, nothing is written but the pictures, and the
// session is ended at the end. It only opens pages; it never taps anything.
//
// Privacy: every person's full name is cut to their first name before each picture. Each screen
// in home-shots.json says why it shows nothing private; look at the pictures before committing.
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { createServerClient } from "@supabase/ssr";
import sharp from "sharp";

const PROD_REF = "pegtrucfuaaufqvsavpb";
const SUPABASE_URL = `https://${PROD_REF}.supabase.co`;
const SITE = "https://giftsaf.com";
const COOKIE_WAIT_MS = 5000;
const SETTLE_MS = 800;
const WEB_APP = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const OUT = path.join(WEB_APP, "public", "home", "screens");
const config = JSON.parse(readFileSync(path.join(WEB_APP, "scripts", "home-shots.json"), "utf8"));

function fail(message) {
  console.error(`home:shots: ${message}`);
  process.exit(1);
}

function prodKeys() {
  try {
    const output = execSync(`pnpm --silent --dir ../.. exec supabase projects api-keys --project-ref ${PROD_REF} -o json`, {
      cwd: WEB_APP,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const keys = JSON.parse(output.toString());
    const admin = keys.find((key) => key.name === "service_role")?.api_key;
    const anon = keys.find((key) => key.name === "anon")?.api_key;
    if (admin && anon) return { admin, anon };
  } catch {}
  fail("couldn't read the production keys. Run `pnpm supabase login` as allensforever711 first (T25).");
}

async function call(url, key, init = {}) {
  const response = await fetch(url, { ...init, headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...init.headers } });
  if (!response.ok) fail(`${new URL(url).pathname} failed with ${response.status}.`);
  return response.json();
}

async function signIn({ admin, anon }) {
  const post = (endpoint, key, body) => call(`${SUPABASE_URL}/auth/v1/${endpoint}`, key, { method: "POST", body: JSON.stringify(body) });
  const { hashed_token: tokenHash } = await post("admin/generate_link", admin, { type: "magiclink", email: config.account });
  const session = await post("verify", anon, { type: "magiclink", token_hash: tokenHash });
  if (session.user?.email !== config.account) fail("the login wasn't for the configured account, so nothing was captured.");
  return session;
}

// The cookies the app itself would set after signing in.
async function sessionCookies(session, anon) {
  const jar = new Map();
  let written;
  const done = new Promise((resolve) => (written = resolve));
  const client = createServerClient(SUPABASE_URL, anon, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (cookies) => {
        for (const { name, value } of cookies) {
          if (value) jar.set(name, value);
          else jar.delete(name);
        }
        if (jar.size > 0) written();
      },
    },
  });
  await client.auth.setSession({ access_token: session.access_token, refresh_token: session.refresh_token });
  await Promise.race([done, new Promise((resolve) => setTimeout(resolve, COOKIE_WAIT_MS))]);
  if (jar.size === 0) fail("the session never produced any cookies.");
  const domain = new URL(SITE).hostname;
  return [...jar].map(([name, value]) => ({ name, value, domain, path: "/", expires: -1, httpOnly: false, secure: true, sameSite: "Lax" }));
}

// Each of the account's people with a full name, cut to the first name ("Sam Lee" -> "Sam").
async function shortNames(userId, admin) {
  const rows = await call(`${SUPABASE_URL}/rest/v1/people?select=name&user_id=eq.${userId}`, admin, { headers: { "Accept-Profile": "concierge" } });
  return rows
    .map((r) => r.name.trim())
    .filter((name) => name.includes(" "))
    .map((name) => [name, name.split(/\s+/)[0]]);
}

const keys = prodKeys();
const session = await signIn(keys);
try {
  const names = await shortNames(session.user.id, keys.admin);
  const cookies = await sessionCookies(session, keys.anon);
  const browser = await chromium.launch();
  for (const colorScheme of ["light", "dark"]) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme });
    await context.addCookies(cookies);
    const page = await context.newPage();
    for (const screen of config.screens) {
      await page.goto(SITE + screen.path, { waitUntil: "networkidle" });
      await page.waitForTimeout(SETTLE_MS);
      await page.evaluate((pairs) => {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          for (const [full, first] of pairs) node.nodeValue = node.nodeValue.split(full).join(first);
        }
      }, names);
      if (screen.open) {
        // Only an explainer's (i) button may be tapped: it opens a sheet and changes nothing.
        if (!/^What.s in the /.test(screen.open)) throw new Error(`home:shots: won't tap "${screen.open}"; only an explainer's (i) button`);
        await page.getByRole("button", { name: screen.open, exact: true }).click();
        await page.waitForTimeout(SETTLE_MS);
      }
      const png = await page.screenshot();
      const file = path.join(OUT, `${screen.file}-${colorScheme}.webp`);
      await sharp(png).webp({ quality: 82 }).toFile(file);
      console.log(`home:shots: ${path.relative(WEB_APP, file)}`);
    }
    await context.close();
  }
  await browser.close();
} finally {
  const ended = await fetch(`${SUPABASE_URL}/auth/v1/logout?scope=local`, { method: "POST", headers: { apikey: keys.anon, Authorization: `Bearer ${session.access_token}` } });
  if (!ended.ok) console.error(`home:shots: couldn't end the session (${ended.status}). It expires by itself.`);
}
console.log("home:shots: done. Look at every picture for addresses, phone numbers, card digits and order numbers before committing.");
