import { expect, test, type Browser, type Page } from "@playwright/test";
import { createFreshUser } from "./fresh-user";
import { localSupabase } from "./local-supabase";
import { phoneLayoutProblems } from "./phone-layout";
import { session, signIn } from "./sign-in";

// Favorites and sorting (ALL-190, planning decision 69) against the real
// server and database. The ordering rules in detail are sortForViewer's and
// SharedList's component tests.

async function addGift(page: Page, name: string, price: string) {
  await page.getByRole("button", { name: "Add by hand" }).click();
  await page.getByLabel("Gift name").fill(name);
  await page.getByLabel("Price").fill(price);
  await page.getByRole("button", { name: "Add to list" }).click();
  await expect(page.getByRole("heading", { level: 3, name, exact: true })).toBeVisible();
}

const names = (page: Page) => page.getByRole("heading", { level: 3 }).allTextContents();
const saved = (page: Page) => expect(page.getByRole("status", { name: "Save status" })).toHaveText("Saved");

type Credentials = Awaited<ReturnType<typeof createFreshUser>>;

async function shareToken(owner: Credentials): Promise<string> {
  const supabase = localSupabase();
  const { user } = await session(owner);
  const read = await fetch(`${supabase.url}/rest/v1/lists?select=share_token&owner_id=eq.${user.id}`, {
    headers: { apikey: supabase.serviceRoleKey, Authorization: `Bearer ${supabase.serviceRoleKey}`, "Accept-Profile": "lists" },
  });
  const [list] = (await read.json()) as { share_token: string }[];
  return list.share_token;
}

// An owner's list, in its own order: Kettle $20, Socks $5, Lamp $35, Mug $1, with Socks and Lamp starred.
async function starredList(page: Page): Promise<Credentials> {
  const owner = await createFreshUser();
  await signIn(page, owner);
  await page.goto("/lists");
  for (const [name, price] of [["Kettle", "20"], ["Socks", "5"], ["Lamp", "35"], ["Mug", "1"]]) await addGift(page, name, price);
  await saved(page);
  await page.getByRole("button", { name: "Mark Socks as a favorite" }).click();
  await page.getByRole("button", { name: "Mark Lamp as a favorite" }).click();
  await saved(page);
  return owner;
}

async function asVisitor<T>(browser: Browser, page: Page, baseURL: string | undefined, run: (visitor: Page) => Promise<T>) {
  const signedOut = await browser.newContext({ baseURL, viewport: page.viewportSize() });
  try {
    return await run(await signedOut.newPage());
  } finally {
    await signedOut.close();
  }
}

test("an owner stars gifts without moving them, and a friend sees them first, sorts by price and sees claims last", async ({
  page,
  browser,
  baseURL,
}) => {
  const owner = await starredList(page);
  await expect(page.getByRole("button", { name: "Remove Socks from favorites" })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => names(page)).toEqual(["Kettle", "Socks", "Lamp", "Mug"]);

  await page.reload();
  await expect.poll(() => names(page)).toEqual(["Kettle", "Socks", "Lamp", "Mug"]);
  await expect(page.getByRole("button", { name: "Remove Lamp from favorites" })).toBeVisible();

  const token = await shareToken(owner);
  await asVisitor(browser, page, baseURL, async (visitor) => {
    await visitor.goto(`/share/${token}`);
    await expect(visitor.getByRole("img", { name: "Favorite" })).toHaveCount(2);
    await expect.poll(() => names(visitor)).toEqual(["Socks", "Lamp", "Kettle", "Mug"]);

    await visitor.getByLabel("Sort").selectOption("Price: low to high");
    await expect.poll(() => names(visitor)).toEqual(["Mug", "Socks", "Kettle", "Lamp"]);
    await visitor.getByLabel("Sort").selectOption("Price: high to low");
    await expect.poll(() => names(visitor)).toEqual(["Lamp", "Kettle", "Socks", "Mug"]);

    await visitor.getByRole("button", { name: "Claim Lamp" }).click();
    const dialog = visitor.getByRole("dialog");
    await dialog.getByLabel(/Your name/).fill("Jordan");
    await dialog.getByRole("button", { name: "Claim gift" }).click();
    await dialog.getByRole("button", { name: "Not now" }).click();
    await expect.poll(() => names(visitor)).toEqual(["Kettle", "Socks", "Mug", "Lamp"]);

    await visitor.reload();
    await expect(visitor.getByLabel("Sort")).toHaveValue("default");
    await expect.poll(() => names(visitor)).toEqual(["Socks", "Kettle", "Mug", "Lamp"]);
  });

  // The owner never sees claims, so their own share link doesn't move Lamp (decision 39).
  await page.goto(`/share/${token}`);
  await expect.poll(() => names(page)).toEqual(["Socks", "Lamp", "Kettle", "Mug"]);
});

test.describe("at 320 px, the narrowest phone", { tag: "@layout" }, () => {
  test.use({ viewport: { width: 320, height: 640 } });

  test("the star, Remove and the sort control fit", async ({ page, browser, baseURL }) => {
    const owner = await starredList(page);
    expect(await phoneLayoutProblems(page)).toEqual([]);
    const token = await shareToken(owner);
    await asVisitor(browser, page, baseURL, async (visitor) => {
      await visitor.goto(`/share/${token}`);
      await expect(visitor.getByLabel("Sort")).toBeVisible();
      expect(await phoneLayoutProblems(visitor)).toEqual([]);
    });
  });
});
