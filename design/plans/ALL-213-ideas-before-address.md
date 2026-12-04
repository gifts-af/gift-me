# ALL-213 Show gift ideas before asking for the address: Spec and Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a round that reaches its start date makes ideas and sends the heads-up whether or not the person has an address; the address is asked for when the buyer picks a gift.

**Links:** [ALL-213](https://linear.app/allens-forever/issue/ALL-213); decision T115 (revises `design/technical-design.md` §6.1 item 4 and PRD P-5); T42 (ask late), T68 (the daily tick), ALL-27 AC-13 and AC-21, ALL-29 AC-10 (where a gift ships). Mock-up: `design/mockups/all-213-address-at-pick.html`.

## Spec: what it does

### How it works today

- A `scheduled` round whose start date arrives, for a person with no address, moves to `needs_address`. The buyer gets an "add an address" email, then address reminders. No ideas are made until an address is saved, and then only at the next daily tick.
- The reason given was "delivery estimates and tax need it" (§6.1 item 4, a **[Claude's call]**). Tax has been a flat estimate since T54, and the idea run and its Zinc lookups never read the address (ALL-27 AC-21). So the wait buys nothing.
- **No order goes out without an address.** Approval, list buy and replacing a failed gift all refuse with `no_address` when there's no usable one.
- **But the buy screen handles a missing address badly.** "Ships to" quietly defaults to the person, Buy now stays enabled, the server refuses, and the fix is a link that leaves the page and loses the gift note. Only "Another address" has a form on the screen. Today few buyers see this, because the gate collects the address first. After this ticket it's the normal path for a new person, so it's fixed here (AC-6).
- **`needs_address` has one way in:** the start-date gate (`request_address` in `packages/core/src/round-plan.ts`). An address Zinc rejects at order time holds the order in `needs_attention` with reason `address`, a separate path this ticket doesn't touch.

### Who it's for and what they can do

1. **Ideas first:** as a buyer, I get gift ideas for someone on their round's start date even if I never saved their address, so my first email is gifts to look at, not a chore.
2. **Address at the pick:** as a buyer, I'm asked where to send a gift when I pick one, so I'm only asked once I've decided to buy.

### Acceptance criteria

| # | Given | When | Then |
|---|---|---|---|
| AC-1 | A paid buyer's `scheduled` round at its start date; the person has facts and no address (their own or a list owner's shared one) | The next action is worked out | It's `generate`, the same as for a person with an address. Nothing returns `request_address` any more |
| AC-2 | The same round | The tick runs | The round ends in `awaiting_approval` with ideas and the heads-up sent. No address-request email is sent, and the round is never in `needs_address` |
| AC-3 | A round left in `needs_address` from before this shipped, still with no address, whose address request was already sent | Ticks run | It takes its turn in the idea queue like any round waiting for ideas, then gets the heads-up like AC-2. Its reminders follow the normal approval schedule, counted from that heads-up. No further address reminder is sent while it waits |
| AC-3b | The same round, and its deadline arrives before it gets a turn | The tick runs | It's skipped **with** the skipped email: the address request it was sent still counts as having been told (ruling 13) |
| AC-4 | A round with no facts and no address | It's advanced | As today: the no-facts email, no idea run, no money spent (ALL-27 AC-13). The address isn't mentioned |
| AC-5 | A heads-up for a person with no address of their own and none shared by a linked list owner | It's rendered | It has one line, in the HTML and the text version: "We'll ask where to send it when you pick." |
| AC-5b | A heads-up for a person with their own address, or a list owner's shared one, or when the shared address can't be read | It's rendered | The line isn't there, and a failed read never stops the heads-up |
| AC-6 | A round in `awaiting_approval` for a person with no address; the buyer opens the buy screen | It's shown | The "Ships to" row reads "Add <Name>'s address" and looks tappable. Nothing is sent to the server yet |
| AC-6b | The same screen | The buyer taps that row, or taps Buy now with no address chosen | The "Where should it go?" dialog opens with "<Name>'s address" selected and its address form showing. Nothing is ordered, and the gift note typed so far is kept |
| AC-6c | The dialog, with a valid address typed under "<Name>'s address" | The buyer taps "Ship here", then Buy now | The order is placed to that address and recorded as going to <Name>. The address is saved on the person once the purchase is accepted, before the gift is ordered. A purchase that's refused saves nothing. If the save fails, the gift waits for <Name>'s address and the buyer is emailed, as for any gift held for an address |
| AC-6d | The dialog; the buyer wants it sent to themselves | They pick "My address" | With an address saved in Settings, it's used as today. With none, the same form shows under "My address"; the order is recorded as going to the buyer, and the address is saved to their Settings once the purchase is accepted, unless Settings has one by then (it's never overwritten). Neither case leaves the page for the address (a card buyer with no card still goes to Stripe's page to add one, as today) |
| AC-6e | The dialog for a person with no address | The buyer picks "Another address" | "Save as <Name>'s address" starts **unticked**, so a buyer's own or a one-off address isn't saved as the person's by accident. (Today it starts ticked when the person has none.) |
| AC-7 | The same round | Approval is called with no usable address | It's refused with `no_address` and nothing is ordered, as today |
| AC-8 | A round before its ideas (`scheduled`, or an old `needs_address` row) for a person with no address | The buyer opens the round, or Gifts in progress | It reads as looking for ideas. It doesn't ask for an address. `waitingOn` loses its "address" answer, and the address reads that only fed it go too (`approval.ts`, `in-progress.ts`, `round-screen.tsx`) |
| AC-9 | A round with ideas, no address and no pick | The deadline passes | It's skipped with the skipped email, like any round nobody picked from |
| AC-10 | An order held because Zinc rejected its address (`needs_attention`, reason `address`) | Anything in this ticket | Unchanged: the same emails, the same fix screens, and saving an address still places it |

### Out of scope

- **A better tax estimate from the address:** ALL-214.
- **Dropping the `needs_address` value from the database:** it stays for old rows and old notification records (E7). Removing it, and the health email's "waiting on an address" count that will now read zero, is one line in `planning/ideas.md` > Parked during the scope freeze, not a ticket.
- **The address hold** (AC-10): used as it is.
- **The list-buy sheet** (ALL-196, ALL-207, `app/_buy/`) still refuses `no_address` for a person with no address and links away to add one. One line in `planning/ideas.md` > Parked during the scope freeze, pending the owner.

### What's deleted, and what stays for old rows

**Deleted:** the `request_address` action and the engine step that sets `needs_address`; the `address_reminder_1`, `address_reminder_2` and `address_final_notice` schedule; the `needs_address` email template and its samples; `waitingOn`'s "address" answer and the round screen's block for it; `scheduled → needs_address` in the allowed moves.

**Kept, because rows and emails from before still depend on them:**

- `needs_address` in `ROUND_STATUSES`, in the statuses the engine acts on, and in the before-ideas lists, so old rows are still advanced, skipped at their deadline and shown.
- `address_request` in the told check (`TOLD`), so an old round skipped before its turn still gets its email (AC-3b).
- The old step keys in the `StepKey` type and the notification kind in the database check, so old records still read.
- The "Add an address" link action, which the address hold's emails use too, and which emails already sent point at.

### Tests this retires or rewrites

ALL-28 AC-8 and AC-9, ALL-63 AC-16 to AC-20 and ALL-81 AC-7, AC-8 and AC-10 describe the old wait. Their unit tests and the browser journeys in `e2e/round-engine.spec.ts` that expect `needs_address` are rewritten to the new flow or removed with the code they cover.

### Open questions

None.

## What was decided, and why

| Question | Answer | Why |
|---|---|---|
| Do ideas wait for an address? | No (owner, 2026-12-04, T115) | Nothing in an idea run uses it; the wait only delayed the first useful email |
| Where is the address asked for? | On the buy screen, in the "Where should it go?" dialog, with the form under the person's name (owner, 2026-12-04, from the mock-up) | It's the first moment it's needed (T42). Today's refuse-then-link loses the gift note |
| Shipping to yourself with no address saved | The same form under "My address", saved to Settings with the purchase (owner, 2026-12-04, from the mock-up) | A link away would repeat the problem being fixed |
| A typed address Zinc then rejects | It's held and fixed exactly like any rejected person's address (AC-10): "Change address", and saving a new one places the gift **[Claude's call]** | The order is recorded as going to the person (`ship_to` `recipient`), so the existing hold, its email and the fix screens all apply. Recorded as "another address", the held copy would have no address to place from and the gift would be stranded |
| When is a typed address saved? | Once the purchase is accepted (`approve_round` succeeded), before the gift is ordered, under the same lease **[Claude's call]** | No new save path outside the buy; an abandoned or refused buy stores nothing (T42). Placing reads the person's address, so it must be saved first |
| One tap or two? | "Ship here" returns to the buy screen; Buy now is a second tap (owner, 2026-12-04, from the mock-up) | The buyer sees the address on the screen before paying |
| What happens to `needs_address`? | Nothing enters it again. The value stays in the database and in `ROUND_STATUSES`; old rows leave it at the next tick (owner, 2026-12-04) | Dropping a value live rows use breaks E7 |
| The address-request email and its three reminders | Deleted, with the round screen's "add an address" state before ideas (owner, 2026-12-04) | Nothing sends or shows them any more (E2). The "Add an address" link in emails already sent keeps working |
| An off switch? | None (owner, 2026-12-04) | Vercel's rollback undoes it in minutes, and a switch would mean keeping the old path alive |
| Heads-up wording with no address | One line: "We'll ask where to send it when you pick." (owner, 2026-12-04) | Says what's coming without asking for anything yet |
| More idea runs than before? | Yes: rounds that used to stall without an address now run. Each run is capped at `idea_run_max_cents` ($1.00 on production). The tick makes ideas for `idea_rounds_per_tick` rounds (1 on production), and a round gets at most `idea_round_runs_per_day` (5) | Accepted with T115. Production had 4 rounds in `needs_address` on 2026-12-04: at most $4, drained in 4 ticks, with no setting changed. A round that never gets a turn before its deadline behaves as one with an address does today |

## Principles check

- **Simplest version?** No new screen, setting, table or status. The gate goes, and the code only it used goes with it. The buy screen's address step reuses the form it already has for "Another address".
- **Hard-coded values?** None new.
- **Product boundaries?** All inside the concierge module and `packages/core`.
- **New personal data?** None. The address is collected later than before, or never if the buyer doesn't pick (T42).
- **Docs and decisions** that need updating: PRD P-5 ("ask before the first gift round" becomes "ask when the first gift is picked"; D22), `design/technical-design.md` §5 (status table), §6.1 item 4, §5.1 (ruling 13's mention of the address request, and "User actions and webhooks don't wait"), `design/round-engine.html`, T115 in `design/decisions.md` (its line about a Zinc-rejected address is wrong), the ALL-213 ticket, and the screens and emails page (one email removed, one line added).

## Plan

**Goal:** one branch (`aarontallen/all-213-ideas-before-address`), one PR (`feat: ideas before the address, asked for at the pick (ALL-213)`), built in six tasks. Tasks marked **[P]** run side by side in their own worktrees off that branch and are merged back into it. No two [P] tasks touch the same file, and the types and form fields they share are fixed below in "Shapes the parallel tasks share".

**Architecture:** the start-date gate goes from `nextAction` in `packages/core`, so `scheduled` and old `needs_address` rounds both return `generate` and take their turn in the idea pass like any round waiting for ideas; the engine step, the address emails and their template are deleted. The heads-up reads the person's address (their own or a list owner's shared one) only to add one line, and a failed read hides the line instead of stopping the email. The buy screen asks for the address in its "Where should it go?" dialog. A typed address for the person is recorded as an ordinary `recipient` order with the typed snapshot and saved on the person after `approve_round` succeeds and before `placeRound` (the order `approveAndBuy` already runs `saveDestination` in, under the lease); a typed "My address" is a `buyer` order placed from its snapshot and saved to Settings with one insert that never overwrites.

**Tech stack:** `packages/core` Vitest; the engine's fake-store Vitest (`round-engine-*.test.ts`); local-db Vitest against the real local Supabase for every money and address test (`purchase.test.ts`, `round-engine-held-address.test.ts`, `approval-db.test.ts`, `gifts-in-progress-db.test.ts`, E5); React component tests; Playwright against local Supabase and the fake Zinc (`pnpm e2e`). **No migration:** `needs_address` stays in the status enum and the notification and send-key checks (E7); `approve_round` already stores any `ship_to` with its snapshot, and its shared-address check (T88) only applies to `address_source = 'shared'`.

### Global constraints

- No migration, setting or env var. `needs_address` stays in `ROUND_STATUSES`, in `nextAction`'s actionable list, in the before-ideas lists (`round-plan.ts`, `outcome.ts` `NO_IDEAS_YET`, `store.ts` `ideaState`) and in the `StepKey` type; `address_request` stays in `TOLD`.
- The `add_address` link action stays (the address hold's emails and emails already sent use it).
- Copy, exactly: heads-up line "We'll ask where to send it when you pick."; Ships to row "Add <Name>'s address"; dialog lines "We'll save this as <Name>'s address when you buy" and "We'll save this as your address in Settings when you buy"; dialog notes "<Name> doesn't have an address yet. Add it once and we'll remember it." and "You don't have an address saved yet. Add it once and we'll remember it."; option subline "Not saved yet". `<Name>'s` is `possessive(personName)`.
- Every new event carries ids only (`round_id`, `user_id`, `person_id`, `order_id`): never a name, street, city or ZIP (E6).
- Code comments say why, without ticket or AC ids (T86). Test names may keep the AC-# they prove.
- The PR changes round code, so it changes `design/round-engine.html` (Task 6); the `round-page` check needs both in the same PR.

### Which tasks run in parallel

| Wave | Task | Files it owns |
|---|---|---|
| 1 | **Task 1** [P] the engine stops asking; the heads-up line | `packages/core/src/round-plan.ts`, `rounds.ts` and their tests; `modules/concierge/rounds/engine.ts`, `steps.ts`, `emails.ts`, `store.ts`; `notify/templates.ts`, `samples.ts`; comments in `notify/actions.ts`, `people/people.ts`; `__tests__/round-engine-tick.test.ts`, `round-engine-ideas.test.ts`, `round-engine-held-address.test.ts`, `templates.test.ts`, `samples.test.ts`; `e2e/emails.spec.ts` |
| 1 | **Task 2** [P] nothing asks for an address before ideas | `rounds/outcome.ts`, `progress.ts`, `approval.ts`, `in-progress.ts`; `app/rounds/[id]/round-screen.tsx`; `__tests__/round-progress.test.ts`, `approval-db.test.ts`, `gifts-in-progress-db.test.ts`; `app/rounds/__tests__/round-screen.test.tsx` |
| 1 | **Task 3** [P] typed addresses on the server | `purchase/approve.ts`; `lib/account-address.ts`; `app/rounds/actions.ts`; `__tests__/purchase.test.ts`; `app/rounds/__tests__/buy-actions.test.ts`; `lib/__tests__/account-address.test.ts` |
| 1 | **Task 4** [P] the buy screen asks in place | `app/rounds/ship-to.tsx`, `app/rounds/load.ts`, `app/rounds/[id]/buy/page.tsx`, `app/rounds/[id]/buy/confirm-screen.tsx`; `app/rounds/__tests__/confirm-screen.test.tsx`, `confirm-screen-card.test.tsx` |
| 2 | **Task 5** browser journeys (after 1 to 4) | `e2e/round-engine.spec.ts`, new `e2e/address-at-pick.spec.ts`, `e2e/rounds.ts`, `e2e/gallery.shots.ts` |
| 1, then 3 | **Task 6** docs [P]; the gallery after Task 5 | `planning/PRD.md`, `planning/decisions.md`, `planning/ideas.md`, `design/technical-design.md`, `design/round-engine.html`, `design/decisions.md`, `design/ui.md` |

The old Tasks 1 and 2 are one task now: deleting the address emails and template breaks the old engine tests and the `request_address` step in isolation, so they can't be built apart.

### Shapes the parallel tasks share

Checked pair by pair. Only Tasks 3 and 4 share anything; Task 2's `RoundPageView.waiting` change is read only by `round-screen.tsx`, which Task 2 owns (`buy/page.tsx` and the fix page don't read `waiting`), and Task 1's `RoundView` and `RoundContext` changes stay inside Task 1's files.

**Tasks 3 and 4: the form `buyAction` reads.** Both code to this, and neither changes it:

| `shipTo` | Other fields | Means |
|---|---|---|
| `recipient` | none | The person's saved or shared address, as today |
| `recipient` | `firstName`, `lastName`, `line1`, `line2`, `city`, `state`, `zip` (`line1` present marks it typed) | An address typed for the person: shipped there, saved on the person |
| `buyer` | none | The buyer's Settings address, as today |
| `buyer` | the same seven fields | An address typed as "My address": shipped there, saved to Settings if Settings has none |
| `other` | the seven fields, and `saveToPerson=1` or nothing | "Another address", as today |

**The module type (Task 3, `purchase/approve.ts`), exported unchanged from `modules/concierge/index.ts`:**

```ts
export type ShipTo =
  | { kind: "recipient"; address?: AddressDraft }
  | { kind: "buyer"; address?: AddressDraft }
  | { kind: "other"; address: AddressDraft; saveToPerson: boolean };
```

**The screen's type (Task 4, `app/rounds/ship-to.tsx`):** `ShipChoice` has the same shape with `AddressValues`, and `putShipTo` writes the table above. The fix page keeps using `ShipChoice` and `putShipTo` without a typed address, so what it sends doesn't change.

**`shipToChoices` (Task 4, `app/rounds/load.ts`)** returns `{ recipient: RecipientAddress; buyerAddress: Place | null; buyerAddressUnread: boolean }`; `buyerAddressUnread` is true when `getMyAddress` returned `unavailable`. The fix page ignores the new field.

### Task 1: The engine stops asking for an address; the heads-up says we'll ask at the pick (AC-1 to AC-5b, AC-9, AC-10) [P]

**Files:**
- Modify: `packages/core/src/round-plan.ts`: delete `{ do: "request_address" }` from `NextAction`, `ADDRESS_KEYS`, and `hasAddress` from `RoundView`; `case "scheduled"` and `case "needs_address"` both return `{ do: "generate" }`; `dueFromSchedule` loses its `keys` argument and always uses `APPROVAL_KEYS`. Update the comments that mention asking for an address (the `noIdeasAction` call site, the `NextAction` lines, `toldBefore`'s doc: "an address request, sent by rounds before this changed").
- Modify: `packages/core/src/rounds.ts`: `NEXT.scheduled` becomes `["generating", "skipped"]`; `needs_address: ["generating", "skipped"]` stays for old rows.
- Modify: `apps/web/modules/concierge/rounds/engine.ts`: delete `case "request_address"` in `runStep`.
- Modify: `rounds/steps.ts`: `view()` stops passing `hasAddress`.
- Modify: `rounds/emails.ts`: delete the `address_request`, `address_reminder_*` and `address_final_notice` cases; exclude those four keys from `PlainStep` (they stay in `StepKey` for old rows, and `default` throws if one arrives). `addressLink` stays for `hold_address`. The heads-up's `data` gets `...(ctx.hasAddress ? {} : { askAddress: true })`.
- Modify: `rounds/store.ts` `roundContext` (lines ~699-746): the shared address is read for a `generating` round (the heads-up) and for a `needs_attention` round held for `address`, no longer for `scheduled` or `needs_address`. For the address hold a failed read still fails the step, as today. For `generating`, a failed read logs `round_shared_address_failed` (`round_id`, `person_id`) and sets `hasAddress: true`, so the line is left out and the heads-up still goes. The `hasAddress` doc comment (line 149) says so.
- Modify: `notify/templates.ts`: delete `"needs_address"` from `NotificationKind`, `TemplateData`, `TemplateLinks`, `TEMPLATES` and `SAMPLE_DATA`. `heads_up`'s `mode: "reminder"` data gets `askAddress?: boolean`; when set, the paragraph "We'll ask where to send it when you pick." follows "These gifts can still arrive in time.".
- Modify: `notify/samples.ts`: add `heads_up-ask_address` (`{ ...base, askAddress: true }`).
- Modify (comments only): `notify/actions.ts` line 153 ("The 'Add an address' button in address emails: the address hold's, and requests sent before ideas stopped waiting"); `people/people.ts` lines 49-53 (drop the `needs_address` sentence).
- Test: `packages/core/src/round-plan.test.ts`, `rounds.test.ts`; `apps/web/modules/concierge/__tests__/round-engine-tick.test.ts`, `round-engine-ideas.test.ts`, `round-engine-held-address.test.ts`, `templates.test.ts`, `samples.test.ts`; `apps/web/e2e/emails.spec.ts`

**Interfaces (inside this task only):** `NextAction` without `request_address`; `RoundView` without `hasAddress` (`hasSharedAddress` stays, for address holds); `RoundContext.hasAddress` = "the person has a usable address of their own or a list owner's shared one; true when it wasn't read or the read failed", read for `generating` and address-held rounds.

- [ ] **Step 1: Write the failing core and engine tests.**
  - `round-plan.test.ts`: replace `describe("nextAction: address path")` with `describe("nextAction: a round left in needs_address")`: `"generates, like a scheduled round (AC-3)"` (a `needs_address` view with `sent: sent("address_request")` and `headsUpOn` set returns `{ do: "generate" }` on every day before the deadline); `"skips at the deadline (AC-3b)"`; `"with no facts it sends no_ideas, not an address reminder (AC-4)"`. In `"nextAction: other statuses"`, rewrite `"asks for an address when scheduled without one"` as `"generates when scheduled, with or without an address (AC-1)"` and delete `"generates when scheduled with an address"`. Rename `"no facts asks for facts before the address"` to `"no facts sends no_ideas (AC-4)"` and drop its `needs_address` half. Delete `hasAddress` from every fixture. Keep `toldBefore`'s `address_request` case.
  - `rounds.test.ts`: the allowed-moves table loses `["scheduled", "needs_address"]`; the move count drops by one.
  - `round-engine-tick.test.ts`: rewrite `"asks for a missing address on the reminder schedule, then skips (AC-8)"` as `"a person with no address gets ideas and the heads-up on the start date, then reminders, then the skip email (AC-2, AC-9)"`: `harness({ hasAddress: false })`, `runDays("2027-02-01", "2027-03-20")`, `sent()` equals `["heads_up@2027-02-11", "reminder@2027-02-16", "reminder@2027-03-04", "final_notice@2027-03-09", "skipped@2027-03-11"]`, `history` equals `["scheduled", "generating", "awaiting_approval", "skipped"]`, no send key starts with `address_`. Replace `describe("an address arriving")` with `describe("a round left in needs_address")`, seeding the fake store's round as an old row (status `needs_address`, `headsUpOn` = the request day, `address_request` in its sends): `"takes its turn in the idea pass and gets the heads-up, with reminders counted from it and no address reminder (AC-3)"`; `"waits for its turn without an email while the idea pass is full (AC-3)"` (`idea_rounds_per_tick` 0 for three ticks: nothing sent, still `needs_address`); `"skipped at its deadline before a turn, it still gets the skipped email (AC-3b)"` (`skipped` sent, `round_skipped_silently` not logged).
- [ ] **Step 2: Write the failing email tests.**
  - `templates.test.ts`: delete `describe("needs_address reminder")`; add `"heads_up: with no address it says we'll ask at the pick, in the HTML and the text (AC-5)"` and `"heads_up: with an address there's no such line (AC-5b)"`.
  - `samples.test.ts` and `e2e/emails.spec.ts`: the list loses `needs_address` and gains `heads_up-ask_address`; the spec title's count stays 56.
  - `round-engine-ideas.test.ts` (fake store): `"the heads-up for a person with no address carries the line; with one it doesn't (AC-5)"`.
  - `round-engine-held-address.test.ts`: the `hasAddress` helper in `describe("whether a round has an address (ALL-63)")` sets status `generating` instead of `needs_address`, so the AC-16, AC-17, AC-18 and own-entry tests now prove the heads-up's reading. Add `"a failed read of the shared address leaves the line out and never stops the heads-up (AC-5b)"` (a `generating` round, no own address, the `rpc`-breaking proxy → `roundContext` resolves `{ hasAddress: true }`) and `"an address hold still fails the step when the shared address can't be read (AC-10)"` (`needs_attention`/`address`, same proxy → rejects). Keep `"a failed read of the shared address can't hold up a round that doesn't need it"`.
- [ ] **Step 3: Run** `pnpm --filter @gifts-af/core test`, `pnpm --filter web test round-engine templates samples` and `pnpm --filter web test:db round-engine-held-address`; the new ones fail.
- [ ] **Step 4: Make them pass** with the changes under Files, core first.
- [ ] **Step 5: Run** `pnpm test`, `pnpm test:db`, `pnpm typecheck`, `pnpm lint`; all pass.
- [ ] **Step 6: Commit** `feat: rounds make ideas without waiting for an address; the heads-up says we'll ask at the pick (ALL-213)`.

### Task 2: Nothing before ideas asks for an address (AC-8) [P]

**Files:**
- Modify: `apps/web/modules/concierge/rounds/outcome.ts` `waitingOn`: drops the `hasAddress` input and the `"address"` answer. `NO_IDEAS_YET` keeps `needs_address`.
- Modify: `rounds/progress.ts`: `WAITING.address` goes.
- Modify: `rounds/approval.ts`: the `hasAddress(userDb, personId)` helper (line ~605) goes; `readWaiting` stops reading an address and returns null from its `catch`; `RoundPageView.waiting` (line ~517) loses `"address"`. `ownAddress` and `sharesAddress` stay for `readHold`.
- Modify: `rounds/in-progress.ts`: `addressIds` holds only address-held rounds' people; `waitingFor()` passes no `hasAddress` and returns `"unknown"` only when `paid === null`.
- Modify: `app/rounds/[id]/round-screen.tsx`: delete the `view.waiting === "address"` block (lines ~814-821) and any import only it used.
- Test: `__tests__/round-progress.test.ts`, `approval-db.test.ts`, `gifts-in-progress-db.test.ts`; `app/rounds/__tests__/round-screen.test.tsx`

**Interfaces:** `waitingOn(o: { status: string; paid: boolean; toldAt: string | null; ideasFoundAt: string[]; shipBy: CalendarDate }): "looking" | "told" | "too_late" | null`.

- [ ] **Step 1: Write the failing tests.**
  - `round-progress.test.ts`: the `waitingOn` table loses `hasAddress` and its `"address"` rows; add `"a scheduled or needs_address round with no address reads as looking (AC-8)"`; the progress-line table loses its `"address"` waiting row (the hold rows stay).
  - `approval-db.test.ts`: rewrite `"after the no-ideas email, a missing address is still what it waits on"`, `"an incomplete address still asks"` and `"a list owner's shared address counts"` (lines ~600-690) as `"a round before its ideas reads as looking, or told, whatever the address (AC-8)"`, covering a `needs_address` row with no address.
  - `gifts-in-progress-db.test.ts`: line ~151's `waiting: "address"` becomes `"looking"`; rewrite `"without an address asks for one; a linked list's shared address counts"` as `"before its ideas a round reads as Looking for ideas, with or without an address (AC-8)"`; `"reads people's addresses only for rounds that use them"` now expects no address read for waiting rounds.
  - `round-screen.test.tsx`: rewrite `"with no address it asks, opens the form and comes back here"` as `"a needs_address round with no address says it's looking for ideas and shows no Add address (AC-8)"`. The address-hold tests stay unchanged (AC-10).
- [ ] **Step 2: Run** `pnpm --filter web test round-progress round-screen` and `pnpm --filter web test:db approval-db gifts-in-progress-db`; they fail.
- [ ] **Step 3: Make them pass.**
- [ ] **Step 4: Run** `pnpm test`, `pnpm test:db`, `pnpm typecheck`, `pnpm lint`.
- [ ] **Step 5: Commit** `feat: rounds before ideas no longer ask for an address (ALL-213)`.

### Task 3: Typed addresses on the server: shipped, recorded and saved right (AC-6c, AC-6d, AC-7, AC-10) [P]

**Chosen approach:** a typed address travels as an address on the `recipient` or `buyer` choice (the shared shapes above), not as "Another address". For the person it becomes a `recipient` order with `address_source` `own` and the typed snapshot, and the person is saved by `saveDestination`, which `approveAndBuy` already runs after `approve_round` succeeds and before `placeRound` (`approve.ts` lines ~328-332, under the lease). Placing re-reads a `recipient` order's address from the person (`place.ts` ~358), so it ships to the saved address; if the save failed it finds none and holds the order for `address` (`place.ts` ~363-365), which emails the buyer truthfully. A Zinc rejection then takes the normal person path: `fail_order_row` copies the held order with its `ship_to` (`20261204200000_order_fee_parts.sql` ~93-105), `heldAddress` reads `recipient` as "Change address", and saving the person's address places it (`placeAddressHeld`). A typed "My address" becomes a `buyer` order placed from its snapshot (`place.ts` ~361), so later screens can say it went to the buyer.

**Files:**
- Modify: `apps/web/modules/concierge/purchase/approve.ts`:
  - `ShipTo` as in "Shapes the parallel tasks share". `Destination` gets `saveToBuyer?: Address`.
  - A local `typedSnapshot(a: Address): AddressSnapshot` (the snapshot `other` builds today, now used three times).
  - `destinationFor`: `recipient` with an address: `checkAddress`, then `recipientAddress(deps, personId)`; when that is null or its `source` is `shared`, return null (refused `no_address`: a list owner's address decides for the person, T61, T88, and placing would ship there, not to what was typed); else `{ ship_to: "recipient", address_source: "own", address_owner_id: null, address: typedSnapshot(a), saveToPerson: a }`. `buyer` with an address: `{ ship_to: "buyer", address_source: "own", address_owner_id: null, address: typedSnapshot(a), saveToBuyer: a }`. `other` with `saveToPerson`: the save is dropped (the order still goes) when `recipientAddress` says `shared`. `recipient` and `buyer` without an address: as today.
  - `saveDestination`: after the person's save, `saveToBuyer` goes through `addMyAddressIfNone`; `"kept"` logs `order.buyer_address_kept`, `"failed"` or a throw logs `order.address_save_failed` with `to: "buyer"`; the person's failure gets `to: "person"`. Neither undoes the order. Its call site stays where it is in `approveAndBuy`, `replace.ts` (~462) and `list-buy.ts` (~390): after the order is written, before placing.
- Modify: `apps/web/lib/account-address.ts`: add `addMyAddressIfNone(db: AccountAddressDb, userId: string, a: Address, now: Date): Promise<"saved" | "kept" | "failed">`: one `upsert(row, { onConflict: "user_id", ignoreDuplicates: true }).select("user_id")`; an empty result is `"kept"`. No read first; `share_for_gifts` left at its default. Logs as `saveMyAddress` does.
- Modify: `apps/web/app/rounds/actions.ts`: `ShipToForm`'s `recipient` and `buyer` objects take the seven fields as nullable; `shipToOf` returns a typed address when `line1` is present (missing fields as empty strings; the module checks them). `replaceAction` (~263) refuses a `recipient` or `buyer` choice carrying an address as `bad_form`, before the session: the fix page never sends one.
- Test: `apps/web/modules/concierge/__tests__/purchase.test.ts` (local db), `apps/web/app/rounds/__tests__/buy-actions.test.ts`, `apps/web/lib/__tests__/account-address.test.ts`

- [ ] **Step 1: Write the failing tests.**
  - `account-address.test.ts`: `"adding my address when none is saved fails safe: failed, with no address in the log"` (its `failingDb`, extended with the `select` after `upsert`). Saved and kept are proved on the real database below.
  - `purchase.test.ts`, next to `"another address is saved to the person when asked"`:
    - `"a person with no address, shipped to them, is refused no_address and nothing is ordered (AC-7)"`.
    - `"an address typed for the person is ordered to them, recorded as theirs, and saved on them before placing (AC-6c)"`: the order's `ship_to` is `recipient`, `address_source` `own`; Zinc posts the typed city; the person row has it.
    - `"if saving the typed address on the person fails, the gift is held for an address and ships nowhere (AC-6c)"`: a `deps.db` proxy whose `people` update returns an error; the result is held with reason `address`; no Zinc post.
    - `"a typed person address Zinc rejects is held as the person's, and saving a new one places it (AC-10)"`: `settle_order(..., 'failed', 'invalid_shipping_address', null)`; the held copy's `ship_to` is `recipient`; update the person's address and call `placeAddressHeld`; Zinc posts the new city.
    - `"a refusal from approve_round saves no typed address, to the person or to Settings (AC-6c, AC-6d)"`: a list-gift pick claimed by someone else (as `"claims a list pick at approval, and refuses one someone else already claimed (AC-28)"` sets up), once with a typed person address and once with a typed My address; both `claimed`; the person row and `account_addresses` unchanged.
    - `"a typed person address is refused while a list owner shares one, and Another address isn't saved on them then (T61)"`: a linked owner sharing; typed `recipient` → `no_address`, no order; `other` with `saveToPerson` → ordered, person row unchanged.
    - `"My address typed with none in Settings: ordered to the buyer and saved to Settings (AC-6d)"`: `ship_to` `buyer`; Zinc posts that city; `account_addresses` has it, `share_for_gifts` false.
    - `"My address typed while Settings already has one: ordered there, Settings untouched, one ids-only event"`: `order.buyer_address_kept` logged with no street, city or name.
  - `buy-actions.test.ts`: `"buyAction passes a typed address for the person and for me"`; `"replaceAction refuses a forged typed address for the person or me, before the session"`.
- [ ] **Step 2: Run** `pnpm --filter web test:db purchase` and `pnpm --filter web test buy-actions`; they fail.
- [ ] **Step 3: Make them pass.**
- [ ] **Step 4: Run** `pnpm test:db` (the `list-buy-db` and `replace` suites included, unchanged), `pnpm test`, `pnpm typecheck`, `pnpm lint`.
- [ ] **Step 5: Commit** `feat: an address typed at the buy is shipped to and saved on the right person (ALL-213)`.

### Task 4: The buy screen asks for the address in place (AC-6, AC-6b, AC-6c, AC-6d, AC-6e) [P]

Follow the mock-up `design/mockups/all-213-address-at-pick.html` (steps 1 to 3 and "sending it to yourself").

**Files:**
- Modify: `apps/web/app/rounds/ship-to.tsx`:
  - `ShipChoice` and `putShipTo` as in "Shapes the parallel tasks share".
  - `shipsToLabel`: `recipient` with an address → "<Name> · <City>, <ST>"; `buyer` with one → "You · <City>, <ST>"; `recipient` without one while `recipient.kind === "none"` → "Add <Name>'s address".
  - New `needsAddress(choice: ShipChoice, recipient: RecipientAddress, buyer: Place | null): boolean`: true for `recipient` without an address while `recipient.kind === "none"`, and for `buyer` without an address while `buyer === null`.
  - `OtherAddressForm` gets `saveLine?: string | null`: given a string, it shows that line in place of the checkbox (the mock-up's `save-line`); `null` shows neither.
- Modify: `app/rounds/load.ts` `shipToChoices`: adds `buyerAddressUnread`. `app/rounds/[id]/buy/page.tsx` passes it to `ConfirmScreen` as `buyerAddressUnread`.
- Modify: `app/rounds/[id]/buy/confirm-screen.tsx`:
  - The Ships to row: when `needsAddress` is true it reads "Add <Name>'s address" with the mock-up's to-do look (accent fill, underlined primary text, chevron), so it reads as tappable.
  - `buy()`: when `needsAddress` is true, open the dialog and return; nothing is sent.
  - `ShipToDialog`: "<Name>'s address" and "My address" are no longer disabled. With `recipient.kind === "none"` and the recipient chosen, the form shows under that option with `saveLine` "We'll save this as <Name>'s address when you buy" and the note "<Name> doesn't have an address yet. Add it once and we'll remember it."; "Ship here" sets `{ kind: "recipient", address }`. "My address" with `buyerAddress === null` does the same with "We'll save this as your address in Settings when you buy" and sets `{ kind: "buyer", address }`; when `buyerAddressUnread` is true, `saveLine` is `null` and the note is left out, since Settings may already hold one (the server keeps it and logs `order.buyer_address_kept`). The links that left the page go. "Save as <Name>'s address" under "Another address" starts unticked (`useState(false)`).
  - A `no_address` refusal opens the dialog on the choice's form and keeps the note, in place of `AddressFix`, which goes.
- Test: `app/rounds/__tests__/confirm-screen.test.tsx`, `confirm-screen-card.test.tsx`

- [ ] **Step 1: Write the failing tests** (`confirm-screen.test.tsx`; repeat the first two in `confirm-screen-card.test.tsx` for a card buyer):
  - `"with no address the Ships to row reads Add Sam's address, and nothing is sent (AC-6)"`.
  - `"tapping Buy now with no address opens Where should it go? on Sam's address with its form, calls no action and keeps the gift note (AC-6b)"`; the same for tapping the row.
  - `"Ship here with Sam's address typed fills the row, and Buy now sends it as Sam's (AC-6c)"`: the row reads "Sam · Austin, TX"; the form sent has `shipTo=recipient`, `line1` and `city=Austin`, and no `saveToPerson`.
  - `"My address with one saved is used as today; with none, the same form shows and Buy now sends it as mine (AC-6d)"`: `shipTo=buyer` with the fields.
  - `"when Settings couldn't be read, My address's form makes no promise to save"`: `buyerAddressUnread` → no "We'll save this as your address in Settings when you buy".
  - `"Another address starts unticked for a person with no address (AC-6e)"`.
  - Rewrite `"no address links to the person's address form and back here"` as `"a no_address refusal reopens the dialog on the address form and keeps the note"`.
- [ ] **Step 2: Run** `pnpm --filter web test confirm-screen`; they fail.
- [ ] **Step 3: Make them pass.**
- [ ] **Step 4: Run** `pnpm test`, `pnpm typecheck`, `pnpm lint` (the fix-screen tests included, unchanged).
- [ ] **Step 5: Commit** `feat: the buy screen asks for the address in place (ALL-213)`.

### Task 5: Browser journeys (AC-2, AC-3, AC-6 to AC-6d, AC-9)

After Tasks 1 to 4 are merged into the branch.

**Files:**
- Modify: `apps/web/e2e/rounds.ts`: `personFor` takes `{ noAddress?: true }` and leaves the address columns out.
- Modify: `apps/web/e2e/round-engine.spec.ts`: rewrite `"a round starts without an address, resumes when one is saved, and is skipped at the deadline"` as `"a round for someone with no address gets ideas and the heads-up on its first tick, and is skipped at the deadline (AC-2, AC-9)"`: the first tick leaves it `awaiting_approval` with one `heads_up` and no `needs_address` notification; the rename check (1b) stays with that status; the `add_address` link part goes (`people.spec.ts` still covers that link); the deadline part stays. Delete `"a waiting round goes on once its person's list shares an address"` and `"linking a list that already shares an address moves a waiting round on at the next tick"` (the wait they test is gone; the shared address's effect on the heads-up is Task 1's local-db test). Add `"a round left in needs_address gets ideas and the heads-up at the next tick, with no address email (AC-3)"`: seed a round in `needs_address` with `heads_up_on` set and an `address_request` row in `round_sends` (service role); one tick → `awaiting_approval`, one `heads_up`, no new `needs_address` notification.
- Create: `apps/web/e2e/address-at-pick.spec.ts` (fake Zinc, local Supabase, skipped with `E2E_BASE_URL`, like `round-buy.spec.ts`): `"a buyer types Sam's address on the buy screen, keeps the note, and the gift is bought for Sam and the address saved on Sam (AC-6, AC-6b, AC-6c)"` (the order's `ship_to` is `recipient`); `"a buyer with no address in Settings sends it to themselves, and it's saved to Settings (AC-6d)"` (`ship_to` `buyer`); `"the buy screen's Add row and its dialog fit, light and dark"` tagged `@layout` (`phone-layout.ts`; screenshots into `e2e/screenshots/ALL-213/` for the ticket).
- Modify: `apps/web/e2e/gallery.shots.ts`: one shot of the buy screen for a person with no address, for the screens and emails page.

- [ ] **Step 1: Write the journeys.**
- [ ] **Step 2: Run** the new and rewritten journeys on a `main` checkout; they fail.
- [ ] **Step 3: Run** `pnpm e2e -- round-engine address-at-pick emails` on the branch; they pass.
- [ ] **Step 4: Commit** `test: journeys for ideas before the address and the address at the pick (ALL-213)`.

### Task 6: Docs and pages [P for the docs; the gallery after Task 5]

**Files:**
- `planning/PRD.md` P-5: "If an address is missing, ask for it when the first gift is picked (D22)."
- `planning/decisions.md` decision 45 ("Ask late, ask once"): "the address when their first gift round needs it" becomes "the address when their first gift is picked (T115)".
- `design/technical-design.md`:
  - §5's table: `scheduled`'s exit loses "or `needs_address` if there's no address"; the `needs_address` row reads "Only rounds from before ideas stopped waiting (T115); none enters it now. At the next tick it gets ideas like a scheduled round, or skips at the deadline."
  - §5.1 ruling 13 bullet: "`address_request` (sent only by rounds from before T115)".
  - §5.1 "User actions and webhooks don't wait": drop "adding an address (the next tick picks up `needs_address` rounds…)".
  - §6.1 item 4 ("Missing address (P-5)"): rewrite to T115. Ideas don't wait; the heads-up says "We'll ask where to send it when you pick."; the buy screen's dialog asks; a typed address is recorded as the person's (or the buyer's) and saved once the purchase is accepted, before the gift is ordered; no order without a shippable address.
  - §6.1 item 5's last sentence: a Zinc-rejected address holds the order in `needs_attention` (reason `address`), not `needs_address`.
- `design/round-engine.html`: delete the "no address" edge into `needs_address` (the `M270 88 V112 H182` path and its label); keep the box, captioned "old rows only", with its edge to `generating` relabelled "next tick (old rows)". The doc stays the source of truth.
- `design/decisions.md`: T115, "not built yet" becomes built for ALL-213 when the PR merges (it already says a Zinc-rejected address is held in `needs_attention`). T51: its "sends the round back to `needs_address` with the address email" becomes "holds the order in `needs_attention` (reason `address`) with the address email", and "puts its round in `needs_address`" becomes "is asked for at the pick (T115)".
- `design/ui.md`: if it describes the buy screen's Ships to row or "Where should it go?", add the in-place address form and the unticked "Save as".
- `planning/ideas.md` > Parked during the scope freeze, two lines: "Drop `needs_address` from the status enum, notification kinds and send-key checks once no row uses it, with the health email's 'waiting on an address' count (ALL-213)." and "The list-buy sheet (`app/_buy/`) still refuses a person with no address and links away to add one; ask for it in place, as the round's buy screen does (ALL-213; owner to decide)."
- `design/operations.md`: no change (it names neither `needs_address` nor the address emails).

- [ ] **Step 1: Edit the docs above.** Run `pnpm round-page:check` on the branch; it passes.
- [ ] **Step 2: After Task 5:** with local Supabase running, `pnpm gallery`; republish `apps/web/gallery/index.html` to the screens and emails page (https://claude.ai/artifact/9mrDvFAgoqxvxmzirJFCz6, `root` `apps/web/gallery`, every PNG; `null` for the removed `needs_address` email picture if it had one).
- [ ] **Step 3: Commit** `docs: ideas before the address, asked for at the pick (ALL-213)`.
- [ ] **Step 4: After the merge:** publish `design/round-engine.html` from main to https://claude.ai/artifact/Edr5DRi5s53iRPfAsuSnd8 (the hook asks for it).

### The PR's E9 answers

- **How we'll see it working on production:** production had 4 rounds in `needs_address` on 2026-12-04. Force the tick with `vercel crons run` after the deploy (the daily one is 7 a.m. ET). Each tick moves at most one of them on (`idea_rounds_per_tick` 1): `round_step` events with `status: "needs_address"`, `next_status: "generating"`, then a `heads_up` notification for that round, and no new `needs_address` notification. `select count(*) from concierge.gift_rounds where status = 'needs_address'` falls to 0 within 4 ticks. Then `pnpm live-check` as the QA account: a person with no address gets a heads-up with "We'll ask where to send it when you pick.", and their buy screen shows "Add <Name>'s address" and opens the dialog (stop before Buy now; no real order).
- **How we turn it off:** Vercel's instant rollback restores the gate for rounds that start afterwards; rounds already moved on keep their ideas, and the old buy screen still refuses with `no_address`. Orders already placed with a typed address are ordinary `recipient` or `buyer` orders the old code handles. `idea_engine_enabled` = 0 stops all idea runs if the extra runs cost too much. No off switch of its own (owner, 2026-12-04).

## Before coding: consistency check

- [ ] Every acceptance criterion maps to a task and a test:

| AC | Task | Tests |
|---|---|---|
| AC-1 | 1 | `round-plan.test.ts` "generates when scheduled, with or without an address" |
| AC-2 | 1, 5 | `round-engine-tick` "a person with no address gets ideas and the heads-up…"; `round-engine.spec` first journey |
| AC-3 | 1, 5 | `round-plan` and `round-engine-tick` "a round left in needs_address"; `round-engine.spec` old-row journey |
| AC-3b | 1 | `round-plan` "skips at the deadline"; `round-engine-tick` "skipped at its deadline before a turn…" |
| AC-4 | 1 | `round-plan` "no facts sends no_ideas", "with no facts it sends no_ideas, not an address reminder" |
| AC-5 | 1 | `templates.test` (HTML and text), `round-engine-ideas` |
| AC-5b | 1 | `templates.test`; `round-engine-held-address` failed-read and shared-address tests |
| AC-6, AC-6b | 4, 5 | `confirm-screen` tests; `address-at-pick.spec` |
| AC-6c | 3, 4, 5 | `purchase.test` typed person address, save failure, approve_round refusal, shared owner; `confirm-screen`; `address-at-pick.spec` |
| AC-6d | 3, 4, 5 | `purchase.test` My address saved and kept, refusal; `confirm-screen` incl. unread Settings; `address-at-pick.spec` |
| AC-6e | 4 | `confirm-screen` "Another address starts unticked" |
| AC-7 | 3 | `purchase.test` "a person with no address, shipped to them, is refused no_address…" |
| AC-8 | 2 | `round-progress`, `approval-db`, `gifts-in-progress-db`, `round-screen` |
| AC-9 | 1, 5 | `round-engine-tick` (AC-2, AC-9) test; `round-engine.spec` deadline part |
| AC-10 | 1, 2, 3 | `round-engine-held-address` address hold still fails safe; hold rows unchanged in Task 2's tests; `purchase.test` "a typed person address Zinc rejects is held as the person's…" |

- [ ] Every task traces back to a story or criterion (nothing extra). `addMyAddressIfNone` and `buyerAddressUnread` are AC-6d's; the shared-owner refusal and the fix-page refusal guard AC-6c's "saved on the person"; `round_shared_address_failed` is AC-5b's.
- [ ] No open questions are left.
- [ ] Adversarial review of the spec done, and of the plan (blockers B1 and B2, should-fixes SF1 to SF5, nits N1 to N3 fixed above); a re-review of this version runs with the PR's review.

## Done: evidence on the ticket (T44)

- [ ] Test evidence posted on the Linear ticket: the tests added or rewritten (and that they failed first), suite counts, lint, typecheck and CI for the PR.
- [ ] Screenshots: the buy screen's "Add <Name>'s address" row, the dialog with the person's form and with My address's form, and the filled row (phone light and dark, desktop); a heads-up with the new line; the mock-up.
- [ ] Live check after the deploy (E9 above), or listed as **Still open**.
- [ ] Every acceptance-criteria box in the ticket description ticked, each with a pointer to its evidence.

## Review focus

- **No order goes out without an address.** Approval with nothing usable is refused before `approve_round` (`"a person with no address, shipped to them, is refused no_address and nothing is ordered (AC-7)"`, Task 3). A typed person address whose save fails is held for an address, never shipped elsewhere (`"if saving the typed address on the person fails…"`, Task 3). The screen never sends a buy it knows has no address (`"tapping Buy now with no address opens Where should it go?… calls no action…"`, Task 4). List buy and replace keep their own refusals (their suites run unchanged in Task 3).
- **A typed address stranded after Zinc rejects it.** It's a `recipient` order, so the held copy reads "Change address" and saving one places it (`"a typed person address Zinc rejects is held as the person's, and saving a new one places it (AC-10)"`, Task 3).
- **The wrong address on the wrong person, or over the buyer's own.** A list owner's shared address always wins: a typed one is refused and "Another address" isn't saved on the person then (`"…while a list owner shares one…(T61)"`, Task 3). A refusal from `approve_round` itself saves nothing (`"a refusal from approve_round saves no typed address…"`, Task 3). Settings is never overwritten (`"My address typed while Settings already has one…"`, Task 3). The fix page can't be made to save either (`"replaceAction refuses a forged typed address…"`, Task 3). "Another address" starts unticked (Task 4).
- **Old `needs_address` rows.** They generate, wait silently for their turn, get the heads-up with reminders counted from it, and skip with the email if the deadline comes first (Task 1's core and tick tests; Task 5's old-row journey against the real database). They still read as looking for ideas (Task 2).
- **Silent skips, and a heads-up that waits on the address.** A skip after a heads-up or an old address request sends the skipped email and never logs `round_skipped_silently` (Task 1's AC-2/AC-9 and AC-3b tests). A failed shared-address read hides the line and the heads-up still goes, while an address hold still fails safe (Task 1's `round-engine-held-address` tests).
