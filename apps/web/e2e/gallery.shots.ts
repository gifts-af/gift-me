import { execSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { holdConnectOn, keepConciergeClosed, whileConciergeOpen, whileConnectOff } from "./connect-switch";
import { createFreshUser } from "./fresh-user";
import { localSupabase } from "./local-supabase";
import { FAKE_PRODUCTS } from "./fake-zinc";
import { cardBuyer, dayFromNow, listBuyer, listFor, personFor, rest, seedFailedOrder, seedOrder, seedPastGifts, seedRound, type ListBuyer, type PastGiftsSeed } from "./rounds";
import { addMother, addSavedGift, linkListWithPhotos, saveBudgets, saveOneGiftList, saveSharedShoeAndColor, saveSneakerList } from "./seed";
import { signIn, session, type Credentials } from "./sign-in";
import { wrappedButtons } from "./phone-layout";

// Screenshots for the gallery (ALL-000, see playwright.gallery.config.ts).
// Add a screen by adding a line to SIGNED_OUT or SIGNED_IN.
const GALLERY_DIR = path.resolve(__dirname, "../gallery");

async function shoot(page: Page, name: string) {
  // Not "networkidle": the Turnstile widget keeps Chromium busy on the form pages.
  await page.waitForLoadState("load");
  // Streamed pages show "Loading…" first; shoot what follows it.
  await expect(page.getByText("Loading…", { exact: true })).toHaveCount(0, { timeout: 15_000 });
  await page.evaluate(() => document.fonts.ready);
  // Settings (and others) show "Loading…" while data streams in; wait for the real content.
  await page.waitForFunction(
    () => ![...document.querySelectorAll("body *")].some((el) => el.children.length === 0 && /^Loading/.test(el.textContent?.trim() ?? "")),
  );
  // ALL-110 fades controls until hydration; wait for the fade to clear, but never fail the shot.
  try {
    await page.waitForFunction(
      () =>
        ![...document.querySelectorAll('[aria-disabled="true"]')].some((el) =>
          /aria-disabled:opacity/.test(el.getAttribute("class") ?? ""),
        ),
      undefined,
      { timeout: 5000 },
    );
  } catch {
    // A control that is really disabled keeps the class; shoot anyway.
  }
  // Button labels stay on one line (design/ui.md); list any that don't, to fix.
  for (const label of await wrappedButtons(page)) {
    mkdirSync(GALLERY_DIR, { recursive: true });
    appendFileSync(path.join(GALLERY_DIR, "wrapped-buttons.txt"), `${test.info().project.name}	${name}	${label}
`);
  }
  const file = path.join(GALLERY_DIR, test.info().project.name, `${name}.png`);
  await page.screenshot({ path: file, fullPage: true, animations: "disabled" });
}

const SIGNED_OUT: [name: string, url: string][] = [
  ["welcome", "/welcome"],
  ["tour", "/tour"],
  ["tour-list", "/tour/list"],
  ["feedback", "/feedback"],
  ["privacy", "/privacy"],
  ["login", "/auth/login"],
  ["sign-up", "/auth/sign-up"],
  ["forgot-password", "/auth/forgot-password"],
];

// Filled in by beforeAll: a fresh account with one person (with a saved gift) and a one-gift list,
// plus a round awaiting approval and another with a gift to fix (ALL-29), and a friend's shared list.
type Seeded = { user: Credentials; samsFriend: Credentials; personId: string; linkedId: string; dadId: string; heldId: string; shareToken: string; friendSharePath: string;round: { id: string; ideaIds: string[] }; fix: { roundId: string; orderId: string }; fixRemove: { roundId: string; orderId: string }; past: PastGiftsSeed };
const SIGNED_IN: [name: string, url: (s: Seeded) => string][] = [
  ["home", () => "/give"],
  ["gifts", () => "/gifts"],
  ["my-list", () => "/lists"],
  ["person", (s) => `/people/${s.personId}`],
  ["person-linked-list", (s) => `/people/${s.linkedId}`],
  ["person-gift-in-progress", (s) => `/people/${s.dadId}`],
  ["person-questions", (s) => `/people/${s.personId}/questions`],
  ["person-know", (s) => `/people/${s.personId}/know`],
  ["person-know-kind", (s) => `/people/${s.personId}/know/interest`],
  ["person-budget", (s) => `/people/${s.personId}/budget`],
  ["person-about", (s) => `/people/${s.personId}/about`],
  ["person-saved-gifts", (s) => `/people/${s.personId}/saved-gifts`],
  ["person-address", (s) => `/people/${s.personId}/address`],
  ["person-ideas", (s) => `/people/${s.personId}/ideas`],
  ["person-past-gifts", (s) => `/people/${s.past.personId}/gifts`],
  ["add-person", () => "/people/new"],
  ["import-people", () => "/people/import"],
  ["settings", () => "/settings"],
  ["settings-over-budget", () => "/settings/over-budget"],
  ["settings-reminders", () => "/settings/reminders"],
  ["settings-address", () => "/settings/address"],
  ["settings-birthday", () => "/settings/birthday"],
  ["settings-sizes", () => "/settings/sizes"],
  ["settings-paying", () => "/settings/paying"],
  ["shared-list", (s) => `/share/${s.shareToken}`],
  ["shared-list-friend", (s) => s.friendSharePath],
  ["round", (s) => `/rounds/${s.round.id}`],
  ["round-held", (s) => `/rounds/${s.heldId}`],
  ["round-buy", (s) => `/rounds/${s.round.id}/buy?ideas=${s.round.ideaIds.slice(0, 2).join(",")}`],
  ["round-fix", (s) => `/rounds/${s.fix.roundId}/fix/${s.fix.orderId}`],
  ["round-fix-remove", (s) => `/rounds/${s.fixRemove.roundId}/fix/${s.fixRemove.orderId}`],
  ["round-reaction", (s) => `/rounds/${s.past.roundId}/reaction?gift=${s.past.unanswered.orderId}&r=loved`],
];

for (const [name, url] of SIGNED_OUT) {
  test(`signed out: ${name}`, async ({ page }) => {
    await page.goto(url);
    await shoot(page, name);
  });
}

test.describe("signed in", () => {
  let seeded: Seeded;
  test.beforeAll(async ({}, testInfo) => {
    // Every worker seeds its own user with several sign-ins at once, which ran close to the
    // default 30 s on a laptop even before ALL-128 added a saved idea.
    test.setTimeout(60_000);
    const user = await createFreshUser();
    const personId = await addMother(user, "Mom");
    await addSavedGift(user, personId, "Fly-fishing reel");
    await saveBudgets(user, personId, { any: 7500, mothers_day: 5000 });
    await addOnDemandIdeas(user, personId);
    await saveOneGiftList(user, { note: "Merino, please: cotton ones wear through." });
    await saveSharedShoeAndColor(user);
    const linkedId = await addMother(user, "Grandma Rose");
    const photo = (n: number) => `${testInfo.project.use.baseURL}/pwa-icon/192?v=${n}`;
    await linkListWithPhotos(await createFreshUser(), user, linkedId, [1, 2, 3].map(photo));
    const friendSharePath = await saveSneakerList(await createFreshUser("Sam Lee"));
    // A second buyer who already has a Sam, so Sam Lee's list asks "Is this your Sam?".
    const samsFriend = await createFreshUser();
    await addMother(samsFriend, "Sam");
    seeded = { user, samsFriend, personId, linkedId, shareToken: await shareToken(user), friendSharePath, ...(await addRounds(user)) };
  });

  // These show the screens as the run sets the switches (the concierge closed, paying by card on);
  // the Add a card shots below flip them in turn (connect-switch.ts).
  keepConciergeClosed();
  let connectPass: (() => void) | null = null;
  test.beforeEach(async () => {
    connectPass = await holdConnectOn();
  });
  test.afterEach(() => {
    connectPass?.();
    connectPass = null;
  });

  for (const [name, url] of SIGNED_IN) {
    test(name, async ({ page }) => {
      await signIn(page, seeded.user);
      await page.goto(url(seeded));
      await shoot(page, name);
    });
  }

  // A visitor's claim box, with the owner's shared sizes under the gift name.
  test("claim-box-sizes", async ({ page }) => {
    const sizes = page.waitForResponse((r) => r.url().endsWith("/sizes"));
    await page.goto(`/share/${seeded.shareToken}`);
    await sizes;
    await page.getByRole("button", { name: "Claim Wool socks" }).click();
    await expect(page.getByRole("dialog").getByText("Shoe: 10.5 · Favorite color: Green")).toBeVisible();
    await shoot(page, "claim-box-sizes");
  });

  // The note about a birthday shows only once Share has been used.
  test("my-list-shared", async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: { writeText: async () => {} } }));
    await signIn(page, seeded.user);
    await page.goto("/lists");
    await page.getByRole("button", { name: "Share", exact: true }).click();
    const skip = page.getByRole("button", { name: "Skip" });
    const copy = page.getByRole("button", { name: "Copy link" });
    await expect(skip.or(copy).first()).toBeVisible();
    await (await skip.isVisible() ? skip : copy).click();
    await expect(skip).toHaveCount(0);
    await expect(page.getByText("No birthday saved.")).toBeVisible();
    await shoot(page, "my-list-shared");
  });

  // The Share menu, open. A remembered Skip of the name prompt lets Share open the menu at once.
  // A phone shows Instagram Story and More… only where the browser can share files, which the
  // test browsers can't, so a phone gets a share sheet that does nothing.
  test("my-list-share-menu", async ({ page, isMobile }) => {
    await page.addInitScript((phone) => {
      localStorage.setItem("giftsaf:skip-name-prompt", "1");
      if (!phone) return;
      Object.defineProperty(navigator, "share", { value: async () => {}, configurable: true });
      Object.defineProperty(navigator, "canShare", { value: () => true, configurable: true });
    }, isMobile);
    await signIn(page, seeded.user);
    await page.goto("/lists");
    await page.getByRole("button", { name: "Share", exact: true }).click();
    const menu = page.getByRole("dialog", { name: "Share your list" });
    await expect(menu.getByRole("button", { name: "Copy link" })).toBeVisible();
    if (isMobile) await expect(menu.getByRole("button", { name: "Instagram Story" })).toBeVisible();
    await shoot(page, "my-list-share-menu");
  });

  // The first "Add to my list" on a friend's list explains itself; a fresh browser hasn't seen it.
  test("shared-list-add-dialog", async ({ page }) => {
    await signIn(page, seeded.user);
    await page.goto(seeded.friendSharePath);
    await page.getByRole("button", { name: "Add Allbirds Wool Runners Sneakers to my list" }).click();
    await expect(page.getByRole("dialog", { name: "Add it to your own list?" })).toBeVisible();
    await shoot(page, "shared-list-add-dialog");
  });

  // Tapping a gift on My list opens Edit gift, with its note. Cancel leaves the list as it was.
  test("my-list-edit-gift", async ({ page }) => {
    await signIn(page, seeded.user);
    await page.goto("/lists");
    await page.getByRole("button", { name: "Edit Wool socks" }).click();
    const dialog = page.getByRole("dialog", { name: "Edit gift" });
    await expect(dialog.getByLabel("Note")).toHaveValue("Merino, please: cotton ones wear through.");
    await shoot(page, "my-list-edit-gift");
    await dialog.getByRole("button", { name: "Cancel" }).click();
  });

  // A buyer with one person whose first name is the list owner's is asked to link them.
  test("shared-list-name-match", async ({ page }) => {
    await signIn(page, seeded.samsFriend);
    await page.goto(seeded.friendSharePath);
    await expect(page.getByRole("button", { name: "Yes, link them" })).toBeVisible();
    await shoot(page, "shared-list-name-match");
  });

  // Adding a shirt with no shirt size saved asks for one. The shirt comes off
  // again, so the other shots keep their list.
  test("my-list-size-ask", async ({ page }) => {
    await signIn(page, seeded.user);
    await page.goto("/lists");
    await page.getByRole("button", { name: "Add by hand" }).click();
    await page.getByLabel("Gift name").fill("Flannel Shirt");
    await page.getByLabel("Price").fill("34");
    await page.getByRole("button", { name: "Add to list" }).click();
    await expect(page.getByRole("region", { name: "Add your shirt or top size?" })).toBeVisible();
    await shoot(page, "my-list-size-ask");
    await page.getByRole("button", { name: /Remove Flannel Shirt/ }).click();
    // Undo waits while it has focus, and it takes focus as it appears.
    await page.getByRole("heading", { level: 1, name: "My list" }).focus();
    await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByRole("status", { name: "Save status" })).toHaveText("Saved");
  });
});

// The concierge open to everyone (ALL-193): a fresh card buyer's Add a card prompts on Give and a
// person's page, and Give's while card payments are paused. The switches are
// app-wide, so each shot flips them in turn (connect-switch.ts) while the other shots wait, and
// puts them back after.
async function setSetting(key: string, on: boolean): Promise<void> {
  await rest(`app_settings?key=eq.${key}`, { method: "PATCH", body: { value: on ? 1 : 0 } });
}
const OPEN: [name: string, url: (personId: string) => string, connectOn: boolean][] = [
  ["home-add-card", () => "/give", true],
  ["home-add-card-paused", () => "/give", false],
  ["person-add-card", (id) => `/people/${id}`, true],
];
for (const [name, url, connectOn] of OPEN) {
  test(name, async ({ page }) => {
    // Waiting for the other shots to let go of the switches counts against the time.
    test.setTimeout(300_000);
    const user = await createFreshUser();
    const { personId } = await personFor((await session(user)).user.id, "Jennifer");
    await signIn(page, user);
    // Gift ideas' prompt needs the idea engine on, which the other shots need off, so it isn't shot.
    const shot = async () => {
      await page.goto(url(personId));
      await expect(page.getByText(connectOn ? "Add a card" : "Gift ideas are paused right now").first()).toBeVisible();
      await shoot(page, name);
    };
    await whileConciergeOpen(
      (open) => setSetting("concierge_open", open),
      async () => {
        if (!connectOn) return whileConnectOff((on) => setSetting("connect_enabled", on), shot);
        const pass = await holdConnectOn();
        try {
          await shot();
        } finally {
          pass();
        }
      },
    );
  });
}

// Buying from a list (ALL-196): a card buyer on Jennifer's linked list, with Buy, and its Buy page.
// Its own buyer, whose only person is Jennifer. Buy checks the price on the fake
// Zinc; nothing is bought. Buy needs paying by card on, which a shot above turns off for a while.
test.describe("list buy", () => {
  let buyer: ListBuyer;
  let release: (() => void) | null = null;
  test.beforeEach(async () => {
    test.setTimeout(300_000);
    release = await holdConnectOn();
  });
  test.afterEach(() => {
    release?.();
    release = null;
  });
  test.beforeAll(async () => {
    const butter = FAKE_PRODUCTS.listBuy;
    buyer = await listBuyer([
      { name: butter.title, url: butter.url, priceCents: butter.priceCents, asin: butter.productId },
      { name: "Cake tester", url: null, priceCents: 899 },
    ]);
  });

  test("shared-list-buy", async ({ page }) => {
    await signIn(page, buyer.creds);
    await page.goto(`/share/${buyer.token}`);
    await expect(page.getByRole("button", { name: `Buy ${FAKE_PRODUCTS.listBuy.title}` })).toBeVisible();
    await shoot(page, "shared-list-buy");
  });

  test("shared-list-buy-view", async ({ page }) => {
    await signIn(page, buyer.creds);
    await page.goto(`/share/${buyer.token}`);
    await page.getByRole("button", { name: `Buy ${FAKE_PRODUCTS.listBuy.title}` }).click();
    await expect(page.getByRole("heading", { name: "Buy this for Jennifer?" })).toBeVisible();
    await shoot(page, "shared-list-buy-view");
  });
});

// The round's buy screen for Sam, who has no address yet, so its Ships to row asks for one. A
// card buyer with a saved card, as every production account is; Buy now needs paying by card on,
// which a shot above turns off for a while.
test.describe("buy with no address", () => {
  let buyer: { creds: Credentials; id: string };
  let link: string;
  let release: (() => void) | null = null;
  test.beforeEach(async () => {
    test.setTimeout(300_000);
    release = await holdConnectOn();
  });
  test.afterEach(() => {
    release?.();
    release = null;
  });
  test.beforeAll(async () => {
    buyer = await cardBuyer(await createFreshUser());
    const sam = await personFor(buyer.id, "Sam", { noAddress: true });
    const { roundId, ideaIds } = await seedRound(buyer.id, sam, {
      budgetCents: 7500,
      ideas: [{ title: "Rotary fly-tying vise", totalCents: 3150, productId: "B0GALLERY3" }],
    });
    link = `/rounds/${roundId}/buy?ideas=${ideaIds[0]}`;
  });

  test("round-buy-no-address", async ({ page }) => {
    await signIn(page, buyer.creds);
    await page.goto(link);
    await expect(page.getByRole("button", { name: /^Ships to.*Add Sam's address/ })).toBeVisible();
    await shoot(page, "round-buy-no-address");
  });
});

// Emails are read on phones, and their colors don't follow dark mode, so only the light phone.
test("emails", async ({ page }) => {
  test.skip(test.info().project.name !== "phone", "emails are shot on the light phone only");
  const dir = mkdtempSync(path.join(tmpdir(), "giftsaf-gallery-emails-"));
  execSync(`pnpm -s email:html "${dir}"`, { cwd: path.resolve(__dirname, ".."), stdio: "inherit" });
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".html")).sort()) {
    await page.setContent(readFileSync(path.join(dir, file), "utf8"));
    await shoot(page, `email-${file.replace(/\.html$/, "")}`);
  }
});

// Two on-demand ideas (one over budget), written as the engine would save them, so the Gift ideas
// screen shows its rows without a run (a run spends money; ALL-27). The engine stays off, so the
// screen's off line shows above them.
async function addOnDemandIdeas(user: Credentials, personId: string): Promise<void> {
  const { url, serviceRoleKey, publishableKey } = localSupabase();
  const { user: me, access_token } = await session(user);
  const row = (rank: number, title: string, cents: number, over: boolean, reason: string) => ({
    user_id: me.id,
    person_id: personId,
    title,
    retailer: "amazon",
    product_url: `https://www.amazon.com/dp/B0GALLERY${rank}`,
    retailer_product_id: `B0GALLERY${rank}`,
    price_cents: cents,
    // Price, shipping and tax, as the idea run saves them; the screen shows the card charge on it.
    goods_cents: cents + 500,
    est_total_cents: cents + 500,
    // Relative, so the ideas never expire (T120) and drop off the screenshots.
    arrive_by: dayFromNow(5),
    reason,
    over_budget: over,
    rank,
  });
  const res = await fetch(`${url}/rest/v1/gift_ideas`, {
    method: "POST",
    headers: {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
      "Content-Type": "application/json",
      "Content-Profile": "concierge",
    },
    body: JSON.stringify([
      row(1, "Fly-tying vise", 6900, false, "She mentioned wanting to tie her own flies."),
      row(2, "Waterproof wading boots", 9400, true, "Hers are worn through, and the season starts soon."),
    ]),
  });
  if (!res.ok) throw new Error(`saving ideas failed: ${res.status} ${await res.text()}`);
  // The vise is already in her saved gifts, so the screen shows both Save and Saved (ALL-128).
  // As the buyer: the saved-gifts trigger checks who's saving.
  const saved = await fetch(`${url}/rest/v1/saved_gifts`, {
    method: "POST",
    headers: {
      apikey: publishableKey,
      Authorization: `Bearer ${access_token}`,
      "Content-Type": "application/json",
      "Content-Profile": "concierge",
    },
    body: JSON.stringify({
      person_id: personId,
      name: "Fly-tying vise",
      price_cents: 6900,
      product_url: "https://www.amazon.com/dp/B0GALLERY1",
      retailer_product_id: "B0GALLERY1",
    }),
  });
  if (!saved.ok) throw new Error(`saving the vise failed: ${saved.status} ${await saved.text()}`);
}

// A round awaiting approval for Dad (one idea over his budget), one for Grandpa whose first pick's
// price went up, and one for Uncle Bob held for an address, written as the engine and Zinc would
// leave them (ALL-29). The buyer pays by card with a card saved, as every buyer does (planning 72),
// so the confirm page shows Buy now on the saved card.
async function addRounds(user: Credentials): Promise<Pick<Seeded, "dadId" | "heldId" | "round" | "fix" | "fixRemove" | "past">> {
  const { id } = await cardBuyer(user);
  const ideas = [
    { title: "Rotary fly-tying vise", totalCents: 3150, productId: "B0GALLERY3", reason: "He asked for a new vise, and this one turns as he ties." },
    { title: "Waterproof fly box", totalCents: 1890, productId: "B0GALLERY4", reason: "Keeps the flies he ties dry on the river." },
    { title: "Wading boots", totalCents: 8400, productId: "B0GALLERY5", reason: "His are worn through, and the season starts soon." },
  ];
  const dad = await personFor(id, "Dad");
  const round = await seedRound(id, dad, { budgetCents: 7500, ideas });
  const grandpa = await personFor(id, "Grandpa");
  const fixRound = await seedRound(id, grandpa, { budgetCents: 7500, ideas });
  const orderId = await seedFailedOrder(id, fixRound.roundId, fixRound.ideaIds[0], "price_up");
  // Uncle Bob has no address, so his gift waits for one (Add address).
  const held = await seedRound(id, await personFor(id, "Uncle Bob", { noAddress: true }), { budgetCents: 7500, ideas });
  await seedOrder(id, held.roundId, held.ideaIds[0], { status: "held", hold_reason: "address", provider_order_id: null, total_cents: null });
  await rest(`gift_rounds?id=eq.${held.roundId}`, { method: "PATCH", body: { status: "needs_attention", attention_reason: "address" } });
  // Jennifer's cake tester is on its way and the cookie butter bought from her list is out of
  // stock: its fix page offers See Jennifer's list and Remove this gift (T104).
  const butter = "Lotus Biscoff cookie butter, 2 pack";
  const herList = await listFor(await createFreshUser(), [{ name: butter, url: "https://www.example.com/cookie-butter", priceCents: 1148 }]);
  const jennifer = await seedRound(id, await personFor(id, "Jennifer"), {
    budgetCents: 3000,
    ideas: [
      { title: "Cake tester", totalCents: 2240, productId: "B0GALLERY6" },
      { title: butter, totalCents: 1240, source: "list", listItemId: herList.itemIds[0] },
    ],
  });
  await seedOrder(id, jennifer.roundId, jennifer.ideaIds[0], { status: "placed", placed_at: new Date().toISOString() });
  const removeId = await seedFailedOrder(id, jennifer.roundId, jennifer.ideaIds[1], "out_of_stock");
  await rest(`orders?id=eq.${removeId}`, { method: "PATCH", body: { list_buy: true } });
  return {
    heldId: held.roundId,
    dadId: dad.personId,
    round: { id: round.roundId, ideaIds: round.ideaIds },
    fix: { roundId: fixRound.roundId, orderId },
    fixRemove: { roundId: jennifer.roundId, orderId: removeId },
    past: await seedPastGifts(id, "Nora"),
  };
}

async function shareToken(user: Credentials): Promise<string> {
  const { url, publishableKey } = localSupabase();
  const { access_token, user: me } = await session(user);
  const res = await fetch(`${url}/rest/v1/lists?select=share_token&owner_id=eq.${me.id}`, {
    headers: { apikey: publishableKey, Authorization: `Bearer ${access_token}`, "Accept-Profile": "lists" },
  });
  if (!res.ok) throw new Error(`Couldn't read the share token: ${res.status} ${await res.text()}`);
  const [row] = (await res.json()) as { share_token: string }[];
  if (!row) throw new Error("The seeded list has no share token");
  return row.share_token;
}
