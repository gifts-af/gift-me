# ALL-215 Buy sheet: ask for a missing address in place, and price at where it ships, like the round buy screen: Spec and Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

> **Stacked on ALL-214 PR 2.** The code branch `aarontallen/all-215-buy-sheet-address` is built on top of ALL-214 PR 2's branch (which stacks on PR 1's, `aarontallen/all-214-tax-tables`), and its PR's base is ALL-214 PR 2's branch, retargeted to `main` once that merges. The address tasks start as soon as PR 2's branch exists; the pricing tasks start once PR 2's rate and quote tasks are on it. This plan calls ALL-214's functions as existing: `taxCentsAt` (`packages/core/src/tax.ts`), `taxRateFor`, `destinationPlace` (`purchase/tax-rate.ts`), and the `repriceIdeas` call inside `saveDestination`. See Plan > Branches and order.

**Goal:** on the Buy sheet (lists, saved gifts, AI ideas), a buyer whose person has no address types it in the sheet's "Where should it go?" dialog and buys without leaving, and the sheet's tax, total and "never more than" are for wherever the gift ships, exactly as on the round buy screen after ALL-213 and ALL-214.

**Links:** [ALL-215](https://linear.app/allens-forever/issue/ALL-215); ALL-213 (PR #285, `design/plans/ALL-213-ideas-before-address.md`, mock-up `design/mockups/all-213-address-at-pick.html`); ALL-214 (`design/plans/ALL-214-tax-estimate-by-address.md`; this ticket supersedes its AC-12 and its "Buy sheet stays flat" lines); ALL-196 and ALL-207 (the Buy sheet, T104, T111); T115, T116 (ALL-214's rate decision); T42 (ask late), T61 and T88 (shared addresses), D38 (where a gift ships), E6. Mock-up: `design/mockups/all-215-buy-sheet-address.html` (approved by the owner, 2026-12-04).

## Spec: what it does

### How it works today

- **Buy** (`app/_buy/actions.ts` `checkGiftAction` → `purchase/list-buy.ts` `checkGift`) reads where the gift can ship in `readContext` (~587–644): the person's address and the buyer's Settings address, each through `destinationFor` (`purchase/approve.ts`), city and state only (`ListBuyView.shipTo`). Then one counted Zinc lookup (`priceGift`, ~888), priced with the flat `idea_tax_estimate_pct` (~900, ~907), and `showView` (~1092) saves the "never more than" (M) on the check, **once** (`show_list_buy_check` refuses a different M later, `20261202190000_list_buy_link.sql`). The check stores no price.
- **Neither has an address:** `readContext` refuses `no_address` (~626), before the lookup. The sheet's `Refused` screen (`app/_buy/sheet.tsx` ~511, ~522) says "Add <Name>'s address to buy this." with a button that leaves for the person's address page. Anything chosen on the sheet is gone.
- **Only the buyer has one:** the sheet opens, and its Ships to select (~418) offers only "You · <City>, <ST>", already chosen.
- **Buy now** (`buyGiftAction` → `buyGift`, ~263) sends `shipTo` `recipient` or `buyer` with no address fields (`BuyInput`, ~95), runs `readContext` again, then `destinationFor` (null → `no_address`, ~283), all before the check is used (~288). It uses the check (getting M back), looks the price up again (flat tax), and refuses `price_changed` when the charge is above M (~322). After `buy_list_gift` / `buy_direct_gift` succeeds it calls `saveDestination` under the lease, then `placeRound` (~380–397). Both RPCs end in `approve_round_orders`, so they already store any `ship_to` with its snapshot.
- **ALL-213 built the server side for typed addresses:** `ShipTo` carries an optional address on `recipient` and `buyer`; `destinationFor` makes a typed person address a `recipient` / `own` order with the typed snapshot (refused while a list owner shares one) and a typed "My address" a `buyer` order; `saveDestination` saves the person's after the purchase is accepted, and Settings with insert-if-none (`addMyAddressIfNone`). Placing a `recipient` order re-reads the person, so a failed save holds the gift for an address (`place.ts`). Approval's "the person gained an address meanwhile" check lives in `approveAndBuy` (~347–353), not in `destinationFor`.
- **ALL-214 prices the round buy screen at the chosen ship-to** for card buyers: `quoteAction` on every ship-to change, approval re-pricing at the destination and checking the shown "never more than". It leaves the Buy sheet flat (its AC-12).
- **The dialog** is `ShipToDialog`, private to `app/rounds/[id]/buy/confirm-screen.tsx` (~399–538). Its form, `ShipChoice`, `putShipTo`, `needsAddress` and `shipsToLabel` are shared in `app/rounds/ship-to.tsx`.
- **Only card buyers** reach the sheet (`gate`, ~528), so there's no wallet path.

### Who it's for and what they can do

1. **Add their address here:** as a buyer whose person has no address, I type it in the Buy sheet and buy, without leaving or losing my note.
2. **Send it to myself:** as a buyer with no address in Settings, I type mine in the same dialog, and it's saved to Settings with the purchase.
3. **Pay for where it ships:** as a buyer, the sheet's tax, total and "never more than" are for the address I chose, and change when I change it.

### Acceptance criteria

Money and privacy criteria run against the local database (local-db Vitest, E5); Zinc is faked. Figures use ALL-214's fixture: a $50.00 gift with no shipping; fees at the seeded settings (margin 45¢, Zinc 100¢, card 2.9% + 30¢); table rates TX 820, NY 854, OR 0, plus ALL-214's `tax_estimate_buffer_bps` (100) on a nonzero state rate, so TX 920, NY 954, OR 0; flat 800 basis points.

**Asking for the address**

| # | Given | When | Then |
|---|---|---|---|
| AC-1 | A card buyer; Jordan (their person) has no address and no list owner shares one; the buyer has none in Settings | They tap Buy on a gift from Jordan's list | The sheet opens (one counted check, as for anyone). Ships to reads "Add Jordan's address" with the to-do look and a chevron |
| AC-1b | The same, but the buyer has an address in Settings | They tap Buy | Ships to still defaults to Jordan and reads "Add Jordan's address" (owner, 2026-12-04) |
| AC-2 | The sheet from AC-1 | The buyer taps the row, or Buy now | "Where should it go?" opens on "Jordan's address" with its form, the note "Jordan doesn't have an address yet. Add it once and we'll remember it." and "We'll save this as Jordan's address when you buy". Buy now calls no action; the gift note and the occasion stay |
| AC-3 | The dialog, a valid address typed under Jordan | "Ship here", then Buy now | The row reads "Jordan · <City>, <ST>". The order is `ship_to` `recipient`, `address_source` `own`, with the typed snapshot; Zinc gets the typed city; Jordan's row has the address, saved after `buy_list_gift` succeeded and before placing. Same for a direct buy |
| AC-4 | The dialog | "My address" with none in Settings, typed, "Ship here", Buy now | The row reads "You · <City>, <ST>". The order is `ship_to` `buyer` with that snapshot; Settings gets it (`share_for_gifts` false), or keeps the one it got meanwhile, logging `order.buyer_address_kept` with ids only |
| AC-4b | A buyer **with** an address in Settings, or a person **with** their own or a shared address | They tap the row | The same dialog, two choices (no "Another address"), no form for a choice that has an address; a shared one reads "Shared through their list · <City>, <ST>"; "Done" closes it. There's no dropdown for anyone (owner, 2026-12-04) |
| AC-5 | Buy now with `shipTo` `recipient` and no address while Jordan has none, or a typed address that fails `checkAddress` (a forged form) | Buy now | Refused `no_address` before the check is used: nothing ordered or saved, no lookup counted. The sheet reopens the dialog on that choice's form (never the person's form when their address is shared), keeping the note |
| AC-6 | A typed address under Jordan, or a typed "My address" | The purchase is refused `claimed` at any point | Nothing is saved: Jordan's row and `account_addresses` are unchanged |
| AC-7 | A typed address under Jordan, but Jordan's list owner started sharing an address meanwhile, or one was saved on Jordan meanwhile (another tab) | Buy now | Refused `address_changed` ("Something changed. Reload the page.") before Buy now's checks; nothing ordered; Jordan's row unchanged. After Reload the sheet shows the address on file; the Buy after Reload is a new counted check (one more 1¢ Zinc lookup), accepted for a rare race. (A shared address read is `address_changed`, never `no_address`, so the dialog never loops back to a form the server will refuse) |
| AC-7b | A typed "My address", but Settings got an address meanwhile | Buy now | Refused `address_changed`, nothing ordered (the sheet offers no one-off address) |
| AC-8 | — | — | The AC-7 reads run before Buy now's checks. A save landing between them and the purchase (the price re-check, then the transaction, then `saveDestination`) is a rare race left as it is (scope freeze rule 2): the typed address would replace the one just saved |
| AC-9 | A typed address under Jordan; saving it on Jordan fails | Buy now | The gift is bought and held for an address (placing finds none); no Zinc order. `tellCustomer` emails the buyer (`address` is in `EMAILED_REASONS`), and that round then blocks further Buys for that occasion as `needs_you` ("<Occasion> needs you first.") until the address is added |
| AC-10 | Any of the above | — | Events carry ids and codes only: no name, street, city, ZIP (E6). The page sends the street only when it was typed |
| AC-11 | After an address was typed: a refusal with fresh figures (`price_changed`, `changed`, `needs_confirmation`), a `STAY` one (`bad_phone`), or `no_address` | The sheet shows it | The typed address, the occasion and the note are kept; `no_address` is handled in `onRefused` before the `kind: "refused"` fallback |

**Pricing at where it ships** (owner, 2026-12-04: the sheet matches the round buy screen)

| # | Given | When | Then |
|---|---|---|---|
| AC-12 | Jordan has their own Texas address | Buy | The sheet's tax is at Texas with the buffer (9.20%): gift $54.60, Total $58.04, "never more than" from `listBuyCapsForPayer` on that charge |
| AC-12b | Jordan has no address | Buy | Priced at the flat rate (`taxRateFor(null)`): gift $54.00, Total $57.42 |
| AC-13 | The AC-12b sheet | A New York address is typed under Jordan and "Ship here" tapped | One quote call; tax $4.77, gift $54.77, Total $58.21 (9.54%); "never more than" and every occasion's budget line re-worked; Buy now is disabled while the quote is pending |
| AC-13b | The same sheet | The buyer switches to "My address" (Texas), then back to Jordan | One quote call each: $58.04, then $58.21 |
| AC-13c | The same sheet | An Oregon address is typed instead | Tax $0.00, gift $50.00, Total $53.30 |
| AC-14 | The AC-13 sheet (New York), Zinc's price unchanged | Buy now | Ordered: no `price_changed` from the tax of the address just entered. The order's `max_charge_cents` is the "never more than" shown for New York; the bought idea's `est_tax_cents` is 477 |
| AC-14b | The AC-13 sheet; then New York's row is raised to 900 | Buy now | Refused `price_changed` with fresh figures at 10.00% (900 + the buffer); the typed address and note are kept; the next quote and Buy now use the fresh view's check; Buy now again buys at the new figure |
| AC-14c | Two quotes sent close together (Louisiana, then Oregon) whose answers land in reverse order, so the check last saved Louisiana's "never more than" while the page shows Oregon's | Buy now | Buy now sends the "never more than" the page shows; it differs from the check's saved one, so it's refused `price_changed` with fresh figures at the ship-to sent, nothing ordered (the rule ALL-214's approval uses for the shown quote) |
| AC-15 | A budget the New York total crosses | The quote comes back | The over-budget line and "Buy anyway" show; Buy now without it is refused `needs_confirmation` |
| AC-16 | List buy and direct buy (an AI idea, a saved gift) | AC-12 to AC-14 | The same figures and outcomes for each |
| AC-17 | The buyer's delivered order to list owner O's shared address in 78701 taxed 7.75% (ALL-214 AC-24's fixture) | 78701 typed under a person with no address, or as "My address", on the sheet | Priced at Texas with the buffer (9.20%), never the learned 7.75%. A person linked to O whose shared address is in 78701 is priced at 7.75% |
| AC-18 | The quote action called with another buyer's check, a used or expired check, a check for another gift (refused in SQL too), another buyer's person, or an invalid typed address | It's called | `check`, `check`, `check`, `not_yours`, `no_address`. No Zinc call, no cost row; nothing written but the check's "never more than" on success |
| AC-19 | `tax_by_address_enabled` 0 | Buy, a quote, Buy now | Every figure at the flat `idea_tax_estimate_pct`, as before this ticket |
| AC-20 | Any quote or buy | — | `list_buy.checked`, `list_buy.quoted` and `buy.buy_now` carry `tax_source` (`learned`, `state`, `flat`) and ids only |
| AC-21 | Production | Live check | `pnpm live-check` as the QA account: a friend's list gift for a person with no address shows "Add <Name>'s address"; typing an address re-prices the Total (stop before Buy now; no real order) |

### Out of scope

- **"Another address" on the sheet:** still not offered (ALL-196 AC-17).
- **Moving `ShipToDialog` into `ship-to.tsx`:** optional later; it's exported in place now.
- **Lifting the "gained an address" check into `destinationFor`:** list buy keeps its own copy (two callers; E2 extracts on the third).
- **Wallet buyers:** the sheet is card-only.

### Open questions

None.

## What was decided, and why

| Question | Answer | Why |
|---|---|---|
| Does ALL-215 wait for ALL-214? | Yes (owner, 2026-12-04): ALL-215 waits for ALL-214 so the Buy sheet's pricing and address step match the round buy screen. Built as a stacked branch on ALL-214 PR 2's branch, not after its merge (owner, 2026-12-04; see Plan > Branches and order) | One behaviour on both buy pages. Supersedes ALL-214's AC-12 and its "flat until ALL-215" lines |
| Default Ships to when the person has none | The person: "Add <Name>'s address", even when the buyer has one in Settings (owner, 2026-12-04) | It's their gift, and it matches the round buy screen. Today's silent "You" ships to the buyer without asking |
| Ships to select | Replaced by the tappable row and dialog for every buyer, with or without an address on file (owner, 2026-12-04) | One control on both buy pages |
| Reuse ALL-213's dialog | Export `ShipToDialog` in place from `confirm-screen.tsx`, adding one prop `offerOther` (default true; the sheet passes false), and import it from `app/_buy/sheet.tsx` | One dialog and one wording (E2); the smallest edit to a file ALL-214 also changed |
| A dialog over the sheet | Works unchanged | The "sheet" is a page drawn in place of the list (`BuySheet`'s overlay), not a drawer, so the same centred `Dialog` sits over it |
| How the sheet re-prices | A quote server action on every "Ship here" and every switch, like ALL-214's `quoteAction`. It reads the price saved on the check, prices it at the destination with `taxRateFor(destinationPlace(dest))` and `taxCentsAt`, and re-saves the check's "never more than" for that destination. **Needs a migration** (below) | The check stores no price today, and a new lookup per switch would cost a cent and count against the daily limits (T80). Saving M on the check keeps T104's rule that the server holds what was shown. Buy now also sends the M the page shows; if it differs from the check's saved M (quotes that landed out of order), it's refused `price_changed` with fresh figures, the rule ALL-214's approval uses for the shown quote; otherwise the existing `charge > M` check applies |
| Buy and Buy now price where | Buy: at the default ship-to (the person's address when there's one, else flat). Buy now: at the destination it ships to, after the fresh lookup | The figure the buyer last saw is the one Buy now checks, so the tax of the address just entered never causes `price_changed` |
| The over-budget line on a switch | Worked out on the page for every occasion in the For picker, from each occasion's budget figures and the new Total, with `budgetLine`'s formula (`list-buy.ts` ~1017: ordered + charge − budget, shown when above 0); Buy now's server check stays the authority (`needs_confirmation`) | The view already carries each occasion's budget and ordered amounts; the round screen does the same with `classifyTotal` |
| Person or Settings got an address meanwhile | Refused `address_changed` (Reload) before Buy now's checks; also when the person's address is now shared | Saving the typed one would overwrite theirs; a shared read must not return `no_address`, or the dialog would loop on a form the server refuses |
| Form parsing | `app/_buy/actions.ts` parses the seven fields itself (a second copy of `shipToOf`'s address part, without `other`) | `shipToOf` is private to `app/rounds/actions.ts`, a server-action file |
| `no_address` from Buy now | Reopens the dialog on that choice's form; `Refused`'s "Add <Name>'s address" link and "We'll bring you back here after." go | Nothing leaves the sheet any more (E2) |
| Shared flag on the view | `ListBuyView.shipTo.recipient` gains `shared: boolean` | So the dialog keeps "Shared through their list" and never offers the person's form for a shared address |
| Re-pricing other ideas | After ALL-214, `saveDestination` re-prices the person's `proposed` ideas after a typed save; a list buy gets that for free | No extra code; the real-database suites of both tickets run on this PR, and again after each rebase |
| Decisions log | Amend T104 (the check's "never more than" is re-saved per ship-to; ALL-196 AC-17's `no_address` refusal and buyer-default select are revised), T115 (asking at the pick extends to the Buy sheet) and T116 (the sheet prices at the chosen ship-to). No new T# | Each is a revision of a recorded decision, not a new direction |
| Off switch | `tax_by_address_enabled` 0 (flat everywhere, AC-19); `list_buy_enabled` / `direct_buy_enabled`; Vercel's rollback | E7. Rolled back, today's code runs on the new schema (PR 1 is additive) |

## Principles check

- **Simplest version?** The server address path and the dialog are ALL-213's; the rate, tax maths and destination-to-rate step are ALL-214's. New: two columns and one function on the check, one quote action, the sheet's row. Cut: "Another address", moving the dialog, a page-side rate table.
- **Hard-coded values?** None new. Rates and the switch come from ALL-214's table and settings.
- **Product boundaries?** All in the concierge module and `app/`. `app/_buy/` already imports from `app/rounds/`.
- **New personal data?** None stored beyond ALL-213's: the address is saved only with an accepted purchase (T42). The check gains the item's price and shipping, not personal data. Typed addresses go to the quote action only to pick a rate; only totals come back. The learned rate never crosses a shared address (AC-17, T61, D38).
- **Docs and decisions** that need updating: `design/technical-design.md` §6.5b (the list and direct buy: where it ships, the quote on switch, pricing at the destination) and §4.2 (the sheet no longer flat); `design/decisions.md` T104, T115, T116 (above); ALL-214's spec gets a line under AC-12 and Out of scope: "Superseded by ALL-215"; `design/ui.md` (the sheet's Ships to row); `planning/ideas.md` (drop ALL-213's parked line about the sheet); `design/database-map.html` via `pnpm db:map` (new columns); the screens and emails page if the sheet is in the gallery.

## Plan

**Goal:** two PRs. **PR 1** `feat: price kept on the Buy sheet's check (ALL-215)`, `Part of ALL-215`: the migration only, off `main`. **PR 2** `feat: the Buy sheet asks for the address and prices at where it ships (ALL-215)`, `Closes ALL-215`: everything else, stacked on ALL-214 PR 2.

**Architecture:** the check row keeps the item price and shipping it was shown with. Buy prices at the default ship-to's rate; a quote action re-prices the check's saved price at any ship-to and re-saves its "never more than" (M); Buy now prices the fresh lookup at the destination's rate, refuses when the M the page shows differs from the check's, and otherwise checks the charge against M, as today. The sheet swaps its select for ALL-213's row and dialog, sends typed addresses with Buy now, and calls the quote action on each change; the server reuses ALL-213's `destinationFor` / `saveDestination` with list buy's own "gained an address" guard.

**Tech stack:** Postgres migration and pgTAP (`pnpm db:test`); local-db Vitest (`pnpm test:db`, `apps/web/test/local-db.ts`) for every money and privacy test; React component tests; Playwright against local Supabase and the fake Zinc (`pnpm e2e`).

### Branches and order

**Merge order, one list.** `pnpm db:push` (`scripts/db-push.mjs`) runs `supabase db push` without `--include-all`, so a migration older than one already on the remote is never applied. So the four PRs merge in this order, each with CI's `migrate` green on dev and prod before the next merges:

1. ALL-214 PR 1 (`aarontallen/all-214-tax-tables`, migrations `20261205100000` to `20261205130000`).
2. ALL-215 PR 1 (`aarontallen/all-215-check-price`, off `main` after step 1): migration `20261206100000_list_buy_check_price.sql`, timestamped after every ALL-214 migration. If ALL-214 PR 1 gains a later one, rename this file to follow it before merging.
3. ALL-214 PR 2 (code).
4. ALL-215 PR 2 (`aarontallen/all-215-buy-sheet-address`, code).

**The stack.**

- `aarontallen/all-215-buy-sheet-address` branches from ALL-214 PR 2's branch; its PR's base is that branch until step 3, then `main`.
- Onto it, cherry-pick only Task 1's `.sql` migration and pgTAP files (not `database.types.ts` or `database-map.html`, which would conflict with ALL-214's); regenerate both on this branch with `pnpm db:types` and `pnpm db:map` and commit them in PR 2. When the branch is rebased onto `main` after step 2, git drops the duplicate migration and the regenerated files are re-made.
- **Rebase rule.** When ALL-214 PR 2's branch moves, rebase onto it and re-run `pnpm test:db`. When ALL-214 PR 2 merges, rebase onto `main`, retarget the PR to `main`, regenerate types and the map, re-run CI.

**Waves inside PR 2.**

- **Wave A** (as soon as ALL-214 PR 2's branch exists): Task 2 (its first commit is the `ListBuyView` type change) and Task 3 **[P]**. Task 4 after Task 2's first commit **and** ALL-214's Task 9 (which edits `confirm-screen.tsx`) is on its branch.
- **Wave B** (after Task 2, once ALL-214's Tasks 4, 5 and 8a, `taxCentsAt`, `taxRateFor`, `destinationPlace`, are on its branch): Task 5a, then 5b. Task 6 after 3, 4 and 5b. Task 7 after 6. Task 8 **[P]** any time.

| Task | PR | Wave | Owns |
|---|---|---|---|
| 1 | 1 | first | `supabase/migrations/20261206100000_list_buy_check_price.sql`, `supabase/tests/list_buy_check_price.test.sql`; on `main` also `packages/core/src/database.types.ts`, `design/database-map.html` |
| 2 [P] | 2 | A | `purchase/list-buy.ts` (address part), new `__tests__/list-buy-address-db.test.ts`; on the stacked branch, the regenerated `database.types.ts` and `database-map.html` |
| 3 [P] | 2 | A | `app/_buy/actions.ts` (typed address), `app/_buy/__tests__/actions.test.ts` |
| 4 | 2 | A | `app/rounds/[id]/buy/confirm-screen.tsx` (export + `offerOther` only), `app/_buy/sheet.tsx`, `app/_buy/__tests__/sheet.test.tsx`, `app/rounds/__tests__/confirm-screen.test.tsx` (one case) |
| 5a | 2 | B | `purchase/list-buy.ts` (Buy and Buy now pricing, the shown-M rule), new `__tests__/list-buy-tax-db.test.ts`, `__tests__/list-buy-db.test.ts` (ALL-214's AC-12 guard, rewritten) |
| 5b | 2 | B | `purchase/list-buy.ts` (`quoteGift`), `modules/concierge/index.ts`, `__tests__/list-buy-tax-db.test.ts` (quote cases) |
| 6 | 2 | B | `app/_buy/actions.ts` (`quoteGiftAction`, `shownMaxCents`), `app/_buy/sheet.tsx` (re-pricing), their tests |
| 7 | 2 | B | new `apps/web/e2e/list-buy-address.spec.ts`, `apps/web/e2e/gallery.shots.ts` |
| 8 [P] | 2 | any | `design/technical-design.md`, `design/decisions.md`, `design/ui.md`, `planning/ideas.md`, `design/plans/ALL-214-tax-estimate-by-address.md` (the superseded lines) |

Paths under `purchase/` and `__tests__/` are in `apps/web/modules/concierge/`. Tasks 2 and 3 share no files, only the form fields below.

### Global constraints

- Copy, exactly as ALL-213: row "Add <Name>'s address"; filled row "<Name> · <City>, <ST>" or "You · <City>, <ST>"; dialog title "Where should it go?"; notes "<Name> doesn't have an address yet. Add it once and we'll remember it." and "You don't have an address saved yet. Add it once and we'll remember it."; save lines "We'll save this as <Name>'s address when you buy" and "We'll save this as your address in Settings when you buy"; option subline "Not saved yet"; buttons "Ship here", "Done". `<Name>'s` is `possessive(name)`.
- Events: ids, codes and `tax_source` only; never a name, street, city, ZIP or the note (E6).
- Comments say why, without ticket or AC ids (T86).
- No new setting or env var. `list_buy_check_minutes` still bounds every quote.
- Round engine page: PR 1's body says `Round engine page: no change, list buy check columns only; no round status or step changes` if the check trips; PR 2 touches no watched file.

### Shared shapes (code to these exactly)

**Migration (Task 1):**

```sql
alter table concierge.list_buy_checks
  add column price_cents integer check (price_cents >= 0),
  add column shipping_cents integer check (shipping_cents >= 0);
-- show_list_buy_check(p_user_id, p_check_id, p_shown_max_cents, p_retailer, p_retailer_product_id,
--                     p_product_url default null, p_price_cents integer default null, p_shipping_cents integer default null)
--   first show: also saves price_cents and shipping_cents; a repeat show with different ones refuses 'check', like the other fields.
-- reshow_list_buy_check(p_user_id uuid, p_check_id uuid, p_source text, p_source_id uuid, p_shown_max_cents integer) returns void
--   security definer, search_path '', service_role only. Refuses 'reshow_list_buy_check: check' (P0001) unless the
--   check is this user's; matches the gift (p_source 'list': c.source = 'list' and c.list_item_id = p_source_id;
--   otherwise c.source = p_source and c.source_id = p_source_id), as use_list_buy_check and use_direct_buy_check do;
--   is unused, within list_buy_check_minutes, already shown, has price_cents; and p_shown_max_cents > 0.
--   Then sets shown_max_cents = p_shown_max_cents.
```

**The form (Tasks 3, 4, 6).** `buyGiftAction` and `quoteGiftAction` read, written by `putShipTo` (`app/rounds/ship-to.tsx`) plus the existing fields: `kind`, `personId`, `itemId`, `checkId`, `shipTo` (`recipient` | `buyer`), and, only when typed, `firstName`, `lastName`, `line1`, `line2`, `city`, `state`, `zip` (`line1` present marks it typed). `shipTo=other` is `bad_form`. Task 6 adds `shownMaxCents` (a positive integer) to Buy now's form. The module takes ALL-213's `ShipTo` (`{ kind: "recipient" | "buyer"; address?: AddressDraft }`).

**`purchase/list-buy.ts`**, exported from `modules/concierge/index.ts`:

```ts
// Task 2, first commit: ListBuyView.shipTo
shipTo: { recipient: { city: string; state: string; shared: boolean } | null; buyer: { city: string; state: string } | null };

// Task 5a: BuyGiftInput gains
shownMaxCents?: number; // the M the page shows; when present and not equal to the check's saved M → price_changed with a fresh view

// Task 5b
export type ListBuyQuoteInput = { userId: string; personId: string; source: GiftSource; checkId: string; shipTo: ShipTo };
export type ListBuyQuote = { ok: true; quote: ListBuyView["quote"]; neverMoreThanCents: number; taxSource: TaxSource };
export async function quoteGift(input: ListBuyQuoteInput, deps: ListBuyDeps): Promise<ListBuyQuote | ListBuyRefusal>;
// refusals: the gate's (off, not_allowed, no_card), not_yours, check, no_address, address_changed
```

**`app/_buy/actions.ts` (Task 6); the sheet imports it directly, as it imports `startCardAction`:**

```ts
export type BuyQuoted = { ok: true; quote: ListBuyView["quote"]; neverMoreThanCents: number };
export async function quoteGiftAction(form: FormData): Promise<BuyQuoted | BuyRefused>;
```

**`confirm-screen.tsx` (Task 4):** `ShipToDialog` is exported with its props as they stand after ALL-214's Task 9, plus `offerOther?: boolean` (default true; `false` hides "Another address"). Task 4 copies the exact prop list into this section from ALL-214's branch before it starts; today's (main) list is `open`, `onOpenChange`, `startKind`, `ask`, `choice`, `onChoose`, `personName`, `recipient`, `buyerAddress`, `buyerAddressUnread`.

### PR 1

#### Task 1: The check keeps the price it showed, and its "never more than" can be re-saved (AC-13, AC-14, AC-14c, AC-18)

- [ ] **Step 1: Write the failing pgTAP test** `supabase/tests/list_buy_check_price.test.sql`: `show_list_buy_check` with `p_price_cents` 5000, `p_shipping_cents` 0 saves both; a repeat with 5001 throws `show_list_buy_check: check`; the old 6-argument call still works and leaves both null. `reshow_list_buy_check` sets `shown_max_cents` to 6100 on a shown, unused list check with its `list_item_id`, and on a direct check with its `source` and `source_id`; throws `reshow_list_buy_check: check` for another user, another gift's id, a list check sent as `saved`, a used check, one older than `list_buy_check_minutes`, an unshown one, one without `price_cents`, and 0; `authenticated` can't execute it.
- [ ] **Step 2: Run** `pnpm db:test`; expect failures.
- [ ] **Step 3: Write the migration** per Shared shapes (`drop function` the 6-argument `show_list_buy_check`, create the 8-argument one copied whole from `20261202190000_list_buy_link.sql` with new lines marked `-- New.`; grants as before).
- [ ] **Step 4:** `supabase db reset`; `pnpm db:test` and `pnpm test:db` (list-buy suites unchanged) pass; `pnpm db:types`; `pnpm db:map`; `pnpm db:types:check` and `pnpm db:map:check` pass.
- [ ] **Step 5: Commit** `feat: the Buy sheet's check keeps the price it showed (ALL-215)`. Open PR 1 against `main` after ALL-214 PR 1 is merged and migrated; merge; wait for `migrate` green on dev and prod. Cherry-pick the two SQL files onto the stacked branch (Branches and order).

### PR 2, wave A: the address step

#### Task 2: Typed addresses through list buy and direct buy (AC-1, AC-1b, AC-3 to AC-10) [P]

**Files:** `apps/web/modules/concierge/purchase/list-buy.ts`; test `__tests__/list-buy-address-db.test.ts` (new, real database, fake Zinc; set up as `list-buy-db.test.ts` and `direct-buy-db.test.ts` do).

**Interfaces:** Produces `ListBuyView.shipTo.recipient.shared` (first commit) and the module-private guard `addressAppeared(deps, userId, personId, shipTo): Promise<boolean>`, which Task 5b reuses.

- [ ] **Step 0: Commit the type change first** (`shared: boolean` on `ListBuyView.shipTo.recipient`, filled from the recipient `Destination`'s `address_source === "shared"` in `readContext`; regenerate `database.types.ts` and `database-map.html` here for the cherry-picked migration). Commit `feat: the Buy sheet's view says when the address is shared (ALL-215)`, so Task 4 can start.
- [ ] **Step 1: Write the failing tests** in `list-buy-address-db.test.ts`:
  - `"with no address anywhere the check opens, and shipTo has neither (AC-1)"`: `checkGift` returns a view with `shipTo` `{ recipient: null, buyer: null }`.
  - `"a list-owner-shared address reads as shared (AC-4b)"`: `shipTo.recipient.shared === true`.
  - `"an address typed for the person is ordered to them and saved on them before placing (AC-3)"`: `buyGift` with `shipTo: { kind: "recipient", address }` → ordered; the order's `ship_to` `recipient`, `address_source` `own`; Zinc posted the typed city; the person row has it. Repeat for a direct buy of a saved gift.
  - `"My address typed with none in Settings: ordered to the buyer and saved; with one saved meanwhile, address_changed (AC-4, AC-7b)"`.
  - `"no address, or a forged bad one, is no_address before the check is used (AC-5)"`: then `use_list_buy_check` still succeeds on that check.
  - `"a claimed refusal saves nothing, typed for the person or for me (AC-6)"`.
  - `"an address saved on the person, or a shared one appearing, meanwhile is address_changed and saves nothing (AC-7)"`.
  - `"if saving the typed address fails, the gift is held for an address, the buyer is emailed, and the next Buy for that occasion is needs_you (AC-9)"`: a `deps.db` proxy whose `people` update errors; outcome `held` / `address`; no Zinc post; one `needs_attention` notification for the round; a second `checkGift` shows that occasion `blocked: "needs_you"`.
  - `"events carry no address text (AC-10)"`: no logged `list_buy.*` or `order.*` event's JSON contains the typed street, city or ZIP.
- [ ] **Step 2: Run** `pnpm --filter web test:db list-buy-address`; they fail.
- [ ] **Step 3: Make them pass.** `readContext`: delete the both-null refusal (~626). `buyGift`, before `destinationFor` (~282): when `shipTo.address` is set, `addressAppeared` reads `recipientAddress` (shared, or own and `isShippableAddress` → true) for `recipient`, or `buyerAddress` (shippable → true) for `buyer`; true → `refuse({ ok: false, error: "address_changed" })`. The comment at ~392 says a failed person save leaves the gift held for an address.
- [ ] **Step 4: Run** `pnpm test:db` (all list-buy and direct-buy suites, and ALL-214's), `pnpm test`, `pnpm typecheck`, `pnpm lint`.
- [ ] **Step 5: Commit** `feat: list buy ships to and saves an address typed on the Buy sheet (ALL-215)`.

#### Task 3: Buy now takes a typed address (AC-3, AC-4, AC-5) [P]

**Files:** `apps/web/app/_buy/actions.ts`; test `app/_buy/__tests__/actions.test.ts` (fakes, as today; Task 2 is the real-thing test, E5).

- [ ] **Step 1: Write the failing tests:** `"buyGiftAction passes a typed address for the person and for me"` (the `buyGift` fake receives `shipTo: { kind: "recipient", address: {…} }` and `{ kind: "buyer", address: {…} }`); `"without line1 it sends no address"`; `"shipTo=other is bad_form"`; `"the address is never logged"` (`buy.buy_now`'s fields).
- [ ] **Step 2: Run** `pnpm --filter web test _buy/__tests__/actions`; they fail.
- [ ] **Step 3: Make them pass.** `BuyInput` gains the seven fields as optional strings bounded like `app/rounds/actions.ts`'s `Text`; a local `shipToOf(f)` returns `{ kind, address? }`.
- [ ] **Step 4: Run** `pnpm test`, `pnpm typecheck`, `pnpm lint`.
- [ ] **Step 5: Commit** `feat: Buy now on the Buy sheet takes a typed address (ALL-215)`.

#### Task 4: The sheet's row and dialog (AC-1, AC-1b, AC-2, AC-4b, AC-5, AC-11) — after Task 2's first commit and ALL-214's Task 9

**Files:** `app/rounds/[id]/buy/confirm-screen.tsx` (export `ShipToDialog`, add `offerOther`; nothing else), `app/_buy/sheet.tsx`; tests `app/_buy/__tests__/sheet.test.tsx`, `app/rounds/__tests__/confirm-screen.test.tsx`.

- [ ] **Step 1: Write the failing tests** (`sheet.test.tsx`, Jordan, a view with `shipTo` fixtures):
  - `"with no address Ships to reads Add Jordan's address, even when I have one (AC-1, AC-1b)"`.
  - `"the row or Buy now opens Where should it go? on Jordan's address with its form; no action is called and the note stays (AC-2)"`.
  - `"Ship here fills the row and Buy now sends the typed address (AC-3)"`: the row reads "Jordan · Portland, OR"; the buy form carries `shipTo=recipient`, `line1`, `city=Portland`.
  - `"with an address on file the same row and dialog show, two choices, Done (AC-4b)"`; `"a shared address reads Shared through their list and never shows its form"`.
  - `"no_address from Buy now reopens the dialog on that form and keeps the note (AC-5, AC-11)"`; `"price_changed with fresh figures keeps the typed address (AC-11)"`.
  - Delete `"no_address … links to the person's address"` (~382).
  - `confirm-screen.test.tsx`: `"ShipToDialog with offerOther false shows no Another address"`.
- [ ] **Step 2: Run** `pnpm --filter web test sheet confirm-screen`; they fail.
- [ ] **Step 3: Make them pass.** `BuyView`: `choice: ShipChoice` starting `{ kind: "recipient" }`; map `v.shipTo` to `RecipientAddress` (`shared` → `"shared"`, else `"own"`, null → `"none"`) and `Place | null`; the row as `confirm-screen.tsx` draws it (`shipsToLabel`, the to-do look when `needsAddress`); `buy()` opens the dialog when `needsAddress`, else `putShipTo(form, choice)`. `onRefused`: `no_address` reopens the dialog with `ask` on the current choice, before the `kind: "refused"` fallback. `Refused` loses its `no_address` link and line, and the `personAddressHref` import.
- [ ] **Step 4: Run** `pnpm test`, `pnpm typecheck`, `pnpm lint`.
- [ ] **Step 5: Commit** `feat: the Buy sheet asks for the address in place (ALL-215)`.

### PR 2, wave B: pricing at the ship-to

#### Task 5a: Buy and Buy now price at the destination; Buy now checks the shown M (AC-12, AC-12b, AC-14, AC-14b, AC-14c, AC-15 to AC-17, AC-19, AC-20) — after Task 2

**Files:** `purchase/list-buy.ts`; tests `__tests__/list-buy-tax-db.test.ts` (new, real database, fake Zinc returning $50.00, no shipping), `__tests__/list-buy-db.test.ts` (rewrite ALL-214's AC-12 guard: a Tennessee person now prices at 961 + the buffer, 1061).

**Interfaces:** Consumes ALL-214's `taxRateFor(deps, userId, place)`, `destinationPlace(dest)`, `taxCentsAt(priceCents, rateBps)`. Produces `BuyGiftInput.shownMaxCents`, and `priceGift(…, rateBps)` for 5b's figures.

- [ ] **Step 1: Write the failing tests**, each for a list buy and a direct buy (AC-16):
  - `"Buy prices at the person's address, else flat (AC-12, AC-12b)"`: Texas → `quote.goodsCents` 5460, `totalCents` 5804; no address → 5400, 5742; the check row has `price_cents` 5000, `shipping_cents` 0.
  - `"Buy now to a typed New York address prices there and orders (AC-14)"`: with the check's M set (by `reshow_list_buy_check` at New York's figure) and `shownMaxCents` equal to it → ordered; `max_charge_cents` = that M; the idea's `est_tax_cents` 477.
  - `"a rate raised after the quote is price_changed with fresh figures (AC-14b)"`: `update concierge.sales_tax_rates set combined_rate_bps = 900 where state_code = 'NY'` → `price_changed`, `view.quote.taxCents` 500, a new `view.checkId`.
  - `"a shown M that differs from the check's is price_changed (AC-14c)"`: two `reshow_list_buy_check` calls (Oregon's M, then Louisiana's) leave Louisiana's saved; Buy now to Oregon with `shownMaxCents` = Oregon's M → `price_changed` with fresh figures at Oregon; nothing ordered.
  - `"over budget at the destination needs confirmation (AC-15)"`.
  - `"78701 typed for a person or for me never learns the shared owner's rate (AC-17)"`: ALL-214 AC-24's fixture; Buy now's priced tax for typed recipient and buyer → 920; Buy for a person linked to O → 775.
  - `"with tax_by_address_enabled 0 everything is flat (AC-19)"`; `"list_buy.checked carries tax_source (AC-20)"`.
- [ ] **Step 2: Run** `pnpm --filter web test:db list-buy-tax list-buy-db`; they fail.
- [ ] **Step 3: Make them pass.** `priceGift` takes `rateBps: number` (drops the `idea_tax_estimate_pct` read; `build` uses `taxCentsAt`). `checkGift`: the rate from the recipient destination `readContext` keeps (`taxRateFor(deps, userId, dest ? destinationPlace(dest) : null)`); `list_buy.checked` gains `tax_source`. `showView` passes `p_price_cents` / `p_shipping_cents`. `buyGift`: after `destinationFor`, the rate for `dest`; after `use_*_buy_check` returns M, when `input.shownMaxCents` is set and differs from M → `fresh("price_changed")`; then `priceGift(…, rateBps, { recheck: true })`; `fresh()` views are at that rate.
- [ ] **Step 4: Run** `pnpm test:db`, `pnpm test`, `pnpm typecheck`, `pnpm lint`.
- [ ] **Step 5: Commit** `feat: Buy and Buy now on the sheet price at where it ships (ALL-215)`.

#### Task 5b: The quote (AC-13 to AC-13c, AC-17, AC-18, AC-20) — after Task 5a

**Files:** `purchase/list-buy.ts`, `modules/concierge/index.ts`; test `__tests__/list-buy-tax-db.test.ts`.

- [ ] **Step 1: Write the failing tests:** `"quoteGift re-prices the check at a typed New York address and re-saves its never more than (AC-13)"` (goods 5477, total 5821; the check's `shown_max_cents` equals the returned `neverMoreThanCents`; no Zinc call; no `costs` row); `"My address and back quote each (AC-13b)"` (5804, then 5821); `"Oregon is untaxed (AC-13c)"` (5000, 5330); `"78701 quotes at 920 for a typed person or me (AC-17)"`; `"quoteGift refuses foreign, used, expired and other-gift checks, other people and bad addresses (AC-18)"` (`check` ×3, `not_yours`, `no_address`; `shown_max_cents` unchanged); `"a quote after a fresh view uses the new check"` (S1: the old check id → `check`; the new one quotes); `"list_buy.quoted carries tax_source and ids only (AC-20)"`.
- [ ] **Step 2: Run** `pnpm --filter web test:db list-buy-tax`; they fail.
- [ ] **Step 3: Make them pass.** `quoteGift`: `gate`; the person is the buyer's (`people` read, as `readContext`'s first line); the check row (this user's, unused, fresh, shown, same source, `price_cents` set) else `check`; `addressAppeared` → `address_changed`; `destinationFor` null → `no_address`; rate; goods = price + shipping + `taxCentsAt`; charge = `totalOf`; `listBuyCapsForPayer(charge, payer, marginPct, null)`; `rpc("reshow_list_buy_check", { …, p_source, p_source_id })`, its `check` refusal → `check`; log `list_buy.quoted` (`user_id`, `person_id`, source ids, `check_id`, `tax_source`, `cents`). Export from `index.ts`.
- [ ] **Step 4: Run** `pnpm test:db`, `pnpm test`, `pnpm typecheck`, `pnpm lint`.
- [ ] **Step 5: Commit** `feat: quote the Buy sheet at any ship-to (ALL-215)`.

#### Task 6: The quote action and the sheet re-pricing (AC-13 to AC-15, AC-18) — after Tasks 3, 4 and 5b

**Files:** `app/_buy/actions.ts`, `app/_buy/sheet.tsx`; tests `app/_buy/__tests__/actions.test.ts`, `sheet.test.tsx` (add `vi.mock("../actions", …)` for `quoteGiftAction`).

- [ ] **Step 1: Write the failing tests.** `actions.test.ts`: `"quoteGiftAction validates the form, needs a session, and returns the quote"` (malformed → `bad_form`; signed out → `session`; `quoteGift`'s result returned without `taxSource`); `"quoteGiftAction gives a refusal its words"`; `"buyGiftAction passes shownMaxCents"`. `sheet.test.tsx`: `"Ship here quotes once and shows the new Total (AC-13)"` (`quoteGiftAction` called once with `shipTo=recipient`, `line1`, `city=New York`; Total "$58.21"; Buy disabled while pending); `"switching to My address and back quotes each time (AC-13b)"`; `"Buy now sends the M the page shows"`; `"a quote over the budget shows Buy anyway, for whichever occasion is picked (AC-15)"`; `"after price_changed, the quoted figures are cleared and the next quote uses the fresh check"`; `"a refused quote shows its words and keeps the last figures"`.
- [ ] **Step 2: Run** `pnpm --filter web test _buy`; they fail.
- [ ] **Step 3: Make them pass.** `quoteGiftAction(form)`: zod (`kind`, `personId`, `itemId`, `checkId`, the ship-to fields via Task 3's `shipToOf`), `sessionUser()`, `personName()`, `deps()`, `quoteGift`; refusals through `words()`. `BuyInput` gains `shownMaxCents` (positive integer), passed to `buyGift`. Sheet: every `onChoose` calls `quoteGiftAction` (`putShipTo` plus `kind`, `personId`, `itemId`, the current `v.checkId`); a `quoted` state replaces `v.quote` and `v.neverMoreThanCents` in every figure, the button label and Buy now's `shownMaxCents`; it's cleared whenever `v.checkId` changes (a fresh view after a refusal); Buy is disabled while pending; a refusal shows as the `STAY` alerts do. Each occasion's over-budget line uses `budgetLine`'s formula (`list-buy.ts` ~1017): `ordered + total − budget`, shown when above 0.
- [ ] **Step 4: Run** `pnpm test`, `pnpm typecheck`, `pnpm lint`.
- [ ] **Step 5: Commit** `feat: the Buy sheet re-prices on each ship-to (ALL-215)`.

#### Task 7: Browser journey (AC-1, AC-3, AC-4, AC-13, AC-14) — after Task 6

**Files:** create `apps/web/e2e/list-buy-address.spec.ts` (fake Zinc, local Supabase, skipped with `E2E_BASE_URL`, like `list-buy.spec.ts`); modify `apps/web/e2e/gallery.shots.ts`.

- [ ] **Step 1: Write the journeys:** `"a buyer types Jordan's address on the Buy sheet, sees the Total change, keeps the note, and buys for Jordan"` (the order's `ship_to` `recipient`, its `max_charge_cents` equals the "never more than" read off the page, Jordan's row has the address); `"a buyer with no address in Settings sends it to themselves"` (`ship_to` `buyer`, Settings saved); `"the Buy sheet's row and dialog fit, light and dark"` tagged `@layout` (`phone-layout.ts`; screenshots into `e2e/screenshots/ALL-215/`). One gallery shot of the sheet with "Add <Name>'s address".
- [ ] **Step 2: Run** them on ALL-214 PR 2's branch; they fail. **Step 3:** `pnpm e2e -- list-buy-address list-buy direct-buy tax-by-address` on this branch; they pass.
- [ ] **Step 4: Commit** `test: Buy sheet address and pricing journeys (ALL-215)`.

#### Task 8: Docs [P]

- [ ] Edit, per the Principles check: `design/technical-design.md` §6.5b and §4.2; `design/decisions.md` T104, T115, T116; `design/ui.md`; `planning/ideas.md`; `design/plans/ALL-214-tax-estimate-by-address.md` (AC-12, "Which address", Out of scope: "Superseded by ALL-215"). After Task 7, `pnpm gallery` and republish the screens and emails page if the sheet is in it.
- [ ] Commit `docs: the Buy sheet asks for the address and prices at the ship-to (ALL-215)`.

### The PRs' E9 answers

- **PR 1, seen working:** `migrate` green on prod; the new columns stay null until PR 2. **Off:** nothing calls the new function; today's code runs unchanged.
- **PR 2, seen working:** `list_buy.checked` with `tax_source` `state` for people with addresses; `list_buy.quoted` after an address is typed; then AC-21's live check. **Off:** `tax_by_address_enabled` 0 (flat everywhere, AC-19); `list_buy_enabled` 0 (every Buy); or Vercel's instant rollback, which leaves the previous code on PR 1's schema. Orders already placed with a typed address are ordinary `recipient` or `buyer` orders.

## Before coding: consistency check

- [ ] Every acceptance criterion maps to a task and a test: AC-1, AC-1b (2, 4, 7); AC-2 (4); AC-3 (2, 3, 4, 7); AC-4 (2, 3, 7); AC-4b (2, 4); AC-5 (2, 3, 4); AC-6, AC-7, AC-7b, AC-9, AC-10 (2); AC-8 (accepted race; no test, scope freeze rule 2); AC-11 (4, 6); AC-12, AC-12b, AC-16, AC-19 (5a); AC-13 to AC-13c (1, 5b, 6, 7); AC-14, AC-14b (1, 5a, 6, 7); AC-14c (1, 5a, 6); AC-15 (5a, 6); AC-17 (5a, 5b); AC-18 (1, 5b, 6); AC-20 (5a, 5b); AC-21 (live check).
- [ ] Every task traces back to a story or criterion; Task 8 to principle 7.
- [ ] The merge order in Branches and order is followed, each step migrate-green on prod; Task 4 waits for ALL-214's Task 9, wave B for its Tasks 4, 5 and 8a.
- [ ] Adversarial review of the plan done (2026-12-04); blockers B1 to B3, should-fixes S1 to S5 and the nits applied above.

## Done: evidence on the ticket (T44)

- [ ] Tests added, shown failing first; suite counts, lint, typecheck and CI for both PRs; each PR's `migrate` green on prod in the merge order.
- [ ] Screenshots: the sheet's "Add <Name>'s address" row, the dialog with each form, the re-priced filled row (phone light and dark, desktop), and the approved mock-up.
- [ ] Live check (AC-21), or listed as **Still open**.
- [ ] Every acceptance-criteria box ticked with a pointer to its evidence.

## Review focus

1. **The shown M and the saved M.** Quotes landing out of order leave the check holding a different M from the page: Buy now refuses `price_changed` with fresh figures (AC-14c, Task 5a's reverse-order test); the sheet also disables Buy while a quote is pending (Task 6). A forged ship-to can only cause `price_changed`, never a charge above an M the server computed.
2. **A stale check after a refusal.** A fresh view brings a new check id; the quoted figures are cleared and the next quote uses it (Task 5b's old-id test, Task 6's sheet test).
3. **The shared-address leak (AC-17).** Typed addresses go through `destinationPlace`, which sets `sharedOwnerId` only for a shared destination (Tasks 5a and 5b's 78701 tests).
4. **The dialog loop and saving the wrong address.** A shared address answers `address_changed`, never `no_address` (AC-7); a refusal saves nothing (AC-6); a save over one made meanwhile is refused before the checks (AC-7, AC-7b). Task 2; Task 4's "never shows its form".
5. **Migration order and the stack.** An ALL-215 migration reaching prod before ALL-214's later one would be skipped by `db push`; the one merge order above prevents it, and PR 1 must leave today's code working (Task 1's 6-argument call test). Only SQL files are cherry-picked; generated files are regenerated after each rebase.
