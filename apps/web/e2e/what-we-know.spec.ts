import { expect, test } from "@playwright/test";
import { localSupabase } from "./local-supabase";
import { phoneLayoutProblems } from "./phone-layout";
import { SECOND_USER, TEST_USER } from "./test-user";
import { session, signIn } from "./sign-in";

// ALL-25: a person's page lists the AI's suggestions from captures apart from
// anything else, and Remove takes one away for good. The facts are seeded
// straight into the local Supabase (service role), because the running app's
// AI model can't be stubbed; the reading itself is covered by unit tests.

const supabase = localSupabase();
const service = {
  apikey: supabase.serviceRoleKey,
  Authorization: `Bearer ${supabase.serviceRoleKey}`,
  "Content-Type": "application/json",
};

async function rest(path: string, init: RequestInit & { profile?: string; merge?: boolean } = {}) {
  const headers: Record<string, string> = { ...service, Prefer: `return=representation${init.merge ? ",resolution=merge-duplicates" : ""}` };
  if (init.profile) {
    headers["Accept-Profile"] = init.profile;
    headers["Content-Profile"] = init.profile;
  }
  const res = await fetch(`${supabase.url}/rest/v1/${path}`, { ...init, headers });
  if (!res.ok) throw new Error(`${init.method ?? "GET"} ${path}: ${res.status} ${await res.text()}`);
  return res.status === 204 ? [] : res.json();
}

type User = typeof TEST_USER;

const userIdOf = async (user: User) => (await session(user)).user.id;

/** A person with one read capture (two AI facts) and one capture that failed. */
async function seed(name: string, { user = TEST_USER, paidFeatures = true }: { user?: User; paidFeatures?: boolean } = {}) {
  const userId = await userIdOf(user);
  await rest("accounts?on_conflict=user_id", {
    method: "POST",
    profile: "concierge",
    merge: true,
    body: JSON.stringify({ user_id: userId, paid_features: paidFeatures }),
  });
  await rest(`people?user_id=eq.${userId}&name=eq.${encodeURIComponent(name)}`, { method: "DELETE" });
  const [person] = await rest("people", {
    method: "POST",
    body: JSON.stringify({ user_id: userId, name, relationship: "father" }),
  });
  const [read, failed] = await rest("captures", {
    method: "POST",
    profile: "concierge",
    body: JSON.stringify([
      { user_id: userId, person_id: person.id, source_url: "https://www.instagram.com/p/x", page_title: "Instagram", status: "extracted" },
      { user_id: userId, person_id: person.id, source_url: "https://example.com", page_title: "A page", status: "failed" },
    ]),
  });
  void failed;
  const facts = await rest("profile_facts", {
    method: "POST",
    profile: "concierge",
    body: JSON.stringify([
      { user_id: userId, person_id: person.id, category: "wants", value: "a new rotary fly-tying vise", source: "capture", source_id: read.id },
      { user_id: userId, person_id: person.id, category: "owns", value: "Owala water bottle", source: "capture", source_id: read.id },
    ]),
  });
  return { personId: person.id as string, vise: facts[0].id as string };
}

// The pages' layout on every browser; what the buttons do runs on the iPhone only (ALL-118).
test("What we know's rows and a kind's page, with a fact open, fit the screen", { tag: "@layout" }, async ({ page }, testInfo) => {
  // The projects run at once as the same user, so each gets its own Dad.
  const { personId } = await seed(`Dad L ${testInfo.project.name}`);
  const userId = await userIdOf(TEST_USER);
  // Enough Wants that the row's preview has to be cut to one line.
  await rest("profile_facts", {
    method: "POST",
    profile: "concierge",
    body: JSON.stringify(
      ["a cast-iron dutch oven for camping trips", "noise-cancelling headphones for the workshop", "a field guide to North American birds"].map((value) => ({
        user_id: userId,
        person_id: personId,
        category: "wants",
        value,
        source: "note",
        confirmed: true,
      })),
    ),
  });
  await signIn(page);
  await page.goto(`/people/${personId}/know`);
  const wantsRow = page.getByRole("link", { name: /^Wants: / });
  await expect(wantsRow).toContainText("a new rotary fly-tying vise");
  await expect(page.getByRole("link", { name: "Sizes: Nothing yet" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Read it now" })).toBeVisible();
  expect(await phoneLayoutProblems(page)).toEqual([]);
  // The preview stays on one line, however many facts there are.
  const preview = wantsRow.locator("span.truncate");
  expect(await preview.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  // A kind's page, with a fact open in place (ALL-127).
  await wantsRow.click();
  await expect(page.getByRole("heading", { level: 1, name: "Wants" })).toBeVisible();
  await page.getByRole("button", { name: "a new rotary fly-tying vise", exact: true }).click();
  await expect(page.getByRole("button", { name: "Looks right" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Add something they want" })).toBeVisible();
  expect(await phoneLayoutProblems(page)).toEqual([]);
});

test("facts open in place and save as you go: confirmed, turned off and on, edited and deleted", async ({ page }, testInfo) => {
  const { personId, vise } = await seed(`Dad ${testInfo.project.name}`);
  const factRow = async () =>
    (await rest(`profile_facts?id=eq.${vise}&select=value,category,active,confirmed`, { profile: "concierge" }))[0];
  await signIn(page);
  await page.goto(`/people/${personId}/know`);

  // The summary: a row per kind, the unread capture below.
  await expect(page.getByRole("link", { name: "Wants: a new rotary fly-tying vise, 1 fact" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Already has: Owala water bottle, 1 fact" })).toBeVisible();
  await expect(page.getByRole("link", { name: /^Turned off/ })).toHaveCount(0);
  await expect(page.getByText("1 capture hasn't been read.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Read it now" })).toBeVisible();
  await expect(page.getByRole("note")).toHaveText("We read each capture with AI, which costs real money: about 2¢ each.");

  // Its row opens the Wants page, which goes back to What we know.
  await page.getByRole("link", { name: /^Wants: / }).click();
  await expect(page).toHaveURL(new RegExp(`/people/${personId}/know/wants$`));
  await expect(page.getByRole("heading", { level: 1, name: "Wants" })).toBeVisible();
  await expect(page.getByRole("link", { name: /What we know/ }).first()).toHaveAttribute("href", `/people/${personId}/know`);

  const wants = page.getByRole("region", { name: "Wants" });
  await expect(wants.getByText("a new rotary fly-tying vise")).toBeVisible();
  await expect(wants.getByText("✨ AI suggestion")).toBeVisible();
  await expect(wants.getByRole("link", { name: /Instagram/ })).toHaveAttribute("href", "https://www.instagram.com/p/x");
  // After in-app navigation the summary lingers, hidden, in the DOM, so only what's visible counts.
  await expect(page.getByText("Owala water bottle").filter({ visible: true })).toHaveCount(0);

  // Tapping a fact opens it in place, with no Save button (ALL-127).
  await wants.getByRole("button", { name: "a new rotary fly-tying vise", exact: true }).click();
  await expect(wants.getByRole("textbox", { name: "Fact" })).toHaveValue("a new rotary fly-tying vise");
  await expect(wants.getByRole("button", { name: "Save" })).toHaveCount(0);

  // Looks right (AC-10): confirmed as it is, and the ✨ goes.
  await wants.getByRole("button", { name: "Looks right" }).click();
  await expect(wants.getByText("From a capture")).toBeVisible();
  await expect(wants.getByText("✨ AI suggestion")).toHaveCount(0);
  await expect(wants.getByRole("button", { name: "Looks right" })).toHaveCount(0);
  expect(await factRow()).toMatchObject({ value: "a new rotary fly-tying vise", confirmed: true });

  // Use for gift ideas, off (AC-9, AC-5): saved at once, kept so the AI won't suggest it again.
  // It stays open until Done, then leaves the Wants page.
  await wants.getByRole("switch", { name: "Use for gift ideas" }).click();
  await expect(wants.getByRole("status")).toHaveText("Saved");
  await expect.poll(async () => (await factRow()).active).toBe(false);
  await expect(wants.getByRole("switch", { name: "Use for gift ideas" })).toBeVisible();
  await wants.getByRole("button", { name: "Done", exact: true }).click();
  await expect(wants.getByText("Nothing here yet.")).toBeVisible();
  await page.reload();
  await expect(page.getByText("a new rotary fly-tying vise")).toHaveCount(0);

  // Turned off is its own row and page; turn it back on there.
  await page.goto(`/people/${personId}/know`);
  await page.getByRole("link", { name: "Turned off: Hidden from ideas, 1 fact" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Turned off" })).toBeVisible();
  await expect(page.getByRole("textbox")).toHaveCount(0);
  await page.getByRole("button", { name: "Turn on a new rotary fly-tying vise" }).click();
  await expect(page.getByRole("region", { name: "Turned off" }).getByText("Nothing here yet.")).toBeVisible();
  await page.goto(`/people/${personId}/know/wants`);
  await expect(wants.getByText("a new rotary fly-tying vise")).toBeVisible();

  // Type, then words (AC-9): each saves, and the words' save keeps the new type.
  await wants.getByRole("button", { name: "a new rotary fly-tying vise", exact: true }).click();
  await wants.getByRole("combobox", { name: "Type" }).selectOption("loved");
  await expect(wants.getByRole("status")).toHaveText("Saved");
  await expect.poll(async () => (await factRow()).category).toBe("loved");
  const fact = wants.getByRole("textbox", { name: "Fact" });
  await fact.fill("a rotary vise");
  await fact.press("Enter");
  await expect(wants.getByRole("status")).toHaveText("Saved");
  await expect.poll(factRow).toMatchObject({ value: "a rotary vise", category: "loved" });
  await page.reload();
  await expect(page.getByText("a rotary vise")).toHaveCount(0);
  await page.goto(`/people/${personId}/know/loved`);
  const loved = page.getByRole("region", { name: "Loved" });
  await expect(loved.getByText("a rotary vise")).toBeVisible();

  // Empty words show an error and save nothing.
  await loved.getByRole("button", { name: "a rotary vise", exact: true }).click();
  const lovedFact = loved.getByRole("textbox", { name: "Fact" });
  await lovedFact.fill("");
  await lovedFact.press("Enter");
  await expect(loved.getByRole("alert")).toHaveText("Type something first.");
  expect((await factRow()).value).toBe("a rotary vise");

  // A refused save keeps the words and says why (AC-9).
  await lovedFact.fill("Owala water bottle");
  await loved.getByRole("combobox", { name: "Type" }).selectOption("owns");
  await expect(loved.getByRole("alert")).toHaveText("That's already on their profile (it may be turned off).");
  await expect(lovedFact).toHaveValue("Owala water bottle");

  // Delete (AC-4): the row is really gone, and so is it from what ideas read.
  await loved.getByRole("button", { name: "Delete", exact: true }).click();
  await page.getByRole("button", { name: "Delete for good" }).click();
  // By text, and with the dialog gone: an open dialog hides the page from role queries.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText("a rotary vise")).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("a rotary vise")).toHaveCount(0);
  const rows = await rest(`profile_facts?id=eq.${vise}&select=id`, { profile: "concierge" });
  expect(rows).toHaveLength(0);
  const active = await rest(`profile_facts?person_id=eq.${personId}&active=is.true&select=value`, { profile: "concierge" });
  expect(active).toEqual([{ value: "Owala water bottle" }]);
});

test("without paid features, the page doesn't offer reading and says why (ALL-94)", async ({ page }, testInfo) => {
  const { personId } = await seed(`Dad ${testInfo.project.name}`, { user: SECOND_USER, paidFeatures: false });
  await signIn(page, SECOND_USER);
  await page.goto(`/people/${personId}/know`);

  await expect(page.getByText("1 capture hasn't been read.")).toBeVisible();
  await expect(page.getByText("Reading pages with AI costs money, so it's only on for test accounts for now.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Read it now" })).toHaveCount(0);
  await expect(page.getByRole("note")).toHaveCount(0);
});

// ALL-186: the person's page sums up what we know in one row, and its page takes a new fact.
test("adds a fact on the What we know page, which the person's row counts", async ({ page }, testInfo) => {
  const name = `Dad Add ${testInfo.project.name}`;
  const { personId } = await seed(name);
  const added = async () =>
    rest(`profile_facts?person_id=eq.${personId}&source=eq.note&select=category,value,source,confirmed,active,changed_at`, { profile: "concierge" });
  await signIn(page);
  await page.goto(`/people/${personId}`);

  // One row, not the list: 2 facts, and the failed capture still to read.
  await expect(page.getByText("a new rotary fly-tying vise")).toHaveCount(0);
  const row = page.getByRole("link", { name: /^What we know/ });
  await expect(row).toHaveText("What we know2 facts · 1 to read");
  await row.click();
  await expect(page).toHaveURL(new RegExp(`/people/${personId}/know$`));
  await expect(page.getByRole("heading", { level: 1, name: "What we know" })).toBeVisible();

  // The starter questions are still open, so they're offered with facts known too.
  await expect(page.getByRole("link", { name: "Answer more questions" })).toHaveAttribute("href", `/people/${personId}/questions`);

  const box = page.getByRole("textbox", { name: "Add something" });
  await box.fill("pottery classes");
  await page.getByRole("combobox", { name: "Type" }).selectOption("wants");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Added", { exact: true })).toBeVisible();
  await expect(box).toHaveValue("");
  await expect(page.getByRole("link", { name: /^Wants: / })).toHaveAccessibleName("Wants: a new rotary fly-tying vise, pottery classes, 2 facts");

  // Saved as the buyer's own active fact, with changed_at set (what wakes a waiting round).
  const [fact] = await added();
  expect(fact).toMatchObject({ category: "wants", value: "pottery classes", source: "note", confirmed: true, active: true });
  expect(fact.changed_at).toBeTruthy();

  // The same again is refused, and the words stay.
  await box.fill("Pottery classes");
  await page.getByRole("combobox", { name: "Type" }).selectOption("wants");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText("That's already on their profile.");
  await expect(box).toHaveValue("Pottery classes");
  expect(await added()).toHaveLength(1);

  // Its row opens the Wants page, with the new fact as the buyer's own.
  await page.getByRole("link", { name: /^Wants: / }).click();
  const wants = page.getByRole("region", { name: "Wants" });
  await expect(wants.getByText("pottery classes")).toBeVisible();
  await expect(wants.getByText("You told us")).toBeVisible();

  // A kind's own box adds to that kind, and the page shows it (AC-4).
  await page.goto(`/people/${personId}/know/size`);
  await expect(page.getByText("Nothing here yet.")).toBeVisible();
  const sizeBox = page.getByRole("textbox", { name: "Add a size" });
  await sizeBox.fill("shoe 10");
  await sizeBox.press("Enter");
  await expect(page.getByText("Added", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Sizes" }).getByText("shoe 10")).toBeVisible();
  await sizeBox.fill("shirt L");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("region", { name: "Sizes" }).getByText("shirt L")).toBeVisible();
  expect((await added()).filter((f: { category: string }) => f.category === "size").map((f: { value: string }) => f.value).sort()).toEqual(["shirt L", "shoe 10"]);

  await page.goto(`/people/${personId}`);
  await expect(page.getByRole("link", { name: /^What we know/ })).toHaveText("What we know5 facts · 1 to read");
});
