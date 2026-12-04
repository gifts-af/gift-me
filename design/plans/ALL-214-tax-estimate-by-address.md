# ALL-214 Estimate tax from the recipient's state and from past orders, not a flat 8%: Spec and Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** every gift's estimated tax uses the best rate we have for the person's address: the real rate from our last order to that address, else that state's rate from a table in the database, else the flat setting when there's no address. Saving an address re-prices that person's open ideas with arithmetic only.

**Links:** [ALL-214](https://linear.app/allens-forever/issue/ALL-214); T115 part 2 (owner, 2026-12-04); revises T54's flat rate and `design/technical-design.md` §4.2; T23 (settings), T42 and T51 (no address leaves the app), T56 and T109 (the order cap), T61 and T88 (shared addresses), T104 and T111 (list and direct buy). Builds on ALL-213 (PR #285, `design/plans/ALL-213-ideas-before-address.md`).

## Spec: what it does

### How it works today

**Every estimate is a flat 8% of the item price.** `idea_tax_estimate_pct` (8, `20261117100000_idea_engine.sql`) is read in four places, each doing `round(price × pct / 100)`. Shipping is never taxed in the estimate.

| Where | What it prices | Code |
|---|---|---|
| Idea run | Every idea, list or AI | `packages/core/src/ideas.ts` `judgeCandidate` (~line 114) builds the total and the budget fit; `ideas/run.ts` `taxCents` (~519) fills `estTaxCents` for list ideas (~459) and AI ideas (`toKept`, ~707); the rate comes from `ideas/store.ts` settings (`taxPct`, ~167) |
| Saving ideas | — | `ideas/store.ts` (~514): `est_tax_cents`, `est_total_cents` (goods + Zinc's order fee) and `goods_cents` (price + shipping + tax) on `concierge.gift_ideas` |
| List buy and direct buy (T104, T111, ALL-207) | The Buy sheet's quote, then Buy now's re-check | `purchase/list-buy.ts` `priceGift` (~899–908), saved by `ideaFields` (~1160) through `buy_list_gift` / `buy_direct_gift` |
| Fix page re-quote | "Check today's price" on a failed gift | `purchase/replace.ts` `requote` (~165–206); saves the new total and goods, but leaves `est_tax_cents` as it was |

**Who reads the saved estimate.** Nothing re-prices an idea after it's saved, so these all read the same frozen figures:

- **Money:** `purchase/payer.ts` `ideaTotalCents` (wallet: `est_total_cents`; card: the charge on `goods_cents`) feeds `approve.ts` `approveAndBuy` → `capsForPayer` / `capsFor` (budget fit and each order's cap) and `shownTooLow` (a card buyer whose "never more than" rose gets `price_changed`; a wallet buyer's shown figure isn't checked). `approveAndBuy` prices the picks (step 3, ~331–341) **before** it reads where they ship (step 4, `destinationFor`, ~343). `approve_round` (its inner `approve_round_orders`, `20261204190000_direct_buy.sql`) writes the orders with those caps and doesn't touch the ideas' totals. The confirm screen (`confirm-screen.tsx`) adds up the picks' saved totals, works out the budget fit in the browser with `classifyTotal`, shows the server's `neverMoreThanCents`, and sends it as `shownMaxCents` only for a card buyer (`buyAction` in `app/rounds/actions.ts`). At placing, `place.ts` `recheckedCaps` sets each held order's cap to **min(saved cap, cap re-worked from the idea's current totals)**, so lowering a picked idea's estimate after approval would shrink its order's cap.
- **Budget:** `gift_ideas.over_budget` is set by the run (judged on the buyer's whole charge) and reset to `est_total_cents > budget` when ideas come back (`20261127140000_no_new_ideas.sql` ~314). `ideas/store.ts` `roundCeiling` uses the cheapest "too pricey" rejection's total.
- **Screens:** round screen and confirm screen (`rounds/approval.ts` ~714, `confirm-screen.tsx` "Price, shipping and tax"), fix screen, the Buy sheet (`app/_buy/sheet.tsx`, from the quote), Gift ideas (`ideas/read.ts` `onDemandIdeas`).
- **Emails:** the heads-up and reminders read the round's `proposed` ideas' `est_total_cents` when each is sent (`rounds/store.ts` `roundContext` ~681). Templates say "Prices include shipping and tax."

**What the real order reports.** `zinc/events.ts` (~463–487) and `zinc/orders.ts` `placedPrice` (~190, ~221) save `orders.subtotal_cents`, `shipping_cents`, `tax_cents` and `total_cents` from Zinc's `price_components`. Each part is optional; a malformed block logs `zinc.webhook_bad_price` and saves none. **On production (2026-12-04):** 2 placed orders, both with `tax_cents` and `subtotal_cents`; tax over subtotal was 6.52% and 6.51%. With shipping added to the base the wallet order drops to 4.49%, so shipping wasn't taxed there. Two orders prove the field arrives, not that it always does **[Verify]** as orders accrue.

**Where addresses live.**

- **The person's:** their own on `people` (saved by `people/store.ts` `saveAddress` from the person page, which also removes it; by `purchase/store.ts` `savePersonAddress` from the buy screen, after `approve_round` and before placing, ALL-213; by `add_person` for a new person). Or a linked list owner's, read through `shared_address_for_person`, which wins (`purchase/store.ts` `recipientAddress`, T61, T88).
- **The buyer's:** `account_addresses` (Settings), used for "My address".
- **An order's:** `orders.ship_to` (`recipient`, `buyer`, `other`, D38), `ship_city`, `ship_state` (buyer-visible), `address_source`, `address_owner_id`; the street and ZIP in `concierge.order_addresses`, server-only (RLS on, no policies). A shared address's snapshot is deleted after Zinc rejects it.
- **Gifts not going to the person:** `ship_to = 'buyer'` (My address, or typed as My address, ALL-213) and `'other'` (another address).

### Who it's for and what they can do

1. **A closer total:** as a buyer, the totals I see for a person (ideas, emails, the Buy sheet) use the tax where they live, so the budget fit and "never more than" are about right.
2. **Better after one order:** as a buyer who has sent a gift to an address, the next estimate for that address uses the tax the store actually charged.
3. **Updates when I add the address:** as a buyer who adds or changes a person's address, their open ideas re-price at once, with no new search and no cost.
4. **The buy screen matches where it ships:** as a buyer, when I type an address or change where a gift goes, the tax, total and "never more than" I see are for that place, and that's what I'm charged against.

### How the estimate works

**The rate, best first** (owner, 2026-12-04):

1. **Learned:** the buyer's own most recent order to the same state and 5-digit ZIP with status `placed`, `shipped` or `delivered`, and both `tax_cents` and `subtotal_cents` saved, `subtotal_cents > 0`. Rate = `tax_cents / subtotal_cents`. Used only within `tax_learned_tolerance_bps` (300, 3 points) of the state rate, so one untaxed item (clothing in Pennsylvania) or odd order can't set it. Computed on read, not stored.
2. **State:** `concierge.sales_tax_rates` for the address's state.
3. **Flat:** `idea_tax_estimate_pct` when there's no shippable address, or the state isn't in the table.

**Tax = round(item price × rate)**, the item price alone, as today. Shipping, fees and the totals built from tax are unchanged. One server function picks the rate for an address and one re-prices an idea at a rate; everything below calls those two.

**Which address** (owner, 2026-12-04):

- **Ideas, emails, the round screen and Gift ideas:** the person's current address (their own, or a list owner's shared one), else flat.
- **The buy screen:** the chosen ship-to once it's known (below).
- **The fix page's re-quote:** the failed order's own address, which the new order keeps.
- **The Buy sheet** (list buy and direct buy): the person's address, as for ideas. Its quote is fixed when it's checked and saved on the check row (`list_buy_checks`, "Most you'll pay"), so re-pricing for its ship-to isn't free. It comes with the sheet's own address-in-place ticket, ALL-215.

### The buy screen re-prices for where it ships

When the buyer taps "Ship here" with an address typed, or switches between the person, "My address" and another address, the tax, each total, the Total, "never more than" and the budget line all change to that destination's rate, before Buy now. Approval then prices at the same destination, so the figure the buyer last saw is the one it checks.

- **Getting the figures: quotes from the server, sent ahead where it can.** The page loads with the server's quote for each destination it already knows: the person's address (if any) and the buyer's Settings address (if any). Each quote carries every pick's total and goods, the Total and `neverMoreThanCents`, so switching between them needs no call. A typed address (person, My address or another) is quoted by one server action, `quoteAction(roundId, ideaIds, shipTo)`, called when the buyer taps "Ship here". It reads nothing from Zinc or the AI and records no cost. **Why not send the rate table to the page:** the browser would then need its own copy of the tax, card-charge and cap maths, a second pricing function to keep in step. The learned rate also can't go to the page, because the buyer's past order ZIPs include list owners' shared addresses, which the buyer must never see (T61, D38). One call per typed address, on a tap the buyer already makes, is the price of one pricing function **[Claude's call]**.
- **Approval prices at the destination.** `approveAndBuy` reads the destination first (step 4 before step 3), re-prices each pick's tax at that destination's rate, and runs the budget fit, the caps and the shown check on those totals. `approve_round` saves those totals on the picked ideas (`est_tax_cents`, `est_total_cents`, `goods_cents`, as optional fields on each order, the way `replace_failed_order` takes `new_total_cents`), in the same transaction as the orders. So placing's cap re-check (min of saved cap and re-worked cap) works from the same figures and can't shrink the cap.
- **The cap and the card hold follow.** Each pick's cap is worked out from the re-priced total as today (T56; card: goods + `order_price_margin_pct`, T109), and `max_charge_cents` (the card hold) follows from it in SQL, so it equals the "never more than" shown.
- **The shown check covers both payers.** The page sends `shownMaxCents` for a wallet buyer too. If approval's figure is higher (a rate, fee or price changed on the server since the quote), nothing is bought and the new figure comes back, as `price_changed` does today; a lower one goes through at the lower cap.
- **Budget.** The screen's fit, "over budget" line, "Buy anyway" and the over-the-allowance block use the re-priced Total; the server's `capsFor` uses the same totals, so a re-price that crosses the budget asks to confirm and one past the allowance is refused `over_budget`.

Once the purchase is accepted and a typed person address is saved, that person's *other* open ideas re-price (below).

**Re-pricing on save.** After an address is saved on a person (person page, add, remove, or the buy screen), every `proposed` idea for that buyer and person, whether on Gift ideas (no round) or in a round that's `generating`, `awaiting_approval`, `needs_attention` or `ordered`, gets `est_tax_cents`, `est_total_cents` and `goods_cents` moved by the same tax difference, and `over_budget` worked out the way the idea run judges it (the buyer's whole charge against the round's budget). Ideas that are `selected` (on an order) or `rejected` are never touched, so no order's cap changes. No idea run, AI or Zinc call, and no cost recorded. A re-price that fails is logged and never fails the address save.

### Acceptance criteria

Money criteria run against the local database (local-db Vitest or pgTAP, E5); Zinc and the AI are mocked.

| # | Given | When | Then |
|---|---|---|---|
| AC-1 | A person with their own Texas address, no order to that ZIP, `tax_by_address_enabled` 1 | The idea run keeps an idea priced $50.00 | `est_tax_cents` 410 (8.20%), and `est_total_cents` and `goods_cents` include it |
| AC-2 | The same person linked to a list whose owner shares a Washington address | The idea run keeps that idea | `est_tax_cents` 479 (9.57%) |
| AC-3 | A person with no address | The idea run keeps that idea | `est_tax_cents` 400 (`idea_tax_estimate_pct` 8) |
| AC-4 | The buyer's latest delivered order to the person's state and ZIP: subtotal $40.00, tax $3.10 (7.75%; Texas 8.20%) | An idea priced $20.00 is kept | `est_tax_cents` 155 (7.75%) |
| AC-5 | As AC-4, but that order's tax was $0, or 12% | The idea is kept | The state rate is used (outside 3 points). A `failed`, `cancelled` or `refunded` order, one missing `tax_cents` or `subtotal_cents`, another buyer's order, and an order to a different ZIP in the same state are each ignored |
| AC-6 | Two qualifying orders to the same ZIP | The idea is kept | The later one's rate is used |
| AC-7 | An Oregon address | The idea is kept | `est_tax_cents` 0 |
| AC-8 | A person with no address: `proposed` ideas in an `awaiting_approval` round and on Gift ideas, a `selected` idea on an order and a `rejected` one | The buyer saves a California address on the person page | Each `proposed` idea's three totals move by the same tax difference (9.03% against 8%) and `over_budget` is re-worked; the `selected` and `rejected` ideas, and every order's `max_price_cents` and `max_charge_cents`, are unchanged; no AI or Zinc call and no cost row |
| AC-9 | The confirm screen, wallet buyer, one pick priced $50.00 with no shipping (Zinc fee $1.00), the person with no address, the buyer's Settings address in Texas | It loads | Total $55.00 (flat 8%) |
| AC-9b | The same screen | The buyer types a New York address for the person and taps "Ship here" | One `quoteAction` call; tax $4.27, Total $55.27, and "never more than" re-worked from it |
| AC-9c | The same screen | The buyer switches to "My address" | Total $55.10 (Texas 8.20%), with no server call |
| AC-9d | The same screen | The buyer switches back to the person | Total $55.27 again, with no server call |
| AC-9e | The same screen | The buyer types an Oregon address instead | Tax $0.00, Total $51.00 |
| AC-9f | A pick priced $90.00 with no shipping, budget $98.50, `over_budget_pct` 10: $98.20 at 8%, within | The buyer types a Louisiana address (10.13%) | Total $100.12; the screen says it's over budget and shows "Buy anyway"; Buy now without confirming is refused `needs_confirmation`, nothing ordered |
| AC-9g | The same pick with a $90.00 budget: $98.20 is over but within the $99.00 allowance | The buyer types the Louisiana address | Total $100.12 is past the allowance: the screen can't buy, and a forged Buy now is refused `over_budget` |
| AC-9h | A round with two `proposed` ideas, the person with no address | The buyer types a New York address and buys one (ALL-213 AC-6c) | The order's cap and the bought idea's saved totals are at 8.54%, and placing doesn't lower the cap; after the address is saved, the other idea re-prices at 8.54% |
| AC-10 | A round with a $100 budget, an idea at $99.50 at 8% | The address saved re-prices it to $101 | It's marked over budget; buying it asks to confirm going over, or is refused `over_budget` past the allowance, as today. The heads-up already sent is unchanged; the next reminder shows the new total |
| AC-11 | The confirm screen, card buyer, person with no address | The buyer types a New York address, taps "Ship here", then Buy now | Approval doesn't refuse `price_changed`; the order's `max_price_cents` and `max_charge_cents` match the "never more than" shown for New York |
| AC-11b | A card or wallet buyer's screen quoted at Texas 8.20%; Texas's row is then raised to 900 | Buy now | Refused `price_changed` with the higher figure, nothing ordered, and the screen shows the new figure. Lowered instead, it goes through at the lower cap |
| AC-12 | A Buy sheet for a person with a Tennessee address (list buy and direct buy), whatever ship-to is chosen | Buy now re-checks the price | Both quotes use 9.61%; an unchanged item price never refuses `price_changed` |
| AC-13 | A failed order shipped to the buyer in Louisiana, for a person in Oregon | "Check today's price" | The re-quote uses Louisiana's rate, and `est_tax_cents` is saved with the new total |
| AC-14 | `tax_by_address_enabled` 0 | Ideas are made, quotes priced, an address saved | Every estimate uses `idea_tax_estimate_pct`; saving an address re-prices nothing |
| AC-15 | Texas's row changed to 850 with an `update`, no deploy | The next idea run | It uses 8.50% |
| AC-16 | Any of the above | The run, the quote or the re-price | No state, ZIP or street reaches the AI prompt, a Zinc call or an event; events carry ids and `tax_source` (`learned`, `state`, `flat`) only. A signed-in user can't read `sales_tax_rates` |
| AC-17 | A re-price whose database call fails | An address is saved | The address is saved, the page succeeds, `ideas.reprice_failed` is logged with ids |
| AC-18 | A fresh `db reset` | — | `sales_tax_rates` has 51 rows matching the appendix |

### Out of scope

- **Items a state taxes less or not at all** (clothing, groceries, some books). The learned rate's 3-point band keeps one such order from skewing the next estimate; the cap covers the rest.
- **An outside tax service** or a per-ZIP rate table (owner: no service, T42, T51).
- **Re-pricing when a list owner changes or stops sharing their address, or a person is linked or unlinked.** Rare; the lists module would have to call into the concierge (T19). Those ideas keep their estimate until the next run; the cap bounds it. One line in `planning/ideas.md` > Parked.
- **The Buy sheet pricing at its chosen ship-to:** ALL-215, with the sheet's own address-in-place step.
- **Rejected ideas' totals** in `roundCeiling` stay as priced.

### Open questions

None.

## What was decided, and why

| Question | Answer | Why |
|---|---|---|
| The rate order | Learned, then state, then flat (owner, 2026-12-04) | Best information first; flat only with no address |
| The state figure | Average combined state and local rate, Tax Foundation midyear 2026 **[Claude's call]** | One current, published, population-weighted figure per state; the learned rate refines it |
| Units | Basis points (`820` = 8.20%) in an integer column **[Claude's call]** | Whole numbers, like money in cents; exact for two-decimal rates |
| Taxable base | Item price only, for the estimate and the learned rate (`tax / subtotal`) **[Claude's call]** | Matches today's estimate, and the one production order with shipping shows shipping untaxed |
| "Same address" for the learned rate | The same buyer, state and 5-digit ZIP, not the exact street (owner, 2026-12-04) | Tax follows the ZIP's jurisdiction, and it survives "Apt 2" vs "#2" |
| Learned rate's sanity bound | Within `tax_learned_tolerance_bps` (300) of the state rate, else ignored (owner, 2026-12-04) | One untaxed or odd item can't set an absurd rate. Cost: Alaska towns well above its 1.82% average fall back to the state rate |
| Learned: whose orders | The buyer's own only **[Claude's call]** | No rate learned from another account's orders (privacy by default) |
| Learned: stored or on read | On read, one query per estimate **[Claude's call]** | No new column to keep in step; a handful of orders per buyer |
| Which address drives it | Ideas, emails, the round screen and Gift ideas: the person's current address, else flat. The buy screen: the chosen ship-to once known. The fix page's re-quote: the failed order's address (owner, 2026-12-04). The Buy sheet: the person's address until ALL-215 **[Claude's call]** | Each figure uses the best address known at that moment; the buy screen's total is what the buyer is charged against. The Buy sheet's quote is saved at the check, so re-pricing it for its ship-to isn't free |
| The buy screen gets re-priced figures how | Quotes from the server: sent with the page for the destinations it knows, one `quoteAction` call for a typed address **[Claude's call]** | One pricing function, on the server. A rate table in the page would need the cap and card maths copied to the browser, and the learned rate would expose list owners' ZIPs (T61, D38) |
| Approval at the destination | Prices at the chosen destination, checks the shown figure for both payers, and saves the re-priced totals on the picked ideas with the orders **[Claude's call]** | The buyer is charged against what they saw; placing's cap re-check reads the same totals, so it can't shrink the cap |
| Which ideas re-price | `proposed` ideas of that buyer and person, on Gift ideas or in an open round; never `selected` **[Claude's call]** | A selected idea's totals feed its order's cap re-check at placing; changing them would move a cap the buyer already agreed to |
| Pushed over budget by a re-price | Marked over budget; approval's existing confirm or refusal applies **[Claude's call]** | No new rule; the buyer sees it before buying |
| Emails already sent | Left as they are; later emails read the new totals **[Claude's call]** | Emails are records; the next one is right |
| Re-price on a shared address change | Not built (Out of scope) **[Claude's call]** | Rare, and it crosses the lists boundary (T19) |
| Off switch | `tax_by_address_enabled` (1); 0 = the flat rate everywhere **[Claude's call]** | E7: a money estimate gets a switch, not only a rollback |
| Refreshing the table | Twice a year when the Tax Foundation publishes (January, July), by a data-only migration; an urgent fix is an `update` as the admin account, then the same migration **[Claude's call]** | The repo stays the source; no deploy needed to correct one row (T23) |

## Principles check

- **Simplest version?** No tax service, no per-ZIP table, no stored learned rate, no re-pricing on shared-address changes, and the Buy sheet waits for ALL-215. One new table, two settings, one rate function and one re-price function on the server, one new server action for a typed address.
- **Hard-coded values?** New: table `concierge.sales_tax_rates` (51 rows); settings `tax_by_address_enabled` (1) and `tax_learned_tolerance_bps` (300). `idea_tax_estimate_pct` (8) stays as the fallback.
- **Product boundaries?** All in the concierge module and `packages/core` (the rate becomes an input to `judgeCandidate`). The shared address is read through `shared_address_for_person`, as today. Nothing in lists changes.
- **New personal data?** None stored. A typed address is sent to `quoteAction` and used only to pick a rate; it's saved only by the buy, as in ALL-213 (T42), and only totals go back to the page. The idea run, the Buy sheet's quote and the re-price now read the person's state and ZIP (and the buyer's past order ZIPs, server-side) to pick a rate. Nothing leaves the app: not the AI prompt, not Zinc, not events (AC-16). This revises ALL-27 AC-21 ("the idea run never reads the address") for the state and ZIP only.
- **Scope freeze:** polishing what's live is outside the freeze (planning decision 70); a normal ticket.
- **Docs and decisions** that need updating: `design/technical-design.md` §4.2 (the estimate) and §6.3 (the run reads state and ZIP); T115 in `design/decisions.md` (ALL-214 built) and T54's flat-rate line; a row in `design/operations.md` for the switch and the refresh; `design/database-map.html` via `pnpm db:map`, with a lane for the new table in `apps/web/scripts/db-map/layout.json`; `planning/ideas.md` > Parked (shared-address re-price).

**The table.** `concierge.sales_tax_rates`: `state_code text primary key` (one of `US_STATES`), `combined_rate_bps integer not null check (0 to 2000)`, `source text not null` (e.g. "Tax Foundation, midyear 2026"), `effective_on date not null`, `updated_at timestamptz` (the shared `set_updated_at` trigger). RLS on, no policies, `service_role` only, like `app_settings`. Seeded by the migration that creates it. The same migration lets `approve_round` take each pick's re-priced totals as optional fields; without them it behaves as today, so old code keeps working after a rollback (E7).

## Plan

Written after the spec's adversarial review.

## Appendix: the seed

**Source:** Tax Foundation, "State and Local Sales Tax Rates, Midyear 2026", Abir Mandal, published 2026-07-06, rates as of 2026-07-01 (https://taxfoundation.org/data/all/state/2026-sales-tax-rates-midyear/). Local rates are population-weighted by ZIP. The seed is the published combined rate.

- **No statewide sales tax:** Alaska, Delaware, Montana, New Hampshire, Oregon. Only **Alaska** has local sales taxes (average 1.82%, up to 7.85%).
- **[Verify]** Louisiana: the article's text says 10.11%, its table 10.13%. Missouri: 4.23 + 4.22 = 8.45, published 8.44. New Jersey: the negative local average is Salem County's half-rate zone.
- **[Verify]** The table was transcribed by a tool from the page; check each row against the source in the plan review.

| State | Code | State rate | Avg. local | Combined | Seed (bps) |
|---|---|---|---|---|---|
| Alabama | AL | 4.00% | 5.46% | 9.46% | 946 |
| Alaska | AK | 0.00% | 1.82% | 1.82% | 182 |
| Arizona | AZ | 5.60% | 2.94% | 8.54% | 854 |
| Arkansas | AR | 6.50% | 2.98% | 9.48% | 948 |
| California | CA | 7.25% | 1.78% | 9.03% | 903 |
| Colorado | CO | 2.90% | 4.99% | 7.89% | 789 |
| Connecticut | CT | 6.35% | 0.00% | 6.35% | 635 |
| Delaware | DE | 0.00% | 0.00% | 0.00% | 0 |
| District of Columbia | DC | 6.00% | 0.00% | 6.00% | 600 |
| Florida | FL | 6.00% | 0.98% | 6.98% | 698 |
| Georgia | GA | 4.00% | 3.56% | 7.56% | 756 |
| Hawaii | HI | 4.00% | 0.50% | 4.50% | 450 |
| Idaho | ID | 6.00% | 0.03% | 6.03% | 603 |
| Illinois | IL | 6.25% | 2.73% | 8.98% | 898 |
| Indiana | IN | 7.00% | 0.00% | 7.00% | 700 |
| Iowa | IA | 6.00% | 0.94% | 6.94% | 694 |
| Kansas | KS | 6.50% | 2.21% | 8.71% | 871 |
| Kentucky | KY | 6.00% | 0.00% | 6.00% | 600 |
| Louisiana | LA | 5.00% | 5.13% | 10.13% | 1013 |
| Maine | ME | 5.50% | 0.00% | 5.50% | 550 |
| Maryland | MD | 6.00% | 0.00% | 6.00% | 600 |
| Massachusetts | MA | 6.25% | 0.00% | 6.25% | 625 |
| Michigan | MI | 6.00% | 0.00% | 6.00% | 600 |
| Minnesota | MN | 6.88% | 1.26% | 8.14% | 814 |
| Mississippi | MS | 7.00% | 0.06% | 7.06% | 706 |
| Missouri | MO | 4.23% | 4.22% | 8.44% | 844 |
| Montana | MT | 0.00% | 0.00% | 0.00% | 0 |
| Nebraska | NE | 5.50% | 1.48% | 6.98% | 698 |
| Nevada | NV | 6.85% | 1.39% | 8.24% | 824 |
| New Hampshire | NH | 0.00% | 0.00% | 0.00% | 0 |
| New Jersey | NJ | 6.63% | -0.02% | 6.60% | 660 |
| New Mexico | NM | 4.88% | 2.80% | 7.68% | 768 |
| New York | NY | 4.00% | 4.54% | 8.54% | 854 |
| North Carolina | NC | 4.75% | 2.35% | 7.10% | 710 |
| North Dakota | ND | 5.00% | 2.09% | 7.09% | 709 |
| Ohio | OH | 5.75% | 1.54% | 7.29% | 729 |
| Oklahoma | OK | 4.50% | 4.56% | 9.06% | 906 |
| Oregon | OR | 0.00% | 0.00% | 0.00% | 0 |
| Pennsylvania | PA | 6.00% | 0.34% | 6.34% | 634 |
| Rhode Island | RI | 7.00% | 0.00% | 7.00% | 700 |
| South Carolina | SC | 6.00% | 1.49% | 7.49% | 749 |
| South Dakota | SD | 4.20% | 1.91% | 6.11% | 611 |
| Tennessee | TN | 7.00% | 2.61% | 9.61% | 961 |
| Texas | TX | 6.25% | 1.95% | 8.20% | 820 |
| Utah | UT | 6.10% | 1.32% | 7.42% | 742 |
| Vermont | VT | 6.00% | 0.43% | 6.43% | 643 |
| Virginia | VA | 5.30% | 0.47% | 5.77% | 577 |
| Washington | WA | 6.50% | 3.07% | 9.57% | 957 |
| West Virginia | WV | 6.00% | 0.60% | 6.60% | 660 |
| Wisconsin | WI | 5.00% | 0.72% | 5.72% | 572 |
| Wyoming | WY | 4.00% | 1.39% | 5.39% | 539 |
