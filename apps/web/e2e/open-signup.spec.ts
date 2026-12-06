import { expect, test, type Page } from "@playwright/test";
import { createFreshUser, giveAccess } from "./fresh-user";
import { keepConciergeClosed } from "./connect-switch";
import { phoneLayoutProblems } from "./phone-layout";
import { personFor, rest, rpcAs } from "./rounds";
import { session, signIn, type Credentials } from "./sign-in";

// What these show depends on the concierge being closed (a fresh database's value), which
// open-concierge.spec.ts opens for a moment.
keepConciergeClosed();

// People are free. Without access, the concierge's pages show the closed card
// and nothing of their own, whatever is in the account.

const NAME = "Zebulon";

async function seedPerson(user: Credentials): Promise<string> {
  const userId = (await session(user)).user.id;
  const [person] = await rest<{ id: string }[]>("people", {
    method: "POST",
    profile: "public",
    body: { user_id: userId, name: NAME, relationship: "friend" },
  });
  return person.id;
}

// Each gated page, and its own title.
const gated = (id: string): [path: string, ownTitle: string][] => [
  [`/people/${id}/ideas`, "Gift ideas for"],
  ["/settings/reminders", "Reminders"],
  ["/settings/over-budget", "Over-budget allowance"],
  ["/settings/paying", "Paying for gifts"],
];

// The people pages anyone signed in can use. With the list card on, a person's
// list screen sends you back to the person, so its title is theirs.
const open = (id: string, name: string): [path: string, title: string][] => [
  ["/people/new", "Add someone you buy for"],
  ["/people/import", "Who do you buy gifts for?"],
  [`/people/${id}`, name],
  [`/people/${id}/about`, `About ${name}`],
  [`/people/${id}/address`, "Shipping address for"],
  [`/people/${id}/budget`, "Budget for"],
  [`/people/${id}/gifts`, "Past gifts for"],
  [`/people/${id}/list`, name],
  [`/people/${id}/questions`, "A few questions about"],
  [`/people/${id}/saved-gifts`, "Saved gifts for"],
];

const CLOSED = "The concierge isn't taking new people right now";
const closed = (page: Page) => page.getByText(CLOSED);

// "/" redirects from inside its loading state, so the browser navigates a second
// time and Playwright can report the first as interrupted. The URL checks after wait for the landing.
async function openSite(page: Page) {
  await page.goto("/").catch((error: Error) => {
    if (!error.message.includes("is interrupted by another navigation")) throw error;
  });
}

test("without access, the concierge's pages show the closed card and none of their own content (AC-19)", async ({ page }) => {
  const user = await createFreshUser(undefined, { access: false });
  const id = await seedPerson(user);
  const theirs = await seedPerson(await createFreshUser());
  await signIn(page, user);

  // Someone else's person looks the same as your own: nothing is read.
  for (const [path, ownTitle] of [...gated(id), ...gated(theirs).slice(0, 1)]) {
    await test.step(path, async () => {
      await page.goto(path);
      await expect(closed(page)).toBeVisible();
      // In the page's frame, under the top bar.
      await expect(page.getByRole("main")).toHaveCount(1);
      await expect(page.getByRole("main")).toContainText("Your people and lists are free as always.");
      await expect(page.getByRole("button", { name: /request/i })).toHaveCount(0);
      await expect(page.getByRole("banner")).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      if (path.endsWith("/ideas")) {
        await expect(page.getByRole("link", { name: "Back", exact: true })).toHaveAttribute("href", path.replace("/ideas", ""));
      }
      // The whole response, as a page and as the data a link inside the app
      // fetches: the page's own content isn't hidden in either.
      for (const headers of [{}, { rsc: "1" }] as Record<string, string>[]) {
        const body = await (await page.request.get(path, { headers })).text();
        expect(body).toContain(CLOSED);
        expect(body).not.toContain(NAME);
        expect(body).not.toContain(ownTitle);
      }
    });
  }
  await page.goto(`/people/${id}/ideas`);
  await page.getByRole("link", { name: "Back", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/people/${id}$`));
  await expect(page.getByRole("heading", { level: 1, name: NAME })).toBeVisible();

  // Let in, the same account sees every page, so "not shown" above means something.
  await giveAccess((await session(user)).user.id);
  for (const [path, ownTitle] of gated(id)) {
    await test.step(`${path} with access`, async () => {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toContainText(ownTitle);
    });
  }
  await page.goto(`/people/${id}/ideas`);
  await expect(page.getByRole("main").getByRole("link", { name: NAME })).toHaveAttribute("href", `/people/${id}`);
  await expect(page.getByRole("link", { name: "Back", exact: true })).toHaveCount(0);
});

test("without access, you can add people, from scratch or a shared list, and use their pages (AC-4, AC-5, AC-19)", async ({ page }) => {
  test.slow(); // Every people page.
  await signIn(page, await createFreshUser(undefined, { access: false }));
  await page.goto("/people/new");
  await expect(page.getByRole("button", { name: "Add someone" })).toBeEnabled();
  await page.getByLabel("Name").fill(NAME);
  await page.getByLabel("Who are they to you?").selectOption({ label: "Friend" });
  await page.getByRole("button", { name: `Add ${NAME}` }).click();
  await expect(page).toHaveURL(/\/give$/);
  const person = page.getByRole("link", { name: NAME, exact: true });
  await expect(person).toBeVisible();
  await expect(page.getByText("No list linked")).toBeVisible();
  const id = (await person.getAttribute("href"))!.split("/").pop()!;

  for (const [path, title] of open(id, NAME)) {
    await test.step(path, async () => {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toContainText(title);
      await expect(closed(page)).toHaveCount(0);
    });
  }

  // What only the concierge does isn't on their page. The rest is.
  await page.goto(`/people/${id}`);
  await expect(page.getByRole("link", { name: /^Saved gifts/ })).toBeVisible();
  await expect(page.getByRole("switch", { name: "Christmas" })).toBeVisible();
  const concierge = [
    page.getByRole("link", { name: /^Gift ideas/ }),
    page.getByRole("region", { name: "How ready their ideas are" }),
    page.getByText(/^(Order by|Too late to ship)/),
    page.getByRole("main").getByText(/waiting on an address/),
  ];
  for (const part of concierge) await expect(part).toHaveCount(0);
  await expect(page.getByText("Reminders come with the concierge.")).toBeVisible();

  // Someone's list, from the link they shared.
  const owner = await createFreshUser("Odalys");
  await saveList(owner);
  const [list] = await rest<{ share_token: string }[]>(`lists?select=share_token&owner_id=eq.${(await session(owner)).user.id}`, { profile: "lists" });
  await page.goto(`/share/${list.share_token}`);
  await page.getByRole("link", { name: "Add to your people" }).click();
  await expect(page.getByLabel("Name")).toHaveValue("Odalys");
  await expect(page.getByRole("main").getByText(/waiting on an address/)).toHaveCount(0);
  await page.getByLabel("Who are they to you?").selectOption({ label: "Mother" });
  await page.getByRole("button", { name: "Add Odalys" }).click();
  await expect(page).toHaveURL(/\/people\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("link", { name: "See their list" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Does Odalys have a GiftsAF list?" })).toHaveCount(0);
  await page.goto("/give");
  await expect(page.getByRole("link", { name: "Odalys", exact: true })).toBeVisible();
  // "Add birthday" shares the line when there's no birthday.
  await expect(page.getByText(/^Their own list/)).toBeVisible();
});

test("with access, a person's page has the concierge's parts (AC-9)", async ({ page }) => {
  const user = await createFreshUser();
  const { personId } = await personFor((await session(user)).user.id, NAME);
  await signIn(page, user);
  await page.goto(`/people/${personId}`);
  await expect(page.getByRole("link", { name: /^Gift ideas/ })).toBeVisible();
  await expect(page.getByRole("region", { name: "How ready their ideas are" })).toBeVisible();
  await expect(page.getByText(/^Order by/)).toBeVisible();
  await expect(page.getByRole("main").getByText(/waiting on an address/)).toBeVisible();
  await expect(page.getByText("Reminders come with the concierge.")).toHaveCount(0);
});

test("the closed card fits the screen, on the concierge's pages and on Give", { tag: "@layout" }, async ({ page }, testInfo) => {
  const user = await createFreshUser(undefined, { access: false });
  const ideas = `/people/${await seedPerson(user)}/ideas`;
  await signIn(page, user);
  await page.goto(ideas);
  await expect(closed(page)).toBeVisible();
  expect(await phoneLayoutProblems(page)).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath("closed.png") });
  await page.goto("/give");
  await expect(closed(page)).toBeVisible();
  expect(await phoneLayoutProblems(page)).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath("closed-give.png"), fullPage: true });
});

test("without access, signing in and / land on My list, and Give shows People and the closed card (AC-3, AC-4, AC-19)", async ({ page }) => {
  const user = await createFreshUser(undefined, { access: false });
  await page.goto("/auth/login");
  await page.getByLabel("Email").fill(user.email);
  // eslint-disable-next-line no-restricted-syntax -- this tests where the sign-in form takes you
  await page.getByLabel("Password").fill(user.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/lists$/);
  await expect(page.getByRole("region", { name: "My list" })).toBeVisible();

  await page.getByRole("link", { name: "Give", exact: true }).click();
  await expect(page).toHaveURL(/\/give$/);
  await expect(page.getByRole("heading", { level: 1, name: "People" })).toBeVisible();
  await expect(page.getByText("Add the people you buy for, and keep their lists in one place.")).toBeVisible();
  await expect(closed(page)).toBeVisible();
  await expect(page.getByRole("button", { name: /request/i })).toHaveCount(0);
});

test("without access, Back after / sent you to My list leaves it", async ({ page }) => {
  await signIn(page, await createFreshUser(undefined, { access: false }));
  const list = page.getByRole("region", { name: "My list" });

  // Opened by its address, as the home-screen app does.
  await page.goto("/settings");
  await page.goto("/");
  await expect(page).toHaveURL(/\/lists$/);
  await expect(list).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();

  // Inside the app, by the logo, and again from the list itself.
  const logo = page.getByRole("link", { name: "GiftsAF", exact: true });
  await logo.click();
  await expect(page).toHaveURL(/\/lists$/);
  await expect(list).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  await logo.click();
  await expect(list).toBeVisible();
  await logo.click();
  await expect(page).toHaveURL(/\/lists$/);
  await expect(list).toBeVisible();
  // The press from the list added a second /lists, so Back shows the first.
  await page.goBack();
  await expect(page).toHaveURL(/\/lists$/);
  await expect(list).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
});

// T98 revises AC-9: "/" and the logo open My list, or Give once this browser has used it.
test("/ and the logo open My list, then Give once you've used it, with your people (AC-9)", async ({ page }) => {
  await signIn(page, await createFreshUser());
  await page.goto("/settings");
  await openSite(page);
  await expect(page).toHaveURL(/\/lists$/);

  await page.getByRole("link", { name: "Give", exact: true }).click();
  await expect(page).toHaveURL(/\/give$/);
  await expect(page.getByRole("heading", { level: 1, name: "People" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Give", exact: true })).toHaveAttribute("aria-current", "page");
  // Once the page has finished, so the card has had its chance.
  expect(await (await page.request.get("/give")).text()).not.toContain(CLOSED);
  await page.goto("/settings");
  // Its Get link prefetches /lists; only a page you open counts.
  await page.waitForLoadState("networkidle");
  await page.getByRole("link", { name: "GiftsAF", exact: true }).click();
  await expect(page).toHaveURL(/\/give$/);
  await expect(page.getByRole("heading", { level: 1, name: "People" })).toBeVisible();
});

test("signed out, /give goes to sign-in and back", async ({ page }) => {
  await page.goto("/give");
  await expect(page).toHaveURL(/\/auth\/login\?next=%2Fgive$/);
  const user = await createFreshUser();
  await page.getByLabel("Email").fill(user.email);
  // eslint-disable-next-line no-restricted-syntax -- this tests where the sign-in form takes you
  await page.getByLabel("Password").fill(user.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/give$/);
  await expect(page.getByRole("heading", { level: 1, name: "People" })).toBeVisible();
});

/** Saves a one-gift list. */
async function saveList(owner: Credentials): Promise<void> {
  await rpcAs(owner, "lists", "save_list_checked", {
    p_list_id: null,
    p_title: null,
    p_items: [{ id: null, name: "Wool socks", price_cents: 1500, image_url: null, product_url: null, asin: null, source: "manual", added_at: null }],
    p_expected: null,
  });
}

test("Settings without access shows your own settings and none of the concierge's (AC-7)", async ({ page }) => {
  const user = await createFreshUser("Jordan", { access: false });
  await signIn(page, user);
  await page.goto("/settings");
  const row = (name: RegExp) => page.getByRole("main").getByRole("link", { name });
  const groups = ["Reminders", "Gift ideas", "Paying for gifts"];
  await expect(row(/^Name/)).toBeVisible();
  await expect(page.getByLabel("Time zone")).toBeVisible();
  for (const name of groups) await expect(page.getByRole("heading", { name })).toHaveCount(0);
  expect(await (await page.request.get("/settings")).text()).not.toContain("/settings/paying");

  // With a list, My address shows here too.
  await saveList(user);
  await page.reload();
  await expect(row(/^My address/)).toBeVisible();
  for (const name of groups) await expect(page.getByRole("heading", { name })).toHaveCount(0);

  // Let in, the groups are there, so "not shown" above means something.
  await giveAccess((await session(user)).user.id);
  await page.reload();
  for (const name of groups) await expect(page.getByRole("heading", { name })).toBeVisible();
});

test("once access is off, the test email refuses and sends nothing (AC-16)", async ({ page }) => {
  const user = await createFreshUser();
  const { id } = (await session(user)).user;
  await signIn(page, user);
  await page.goto("/settings/reminders");
  const send = page.getByRole("button", { name: "Send me a test email" });
  await expect(send).toBeVisible();
  await rest(`accounts?user_id=eq.${id}`, { method: "PATCH", body: { concierge_access: false } });
  await send.click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("part of the concierge");
  expect(await rest(`notifications?user_id=eq.${id}`)).toEqual([]);
});
