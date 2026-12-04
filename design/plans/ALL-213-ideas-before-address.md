# ALL-213 Show gift ideas before asking for the address: Spec and Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a round that reaches its start date makes ideas and sends the heads-up whether or not the person has an address; the address is asked for when the buyer picks a gift.

**Links:** [ALL-213](https://linear.app/allens-forever/issue/ALL-213); decision T115 (revises `design/technical-design.md` §5.1 item 4 and PRD P-5); T42 (ask late), T68 (the daily tick), ALL-27 AC-13 and AC-21, ALL-29 AC-10 (where a gift ships). Mock-up: `design/mockups/all-213-address-at-pick.html`.

## Spec: what it does

### How it works today

- A `scheduled` round whose start date arrives, for a person with no address, moves to `needs_address`. The buyer gets an "add an address" email, then address reminders. No ideas are made until an address is saved, and then only at the next daily tick.
- The reason given was "delivery estimates and tax need it" (§5.1 item 4, a **[Claude's call]**). Tax has been a flat estimate since T54, and the idea run and its Zinc lookups never read the address (ALL-27 AC-21). So the wait buys nothing.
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
| AC-6 | A round in `awaiting_approval` for a person with no address | The buyer opens the buy screen and taps Buy now | **Pending the owner's pick (Open questions).** Proposed: the screen asks for the address there, before anything is sent to the server, keeps the gift note, saves the address on the person, and then buys |
| AC-7 | The same round | Approval is called with no usable address | It's refused with `no_address` and nothing is ordered, as today |
| AC-8 | A round before its ideas (`scheduled`, or an old `needs_address` row) for a person with no address | The buyer opens the round, or Gifts in progress | It reads as looking for ideas. It doesn't ask for an address. `waitingOn` loses its "address" answer, and the address reads that only fed it go too (`approval.ts`, `in-progress.ts`, `round-screen.tsx`) |
| AC-9 | A round with ideas, no address and no pick | The deadline passes | It's skipped with the skipped email, like any round nobody picked from |
| AC-10 | An order held because Zinc rejected its address (`needs_attention`, reason `address`) | Anything in this ticket | Unchanged: the same emails, the same fix screens, and saving an address still places it |

### Out of scope

- **A better tax estimate from the address:** ALL-214.
- **Dropping the `needs_address` value from the database:** it stays for old rows and old notification records (E7). Removing it, and the health email's "waiting on an address" count that will now read zero, is one line in `planning/ideas.md` > Parked during the scope freeze, not a ticket.
- **The address hold** (AC-10): used as it is.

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

1. **The buy screen with no address (AC-6).** Ask on the screen before buying (mock-up: `design/mockups/all-213-address-at-pick.html`), or keep today's refuse-then-link. **[Claude's call]** ask on the screen.

## What was decided, and why

| Question | Answer | Why |
|---|---|---|
| Do ideas wait for an address? | No (owner, 2026-12-04, T115) | Nothing in an idea run uses it; the wait only delayed the first useful email |
| Where is the address asked for? | On the buy screen, when the buyer picks (owner, 2026-12-04). How the screen asks is open question 1 | It's the first moment it's needed (T42) |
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
- **Docs and decisions** that need updating: PRD P-5 ("ask before the first gift round" becomes "ask when the first gift is picked"; D22), `design/technical-design.md` §5 (status table), §5.1 (item 4, ruling 13's mention of the address request, and "User actions and webhooks don't wait"), `design/round-engine.html`, T115 in `design/decisions.md` (its line about a Zinc-rejected address is wrong), the ALL-213 ticket, and the screens and emails page (one email removed, one line added).

## Plan

Written after the spec's adversarial review.
