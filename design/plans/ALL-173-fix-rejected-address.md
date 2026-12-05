# ALL-173 Let a buyer fix a rejected address when the gift goes to them or elsewhere: Spec and Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** when the store rejects the address of a gift going to the buyer or to another address, the buyer fixes that address from the gift's page and the gift is ordered once, within the cap they approved, before ship-by, exactly as a gift going to the person is today.

**Links:** [ALL-173](https://linear.app/allens-forever/issue/ALL-173); ALL-167 (the gift's page and the email's cancel link); ALL-213 (ShipTo kinds and the address form, `design/plans/ALL-213-ideas-before-address.md`); ALL-214 and ALL-215 (tax by destination, `design/plans/ALL-214-tax-estimate-by-address.md`, `ALL-215-buy-sheet-address.md`); ALL-32 (placing, `fail_order_row`), ALL-81 (the `add_address` link), ALL-112 (shared addresses); D38 (where a gift ships), T18 (purchases can't be undone), T26 (one live order per idea), T42, T61, T88, T104, T115, T116; E6, E7. Mock-up: `design/mockups/all-173-fix-rejected-address.html`.

## Spec: what it does

### How it works today

- **A rejection.** Zinc answers `invalid_shipping_address`. `fail_order_row` (latest in `supabase/migrations/20261204200000_order_fee_parts.sql`) marks the order `failed`, `resolved = true`, and inserts a **held replacement** for the same idea with `hold_reason = 'address'`, the same `ship_to`, `address_source`, cap, fees and card, and **no address snapshot** ("begin_placing needs a fresh, valid one before it sends"). The round goes to `needs_attention` / `address` and the buyer gets the `hold_address` email ("add or fix the address and we'll send the gift straight away", button "Fix the address", plus "Cancel this gift").
- **Going to the person** (`ship_to = recipient`): the round page shows "Needs an address" with **Change address** (`holdState` → `change_address`), which opens the person's address page. Saving it calls `placeAddressHeld` (`purchase/place.ts`), which claims the round and runs `placeRound(..., { address: true })`. Placing reads the person's address afresh (D38) and `begin_placing` saves it as the order's snapshot under the round lock.
- **Going to the buyer or another address** (`ship_to = buyer | other`): `holdState` → `cancel_only`. The round page says "The store couldn't use the address it was going to. Our email about this gift has a link to cancel it." There is nothing to fix: `placeRound` step 3 looks for the order's saved snapshot, finds none, and holds it again. Worse, the email's **Fix the address** button (`add_address` link) opens the *person's* address page, which can't help: the order doesn't ship there. The hold sits until the buyer cancels or ship-by cancels it.
- **Not this ticket's case:** a list owner's shared address that the store rejects ends the order (`address_rejected`, no replacement, T61) and is fixed on the fix page through `replace_failed_order`. Unchanged.

### Who it's for and what they can do

1. **Fix it from the gift's page:** as a buyer whose gift to me (or to another address) the store couldn't ship, I see what went wrong and a **Fix the address** button, I correct the address I gave, and the gift is ordered straight away.
2. **Fix it from the email:** as that buyer, the email's **Fix the address** button takes me to the same fix, not to my person's page.
3. **Still in control of money:** I'm never charged more than the "never more than" I approved, it's bought once, and never once it's too late.

### Acceptance criteria

Money criteria run against the local database (local-db Vitest, E5); Zinc and email are faked.

**Fixing it**

| # | Given | When | Then |
|---|---|---|---|
| AC-1 | A card gift approved to the buyer's address (`ship_to = buyer`); Zinc rejected it, so the round is `needs_attention` / `address` with a held replacement | The buyer opens the round page | The gift's row shows "Needs an address", the line "The store couldn't ship to the address you chose. Fix it and we'll order it straight away. Nothing was charged.", and a **Fix the address** button to `/rounds/<id>/address` |
| AC-2 | AC-1 | They tap Fix the address | The fix page shows the gift(s), "Ships to You" (or "Ships to Another address": the name in the form can change, so it isn't repeated), the address form filled in with the address the store rejected, "Still never more than $X. You haven't been charged." ("$X on your card" for a card gift), **Order with this address**, and "Rather not send it? Our email about this gift has a link to cancel it." |
| AC-3 | AC-2, a corrected valid address | Order with this address | Zinc gets one order with the corrected address and the held order's own idempotency key; the order is `placing`, its snapshot is the corrected address and its `ship_city`/`ship_state` match; the page returns to the round page, which says "Ordering it now. We'll email you when the store confirms it." |
| AC-4 | AC-1 with `ship_to = other` | AC-2, AC-3 | The same, and nothing is saved on the person or in Settings |
| AC-5 | AC-2 | The address submitted is the one the store rejected (same names and lines, ignoring case and spacing) | Refused before any Zinc call: "That's the address the store couldn't use. Check the street, apartment and ZIP." The form keeps what was typed |
| AC-6 | AC-2 | An address that fails `checkAddress` (a forged form) | Refused with the field errors; nothing written, no Zinc call |
| AC-7 | The fixed address is also rejected by Zinc, at once on the POST | AC-3 | As any rejection today: failed + a new held replacement; the round page and fix page show the new rejected address and "The store couldn't ship to this address either." The buyer is told by the round engine as today (no silent state) |

**Money: once, within the cap, never too late**

| # | Given | When | Then |
|---|---|---|---|
| AC-8 | AC-3 | The order is placed | Its `max_price_cents` is the held order's saved cap or lower (placing's existing re-check, `recheckedCaps`), and a card order's `max_charge_cents` never rises. The idea's estimate and tax are not re-priced for the new state |
| AC-9 | Two submits at once (double tap, two tabs), or a submit while the tick holds the round | Both run | One Zinc order. The other gets "We're already ordering this gift." (`busy`, while the first holds the lease) or, once the first placed it, the page refreshes to say it's being ordered (`not_open`: the round can't be leased any more) |
| AC-10 | Today (UTC) is on or after the round's ship-by day, or the round is closed, or no longer `needs_attention` / `address` | Submit, or open the fix page | No Zinc call; the fix page sends the buyer back to the round page, which says what's so (closed text, or the round's current state) |
| AC-11 | The gift can no longer arrive in time (`ideaArrivesInTime`) | Submit | No Zinc call: it fails `too_late` as placing does today, and the buyer is told |
| AC-12 | `zinc_ordering_enabled` is 0, or a card round with `connect_enabled` 0, paid features are off, or setup isn't finished (phone, card or key) | Submit | Refused before placing (`on_hold` or `not_allowed`/`no_card`): no Zinc call, the gift stays held for its address, and the page shows what it waits on. With setup unfinished the round page shows "Waiting on payment setup" first (see What was decided, 6) |
| AC-13 | Another user's round, or a round with no held buyer/other order the store rejected | Submit or open the page | `not_found`; nothing written |

**Unchanged**

| # | Given | When | Then |
|---|---|---|---|
| AC-14 | AC-1 | The email's **Cancel this gift** | Cancelled as today (`cancel_held`), nothing bought |
| AC-15 | A gift going to the person, rejected | Round page, email, saving the person's address | Exactly as today: Change address → the person's address page → `placeAddressHeld` |
| AC-16 | AC-1 | The `hold_address` email's **Fix the address** link, confirmed | Opens `/rounds/<id>/address`. The confirm page reads "Fix the address" / "Confirm to open the gift's address." For a gift to the person it still opens the person's address page with today's words. Decided from history (the round ever had a buyer/other `invalid_shipping_address` failure), not what's held now, so an older email still opens the page that says how it ended |

**Events**

| # | Given | When | Then |
|---|---|---|---|
| AC-17 | Any fix | — | `order.address_fixed` (round, user, order ids, outcome) or `order.address_fix_refused` (ids, reason code). Never a name, street, city or ZIP (E6) |

### Out of scope

- **Saving the corrected address anywhere else** (Settings, the person): see What was decided, 3.
- **A round holding both a person-bound and a buyer-bound rejected gift** (only possible with a list buy or a "Buy again" to a new destination, T104, T81): rare (scope freeze rule 2). The round page then offers Fix the address, not Change address, for the person's gift; each fix re-sends the person's address only if one was saved meanwhile, and is otherwise held again with nothing charged.
- **A wallet buyer with auto top-up off who is short of funds when fixing** (PR review): placing holds the gift for funds, which replaces the address hold before the corrected address is saved, so after topping up they're asked for the address again. Rare (scope freeze rule 2); recorded in T117.
- **Held gifts going to different places, or rejected at different addresses:** one form can't fix them (it could send a gift to the wrong place, T18). The page says so and the email's cancel link stays the way out (rare, scope freeze rule 2).
- **Cancelling from the page:** the email's cancel link stays the way out, as ALL-167 left it.
- **Changing the email's words:** they already say "add or fix the address and we'll send the gift straight away"; only where its button goes changes.

### Open questions

None left. The owner approved the spec and the mock-up and answered 1–3 below on 2026-12-05.

## What was decided, and why

| Question | Answer | Why |
|---|---|---|
| 1. Cap (owner, 2026-12-05) | **Kept.** The held order keeps its `max_price_cents`, fees and `max_charge_cents`; placing may only lower them (`recheckedCaps`). The idea's tax estimate isn't re-priced for the new state. | The buyer agreed to that figure; raising it needs a fresh quote and fresh consent, which is the fix page's price-rise path. `order_price_margin_pct` already covers the gap between states for most gifts (state rates differ by at most about 10 points). If the store's real total at the new address is over the cap, Zinc refuses with `max_price_exceeded`: the gift fails `price_up` with nothing charged, and the existing fix page offers "Check today's price" (T81). So it can never go over the cap; at worst it asks the buyer once more. |
| 2. Settings (owner, 2026-12-05) | **Untouched.** When Settings holds the rejected address, the fix page says "Your saved address in Settings is the one the store couldn't use." with "Update it in Settings". | Settings may be shared with friends for their gifts (T61); changing it as a side effect of fixing one gift would change what others ship to. ALL-213 only ever fills an empty Settings, never overwrites. |
| 3. Off switch (owner, 2026-12-05) | **None new.** | The only money step is `placeRound`, behind `zinc_ordering_enabled`, `connect_enabled` and `begin_placing`. The page is a new route with no data change; rollback removes it (E7). |
| 4. No migration | **[Claude's call]** The corrected address goes to `begin_placing` as the order's `address`, which it already accepts for any held order and saves as the snapshot under the round lock, with every gate re-checked. | The SQL already does exactly this for the person path. Nothing new in the schema, so no migration PR. |
| 5. Which orders a fix applies to | **[Claude's call, revised after the plan review]** Every held order in the round whose `ship_to` isn't `recipient` and whose idea has an `invalid_shipping_address` failure, and only when they all share one `ship_to` and were last rejected at the same address; otherwise the fix is refused (`mixed`). `fixHeldAddress` passes those order ids, and `placeRound` uses the address for them only. | "Buy again" and list buys can give a round's gifts different destinations, so one form must never send a gift elsewhere (T18, D38). |
| 6. A gate would stop placing | **[Claude's call, revised after the plan review]** `fixHeldAddress` reads placing's gates (`readHoldGate`: ordering on, paid, set up) under the lease and refuses before placing, so the address hold is never overwritten and nothing is sent. The round page shows "Waiting on payment setup" ahead of Fix the address while setup is unfinished. | Placing with a gate shut would drop the typed address, and a card pause would overwrite the address hold so the tick re-emails. Refusing first keeps the state honest (customers always informed). |
| 7. Prefilling the rejected address | **[Claude's call]** Yes, from the failed order's snapshot. | It's the buyer's own typing or their own address; usually one field is wrong. It's read server-side and shown only to its owner. |

## Principles check

- **Simplest version?** No migration, no new setting, no new email. One page, one server action, one function in `purchase/`, a small option on `placeRound`, and the link's `next`. Cut: keeping the typed address through a gate (decision 6), saving to Settings (2), a cancel button on the page.
- **Hard-coded values?** None.
- **Product boundaries?** All inside `modules/concierge` and `app/rounds`.
- **New personal data?** None stored. The corrected address goes into `order_addresses` like every order's (D38). Events carry ids only.
- **Docs and decisions:** `design/technical-design.md` §6.5 step 4 (the address-rejected line), `design/round-engine.html` (the `needs_attention` / `address` exit), a T117 line in `design/decisions.md` once the owner answers.

## Plan

**Architecture:** a new `purchase/fix-address.ts` reads what a fix needs (`readAddressFix`) and does it (`fixHeldAddress`): under the round lease it re-reads the round, checks the corrected address, refuses the rejected one, then calls `placeRound(..., { address: true, fixedAddress })`. `placeRound` uses `fixedAddress` only for a held order that ships to the buyer or another address and has no saved snapshot (exactly the replacement `fail_order_row` makes), and sends it to `begin_placing` as that order's `address`, which saves the snapshot under the round lock. Then `tellCustomer` tells the buyer as after any buy. The round page's `cancel_only` hold becomes `fix_address`, linking to a new page `/rounds/[id]/address`; the `add_address` email link goes there too for these rounds.

**Tech stack:** TypeScript only. No migration, no new setting, no new email template.

**Branch:** `aarontallen/all-173-fix-rejected-address`, one code PR titled `feat: fix a rejected address for a gift going to you or elsewhere (ALL-173)`. The spec, mock-up and doc updates go with it (they're under `design/`, but keeping them with the code keeps review in one place; the spec and mock-up are pushed to `main` first as docs).

### Task 1: placing with a fixed address (AC-3, AC-4, AC-8, AC-12)

- `purchase/place.ts` `placeRound` opts gain `fixedAddress?: AddressSnapshot`. Step 3: for a held order with `ship_to !== "recipient"`, the saved snapshot if there is one, else `fixedAddress` if given (sent to `begin_placing` with `address_source: "own"`, `address_owner_id: null`), else hold for an address as today. A saved snapshot is never overridden.
- Tests (local-db, `__tests__/purchase.test.ts`, new `describe("fixing a rejected address to the buyer or elsewhere")`, fixtures `approvedTo(u, r, shipTo)` approving `ship_to` buyer/other with a snapshot, and Zinc planned to answer 400 `invalid_shipping_address`): placing with `fixedAddress` posts the new city with the held order's own idempotency key and saves the snapshot and `ship_city`/`ship_state`; a held order that has a snapshot keeps it; without `fixedAddress` it's held for an address as today.

### Task 2: fixHeldAddress and readAddressFix (AC-2 to AC-13, AC-17)

- `purchase/fix-address.ts`:
  - `fixableOrders(deps, roundId)`: held orders with `ship_to` buyer/other whose idea has a failed `invalid_shipping_address` order, each with the latest such failure's id.
  - `readAddressFix(deps, { userId, roundId })` → `null`, or `{ orderIds, shipTo, rejected: AddressSnapshot, capCents, byCard, settingsSame }`. `capCents` is the sum of `max_charge_cents` (card) or `max_price_cents + fee_cents` (wallet); `settingsSame` is true when `ship_to` is buyer and Settings holds the rejected address (`sameAddress`, moved from `replace.ts` and exported).
  - `fixHeldAddress({ userId, roundId, address }, deps)` → `ApproveResult | { ok: false, error: "not_found" | "not_open" | "busy" | "bad_address" | "same_address" | "not_current"; fields? }`. Order: `checkAddress` (bad_address with fields); round is the user's (not_found); paid features (as approve); claim (busy); under the lease re-read: `canReplace`-style open check plus `attention_reason = 'address'` (not_open); `fixableOrders` non-empty (not_current); the address isn't any rejected snapshot for those ideas (same_address); `placeRound(..., { address: true, fixedAddress })`; then `tellCustomer`.
  - Events `order.address_fixed` (ids, outcome) and `order.address_fix_refused` (ids, reason).
- Exported through `modules/concierge/index.ts`.
- Tests (local-db, same describe): AC-3, AC-4 (person and `account_addresses` unchanged), AC-5 (no Zinc call), AC-6, AC-7 (Zinc rejects again: a new held replacement, round still address), AC-8 (`max_price_cents` ≤ held cap; with the round budget re-check), AC-9 (two calls in parallel: one post), AC-10 (ship-by today: not_open, no post), AC-11 (too slow to arrive: `too_late`), AC-12 (`zinc_ordering_enabled` 0: held, no post), AC-13 (another user; a round held for the person's address), AC-14 (`cancel_held` after a rejection cancels the held gift), AC-17 (log lines hold no street, name, city or ZIP). `readAddressFix`: prefill, cap sums, `settingsSame`.

### Task 3: the hold on the round page (AC-1, AC-15)

- `rounds/outcome.ts`: kind `cancel_only` renamed `fix_address` (text "Needs an address"); `aboutOrders` unchanged in meaning.
- `round-screen.tsx`: `HOLD_ACTS.fix_address = "Fix the address"`; `holdHref` for it is `/rounds/<id>/address`; the line reads "The store couldn't ship to the address you chose. Fix it and we'll order it straight away. Nothing was charged."
- Tests: `round-progress.test.ts` and `gifts-in-progress-db.test.ts` expect `fix_address`; `round-screen.test.tsx` row text and link; `e2e/gifts-in-progress.spec.ts` row "Ed" expects the new line and button.

### Task 4: the fix page (AC-2, AC-5, AC-6, AC-10, AC-12)

- `app/rounds/[id]/address/page.tsx` (server): `loadRound`; when `readAddressFix` is null, the fix page's existing "already sorted" pattern (ordering now / closed text / "This gift has already been sorted out") with a button back to the gift. Else `AddressFixScreen`.
- `app/rounds/[id]/address/address-fix-screen.tsx` (client): gift titles, Ships to, `OtherAddressForm` prefilled (`saveLine` null), cap line, Settings line with "Update it in Settings" (`myAddressHref`), cancel note. Submit calls `fixAddressAction`; errors as words; on success `router.refresh()` shows the "We're ordering it" status.
- `app/rounds/actions.ts` `fixAddressAction(roundId, form)`: parses the seven fields (same bounds as `Typed`), `buyingWiring`, calls `fixHeldAddress`, revalidates the round paths.
- Tests: component test for the screen (prefill, cap line wallet and card, Settings line only when `settingsSame`, error words for each refusal); actions test for bad form and session.

### Task 5: the email link (AC-16)

- `notify/store.ts`: `roundAddressElsewhere(roundId): Promise<boolean>` (a held buyer/other order with a rejected sibling). `notify/actions.ts` `add_address`: `next` returns `/rounds/<id>/address` when true, else the person's address page; `confirmFor` gives "Fix the address" / "Confirm to open the gift's address." / button "Fix the address" when true.
- Tests: `links.test.ts` both branches; fakes of `NotifyStore` gain the method.

### Task 6: docs (no AC)

- `design/technical-design.md` §6.5 step 4: an address rejected for the buyer or another address is fixed on `/rounds/<id>/address`.
- `design/round-engine.html`: the `needs_attention` / `address` exit names both fixes.
- `design/decisions.md` T117: this ticket's three owner answers and no migration.
- PR body: E9's two answers.

## Before coding: consistency check

- [x] Every acceptance criterion maps to a task and a test (AC-1 T3; AC-2 T2/T4; AC-3–AC-13 T1/T2; AC-14 T2; AC-15 existing tests plus T3; AC-16 T5; AC-17 T2).
- [x] Every task traces back to a story or criterion.
- [x] No open questions are left.
- [ ] Adversarial review of the spec and plan done; blockers fixed.

## Done: evidence on the ticket (T44)

- [ ] Tests added (failing first), suite and CI results on ALL-173.
- [ ] Screenshots of the round row and the fix page, phone and desktop, light and dark.
- [ ] Live check (see below) or **Still open**.
- [ ] Acceptance criteria ticked.

**Live check:** a real store rejection can't be made on production without buying. On production, as the QA account (`pnpm live-check`): the round page and `/rounds/<id>/address` for a round with no fixable hold say "already sorted out" and order nothing. The whole hold-and-fix path is checked locally end to end (local-db tests plus a browser run with a seeded rejection).

## Review focus

- Never two orders for one idea: placing flips only held orders under the round lock (`begin_placing`), T26. Test AC-9.
- Never over the cap: the held order's cap is the ceiling and the re-check only lowers it. Test AC-8.
- Never a snapshot overwritten: `fixedAddress` only fills an order with none. Task 1 test.
- No personal data in events. Test AC-17.
