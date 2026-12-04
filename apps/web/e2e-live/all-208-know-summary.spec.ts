import { expect, test } from "@playwright/test";
import { CATEGORY_GROUPS } from "@gifts-af/core";

// ALL-208 on production: What we know shows a row for every kind, each opening that kind's page,
// whose own box adds to that kind; an unknown kind is not found. The shared account keeps no
// people it didn't have, so this adds a made-up person (no occasion, so no round can start) and
// deletes them after (a soft delete like every delete in the app, T27). Run with
// `pnpm live-check e2e-live/all-208-know-summary.spec.ts`.

test("What we know: a row per kind, each kind's page adds to it", async ({ page }) => {
  const person = `Live check ${Date.now()}`;
  await page.goto("/people/new");
  await expect(page.getByRole("button", { name: "Add someone" })).toBeEnabled();
  await page.getByLabel("Name").fill(person);
  await page.getByLabel("Who are they to you?").selectOption({ label: "Mother" });
  await page.getByRole("button", { name: `Add ${person}` }).click();
  await expect(page).toHaveURL(/\/give$/);
  await page.getByRole("link", { name: person, exact: true }).click();
  await expect(page).toHaveURL(/\/people\/[0-9a-f-]{36}$/);
  const personUrl = page.url();

  try {
    await page.getByRole("link", { name: /^What we know/ }).click();
    await expect(page.getByRole("heading", { level: 1, name: "What we know" })).toBeVisible();
    const rows = page.getByRole("list", { name: "Kinds" }).getByRole("link");
    await expect(rows).toHaveCount(CATEGORY_GROUPS.length);
    await expect(page.getByRole("link", { name: "Interests: Nothing yet" })).toBeVisible();
    await page.screenshot({ path: test.info().outputPath("summary-empty.png"), fullPage: true });

    await page.getByRole("link", { name: "Interests: Nothing yet" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Interests" })).toBeVisible();
    await expect(page.getByText("Nothing here yet.")).toBeVisible();
    const box = page.getByRole("textbox", { name: "Add an interest" });
    await box.fill("pottery");
    await box.press("Enter");
    await expect(page.getByRole("region", { name: "Interests" }).getByText("pottery")).toBeVisible();
    await page.screenshot({ path: test.info().outputPath("interests.png"), fullPage: true });

    await page.getByRole("link", { name: /What we know/ }).first().click();
    await expect(page.getByRole("link", { name: "Interests: pottery, 1 fact" })).toBeVisible();
    await page.screenshot({ path: test.info().outputPath("summary.png"), fullPage: true });

    // Not found, though the status is 200: the page has started streaming before the kind is checked.
    await page.goto(`${personUrl}/know/hobbies`);
    await expect(page.getByText(/could not be found/i).first()).toBeVisible();
  } finally {
    await page.goto(personUrl);
    await page.getByRole("button", { name: /^Delete Live check/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page).toHaveURL(/\/give$/);
  }
});
