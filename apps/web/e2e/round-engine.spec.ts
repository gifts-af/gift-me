import { expect, test } from "@playwright/test";
import { createFreshUser } from "./fresh-user";
import { localSupabase } from "./local-supabase";
import { personFor, readyBuyer, rest, seedPastGifts } from "./rounds";
import { signIn } from "./sign-in";
import { TEST_USER } from "./test-user";

// ALL-28: a gift round from start to skip, against the local Supabase, with the
// tick's test clock (?now=). Saving a person calls the engine on the REAL time,
// so every date here is anchored on the real today (UTC).
//
// The tick is global: it also starts rounds for people other specs seed. So every
// assertion is scoped to this person's round id. The spec switches the engine on
// and always switches it back off.
// Ideas (ALL-27) come from the fake Gateway and the fake Zinc (global-setup.ts), for a buyer
// with paid features and a person with one fact. This turns the idea engine on (it ships 0);
// global-setup.ts's teardown turns it off once every spec has finished, since
// suggest-ideas.spec.ts needs it at the same time.
// One browser only: it has no @layout tag, so only the iphone project runs it
// (playwright.config.ts), and the hooks below can't run in another worker and undo it.
// A server tested through E2E_BASE_URL must have been started with
// CRON_SECRET=e2e-cron-secret and EMAIL_OUTBOX=log.
test.describe.configure({ mode: "serial" });

const supabase = localSupabase();
const CRON_SECRET = "e2e-cron-secret";
const PERSON = "Round Engine Rita";
const DAY_MS = 24 * 60 * 60 * 1000;

const serviceHeaders = {
  apikey: supabase.serviceRoleKey,
  Authorization: `Bearer ${supabase.serviceRoleKey}`,
  "Content-Type": "application/json",
};
const concierge = { ...serviceHeaders, "Accept-Profile": "concierge", "Content-Profile": "concierge" };

async function signInApi(): Promise<{ token: string; id: string }> {
  const res = await fetch(`${supabase.url}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: supabase.publishableKey, "Content-Type": "application/json" },
    body: JSON.stringify({ email: TEST_USER.email, password: TEST_USER.password }),
  });
  if (!res.ok) throw new Error(`Couldn't sign in: ${res.status} ${await res.text()}`);
  const body = (await res.json()) as { access_token: string; user: { id: string } };
  return { token: body.access_token, id: body.user.id };
}

async function setEngine(on: boolean) {
  const res = await fetch(`${supabase.url}/rest/v1/app_settings?key=eq.round_engine_enabled`, {
    method: "PATCH",
    headers: concierge,
    body: JSON.stringify({ value: on ? 1 : 0 }),
  });
  if (!res.ok) throw new Error(`Couldn't set round_engine_enabled: ${res.status} ${await res.text()}`);
}

async function ideasOn() {
  const res = await fetch(`${supabase.url}/rest/v1/app_settings?key=eq.idea_engine_enabled`, {
    method: "PATCH",
    headers: concierge,
    body: JSON.stringify({ value: 1 }),
  });
  if (!res.ok) throw new Error(`Couldn't set idea_engine_enabled: ${res.status} ${await res.text()}`);
}

async function settingValue(key: string): Promise<string> {
  const res = await fetch(`${supabase.url}/rest/v1/app_settings?select=value&key=eq.${key}`, { headers: concierge });
  if (!res.ok) throw new Error(`Couldn't read ${key}: ${res.status} ${await res.text()}`);
  return ((await res.json()) as { value: string }[])[0].value;
}

async function setSetting(key: string, value: string | number) {
  const res = await fetch(`${supabase.url}/rest/v1/app_settings?key=eq.${key}`, { method: "PATCH", headers: concierge, body: JSON.stringify({ value }) });
  if (!res.ok) throw new Error(`Couldn't set ${key}: ${res.status} ${await res.text()}`);
}

/** TEST_USER's paid_features, so afterAll can put it back (no accounts row reads as false, the default). */
async function paidFeatures(userId: string): Promise<boolean> {
  const res = await fetch(`${supabase.url}/rest/v1/accounts?select=paid_features&user_id=eq.${userId}`, { headers: concierge });
  if (!res.ok) throw new Error(`Couldn't read paid features: ${res.status} ${await res.text()}`);
  return ((await res.json()) as { paid_features: boolean }[])[0]?.paid_features ?? false;
}

async function setPaidFeatures(userId: string, paid: boolean) {
  const res = await fetch(`${supabase.url}/rest/v1/accounts?on_conflict=user_id`, {
    method: "POST",
    headers: { ...concierge, Prefer: "resolution=merge-duplicates" },
    body: JSON.stringify({ user_id: userId, paid_features: paid }),
  });
  if (!res.ok) throw new Error(`Couldn't set paid features: ${res.status} ${await res.text()}`);
}

/** What an idea run needs: the buyer's paid features, and one fact about the person. */
async function readyForIdeas(userId: string, personId: string) {
  await setPaidFeatures(userId, true);
  const fact = await fetch(`${supabase.url}/rest/v1/profile_facts`, {
    method: "POST",
    headers: concierge,
    body: JSON.stringify({ user_id: userId, person_id: personId, category: "wants", value: "a new fly-tying vise", source: "note" }),
  });
  if (!fact.ok) throw new Error(`Couldn't add a fact: ${fact.status} ${await fact.text()}`);
}

// Rounds and notifications cascade from the person.
async function deletePerson() {
  const { id } = await signInApi();
  const res = await fetch(`${supabase.url}/rest/v1/people?user_id=eq.${id}&name=eq.${encodeURIComponent(PERSON)}`, {
    method: "DELETE",
    headers: serviceHeaders,
  });
  if (!res.ok) throw new Error(`Couldn't clear the test person: ${res.status} ${await res.text()}`);
}

async function tick(base: string, day: string) {
  const res = await fetch(new URL(`/api/rounds/tick?now=${day}T12:00:00Z`, base), {
    headers: { Authorization: `Bearer ${CRON_SECRET}` },
  });
  const text = await res.text();
  expect(res.status, text).toBe(200);
  return JSON.parse(text) as { ok: boolean; enabled: boolean };
}

type Round = { id: string; status: string; ship_by_deadline: string; late: boolean };

async function roundsFor(personId: string): Promise<Round[]> {
  const res = await fetch(
    `${supabase.url}/rest/v1/gift_rounds?select=id,status,ship_by_deadline,late&person_id=eq.${personId}`,
    { headers: concierge },
  );
  return (await res.json()) as Round[];
}

async function notificationsFor(roundId: string): Promise<{ kind: string; sent_at: string | null }[]> {
  const res = await fetch(
    `${supabase.url}/rest/v1/notifications?select=kind,sent_at&round_id=eq.${roundId}&order=created_at`,
    { headers: concierge },
  );
  return (await res.json()) as { kind: string; sent_at: string | null }[];
}

// The tick is global: rounds other specs seed also want an idea turn, so idea_rounds_per_tick is
// raised for this spec (each test's round gets its turn whatever else is due) and put back after.
// The fakes answer at once, so a high limit is still well inside the tick's deadline. The same goes
// for idea_round_runs_per_day (ALL-125): every round run of the day counts, and each run of this
// spec adds some, so a second run in a row would otherwise be turned away.
const ROUNDS_PER_TICK = 100;
const ROUND_RUNS_PER_DAY = 100;
let roundsPerTickBefore: string | null = null;
let runsPerDayBefore: string | null = null;
let testUserPaidBefore: boolean | null = null;

test.beforeAll(async () => {
  await setEngine(false); // in case a crashed run left it on
  await deletePerson();
  await ideasOn();
  roundsPerTickBefore = await settingValue("idea_rounds_per_tick");
  runsPerDayBefore = await settingValue("idea_round_runs_per_day");
  testUserPaidBefore = await paidFeatures((await signInApi()).id);
  await setSetting("idea_rounds_per_tick", ROUNDS_PER_TICK);
  await setSetting("idea_round_runs_per_day", ROUND_RUNS_PER_DAY);
});

test.afterAll(async () => {
  await setEngine(false);
  await deletePerson();
  if (roundsPerTickBefore !== null) await setSetting("idea_rounds_per_tick", roundsPerTickBefore);
  if (runsPerDayBefore !== null) await setSetting("idea_round_runs_per_day", runsPerDayBefore);
  if (testUserPaidBefore !== null) await setPaidFeatures((await signInApi()).id, testUserPaidBefore);
});

test("a round for someone with no address gets ideas and the heads-up on its first tick, and is skipped at the deadline (AC-2, AC-9)", async ({
  page,
  baseURL,
}) => {
  const base = baseURL ?? "http://localhost:3100";

  // A birthday 35 days from today: the planning deadline is 9 days before it,
  // and the normal start 28 days before that is already past, so the round starts today, late.
  const today = new Date().toISOString().slice(0, 10);
  const birthday = new Date(Date.now() + 35 * DAY_MS);

  const { token } = await signInApi();
  const added = await fetch(`${supabase.url}/rest/v1/rpc/add_person`, {
    method: "POST",
    headers: {
      apikey: supabase.publishableKey,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "Content-Profile": "concierge",
    },
    body: JSON.stringify({
      p_name: PERSON,
      p_relationship: "friend",
      p_kinds: ["birthday"],
      p_birthday_month: birthday.getUTCMonth() + 1,
      p_birthday_day: birthday.getUTCDate(),
    }),
  });
  if (!added.ok) throw new Error(`Couldn't add the test person: ${added.status} ${await added.text()}`);
  const personId = (await added.json()) as string;
  await readyForIdeas((await signInApi()).id, personId);

  // An imported-style address (ALL-24 saves addresses unchecked): no recipient
  // names and a state written out. It fails the format check, so it counts as
  // no address, and ideas don't wait for one.
  const imported = await fetch(`${supabase.url}/rest/v1/people?id=eq.${personId}`, {
    method: "PATCH",
    headers: serviceHeaders,
    body: JSON.stringify({ address_line1: "1 Test Street", city: "Portland", state: "Oregon", zip: "97201", country: "US" }),
  });
  if (!imported.ok) throw new Error(`Couldn't seed the address: ${imported.status} ${await imported.text()}`);

  await setEngine(true);

  // 1. First tick: the round starts and gets its ideas and the heads-up; no address is asked for.
  expect(await tick(base, today)).toMatchObject({ ok: true, enabled: true });
  const rounds = await roundsFor(personId);
  expect(rounds).toHaveLength(1);
  const round = rounds[0];
  expect(round.status).toBe("awaiting_approval");
  expect(round.late).toBe(true);
  const sent = await notificationsFor(round.id);
  const headsUp = sent.filter((n) => n.kind === "heads_up");
  expect(headsUp).toHaveLength(1);
  expect(headsUp[0].sent_at).not.toBeNull();
  expect(sent.filter((n) => n.kind === "needs_address")).toHaveLength(0);

  // 1b. About (ALL-127 AC-2): renaming her leaves the round alone. (Moving her birthday
  // ends it, T92: people.spec.ts.)
  const roundOccasion = async () => {
    const res = await fetch(`${supabase.url}/rest/v1/gift_rounds?select=status,occasion_id&id=eq.${round.id}`, { headers: concierge });
    return ((await res.json()) as { status: string; occasion_id: string }[])[0];
  };
  const before = await roundOccasion();
  await signIn(page);
  await page.goto(`/people/${personId}/about`);
  const name = page.getByRole("textbox", { name: "Name" });
  await expect(name).toBeEnabled();
  await name.fill(`${PERSON} Renamed`);
  await name.press("Tab");
  await expect(page.getByTestId("name-field").getByRole("status")).toHaveText("Saved");
  expect(await roundOccasion()).toEqual({ status: "awaiting_approval", occasion_id: before.occasion_id });
  // Her name back, so the clean-up by name finds her.
  await name.fill(PERSON);
  await name.press("Tab");
  await expect(page.getByTestId("name-field").getByRole("status")).toHaveText("Saved");
  expect(await roundOccasion()).toEqual(before);

  // 2. The deadline day: nothing was approved, so the round is skipped and she is told.
  const deadline = round.ship_by_deadline;
  expect(await tick(base, deadline)).toMatchObject({ ok: true });
  expect((await roundsFor(personId))[0].status).toBe("skipped");
  const afterSkip = await notificationsFor(round.id);
  const skipped = afterSkip.filter((n) => n.kind === "skipped");
  expect(skipped).toHaveLength(1);
  expect(skipped[0].sent_at).not.toBeNull();

  // 3. Ticking again sends nothing more.
  await tick(base, deadline);
  expect(await notificationsFor(round.id)).toHaveLength(afterSkip.length);
  expect((await roundsFor(personId))[0].status).toBe("skipped");
});

const dayFromNow = (n: number) => new Date(Date.now() + n * DAY_MS).toISOString().slice(0, 10);

// Rounds that started before ideas stopped waiting for an address may still sit in
// needs_address, with the address request sent. Nothing puts one there now, so it's written as
// the old engine left it.
test("a round left in needs_address gets ideas and the heads-up at the next tick, with no address email (AC-3)", async ({ baseURL }) => {
  const base = baseURL ?? "http://localhost:3100";
  const buyer = await readyBuyer(await createFreshUser());
  const person = await personFor(buyer.id, "Waiting Wes", { noAddress: true, fact: "a new fly-tying vise" });
  // personFor's birthday is 50 days out; the deadline 10 days before it.
  const occasionDate = dayFromNow(50);
  const [round] = await rest<{ id: string }[]>("gift_rounds", {
    method: "POST",
    body: {
      user_id: buyer.id,
      person_id: person.personId,
      occasion_id: person.occasionId,
      occasion_year: Number(occasionDate.slice(0, 4)),
      occasion_date: occasionDate,
      ship_by_deadline: dayFromNow(40),
      status: "needs_address",
      next_action_at: `${dayFromNow(-1)}T12:00:00Z`,
      heads_up_on: dayFromNow(-1),
    },
  });
  await rest("round_sends", { method: "POST", body: { round_id: round.id, user_id: buyer.id, step: "address_request" } });
  await setEngine(true);

  expect(await tick(base, dayFromNow(0))).toMatchObject({ ok: true, enabled: true });
  expect((await roundsFor(person.personId))[0].status).toBe("awaiting_approval");
  const sent = await notificationsFor(round.id);
  expect(sent.filter((n) => n.kind === "heads_up")).toHaveLength(1);
  expect(sent.filter((n) => n.kind === "needs_address")).toHaveLength(0);
});

// How a gift went over, from the tick's email to a closed round. It lives here because the tick is
// global: its reaction step closes and asks about every delivered round, whatever the clock says, so
// it must not run beside this file's far-future ticks (the close date would close this round early).
// The email is only logged here, so the link is built from the ids the tick's email carries.
test("the tick asks about a delivered gift once, the Loved it link and Save close the round and teach the profile", async ({
  page,
  baseURL,
}) => {
  const base = baseURL ?? "http://localhost:3100";
  const buyer = await readyBuyer(await createFreshUser());
  const { personId, roundId, unanswered } = await seedPastGifts(buyer.id, "Reaction Rhea");
  await setEngine(false);
  const status = async () => (await roundsFor(personId)).find((r) => r.id === roundId)?.status;
  const prompts = async () => (await notificationsFor(roundId)).filter((n) => n.kind === "reaction_prompt");

  // The round became delivered today, so it's asked the day after: a tick before that sends nothing.
  await tick(base, dayFromNow(0));
  expect(await prompts()).toHaveLength(0);

  // A day after the asked-on date (tomorrow), the email goes, once.
  await tick(base, dayFromNow(2));
  const sent = await prompts();
  expect(sent).toHaveLength(1);
  expect(sent[0].sent_at).not.toBeNull();
  await tick(base, dayFromNow(2));
  await tick(base, dayFromNow(3));
  expect(await prompts()).toHaveLength(1);

  // Its "Loved it" link opens the page with that answer chosen; nothing is saved until Save.
  await signIn(page, buyer.creds);
  await page.goto(`/rounds/${roundId}/reaction?gift=${unanswered.orderId}&r=loved`);
  const card = page.getByRole("listitem", { name: unanswered.title });
  await expect(card.getByRole("radio", { name: "Loved it" })).toBeChecked();
  expect(await status()).toBe("delivered");
  await card.getByRole("button", { name: /^Save/ }).click();
  await expect(card.getByText("Saved. Thanks for telling us.")).toBeVisible();

  // The round is complete, the person's profile has the fact, and Past gifts shows the answer.
  expect(await status()).toBe("complete");
  const facts = await fetch(
    `${supabase.url}/rest/v1/profile_facts?select=category,value,source&person_id=eq.${personId}&source=eq.reaction`,
    { headers: concierge },
  );
  expect(await facts.json()).toEqual([{ category: "loved", value: unanswered.title, source: "reaction" }]);
  await page.goto(`/people/${personId}/gifts`);
  await expect(page.getByRole("listitem").filter({ hasText: unanswered.title })).toContainText("Loved it");

  // A complete round is never asked again.
  await tick(base, dayFromNow(2));
  expect(await prompts()).toHaveLength(1);
});
