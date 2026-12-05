import { expect, test } from "@playwright/test";
import { keepConciergeClosed } from "./connect-switch";
import { createFreshUser } from "./fresh-user";
import { signIn } from "./sign-in";

// Settings > Paying for gifts for an account that can't add a card yet: the concierge is closed
// (a fresh database's value) and the account has no paid features. Every buyer pays by card
// (planning 72), so the page has no other way to pay to offer; it says buying isn't open yet. The
// card screens themselves are card-payments.spec.ts's, the payments list payment-history.spec.ts's,
// and adding a card once the concierge opens open-concierge.spec.ts's.
test.skip(!!process.env.E2E_BASE_URL, "needs local Supabase");

// open-concierge.spec.ts opens the concierge while it runs, which would let this account add a card.
keepConciergeClosed();

test("without a card visit allowed, it says buying isn't open yet and offers nothing", async ({ page }) => {
  await signIn(page, await createFreshUser());
  await page.goto("/settings/paying");
  await expect(page.getByRole("heading", { level: 1, name: "Paying for gifts" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Buying gifts isn't open on your account yet. We'll tell you when it opens up." })).toBeVisible();
  await expect(page.getByRole("button", { name: /^(Add a card|Replace card|Remove card)$/ })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Payments" })).toHaveCount(0);
});
