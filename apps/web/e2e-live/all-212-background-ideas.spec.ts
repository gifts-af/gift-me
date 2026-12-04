import { expect, test } from "@playwright/test";

// ALL-212 on production: tap Suggest ideas, leave straight away while the run goes on in the
// background, come back, and the ideas are there. It spends one real idea run (AI and Zinc
// lookups, within idea_run_max_cents), so it runs only when asked:
//   LIVE_CHECK_PAID=1 pnpm live-check e2e-live/all-212-background-ideas.spec.ts
// The run needs the account's paid features: turn them on just before (as allensforever711, SQL on
// prod: update concierge.accounts set paid_features = true where user_id = <the QA account's id>)
// and back off right after. It adds one made-up person with one interest and no occasion, so no
// round can start, and deletes them after (a soft delete like every delete in the app, T27).
test.skip(process.env.LIVE_CHECK_PAID !== "1", "spends a real idea run: set LIVE_CHECK_PAID=1 to run it");

test("Suggest returns at once; leave, come back, and the ideas are there", async ({ page }) => {
  test.skip(test.info().project.name !== "android", "one run is enough: phone only");
  test.setTimeout(330_000);
  const person = `Live check ${Date.now()}`;
  await page.goto("/people/new");
  await expect(page.getByRole("button", { name: "Add someone" })).toBeEnabled();
  await page.getByLabel("Name").fill(person);
  await page.getByLabel("Who are they to you?").selectOption({ label: "Father" });
  await page.getByRole("button", { name: `Add ${person}` }).click();
  await expect(page).toHaveURL(/\/give$/);
  await page.getByRole("link", { name: person, exact: true }).click();
  await expect(page).toHaveURL(/\/people\/[0-9a-f-]{36}$/);
  const personUrl = page.url();

  try {
    await page.goto(`${personUrl}/know`);
    await page.getByRole("link", { name: "Interests: Nothing yet" }).click();
    const box = page.getByRole("textbox", { name: "Add an interest" });
    await box.fill("fly fishing");
    await box.press("Enter");
    await expect(page.getByRole("region", { name: "Interests" }).getByText("fly fishing")).toBeVisible();

    await page.goto(`${personUrl}/ideas`);
    const suggest = page.getByRole("button", { name: `Suggest ideas for ${person}` });
    const tapped = Date.now();
    await suggest.click();
    await expect(page.getByRole("status")).toContainText(`Finding ideas for ${person}`);
    await page.screenshot({ path: test.info().outputPath("finding-ideas.png"), fullPage: true });

    // AC-1: leaving works at once, with the run still going.
    await page.getByRole("link", { name: person, exact: true }).click();
    await expect(page).toHaveURL(personUrl);
    const left = Date.now() - tapped;
    console.log(JSON.stringify({ left_ms: left }));
    expect(left).toBeLessThan(15_000);
    const row = page.getByRole("link", { name: /^Gift ideas/ });
    await expect(row).toHaveText(/Finding…/);
    await page.screenshot({ path: test.info().outputPath("person-finding.png"), fullPage: true });

    // AC-3, AC-5: back on Gift ideas, the screen checks back on its own until the ideas are in.
    await row.click();
    await expect(page.getByRole("list", { name: "Gift ideas" }).getByRole("listitem").first()).toBeVisible({ timeout: 300_000 });
    await expect(page.getByRole("status")).toHaveCount(0);
    console.log(JSON.stringify({ ideas: await page.getByRole("list", { name: "Gift ideas" }).getByRole("listitem").count(), done_ms: Date.now() - tapped }));
    await page.screenshot({ path: test.info().outputPath("ideas-back.png"), fullPage: true });
  } finally {
    await page.goto(personUrl);
    await page.getByRole("button", { name: `Delete ${person}` }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page).toHaveURL(/\/give$/);
  }
});
