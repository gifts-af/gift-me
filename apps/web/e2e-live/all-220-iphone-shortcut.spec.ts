import { expect, test } from "@playwright/test";

// ALL-220 on giftsaf.com, as the QA account: with no iPhone Shortcut yet
// (app_settings iphone_shortcut_url empty), My list shows no Shortcut link, even
// to an iPhone, the one device it would show on. Read-only. Run with
// `pnpm live-check e2e-live/all-220-iphone-shortcut.spec.ts`.
test.use({
  userAgent:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
});

test("My list has no iPhone Shortcut link while the setting is empty", async ({ page }) => {
  await page.goto("/lists");
  await expect(page.getByLabel("Paste a link")).toBeEnabled({ timeout: 20_000 });
  expect(await page.evaluate(() => navigator.userAgent)).toContain("iPhone");
  await expect(page.getByRole("link", { name: /Save to GiftsAF/ })).toHaveCount(0);
  await expect(page.getByText(/Share button/)).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("my-list-no-shortcut.png") });
});
