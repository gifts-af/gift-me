# ALL-215 Buy sheet: ask for a missing address in place, like the round buy screen: Spec and Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a buyer on the Buy sheet (lists, saved gifts, AI ideas) whose person has no address types it in the sheet's "Where should it go?" dialog and buys without leaving, exactly as ALL-213 made the round buy screen work.

**Links:** [ALL-215](https://linear.app/allens-forever/issue/ALL-215); ALL-213 (PR #285, `design/plans/ALL-213-ideas-before-address.md`, mock-up `design/mockups/all-213-address-at-pick.html`); ALL-196 and ALL-207 (the Buy sheet, T104, T111); ALL-214 (`design/plans/ALL-214-tax-estimate-by-address.md`, built in parallel); T42 (ask late), T61 and T88 (shared addresses), D38 (where a gift ships), E6. Mock-up: `design/mockups/all-215-buy-sheet-address.html` (approved by the owner, 2026-12-04).

## Spec: what it does

### How it works today

- **Buy** (`app/_buy/actions.ts` `checkGiftAction` → `purchase/list-buy.ts` `checkGift`) reads where the gift can ship in `readContext` (~587–644): the person's address and the buyer's Settings address, each through `destinationFor` (`purchase/approve.ts`), city and state only (`ListBuyView.shipTo`).
- **Neither has one:** `readContext` refuses `no_address` (~626), before the counted lookup. The sheet's `Refused` screen (`app/_buy/sheet.tsx` ~511, ~522) says "Add <Name>'s address to buy this." with a button that leaves for the person's address page (`personAddressHref`) and comes back. Anything chosen on the sheet is gone.
- **Only the buyer has one:** the sheet opens, and its Ships to select (~418) offers only "You · <City>, <ST>", already chosen. There's no way to add the person's address from the sheet.
- **Buy now** (`buyGiftAction` → `buyGift`, ~263) sends `shipTo` `recipient` or `buyer` with no address fields (`BuyInput`, ~95), runs `readContext` again, then `destinationFor` (null → `no_address`, ~283), all **before** the check is used (~288), so a refusal there costs no lookup. After `buy_list_gift` / `buy_direct_gift` succeeds it calls `saveDestination` under the lease, then `placeRound` (~380–397). Both RPCs end in the same `approve_round_orders` as a round's approval, so they already store any `ship_to` with its snapshot.
- **ALL-213 already built the server side** for typed addresses: `ShipTo` carries an optional address on `recipient` and `buyer`; `destinationFor` turns a typed person address into a `recipient` / `own` order with the typed snapshot (refused while a list owner shares one), and a typed "My address" into a `buyer` order; `saveDestination` saves the person's after the purchase is accepted, and Settings with insert-if-none (`addMyAddressIfNone`). Placing a `recipient` order re-reads the person, so a failed save holds the gift for an address. The one piece list buy doesn't have is approval's "the person gained an address meanwhile" check, which lives in `approveAndBuy` (~347–353), not in `destinationFor`.
- **The dialog** is `ShipToDialog`, private to `app/rounds/[id]/buy/confirm-screen.tsx` (~399–538). Its form, `ShipChoice`, `putShipTo`, `needsAddress` and `shipsToLabel` are already shared in `app/rounds/ship-to.tsx`.
- **Only card buyers** reach the sheet (`gate`, ~528: `not_allowed` otherwise), so there's no wallet path.

### Who it's for and what they can do

1. **Add their address here:** as a buyer whose person has no address, I type it in the Buy sheet and buy, without leaving or losing my note.
2. **Send it to myself:** as a buyer with no address in Settings, I type mine in the same dialog and it's saved to Settings with the purchase.

### Acceptance criteria

Money and privacy criteria run against the local database (local-db Vitest, E5); Zinc is faked.

| # | Given | When | Then |
|---|---|---|---|
| AC-1 | A card buyer; Jordan (their person) has no address and no list owner shares one; the buyer has none in Settings either | They tap Buy on a gift from Jordan's list | The sheet opens with today's figures (one counted check, as for anyone). Ships to reads "Add Jordan's address" with the to-do look and a chevron. Nothing else is sent |
| AC-1b | The same, but the buyer has an address in Settings | They tap Buy | The same: Ships to defaults to Jordan and reads "Add Jordan's address" (today it quietly picks "You") |
| AC-2 | The sheet from AC-1 | The buyer taps the Ships to row, or Buy now | "Where should it go?" opens on "Jordan's address" with its form, the note "Jordan doesn't have an address yet. Add it once and we'll remember it." and "We'll save this as Jordan's address when you buy". No action is called; the gift note and the chosen occasion stay |
| AC-3 | The dialog, a valid address typed under Jordan | "Ship here", then Buy now | The row reads "Jordan · <City>, <ST>". The order is `ship_to` `recipient`, `address_source` `own`, with the typed snapshot; Zinc gets the typed city; Jordan's row has the address, saved after `buy_list_gift` succeeded and before placing. Same for a direct buy (an AI idea, a saved gift) |
| AC-4 | The dialog | The buyer picks "My address" with none in Settings, types one, "Ship here", Buy now | The row reads "You · <City>, <ST>". The order is `ship_to` `buyer` with that snapshot; Settings gets it (`share_for_gifts` false). If Settings got one meanwhile, it's kept, the gift still ships to what was typed, and `order.buyer_address_kept` is logged with ids only. With an address already in Settings, "My address" works as today |
| AC-5 | Buy now with `shipTo` `recipient` and no address while Jordan has none, or a typed address that fails `checkAddress` (a forged form) | Buy now | Refused `no_address` before the check is used: nothing ordered, nothing saved, no lookup counted. The sheet reopens the dialog on that choice's form, keeping the note |
| AC-6 | A typed address under Jordan; then `buy_list_gift` refuses (someone claimed the gift meanwhile), and separately a typed "My address" with the same refusal | Buy now | Refused `claimed`; Jordan's row and `account_addresses` are unchanged |
| AC-7 | A typed address under Jordan, but Jordan's list owner started sharing an address meanwhile | Buy now | Refused `no_address`, nothing ordered, Jordan's row unchanged (T61) |
| AC-8 | A typed address under Jordan, but an address was saved on Jordan meanwhile (another tab) | Buy now | Refused `address_changed` ("Something changed. Reload the page."), before the check is used; nothing ordered, Jordan's saved address unchanged |
| AC-9 | A typed address under Jordan; saving it on Jordan fails | Buy now | The gift is bought and held for an address (placing finds none); no Zinc order; the buyer is emailed as for any gift held for an address |
| AC-10 | Any of the above | — | Events carry ids and codes only: no name, street, city, ZIP (E6). The page sends the street only when it was typed |
| AC-11 | A refusal that brings fresh figures (`price_changed`, `changed`, `needs_confirmation`) or a `STAY` one (`bad_phone`) after an address was typed | The sheet shows it | The typed address, the occasion and the note are kept; the next Buy now sends the same address |
| AC-12 | A person with their own or a shared address, and a buyer with or without one in Settings | The sheet opens, and the buyer taps the Ships to row | There's no dropdown: the row reads "<Name> · <City>, <ST>" and opens the same "Where should it go?" dialog (two choices: the person, My address), with no form for a choice that has an address; picking "My address" with one in Settings and "Done" makes the row read "You · <City>, <ST>" and Buy now sends `shipTo` `buyer` with no address fields. Otherwise it works as today. Tax stays at the flat `idea_tax_estimate_pct` whatever the ship-to (ALL-214 AC-12 still passes) |
| AC-13 | Production | Live check | `pnpm live-check` as the QA account: a gift on a friend's list for a person with no address shows "Add <Name>'s address" and opens the dialog with the form (stop before Buy now; no real order) |

### Out of scope

- **Pricing the sheet at the chosen ship-to** (ALL-214's state rates on the Buy sheet). Stays flat; see the decision below. One line in `planning/ideas.md` > Parked during the scope freeze: "Price the Buy sheet's tax at the chosen ship-to with ALL-214's `taxRateFor`, through its check and Buy now's re-check (ALL-215)."
- **"Another address" on the sheet:** still not offered (ALL-196 AC-17). The dialog shows two choices here.
- **Approval's "gained an address" check moved into `destinationFor`:** list buy gets its own copy (two callers; E2 says extract on the third), and `approve.ts` belongs to ALL-214's Task 8b right now.

### Open questions

None.

## What was decided, and why

| Question | Answer | Why |
|---|---|---|
| Price the sheet at the chosen ship-to now? | **No, out of ALL-215; the sheet stays flat** (follow-up line in `planning/ideas.md`) **[Claude's call]** | Not needed for money safety. The sheet's cap is goods + `order_price_margin_pct` (10%, `listBuyCapsForPayer`); the gap between flat 8% and the highest state rate (Louisiana 10.13%) is 2.13% of the item price, inside that margin, and it's the same gap today's sheet already carries for a saved high-tax address. Zinc never charges above the cap; past it the order fails to the fix page, nothing is overcharged. Building it now would depend on ALL-214's unmerged `taxRateFor` and re-open ALL-214's AC-12 guard |
| Reuse ALL-213's dialog or build one? | Reuse: move `ShipToDialog` from `confirm-screen.tsx` into `app/rounds/ship-to.tsx` and export it, with one prop, `offerOther` (default true; the sheet passes false) | One dialog, one wording (E2). Its types and form already live in `ship-to.tsx` |
| Does a dialog work over the sheet? | Yes, unchanged | The "sheet" is a page drawn in place of the list (`BuySheet`'s overlay), not a bottom drawer, so the same centred `Dialog` (max 90% height, scrolls) sits over it as it does over the round buy screen |
| Default Ships to when the person has none but the buyer does | The person: "Add <Name>'s address", even when the buyer has one in Settings (owner, 2026-12-04) | It's their gift, and it matches the round buy screen. Today's silent "You" ships a gift to the buyer without asking |
| Ships to select for everyone | Replaced by the tappable row and dialog for every buyer, with or without an address on file (owner, 2026-12-04) | One control on both buy pages; the dialog has to exist anyway |
| No addresses at all: still refuse at Buy? | No; the sheet opens and asks | The refusal is the problem being fixed. Costs one counted lookup, as any Buy does |
| Person gained an address meanwhile | Refused `address_changed` (Reload), before the check is used | Saving the typed one would overwrite theirs. Rare (another tab), so the existing refusal and its Reload, no new state (scope freeze rule 2) |
| Form parsing | `app/_buy/actions.ts` parses the seven fields itself (a second copy of `shipToOf`'s address part, without `other`) | `shipToOf` is private to `app/rounds/actions.ts`, a server-action file, which ALL-214 Task 8a is editing |
| `no_address` from Buy now | Reopens the dialog on that choice's form, keeping the note; `Refused`'s "Add <Name>'s address" link and "We'll bring you back here after." go | Nothing leaves the sheet any more (E2: delete what's unused) |
| Off switch | None new: `list_buy_enabled` / `direct_buy_enabled`, or Vercel's rollback | Rolled back, the sheet refuses `no_address` as today; orders already placed are ordinary `recipient` / `buyer` orders |

## Principles check

- **Simplest version?** No migration, setting, server function or new screen. The server path is ALL-213's (`destinationFor`, `saveDestination`); the dialog is ALL-213's, moved. New code: the address fields in `buyGiftAction`, one "gained an address" check in `buyGift`, dropping `readContext`'s refusal, and the sheet's row. Cut: tax at the ship-to, "Another address", a shared-address flag on the view.
- **Hard-coded values?** None new.
- **Product boundaries?** All in the concierge module and `app/`. `app/_buy/` already imports from `app/rounds/` (`card-ui`, `ship-to`).
- **New personal data?** None new. The address is asked at the buy and saved only with an accepted purchase (T42), as ALL-213 does on the round screen. Events stay ids-only (AC-10).
- **Docs and decisions** that need updating: `design/technical-design.md` > the list/direct buy section (where it ships: the dialog, typed addresses saved with the purchase); ALL-214's lines "flat until ALL-215" in its spec and in T116 / §6.5b become "flat; pricing at the ship-to parked"; `design/ui.md` (the sheet's Ships to row); `planning/ideas.md` (drop ALL-213's parked line about the sheet; add the tax line above); the screens and emails page if the sheet is in the gallery.

### Files the build touches, and ALL-214

| File | Change | ALL-214 |
|---|---|---|
| `apps/web/modules/concierge/purchase/list-buy.ts` | `readContext` stops refusing when neither has an address; `buyGift` refuses `address_changed` when a typed person address meets one saved meanwhile; the save-failure comment (~392) says the gift is held | Not touched by ALL-214 (its Task 10 says so). No overlap |
| `apps/web/app/_buy/actions.ts` | `BuyInput` takes the seven address fields; builds `ShipTo` with an address; `other` stays refused | No overlap |
| `apps/web/app/_buy/sheet.tsx` | Ships to row + dialog; default to the person; Buy now with no address opens the dialog; `no_address` reopens it; `Refused`'s no-address link goes; `putShipTo` fills the form | No overlap |
| `apps/web/app/rounds/ship-to.tsx` | Receives `ShipToDialog` (exported, `offerOther` prop) | No overlap |
| `apps/web/app/rounds/[id]/buy/confirm-screen.tsx` | The dialog block (~394–538) cut and imported; nothing else | **Overlap:** ALL-214 Task 9 edits this file (quote state, the `onChoose` call site ~380). Different hunks; the PR that merges second rebases and runs `confirm-screen*.test.tsx`. Do this move as the last task |
| Tests: `app/_buy/__tests__/sheet.test.tsx`, `actions.test.ts`; `purchase/__tests__/list-buy.test.ts`; **new** `modules/concierge/__tests__/list-buy-address-db.test.ts`; **new** `e2e/list-buy-address.spec.ts` | | ALL-214 Task 10 adds one case to `list-buy-db.test.ts`, so ALL-215's real-database tests go in a new file. No other shared test file |
| Docs: `design/technical-design.md`, `design/ui.md`, `planning/ideas.md` | | ALL-214 Task 12 edits the first and last; different sections, merge by hand if both are open |

The fix page (`purchase/replace.ts`, `app/rounds/[id]/fix/`) isn't touched: it keeps refusing typed addresses (ALL-213), and ALL-214 Task 10 owns `replace.ts`.

## Plan

Written after the spec's adversarial review.
