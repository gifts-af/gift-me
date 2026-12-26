# ALL-230 After an occasion, reveal and archive the gifts claimed from your list: Spec and Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a week after a list owner's occasion, the gifts claimed for it move into a permanent **Gift Archive** at the bottom of their list, and the owner is told who gave what, by email and on My list, with a nudge to tidy the rest of the list.

**Links:** Linear ALL-230; planning decision 39 (owner never sees claims; **revised here**), 55, 69; T19 (products separable), T23 (settings), T42 (minimum data), T77 and T87 (the daily jobs), E1; `packages/core/src/occasions.ts` (`occasionDateInYear`); `apps/web/app/rounds/reactions-open.ts` (the concierge's "after the occasion" check, the nearest existing logic). Spec review (T55) done 2026-12-25; its fixes are folded in below.

## Spec: what it does

### Who it's for and what they can do

1. **Reveal:** as a list owner, a week after my birthday, Christmas or another occasion of mine, I see which gifts were claimed from my list and who each is from, so I know who to thank.
2. **Told proactively:** as a list owner, I get an email on reveal day and a pop-up on My list (where the app opens), so I don't have to remember to look.
3. **Tidy up:** as a list owner, the pop-up nudges me to "check my list twice" and remove gifts I no longer want.
4. **History:** as a list owner or anyone looking at the list, I see past claimed gifts in a **Gift Archive** at the very bottom, grouped by occasion, with who gave each, and they can't be claimed again.

### Which dates count (Jim, 2026-12-25)

| Occasion | Kind | Counts when |
|---|---|---|
| Owner's birthday | Personal | Always, if set in Settings (`public.account_birthdays`); a birthday saved after its date doesn't count that year, so editing it can't reveal claims early (Jim, 2026-12-26) |
| Christmas (Dec 25) | Shared holiday | Always |
| Anniversary | Personal | A friend has it turned on for the owner (an enabled `concierge.occasions` row on that friend's person, linked to the owner's list through a current `lists.person_links` row), **and the owner has linked that friend back**: the owner has one of their own people linked to a list the friend owns, through a current link (Jim, 2026-12-25). So a stranger with the link can't set a date that spoils or delays a reveal |
| Valentine's Day | Shared holiday | Same as anniversary, **and** that friend claimed a gift on the list since the last reveal |

Mother's Day and Father's Day are left out for now (scope freeze rule 2); parked in `planning/ideas.md`.

### When a reveal happens: the rule

Each list keeps `last_cutoff`, the last day already revealed (none at first).

1. **Find the next occasion** after `last_cutoff` that counts. Valentine's only counts if the friend has claimed a gift by then.
2. **Close dates are revealed together.** If another counting date falls within 60 days after it (`list_reveal_join_days`), the reveal waits for that date, and the same check runs again from there, so dates can chain. The one exception: a shared holiday never waits for another shared holiday, and Valentine's Day never holds anything back, because it only counts once a friend has claimed and we can't know that in advance (Jim, 2026-12-25). Valentine's Day itself still waits for a personal date (birthday, linked-back anniversary) within 60 days after it, like Christmas does, and is then revealed with that date, e.g. "Valentine's Day and birthday" on Mar 8 for a Mar 1 birthday (Jim, 2026-12-26). The other way round, a reveal within 60 days before Valentine's Day (say a Feb 1 birthday joined to Christmas, revealed Feb 8) holds back only the partner's claims made after Christmas, which wait for the Valentine's reveal; everyone else's, and the partner's Christmas claims, are revealed (Jim, 2026-12-26). Without this, a gift claimed before Christmas for a birthday soon after would be revealed under the wrong occasion.
   - Dec 1 birthday: one reveal on Jan 1, for "birthday and Christmas" (personal waits for shared).
   - Jan 14 birthday: one reveal on Jan 21, for "Christmas and birthday" (shared waits for personal).
   - Anniversary Nov 20 and birthday Dec 10: they chain on into Christmas, so one reveal on Jan 1.
   - A friend with Valentine's on doesn't hold back Christmas: Christmas reveals Jan 1, and that friend's Valentine's gift reveals Feb 21.
3. **Cutoff:** the last occasion day of the group. A reveal holds the gifts claimed by the end of that day in Hawaii time (the latest US zone), so a claim made late on the day anywhere in the US still counts. A gift claimed after the cutoff stays hidden until the next reveal.
4. **When it runs:** a reveal is due on any run where *cutoff + 7 days* (`list_reveal_delay_days`) is today or earlier and the cutoff is after `last_cutoff`. It doesn't wait for an exact day, so a run missed because the birthday changed between runs, or the job was down, still catches up.
5. **A Valentine's reveal on its own holds only the claims of friends who have it on, made after Christmas and by Feb 14.** That friend's earlier claims go in the earlier reveal as usual and never wait for Valentine's. Anyone else's claims wait for the owner's next normal reveal, so a sister's birthday gift never shows under a Valentine's greeting (Jim).
6. **Nothing claimed, no reveal:** no email and no pop-up, and `last_cutoff` still moves forward.

**Dates** come from the one rule in `packages/core` (`occasionDateInYear`), which already handles Feb 29. The job runs in TypeScript, and the database only stores the results (E2).

### What a reveal leaves out

- **Gifts bought through the concierge** (claims marked `for_order`) wait until the order is delivered, which the concierge confirms through a function it owns. Until then, the item and its claim stay live, so a failed gift can still be retried or released (ALL-185, ALL-197). A gift that hasn't arrived is never shown as given.

### What the archive keeps

A copy of each gift, in a new table `lists.archived_gifts`: name, price, photo, link, the claimer's shown name, the claimer's id (`on delete set null`), the claim date, and the reveal it belongs to. The live item and claim are removed.

- **The photo stays.** Archiving doesn't queue the photo for deletion (today `queue_deleted_photo` does that when an item is deleted). Deleting the archive row, or the list, does queue it.
- **A deleted account:** its archived claims show "Someone" and lose the id, the same as a live claim (the privacy page's promise).
- **The list goes, the archive goes:** `on delete cascade` from `lists.lists`.
- **An old tab can't bring a gift back:** the archive step locks the list and bumps `lists.updated_at` in the same transaction as the move. So a stale save gets the existing "list changed" conflict and drops the gift when it merges.

### Acceptance criteria

| # | Given | When | Then |
|---|---|---|---|
| AC-1 | A gift claimed Dec 10, and no personal date within 60 days after Christmas | The job runs on Jan 1 | A "Christmas 2026" reveal is made, and the gift moves to the archive and off the live list |
| AC-2 | Same | The job runs on Dec 31 | Nothing happens |
| AC-3 | Birthday Jan 14, gifts claimed Dec 10 and Jan 10 | Job runs Jan 1, then Jan 21 | No reveal Jan 1; one reveal Jan 21 for "Christmas and birthday", with both gifts |
| AC-4 | Birthday Dec 1, gifts claimed Nov 20 and Dec 20 | Job runs Dec 8, then Jan 1 | No reveal Dec 8; one reveal Jan 1 for "birthday and Christmas", with both gifts |
| AC-4b | Anniversary Nov 20 (turned on by a linked friend) and birthday Dec 10 | Job runs Nov 27, Dec 17, Jan 1 | One reveal, on Jan 1, for all three occasions |
| AC-5 | A gift claimed Dec 27 | The Jan 1 reveal | The gift stays on the live list, still hidden from the owner |
| AC-6 | A linked friend has Valentine's on and claimed a gift Jan 20; a sister claimed a gift Jan 25 | Job runs Feb 21 | A Valentine's reveal with the friend's gift only; the sister's gift stays live |
| AC-6b | The friend with Valentine's on claimed one gift Dec 20 and another Jan 20 | Job runs Jan 1, then Feb 21 | Jan 1: the Dec 20 gift is in the Christmas reveal; Feb 21: the Jan 20 gift is in the Valentine's reveal |
| AC-7 | A friend has Valentine's on but claimed nothing; or their link is stale | Job runs Feb 21 | No Valentine's reveal |
| AC-8 | The job runs twice the same day, or two runs overlap | — | One reveal (unique on list and cutoff), at most one email, no gift archived twice |
| AC-9 | A reveal was made | — | The owner gets one email: a greeting and a button to their list, with no gift names or claimer names in it |
| AC-10 | A reveal the owner hasn't seen | They open My list | A pop-up greets them by occasion, lists each gift with its photo and the claimer's name ("Someone" if there's none), says "N gifts are still on your list. Remove any you don't want anymore" (Jim, 2026-12-26), and has a **Review my list** button. Closing it marks every unseen reveal seen |
| AC-11 | An archived gift | The owner, a signed-in friend or a signed-out link visitor opens the list | It shows in the **Gift Archive** (named by Jim, 2026-12-26) at the bottom: a dropdown, closed at first, with its gift count, holding one dropdown per occasion and year (newest open, Jim 2026-12-26), with the claimer's name and no Claim button |
| AC-12 | An archived gift | The owner deletes or edits other gifts, or saves from an old tab still holding it | The archive is unchanged, and the gift doesn't come back onto the live list |
| AC-13 | An archived gift with a photo we host | A day of photo cleanup passes | The photo still shows |
| AC-14 | A claimer deletes their account | — | Their archived claims say "Someone" and hold no id |
| AC-15 | A concierge order claimed a list gift that hasn't been delivered | A reveal runs | That gift stays live and claimed; it's revealed in the first reveal after it's delivered |
| AC-16 | The reveal is more than `list_reveal_catch_up_days` (14) late | The job runs | Gifts are archived but there's no email or pop-up (no Christmas greeting in summer) |
| AC-17 | `list_reveal_enabled` = 0 | The job runs | Nothing is revealed; archived gifts still show |
| AC-18 | The reveal step throws, or the email fails | The daily tick runs | The rounds and the other housekeeping steps still run; the failure is logged with ids only; a made reveal still stands and shows its pop-up |
| AC-19 | Any event the job logs | — | Ids and counts only, never names, gift names or emails (E6) |
| AC-21 | Birthday Mar 1, saved in 2026; the owner saves it after Mar 1 2027, or saves Oct 1 on Oct 5 | Job runs a week after | A re-save of the same date keeps it counting; a birthday saved after its date doesn't count that year; a signed-in owner can't set its save date |
| AC-22 | Birthday Mar 1 (or a date on Feb 14 itself); a linked-back friend with Valentine's on claimed Feb 10; a sister claimed Feb 20 | Job runs Feb 21, then Mar 8 | No Valentine's reveal Feb 21; one reveal Mar 8, "Valentine's Day and birthday", with both. If the friend claimed nothing since Christmas, it reads "birthday" |
| AC-23 | Birthday Feb 1 (joins Christmas); the friend with Valentine's on claimed Dec 20 and Jan 20; a sister Jan 21 | Job runs Feb 8, then Feb 21 | Feb 8 reveals the Dec 20 and sister's gifts; the Jan 20 gift stays live and is revealed Feb 21. A guest's claim is never held |
| AC-20 | Gifts archived | The health email's launch numbers | Claim totals include archived claims, so they don't drop |

### Out of scope

- Thank-you notes to claimers.
- Hiding or deleting archived gifts; an email opt-out; Mother's Day and Father's Day; asking which occasion a claim is for (all parked in `planning/ideas.md`).

### Open questions

None. Planning decision 73 records the product rules.

## What was decided, and why

| Question | Answer | Why |
|---|---|---|
| How is a reveal triggered? | A daily job, not a visit (Jim, approach B) | Proactive: an email on the right day |
| Where does it run? | A housekeeping step of the existing daily tick (`/api/rounds/tick`), beside the lists' photo cleanup and photo repair; each step is fenced, so a failure can't touch rounds or the other steps. T131 records it; T87 is unchanged (Claude's call) | E1: no new scheduled job; the tick already runs lists housekeeping (T77) |
| Delay | 7 days (Jim) | — |
| Which dates | Birthday and Christmas always; anniversary when a friend has it on; Valentine's when that friend also claimed (Jim) | The greeting never hints at something the reveal doesn't show |
| What holds a reveal back | Any counting date within 60 days after, chaining; except a shared holiday never waits for another shared holiday, and Valentine's never holds anything back, though it waits for a personal date after it (Jim) | Gifts for close dates can't be told apart, so they're revealed together |
| Does Valentine's hold back Christmas? | No (Jim) | We can't know on Jan 1 whether someone will claim for Valentine's |
| Claims made before launch | Revealed in the first reveal (Jim: "We want Christmas to show") | — |
| Claims after the cutoff | Hidden until the next reveal (Jim) | — |
| Everyone with the link sees the archive | Yes, forever (Jim) | They already see claimer names on the live list. The privacy page says so |
| Wording | "Scarf, from Sam" (Jim, on Claude's pick) | A week after the date, a claim has almost always become a gift |
| Archived claims | Locked: can't be claimed or unclaimed (Jim, on Claude's pick) | The occasion is over |
| What the pop-up leads to | Check the list twice (Jim). It gives the count of gifts still on the list, not the count of unclaimed ones (review) | A count of unclaimed gifts would reveal how many were claimed after the cutoff |
| Email content | A greeting and a link only (Claude's call) | Names stay out of the email vendor (How we work 10, T42) |
| Where the pop-up shows | My list, where the app opens (Claude's call, review) | One read on one page, not on every page |
| Concierge orders | Revealed once delivered (review) | Keeps failed-gift retry working and never calls an undelivered gift given |

## Principles check

- **Simplest version?** No new cron, no opt-out, no thank-you flow, no Mother's or Father's Day, one email per reveal.
- **Hard-coded values?** New `app_settings` rows: `list_reveal_enabled`, `list_reveal_email_enabled`, `list_reveal_delay_days` (7), `list_reveal_join_days` (60), `list_reveal_catch_up_days` (14), `list_reveal_batch_max` (lists per run). Cutoff time zone `Pacific/Honolulu` (the latest US zone) sits next to the code as a true constant (the PRD is US only).
- **Product boundaries?** Lists asks the concierge two things through functions the concierge owns (T19): the dates of enabled anniversary or Valentine's occasions on people linked to a list, and whether a `for_order` item's order is delivered. Neither returns names or amounts.
- **New personal data?** The archive copies the claimer's shown name and keeps their id, so erasing an account can clear it (T42, privacy page). Gift details are copied from the item. Nothing new is collected.
- **Docs and decisions:** planning decision 39 revised; new T# for the reveal step and the archive (revising T87); CLAUDE.md scope-freeze exception (Jim, 2026-12-25); `design/technical-design.md` lists section; copy changes: the tour ("You never see who got what"), the My list banner, `components/home/list-preview.tsx`, the terms page, and the privacy page (who sees claims, how long the archive is kept); `concierge.launch_numbers` counts archived claims; database map regenerated.

## Plan

**Goal:** a daily step archives each list's claimed gifts on the right day, emails the owner, and My list and the shared list show the reveal and the Gift Archive.

**Architecture:** the date rule is one pure function in `packages/core` (`reveals.ts`). A housekeeping step in the daily tick (`list_reveals`) walks lists that have claims, asks core what's due, and calls one database function, `lists.make_reveal`, which moves the gifts in a single transaction under a row lock. The owner reads their reveals and archive through row-level security; everyone else reads the archive through `get_shared_list`.

**Tech stack:** Postgres migration with pgTAP tests; `packages/core` with Vitest; the lists module with local-db Vitest; React components with component tests; one Playwright journey.

**Test clock:** housekeeping steps today take no arguments and ignore `?now=`. Task 3 changes `HousekeepingSteps` to `(now: Date) => Promise<unknown>`, with `handleTick` and `handleTickStep` passing the test clock (`?now=`, off production only, as the tick already does). A day whose round run throws skips housekeeping; the next day catches up, because a reveal is due whenever its day has passed.

**Ship order (memory: migration PR before code PR):** PR 1 is Task 2 alone (tables, functions and settings, with `list_reveal_enabled` = 0, so it does nothing). PR 2 is everything else. After PR 2 is live and checked, set `list_reveal_enabled` = 1 on production. Both PRs say `Part of ALL-230`; PR 2 touches the tick route, so its body carries `Round engine page: no change, a lists housekeeping step; no round moves differently`.

### Global constraints

- Settings (T23), seeded in Task 2: `list_reveal_enabled` 0, `list_reveal_email_enabled` 1, `list_reveal_delay_days` 7, `list_reveal_join_days` 60, `list_reveal_catch_up_days` 14, `list_reveal_batch_max` 500, `list_reveal_since` `"2026-12-01"` (where a list with no reveal yet starts looking for occasions, so Christmas 2026 is found whenever the switch goes on; claims from before it are swept into the first reveal). A setting that can't be read skips the run (as `removeDeletedPhotos` does).
- Cutoff: gifts claimed before the start of the day after the cutoff in `Pacific/Honolulu` (a true constant, next to the code that uses it). A Valentine's reveal also needs `claimed_at` on or after the start of Dec 26 before it, same zone.
- Chains stop after 365 days from their first date, so dates can't hold a reveal back forever.
- Events (E6): `list.reveal_made` {list_id, reveal_id, kind, gifts, late}, `list.reveal_email` {list_id, reveal_id, sent}, `list.reveals_run` {lists, reveals, gifts, emails}, `list.reveal_failed` {list_id, ...errorFields}. Never names, gift names or emails.
- Copy, exactly: greeting (owner only) `Hope you had a great ${occasions}!`; the pop-up's nudge `${n} gifts are still on your list. Remove any you don't want anymore.` (1 gift: "1 gift is still on your list…"); button `Review my list`; archive heading `Gift Archive` with its count (`18 gifts`, `1 gift`), each occasion its own dropdown with its count; a row reads `<gift> — from <name>`; group label `${occasions} ${year}` e.g. "Christmas 2026", "Birthday and Christmas 2026" (neutral words, since friends and visitors see it). Words: `birthday`, `Christmas`, `anniversary`, `Valentine's Day`, in the greeting too ("Hope you had a great your birthday" reads wrong, so there's no owner voice; changed while building). Joined with ", " and a final " and "; capitalize the first letter of a label or greeting's occasion phrase only where it starts the line.
- Email: subject `Hope you had a great ${occasions}!`, one paragraph `See who your gifts were from on your list.`, button `See your gifts` to `${siteUrl}/lists`. No gift or claimer names.

### Review focus

1. **A birthday changed between runs** (moved earlier past its reveal day): the next run still finds the group, because due means "reveal day ≤ today", not "= today". Test in Task 1.
2. **Feb 29 birthday in a non-leap year** falls on Feb 28 (via `occasionDateInYear`). Test in Task 1.
3. **The owner's My list open during the archive**: their next save gets GL409, and the rebase drops the archived gift instead of putting it back. pgTAP test in Task 2.
4. **Only concierge-order claims, none delivered**: no reveal row, no email, and the held gifts are revealed by a later reveal after delivery, even though `last_cutoff` moved. Local-db test in Task 3.
5. **The list deleted between reading and archiving**: `make_reveal` returns `none` and nothing is logged as a failure. pgTAP test in Task 2.

### Task 1: The date rule (AC-1 to AC-4b, AC-6b, AC-16, review focus 1 and 2)

**Files:** Create `packages/core/src/reveals.ts`, `packages/core/src/reveals.test.ts`; export from `packages/core/src/index.ts`.

**Interfaces (produces):**

```ts
export type RevealOccasion = "birthday" | "christmas" | "anniversary" | "valentines_day";
export type RevealRules = { delayDays: number; joinDays: number; catchUpDays: number };
export type RevealFacts = {
  today: CalendarDate;
  lastCutoff: CalendarDate | null;
  since: CalendarDate; // list_reveal_since
  birthday: { month: number; day: number } | null;
  anniversaries: { month: number; day: number }[]; // from friends who have it on
};
export type DueReveal = { first: CalendarDate; cutoff: CalendarDate; occasions: RevealOccasion[]; late: boolean }; // first: the group's first day, for its label year
export function dueGroupReveal(facts: RevealFacts, rules: RevealRules): DueReveal | null;
export function dueValentineReveal(today: CalendarDate, lastCutoff: CalendarDate | null, rules: RevealRules): DueReveal | null;
export function occasionWords(occasions: RevealOccasion[]): string; // "birthday and Christmas"
```

- [ ] **Step 1: Write the failing tests** in `reveals.test.ts`, with rules `{ delayDays: 7, joinDays: 60, catchUpDays: 14 }`:
  - `AC-1`: lastCutoff `2026-11-01`, no birthday; `dueGroupReveal` on `2027-01-01` → `{ first: "2026-12-25", cutoff: "2026-12-25", occasions: ["christmas"], late: false }`.
  - `AC-2`: same on `2026-12-31` → `null`.
  - `AC-3`: birthday Jan 14; on `2027-01-01` → `null`; on `2027-01-21` → cutoff `2027-01-14`, occasions `["christmas","birthday"]`.
  - `AC-4`: birthday Dec 1, lastCutoff `2026-11-01`; on `2026-12-08` → `null`; on `2027-01-01` → cutoff `2026-12-25`, occasions `["birthday","christmas"]`.
  - `AC-4b`: anniversary Nov 20, birthday Dec 10, lastCutoff `2026-10-01`; on `2026-11-27` and `2026-12-17` → `null`; on `2027-01-01` → occasions `["anniversary","birthday","christmas"]`.
  - `AC-16`: lastCutoff `2026-11-01`, on `2027-01-16` → `late: true`; on `2027-01-15` → `late: false`.
  - `AC-6b`: `dueValentineReveal("2027-02-21", "2026-12-25", rules)` → `{ first: "2027-02-14", cutoff: "2027-02-14", occasions: ["valentines_day"], late: false }`; on `2027-02-20` → `null`; with lastCutoff `2027-02-20` → `null`.
  - Review focus 1: birthday moved from Jan 30 to Jan 10 after Jan 17 passed; on `2027-01-25` with lastCutoff `2026-11-01` → cutoff `2027-01-10`.
  - Review focus 2: birthday Feb 29, lastCutoff `2027-01-01`, on `2027-03-07` → cutoff `2027-02-28`.
  - First run: lastCutoff `null`, since `2026-12-01`, on `2027-01-20` → the Christmas group, `late: true` (switched on late, still found). With a Jan 14 birthday and lastCutoff `null`, on `2027-01-21` → occasions `["christmas","birthday"]` (AC-3 holds on a first run).
  - Chain cap: anniversaries every 50 days from Nov 1 → the group stops at the last date within 365 days of Nov 1.
  - `occasionWords(["birthday","christmas"])` → `"birthday and Christmas"`; three → `"anniversary, birthday and Christmas"`.
- [ ] **Step 2:** `pnpm --filter @gifts-af/core test reveals` fails (module not found).
- [ ] **Step 3: Implement.** Dates from `occasionDateInYear`, `addDays`. The rule:
  ```
  start = lastCutoff + 1 day, or `since` when lastCutoff is null
  dates = every birthday, anniversary and Christmas from start's year to today's year + 1, on or after start, sorted; occasions on the same day merge into one date
  group = [first date]; while a date d exists with last < d ≤ last + joinDays and d ≤ first + 365 days: add it
  (a shared holiday never joins a shared holiday: today only Christmas is shared, so no extra check; Valentine's is never in `dates`)
  due = last + delayDays; null if due > today; late = today > due + catchUpDays
  ```
  `dueValentineReveal`: v = the latest Feb 14 with v + delayDays ≤ today and v ≥ since; late = today > v + delayDays + catchUpDays. It doesn't look at `lastCutoff`: its claims are bounded by Dec 26 to Feb 14, and the unique key stops a second reveal. A repeat on later days finds no claims left and answers `none`, or `exists`.
- [ ] **Step 4:** the same command passes.
- [ ] **Step 5:** commit `feat(core): the reveal date rule (ALL-230)`.

### Task 2: Database (AC-8, AC-11 to AC-15, AC-17, AC-20, review focus 3 and 5) — PR 1

**Files:** Create `supabase/migrations/20261226100000_list_reveals.sql`, `supabase/tests/list_reveals.test.sql`; modify `apps/web/scripts/db-map/layout.json` (both tables in the `lists` lane), `design/database-map.html` (`pnpm db:map`), generated types (`pnpm db:types`).

**Interfaces (produces):**
- `lists.lists.last_cutoff date` (null at first).
- `lists.reveals (id uuid pk, list_id → lists.lists on delete cascade, owner_id uuid, kind text check in ('group','valentines'), first_day date, cutoff date, occasions text[], late boolean, seen_at timestamptz, email_claimed_at timestamptz, created_at, unique (list_id, kind, cutoff))`. RLS: owner selects own rows; no direct writes.
- `lists.archived_gifts (id uuid pk — the former item id, reveal_id → lists.reveals on delete cascade, list_id → lists.lists on delete cascade, position int, name, price_cents, image_url, product_url, has_photo boolean, claimer_id → auth.users on delete set null, claimer_name text, claimed_at)`. RLS on, no policies: the owner reads it through `lists.my_archive()`, so another user's `claimer_id` never reaches the browser (T42). Triggers: after delete with `has_photo` queues `<id>.jpg` (same path rule as `queue_deleted_photo`); before update, when `claimer_id` turns null, sets `claimer_name = 'Someone'`. **Photos:** `lists.take_photo_deletions` (re-created from `20261121100000_extension_add.sql`) also skips a path whose id is in `archived_gifts`, so the queue entry the item's own delete trigger adds never removes an archived photo.
- `save_list_checked` (re-created from its latest version) skips any incoming item whose id is in `archived_gifts` for that list, so a stale client can never bring an archived gift back to life, even with a fresh version.
- `lists.my_archive() returns jsonb` — authenticated: the caller's reveals (`id, kind, first_day, cutoff, occasions, late, seen_at`) each with gifts `{id, name, price_cents, image_url, product_url, from}`, newest first. No claimer ids.
- `lists.make_reveal(p_list_id uuid, p_kind text, p_first date, p_cutoff date, p_after timestamptz, p_before timestamptz, p_occasions text[], p_late boolean, p_only_claimers uuid[]) returns jsonb` — service role only. Locks the list row `for update`; returns `{"status":"none"}` when the list is gone or `list_reveal_enabled` ≠ 1. Picks claims with `claimed_at < p_before` (and `>= p_after` and `claimer_id = any(p_only_claimers)` when given; null means no bound), locking them `for update` so an unclaim can't slip between copy and delete, and leaving out items in `concierge.list_items_awaiting_delivery(...)`. With none: for `group`, sets `last_cutoff = greatest(last_cutoff, p_cutoff)`; returns `none`. Otherwise inserts the reveal (`on conflict do nothing` → `{"status":"exists"}`), copies the gifts into `archived_gifts`, deletes the items (their claims cascade), bumps `lists.updated_at`, moves `last_cutoff` for `group`, and returns `{"status":"made","reveal_id":…, "gifts":n}`.
- `lists.claim_reveal_email(p_reveal_id uuid) returns jsonb` — service role only: sets `email_claimed_at` where null and returns `{"to": <owner's profiles.email>}`, or null if already claimed (at most one email).
- `lists.mark_reveals_seen() returns void` — authenticated: sets `seen_at = now()` on the caller's unseen reveals.
- `concierge.list_items_awaiting_delivery(p_claims jsonb) returns setof uuid` — given `[{item_id, claimer_id}]` for `for_order` claims, the items whose claimer has an order for a gift idea on that item in `held`, `placing`, `unconfirmed`, `placed` or `shipped` (the live statuses). Failed, cancelled and refunded orders never hold a gift. `concierge.occasions_for_people(p_person_ids uuid[]) returns table (person_id uuid, kind text, month int, day int)` — enabled `anniversary` and `valentines_day` occasions on non-deleted people. Lists resolves which people are linked to the list through current `lists.person_links` rows itself (`lists.linked_people(p_list_id) returns table (person_id uuid, buyer_id uuid, linked_back boolean)`, where `linked_back` means the list's owner has a current `person_links` row to a list the buyer owns; only `linked_back` buyers' anniversaries count), so neither product reads the other's tables (T19). All three service role only.
- `lists.get_shared_list`: re-created from `20261219100000_list_item_unavailable.sql` with one new key, `archived`: `[{name, price_cents, image_url, product_url, from, occasions, year}]`, newest reveal first, then position. `from` is the claimer name; `year` is `first_day`'s.
- `concierge.launch_numbers`: re-created from its latest version so `gifts_claimed` and `gifts_added` count `archived_gifts` too (day by `claimed_at`; `gifts_added` has no added date on the archive, so totals only), `lists_started` is unaffected (lists aren't deleted), and the `metrics_excluded` filter still applies.
- Settings rows (Global constraints).

- [ ] **Step 1: Write the failing pgTAP tests** in `list_reveals.test.sql`, using `_helpers.psql` users:
  - `make_reveal` twice with the same args → `made`, then `none` (nothing left to move); one reveal row; archived count unchanged. A new claim made before the cutoff but committed after the first call, then a second call → `exists`, and the claim stays live (AC-8).
  - Archived gift has no `list_items` row and appears in `get_shared_list(token)->'archived'` as anon with `from` = claimer name (AC-11).
  - `save_list_checked` with the pre-archive version → raises `GL409` (AC-12, review focus 3).
  - After archiving a `has_photo` item, `take_photo_deletions` doesn't return `<id>.jpg`; deleting the archive row (via the list) makes it return it (AC-13).
  - `save_list_checked` with a fresh version and an item carrying an archived id → the item isn't inserted (AC-12).
  - An unclaimed item with a `selected` idea whose order is `failed` is archived normally (live statuses only).
  - `linked_people` says `linked_back` only when the owner has a current link to a list the buyer owns (a stale token says false).
  - Two friends with Valentine's on: one `make_reveal` with both in `p_only_claimers` archives both friends' claims made Dec 26–Feb 14, and not a December claim (AC-6, AC-6b).
  - Deleting the claimer's auth user → archived row `claimer_id` null, `claimer_name` 'Someone' (AC-14).
  - An item with a `selected` idea and an undelivered order stays in `list_items`; after the order is `delivered`, the next `make_reveal` archives it (AC-15).
  - With `list_reveal_enabled` = 0 → `none` and nothing moves (AC-17).
  - `launch_numbers(now())->'gifts_claimed'->>'total'` is unchanged by archiving (AC-20).
  - `make_reveal` on a deleted list id → `none` (review focus 5).
  - A friend (authenticated, not owner) can't select `lists.reveals` or `lists.archived_gifts`; anon can't execute `make_reveal`, `claim_reveal_email` or the two concierge functions.
- [ ] **Step 2:** `pnpm db:test` fails on the new file.
- [ ] **Step 3:** write the migration.
- [ ] **Step 4:** `pnpm db:test` passes; `pnpm db:types`, `pnpm db:map`, then `pnpm db:map:check` passes.
- [ ] **Step 5:** commit `feat(db): reveal and archive tables for claimed gifts (ALL-230)`; open PR 1; push the migration to hosted dev.

### Task 3: The daily step and its email (AC-1, AC-3 to AC-7, AC-9, AC-16, AC-18, AC-19, review focus 4)

**Files:** Create `apps/web/modules/lists/lib/reveals.ts`, `apps/web/modules/lists/lib/reveal-email.ts`, `apps/web/modules/lists/__tests__/reveals-db.test.ts`; modify `apps/web/modules/lists/index.ts` (export `runReveals`), `apps/web/app/api/rounds/tick/route.ts` (housekeeping step `list_reveals`, also allowed with `?only=`), `apps/web/app/api/rounds/tick/tick.ts` and its tests (steps receive the clock; `?now=` honoured off production in `handleTickStep`).

**Interfaces:**
- Consumes: Task 1's `dueGroupReveal`, `dueValentineReveal`, `occasionWords`; Task 2's functions.
- Produces: `runReveals(db: SupabaseClient<Database>, deps: { now: Date; readSetting: (key: string) => Promise<number>; readText: (key: string) => Promise<string>; send: (email: OutgoingEmail) => Promise<SendResult>; siteUrl: string }): Promise<{ lists: number; reveals: number; gifts: number; emails: number }>` and `revealEmail(occasions: RevealOccasion[], siteUrl: string): { subject: string; html: string; text: string }`. `HousekeepingSteps` becomes `Record<string, (now: Date) => Promise<unknown>>`.

- [ ] **Step 0: Write the failing tick tests** in `tick.test.ts`: a housekeeping step receives the `?now=` clock off production and the real clock on production; `?only=` passes it too. Then make them pass.
- [ ] **Step 1: Write the failing local-db tests** in `reveals-db.test.ts` (real local Supabase, a fake `send`): AC-1 (Jan 1 run makes the Christmas reveal and sends one email), AC-3, AC-4 (runs on the stated days), AC-5 (Dec 27 claim stays), AC-6 and AC-6b (Valentine's reveal holds only the friend's claims after the cutoff; the sister's stays), AC-7 (no claim from the friend, or a stale link: no Valentine's reveal), AC-9 (the email has no gift or claimer name; `send` called once even when `runReveals` runs twice), AC-16 (late: archived, `send` not called, reveal `late`), AC-18 (`send` returns `ok: false` → the reveal still stands, `list.reveal_email` logged with `sent: false`), AC-19 (every logged event's keys are within the Global constraints lists), review focus 4.
- [ ] **Step 2:** `pnpm --filter web test reveals-db` fails.
- [ ] **Step 3: Implement `runReveals`.** Read the seven settings (skip and log on failure); stop when `list_reveal_enabled` ≠ 1. Lists = those with at least one live claim, up to `list_reveal_batch_max`, oldest `last_cutoff` first. Per list (each in its own try, logging `list.reveal_failed`): read the owner's birthday, `linked_people`, then `occasions_for_people`; today is the `Pacific/Honolulu` date of `now`; group reveals from anniversaries, repeated until `dueGroupReveal` returns null (catching up several in one run); then at most one Valentine's reveal with `p_only_claimers` = every buyer with a Valentine's row, `p_after` = start of Dec 26 before it. `p_before` = the start of the day after the cutoff, Honolulu time. On `made` and not late and `list_reveal_email_enabled` = 1: `claim_reveal_email`, then `send(revealEmail(...))`.
- [ ] **Step 4:** the tests pass. Add `list_reveals: () => runReveals(createAdminClient(), …)` to the tick's housekeeping, and to the `?only=` steps, with `send` from `lib/resend.ts` and `siteUrl` from `lib/site-url.ts`.
- [ ] **Step 5:** commit `feat(lists): reveal claimed gifts a week after an occasion (ALL-230)`.

### Task 4: My list: the pop-up and the Gift Archive (AC-10, AC-11 for the owner)

**Files:** Create `apps/web/modules/lists/components/reveal-dialog.tsx`, `apps/web/modules/lists/components/claimed-section.tsx`, their tests in `components/__tests__/`; modify `apps/web/modules/lists/lib/lists.ts` (`getMyReveals`), `apps/web/modules/lists/actions/lists.ts` (`markRevealsSeenAction`), `apps/web/app/lists/page.tsx`, `apps/web/modules/lists/components/gift-app.tsx`.

**Interfaces (produces):**
- `type ArchivedGift = { id: string; name: string; priceCents: number; imageUrl: string | null; productUrl: string | null; from: string }`; `type ArchiveGroup = { label: string; gifts: ArchivedGift[] }`.
- `getMyReveals(): Promise<{ unseen: { greeting: string; gifts: ArchivedGift[] } | null; groups: ArchiveGroup[] }>`, from `lists.my_archive()`. Several unseen reveals show as one pop-up: their occasions joined, gifts newest reveal first. Late reveals are never shown (the server action marks them seen with the rest). The group label's year is `first_day`'s.
- `<ClaimedSection groups={ArchiveGroup[]} />`: renders nothing for no groups; used by Task 5 too.
- `<RevealDialog greeting gifts stillOnList onClose />`.

- [ ] **Step 1: Write the failing component tests:** the dialog shows `Hope you had a great Christmas!`, each `<gift> — from <name>`, the exact nudge for 3 and for 1 gift, and `Review my list`; closing calls `onClose` once. `ClaimedSection` shows the `Gift Archive` heading, the group label, and no Claim button; renders nothing for `[]`.
- [ ] **Step 2:** `pnpm --filter web test reveal-dialog claimed-section` fails.
- [ ] **Step 3:** build both components with the lists module's existing `Modal` and card styles; wire `getMyReveals` into `app/lists/page.tsx` (a failure hides the pop-up and section, never the list; log `lists.reveals_unreadable` with the user id); closing calls `markRevealsSeenAction`. Put `ClaimedSection` at the very bottom of My list.
- [ ] **Step 4:** the tests pass.
- [ ] **Step 5:** commit `feat(lists): the reveal pop-up and Gift Archive on My list (ALL-230)`.

### Task 5: The shared list's Gift Archive, the journey, copy and docs (AC-10, AC-11)

**Files:** Modify `apps/web/modules/lists/lib/lists.ts` (`SharedList.archived` from `get_shared_list`), `apps/web/modules/lists/components/shared-list.tsx` (the section at the very bottom, and the owner banner), `apps/web/components/tour/tour-data.ts` and its test, `apps/web/components/home/list-preview.tsx` (comment citing 39), `apps/web/app/terms/page.tsx`, `apps/web/app/privacy/page.tsx`; create `apps/web/e2e/claimed-reveal.spec.ts`. Docs: `design/decisions.md` (T131), `design/technical-design.md` (lists section), `design/operations.md` (`?only=list_reveals`, the switch, the dry run before switching on, and the account-erasure runbook clearing `archived_gifts` names).

- [ ] **Step 1: Write the failing Playwright journey** `claimed-reveal.spec.ts` against local Supabase: seed a list with two claimed gifts and one unclaimed, run the tick's `?only=list_reveals` with `?now=2027-01-01`; as a signed-out visitor the share page shows `Gift Archive`; opened, "Christmas 2026" and both "— from" rows, with no Claim button on them; the owner (`signIn(page)`) sees the pop-up with "1 gift is still on your list…", closes it, reloads, and it's gone while the Gift Archive stays.
- [ ] **Step 2:** `pnpm --filter web e2e claimed-reveal` fails.
- [ ] **Step 3:** render `ClaimedSection` on the shared list. Copy: tour caption `You don't see who got what until a week after the occasion.`; owner banner `This is your list. Claims stay hidden until a week after the occasion, so your gifts stay a surprise.`; terms and privacy say claims are hidden from the owner until a week after the occasion, then shown to the owner and everyone with the link, and kept with the list.
- [ ] **Step 4:** the journey passes; `pnpm lint && pnpm typecheck && pnpm test && pnpm build` pass.
- [ ] **Step 5:** add T131 to `design/decisions.md`: (1) a lists housekeeping step in the daily tick, no new job (E1, T77); (2) `make_reveal` moves gifts under a list lock and bumps the version; (3) the archive copies each gift and keeps its photo; (4) two service-role concierge functions answer lists' questions (T19); (5) the switch and settings. Update the technical design and operations doc; commit `feat(lists): Gift Archive on the shared list (ALL-230)`; open PR 2.

## Before coding: consistency check

- [x] Every acceptance criterion maps to a task and a test: AC-1–4b, 6b, 16 (Task 1); 8, 11–15, 17, 20 (Task 2); 1, 3–7, 9, 16, 18, 19 (Task 3); 10, 11 (Tasks 4–5).
- [x] Every task traces back to a story or criterion.
- [x] No open questions are left.
- [x] Adversarial review of the plan done (2026-12-25); blockers and should-fixes folded in. Owner decision on anniversaries pending.

## Done: evidence on the ticket (T44)

- [ ] Test evidence on ALL-230: tests added (failed first), suite and CI results.
- [ ] Screenshots: the pop-up and the Gift Archive, phone and desktop, light and dark.
- [ ] Dry run before the switch: on production, count the lists and gifts the first run would reveal (read-only query), and tell Jim the numbers.
- [ ] Live check: after PR 2 and the switch, `?only=list_reveals` on production with the test account's list; the email arrives; the pop-up and section show.
- [ ] Every acceptance box ticked with a pointer.
