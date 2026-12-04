import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type BrowserContext } from "@playwright/test";

// ALL-205: a capture of a made-up profile grid (lib/ai/fixtures/screens/profile-grid-mock.png, no
// real person) is read on production into Life and Into facts, and What we know shows a Life group.
// It spends one AI read (about 1.5 cents), so it runs only when asked:
//   LIVE_CHECK_PAID=1 pnpm live-check e2e-live/all-205-capture-reading.spec.ts
// The read needs the account's paid features: turn them on just before (as allensforever711, SQL on
// prod: update concierge.accounts set paid_features = true where user_id = <the QA account's id>)
// and back off right after; with them off the read comes back "pending" and the check fails.
// It adds one made-up person, with no occasion, so no round can start, and deletes them after
// (a soft delete like every delete in the app, T27).
test.skip(process.env.LIVE_CHECK_PAID !== "1", "spends an AI read: set LIVE_CHECK_PAID=1 to run it");

const fixtures = path.join(__dirname, "../lib/ai/fixtures/screens");
const screen = (JSON.parse(readFileSync(path.join(fixtures, "manifest.json"), "utf8")) as { file: string; title: string; url: string; text: string }[]).find(
  (s) => s.file === "profile-grid-mock.png",
)!;

/** The signed-in session's access token, from the Supabase auth cookie (possibly split into chunks). */
async function accessToken(context: BrowserContext): Promise<string> {
  const parts = (await context.cookies())
    .filter((c) => /^sb-.+-auth-token(\.\d+)?$/.test(c.name))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const raw = parts.map((c) => c.value).join("");
  const json = raw.startsWith("base64-") ? Buffer.from(raw.slice(7), "base64url").toString("utf8") : decodeURIComponent(raw);
  return (JSON.parse(json) as { access_token: string }).access_token;
}

let personPage = "";
let person = "";

test.beforeEach(async ({ page }) => {
  test.skip(test.info().project.name !== "android", "one read is enough: phone only");
  person = `Live check ${Date.now()}`;
  await page.goto("/people/new");
  await expect(page.getByRole("button", { name: "Add someone" })).toBeEnabled();
  await page.getByLabel("Name").fill(person);
  await page.getByLabel("Who are they to you?").selectOption({ label: "Wife" });
  await page.getByRole("button", { name: `Add ${person}` }).click();
  await expect(page).toHaveURL(/\/give$/);
  await page.getByRole("link", { name: person, exact: true }).click();
  await expect(page).toHaveURL(/\/people\/[0-9a-f-]{36}$/);
  personPage = page.url();
});

test.afterEach(async ({ page }) => {
  if (!personPage) return;
  await page.goto(personPage);
  await page.getByRole("button", { name: `Delete ${person}` }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page).toHaveURL(/\/give$/);
  personPage = "";
});

test("a profile grid capture comes back with Life and Into facts", async ({ page, context }) => {
  const personId = personPage.split("/").pop()!;
  // The extension always sends a JPEG.
  const png = readFileSync(path.join(fixtures, "profile-grid-mock.png")).toString("base64");
  await page.setContent(`<body style="margin:0"><img style="display:block" src="data:image/png;base64,${png}"></body>`);
  const jpeg = await page.locator("img").screenshot({ type: "jpeg", quality: 80 });

  const form = new FormData();
  form.set("person_id", personId);
  form.set("url", screen.url);
  form.set("title", screen.title);
  form.set("text", screen.text);
  form.set("screenshot", new Blob([new Uint8Array(jpeg)], { type: "image/jpeg" }), "screenshot.jpg");
  const response = await fetch(new URL("/api/captures?facts=2", personPage), {
    method: "POST",
    headers: { Authorization: `Bearer ${await accessToken(context)}` },
    body: form,
  });
  expect(response.status).toBe(201);
  const { extraction } = (await response.json()) as { extraction: { status: string; reason?: string; facts: { category: string; value: string }[] } };
  console.log(JSON.stringify(extraction));
  // "pending" means paid features are off for the account, or the day's reads are used up.
  expect(extraction.status, JSON.stringify(extraction)).toBe("extracted");
  const categories = extraction.facts.map((f) => f.category);
  expect(categories).toContain("life");
  expect(categories).toContain("interest");

  await page.goto(`${personPage}/know`);
  // What we know sums each kind up in a row; Life's opens its own page.
  await expect(page.getByRole("link", { name: /^Life: / })).not.toHaveAccessibleName("Life: Nothing yet");
  await page.screenshot({ path: test.info().outputPath("what-we-know.png"), fullPage: true });
  await page.goto(`${personPage}/know/life`);
  await expect(page.getByRole("region", { name: "Life" }).getByRole("listitem").first()).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("what-we-know-life.png"), fullPage: true });
});
