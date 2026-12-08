import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { holdConciergeClosed, holdConnectOn, whileConciergeOpen } from "./connect-switch";
import { FAKE_STRIPE_URL } from "./fake-stripe";
import { createFreshUser } from "./fresh-user";
import { localSupabase } from "./local-supabase";
import { phoneLayoutProblems } from "./phone-layout";
import { personFor, rest } from "./rounds";
import { session, signIn } from "./sign-in";

// ALL-193: the concierge open to everyone, with a saved card turning on what costs money. A fresh
// sign-up lands on Give with Add a card at the top; saving a card on (fake) Stripe's page comes
// back where it started, with "Card saved" once on Give. A person's page and Gift ideas ask the
// same way. Before the concierge opens (concierge_open 0, a fresh database's value) none of it
// shows. What each prompt says in every state is in the component tests
// (components/concierge/__tests__/add-card-prompt.test.tsx), the visit's checks and limits in
// card-db.test.ts, and buying with no phone yet in card-placing-db.test.ts and card-payments.spec.ts.
// Opening the concierge changes what every fresh account sees, so it waits until no spec that
// needs it closed is running (keepConciergeClosed, connect-switch.ts).
test.skip(!!process.env.E2E_BASE_URL, "needs the fake Stripe and local Supabase");

const supabase = localSupabase();
const PROMPT = "Add a card to start getting gift ideas";

async function setOpen(open: boolean): Promise<void> {
  await rest("app_settings?key=eq.concierge_open", { method: "PATCH", body: { value: open ? 1 : 0 } });
}

/** On Stripe's (fake) page: save the test card. */
async function saveOnStripe(page: Page) {
  await page.waitForURL(`${FAKE_STRIPE_URL}/pay/**`);
  await page.getByRole("link", { name: "Save card" }).click();
}

// Every card visit needs paying by card on (card-payments.spec.ts switches it off in one test).
let release: (() => void) | null = null;
test.beforeEach(async ({}, info) => {
  info.setTimeout(150_000);
  release = await holdConnectOn();
});
test.afterEach(() => {
  release?.();
  release = null;
});

test("AC-1, AC-5: a fresh sign-up lands on Give, adds a card there with no phone, and comes back to Card saved once", async ({ page }) => {
  const email = `e2e-${randomUUID()}@example.test`;
  const password = "e2e-local-only-password";
  await whileConciergeOpen(setOpen, async () => {
    // The local stack confirms accounts itself, so the sign-up request is held here, and the link
    // production's email would carry is made below from what it asked for (as add-from-list-link.spec.ts).
    let redirectTo = null as string | null;
    await page.route("**/auth/v1/signup*", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      redirectTo = new URL(route.request().url()).searchParams.get("redirect_to");
      await route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: { id: randomUUID(), aud: "authenticated", email, identities: [] } });
    });
    // Where the home page's Get started free goes (home.spec.ts follows the button itself; the
    // public pages cache the switch for minutes, so this goes straight there).
    await page.goto("/auth/sign-up?next=/give");
    await page.getByLabel("Email").fill(email);
    // eslint-disable-next-line no-restricted-syntax -- this tests signing up
    await page.getByLabel("Password", { exact: true }).fill(password);
    // eslint-disable-next-line no-restricted-syntax -- as above
    await page.getByLabel("Repeat password").fill(password);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page).toHaveURL(/\/auth\/sign-up-success/);
    const made = await fetch(`${supabase.url}/auth/v1/admin/generate_link`, {
      method: "POST",
      headers: { apikey: supabase.serviceRoleKey, Authorization: `Bearer ${supabase.serviceRoleKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ type: "signup", email, password }),
    });
    expect(made.ok).toBe(true);
    const { hashed_token } = (await made.json()) as { hashed_token: string };
    expect(redirectTo).toMatch(/\/give$/);
    await page.goto(`/auth/confirm?token_hash=${hashed_token}&type=email&next=${redirectTo}`);

    // Give, with the prompt at the top and nothing to request.
    await expect(page).toHaveURL(/\/give$/);
    await expect(page.getByRole("heading", { name: PROMPT })).toBeVisible();
    await expect(page.getByText(/request access|invite only/i)).toHaveCount(0);
    await expect(page.getByText("The concierge isn't taking new people right now")).toHaveCount(0);

    // Add a card: no phone asked, Stripe's page, and back to Give.
    await expect(page.getByLabel("Your phone")).toHaveCount(0);
    await page.getByRole("button", { name: "Add a card" }).click();
    await saveOnStripe(page);
    await page.waitForURL(/\/give(\?card=saved)?$/);
    await expect(page.getByRole("status").filter({ hasText: "Card saved" })).toHaveText(
      /Card saved\s*We'll email you gift ideas ahead of your people's occasions\. Nothing is bought until you say so\./,
    );
    await expect(page.getByRole("heading", { name: PROMPT })).toHaveCount(0);
    // Shown once: the address loses ?card=saved, so a reload doesn't show it again.
    await expect(page).toHaveURL(/\/give$/);
    await page.reload();
    await expect(page.getByRole("heading", { name: "People" })).toBeVisible();
    await expect(page.getByText("Card saved")).toHaveCount(0);

    const id = (await session({ email, password })).user.id;
    const [account] = await rest<{ funding_mode: string; buyer_phone: string | null; stripe_payment_method_id: string | null }[]>(
      `accounts?select=funding_mode,buyer_phone,stripe_payment_method_id&user_id=eq.${id}`,
    );
    expect(account).toMatchObject({ funding_mode: "connect", buyer_phone: null, stripe_payment_method_id: expect.stringMatching(/^pm_/) });
  });
});

test("AC-4, AC-5: a person's page and their Gift ideas ask for a card, and Stripe comes back to the person", async ({ page }) => {
  const creds = await createFreshUser();
  const id = (await session(creds)).user.id;
  const { personId } = await personFor(id, "Jennifer");
  await signIn(page, creds);
  await whileConciergeOpen(setOpen, async () => {
    await page.goto(`/people/${personId}/ideas`);
    await expect(page.getByRole("heading", { name: "Add a card to get gift ideas" })).toBeVisible();
    await expect(page.getByRole("button", { name: /^Suggest/ })).toHaveCount(0);

    await page.goto(`/people/${personId}`);
    await expect(page.getByRole("heading", { name: "Add a card to start gift ideas for Jennifer" })).toBeVisible();
    await expect(page.getByText("No subscription. You'll get ideas before their birthday, and you're only charged for a gift you approve. Ideas cost us real money, so a card tells us you might buy one.")).toBeVisible();
    await page.getByRole("button", { name: "Add a card" }).click();
    await saveOnStripe(page);
    await page.waitForURL(new RegExp(`/people/${personId}$`));
    await expect(page.getByRole("heading", { name: "Jennifer", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: /^Add a card/ })).toHaveCount(0);
  });
});

test("before the concierge opens, Give and a person's page stay as they were: no Add a card", async ({ page }) => {
  const done = await holdConciergeClosed();
  try {
    const creds = await createFreshUser();
    const { personId } = await personFor((await session(creds)).user.id, "Jennifer");
    await signIn(page, creds);
    await page.goto("/give");
    await expect(page.getByRole("heading", { name: "People" })).toBeVisible();
    await expect(page.getByRole("heading", { name: PROMPT })).toHaveCount(0);
    await page.goto(`/people/${personId}`);
    await expect(page.getByRole("heading", { name: "Jennifer", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: /^Add a card/ })).toHaveCount(0);
  } finally {
    done();
  }
});

test("Give's Add a card fits the screen, light and dark", { tag: "@layout" }, async ({ page }) => {
  await signIn(page, await createFreshUser());
  await whileConciergeOpen(setOpen, async () => {
    await page.goto("/give");
    await expect(page.getByRole("heading", { name: PROMPT })).toBeVisible();
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      expect(await phoneLayoutProblems(page)).toEqual([]);
    }
  });
});
