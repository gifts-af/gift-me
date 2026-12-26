import { expect, test } from "@playwright/test";
import { createFreshUser } from "./fresh-user";
import { rest, rpcAs } from "./rounds";
import { session, signIn } from "./sign-in";

// A week after an occasion, claimed gifts move to the list's Gift Archive (planning decision
// 73), against the real server and database, with the tick's test clock (?now=). The timing
// rules in detail are packages/core's tests; the moves are pgTAP's and reveals-db.test.ts's.
//
// The tick's reveal step is global, so it would also reveal live claims other specs make today.
// So this owner's occasion is a March 5 birthday (saved before it, so it counts), with list_reveal_since moved to March 1: the
// reveal it makes takes only claims before March 6, and every other spec's claims are made now.
// Both settings go back afterwards. One browser only (no @layout tag), so no other worker runs
// these hooks at the same time. A server tested through E2E_BASE_URL must have been started with
// CRON_SECRET=e2e-cron-secret and EMAIL_OUTBOX=log.

test.describe.configure({ mode: "serial" });
const CRON_SECRET = "e2e-cron-secret";

const setting = async (key: string) => (await rest<{ value: unknown }[]>(`app_settings?select=value&key=eq.${key}`))[0].value;
const setSetting = (key: string, value: unknown) => rest(`app_settings?key=eq.${key}`, { method: "PATCH", body: { value } });

let saved: { enabled: unknown; since: unknown };
test.beforeAll(async () => {
  saved = { enabled: await setting("list_reveal_enabled"), since: await setting("list_reveal_since") };
  await setSetting("list_reveal_enabled", 1);
  await setSetting("list_reveal_since", "2026-03-01");
});
test.afterAll(async () => {
  await setSetting("list_reveal_enabled", saved.enabled);
  await setSetting("list_reveal_since", saved.since);
});

test("a week after a birthday the owner sees who their gifts were from, and so does everyone with the link", async ({
  page,
  browser,
  baseURL,
}) => {
  const owner = await createFreshUser();
  const { user } = await session(owner);
  await rest("account_birthdays", { method: "POST", profile: "public", body: { user_id: user.id, month: 3, day: 5, updated_at: "2026-01-01T00:00:00Z" } });
  await rpcAs(owner, "lists", "save_list_checked", {
    p_list_id: null,
    p_title: null,
    p_items: ["Wool scarf", "Board game"].map((name) => ({
      id: null, name, price_cents: 2500, image_url: null, product_url: null, asin: null, source: "manual", added_at: null,
    })),
    p_expected: null,
  });
  const [list] = await rest<{ id: string; share_token: string }[]>(`lists?select=id,share_token&owner_id=eq.${user.id}`, { profile: "lists" });
  const [scarf] = await rest<{ id: string }[]>(`list_items?select=id&list_id=eq.${list.id}&name=eq.Wool%20scarf`, { profile: "lists" });
  await rest("gift_claims", {
    method: "POST",
    profile: "lists",
    body: { item_id: scarf.id, claimer_id: null, claimer_name: "Sam", claimed_at: "2026-03-02T18:00:00Z" },
  });

  // March 12 in Hawaii: a week after the birthday.
  const tick = await page.request.get("/api/rounds/tick?only=list_reveals&now=2026-03-12T22:00:00Z", {
    headers: { Authorization: `Bearer ${CRON_SECRET}` },
    timeout: 120_000,
  });
  expect(tick.ok()).toBe(true);

  await signIn(page, owner);
  await page.goto("/lists");
  const dialog = page.getByRole("dialog", { name: "Hope you had a great birthday!" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Wool scarf — from Sam")).toBeVisible();
  await expect(dialog.getByText(/^1 gift is still on your list\./)).toBeVisible();
  await dialog.getByRole("button", { name: "Review my list" }).click();
  await expect(dialog).toBeHidden();

  // The live list keeps the unclaimed gift; the claimed one is in the archive at the bottom.
  await expect(page.getByRole("heading", { level: 3, name: "Board game", exact: true })).toBeVisible();
  // A dropdown, closed at first; the newest occasion opens with it.
  const claimed = page.getByRole("region", { name: "Gift Archive" });
  await expect(claimed.getByText("1 gift").first()).toBeVisible();
  await expect(claimed.getByText("Wool scarf — from Sam")).toBeHidden();
  await claimed.getByText("Gift Archive", { exact: true }).click();
  await expect(claimed.getByText("Birthday 2026")).toBeVisible();
  await expect(claimed.getByText("Wool scarf — from Sam")).toBeVisible();

  // Seen once: it doesn't come back.
  await page.reload();
  await expect(page.getByRole("region", { name: "Gift Archive" })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  const visitorContext = await browser.newContext({ baseURL, viewport: page.viewportSize() });
  try {
    const visitor = await visitorContext.newPage();
    await visitor.goto(`/share/${list.share_token}`);
    const shared = visitor.getByRole("region", { name: "Gift Archive" });
    await shared.getByText("Gift Archive", { exact: true }).click();
    await expect(shared.getByText("Wool scarf — from Sam")).toBeVisible();
    await expect(visitor.getByRole("button", { name: /Claim Board game/ })).toBeVisible();
    await expect(visitor.getByRole("button", { name: /Claim Wool scarf/ })).toHaveCount(0);
  } finally {
    await visitorContext.close();
  }
});
