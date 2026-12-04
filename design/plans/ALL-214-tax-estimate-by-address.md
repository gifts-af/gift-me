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

1. **Learned:** the buyer's own most recent order to the same state and 5-digit ZIP with status `placed`, `shipped` or `delivered`, and both `tax_cents` and `subtotal_cents` saved, `subtotal_cents > 0`. Rate in basis points = round(`tax_cents` × 10000 / `subtotal_cents`). Used only when it's within `tax_learned_tolerance_bps` (300) of the state rate, both in basis points, so one untaxed item (clothing in Pennsylvania) or odd order can't set it. Computed on read, not stored; an idea run reads it once per person, not per idea.
   **Shared addresses teach only themselves** (owner, 2026-12-04; T61, D38, principle 6). An order to a list owner's shared address (`address_source` `'shared'`) teaches a rate only for that same owner's shared address (matching `address_owner_id`). Any other address (typed at the buy, the person's own, "My address", another address) learns only from orders whose `address_source` isn't `'shared'`. So no buyer can learn anything about a list owner's ZIP by typing ZIPs and watching totals.
2. **State:** `concierge.sales_tax_rates` for the address's state.
3. **Flat:** `idea_tax_estimate_pct` when there's no shippable address, or the state isn't in the table.

**Tax = round(`price_cents` × rate_bps / 10000)**, on the item price alone, as today. The flat setting counts as `idea_tax_estimate_pct` × 100 basis points.

**Rounding, everywhere:** integer maths, halves rounded up, the same in TypeScript and SQL: `(a × b + d / 2) div d` for whole, non-negative `a`, `b` and `d`. That gives tax = `(price_cents × rate_bps + 5000) div 10000` (so $50.00 at 957 is 479) and learned rate = `(tax_cents × 10000 + subtotal_cents div 2) div subtotal_cents`. Every figure in this spec follows it.

Shipping, fees and the totals built from tax are unchanged. One server function picks the rate for an address and one re-prices at a rate; everything below calls those two.

**Which address** (owner, 2026-12-04):

- **Ideas, emails, the round screen and Gift ideas:** the person's current address (their own, or a list owner's shared one), else flat.
- **The buy screen:** the chosen ship-to once it's known (below).
- **The fix page's re-quote:** the address the re-buy will actually ship to (owner, 2026-12-04). `replace.ts` works out the destination first (`replacementDestination`), then prices at it: a failed order that shipped to the person re-reads the person's current address; one that shipped to the buyer or another address uses its saved snapshot; a ship-to the page sends overrides both. `replace_failed_order` takes the new tax with the new total, so `est_tax_cents` is saved with it.
- **The Buy sheet** (list buy and direct buy): the person's address, as for ideas. Its quote is fixed when it's checked and saved on the check row (`list_buy_checks`, "Most you'll pay"), so re-pricing for its ship-to isn't free. It comes with the sheet's own address-in-place ticket, ALL-215.

### The buy screen re-prices for where it ships

**For card buyers** (owner, 2026-12-04: every production account pays by card). When the buyer taps "Ship here" with an address typed, or switches between the person, "My address" and another address, the tax, each gift's figure (`goodsFor`), the Total (the whole charge), "never more than", the (i) breakdown's `capGoodsCents` and the budget line all change to that destination's rate, before Buy now. Approval then prices at the same destination, so the figure the buyer last saw is the one it checks, and the card hold (`max_charge_cents`) equals the "never more than" shown.

**A wallet buyer's screen and buy are unchanged:** the page shows the saved estimate, calls no quote on a ship-to switch, sends no `shownMaxCents`, and approval buys at the saved estimate as today (owner, 2026-12-04). No new check is added for wallet buyers.

- **Getting the figures: one server action, on every change.** A card buyer's page loads with the server's quote for the default ship-to (the person's address, when there is one; with none, the saved flat-rate figures until one is typed). Every "Ship here" and every switch of ship-to calls `quoteAction(roundId, ideaIds, shipTo)`, which returns each pick's tax, goods and charge, the Total, `capGoodsCents` and `neverMoreThanCents`. One code path for every destination, rather than quotes sent ahead for the known ones (principle 1) **[Claude's call]**. **Why not send the rate table to the page:** the browser would need its own copy of the tax, card-charge and cap maths, a second pricing function to keep in step. The learned rate also can't go to the page, because the buyer's past order ZIPs include list owners' shared addresses, which the buyer must never see (T61, D38).
- **`quoteAction`'s guards (E4).** It takes the user from the session and validates the form with zod, as `buyAction` does. Someone else's round is `not_found`, and ideas not on that round are `bad_ideas`, as `approveAndBuy` answers them. A typed address must pass `checkAddress`; a typed person address while a list owner shares one is refused `no_address`, exactly as `destinationFor` refuses it. A wallet buyer is refused `not_card`. It makes no Zinc, AI or other vendor call and records no cost: one read of the round, its ideas, the payer and the rate, so repeated calls cost nothing but a database read.
- **Approval checks the quote the screen showed (card buyers).** The page sends that quote's `neverMoreThanCents` as `shownMaxCents` with Buy now, as it does today. For a card buyer, `approveAndBuy` reads the destination first (step 4 before step 3), re-prices each pick at that destination's rate with the same function `quoteAction` uses, runs the budget fit and caps on those charges, and compares its "never more than" with `shownMaxCents`. Higher (a rate, fee or price changed on the server since the quote): nothing is bought and the new figure comes back as `price_changed`, as today. The same or lower: it goes through at the lower cap. A wallet buyer's approval prices from the saved estimate, as today.
- **The re-priced totals are saved with the orders.** `approve_round` takes each pick's `est_tax_cents`, `est_total_cents` and `goods_cents` as optional fields on its order, the way `replace_failed_order` takes `new_total_cents`, and saves them on the idea in the same transaction. It refuses figures that don't add up: tax below 0, goods not equal to the idea's `price_cents` + `est_shipping_cents` + tax, or a total not equal to goods + the fee already in the idea's total (`est_total_cents` − `goods_cents`). So placing's cap re-check (`place.ts` `recheckedCaps`: min of saved cap and re-worked cap) works from the same figures and can't shrink the cap.
- **The cap and the card hold follow.** Each pick's cap is worked out from the re-priced charge as today (T56, T109: goods + `order_price_margin_pct`, `capsForPayer`), and `max_charge_cents` (the card hold) follows from it in SQL, so it equals the "never more than" shown.
- **A held order placed later.** An order held (funds, setup, address) and placed after the person's address changed ships to the new address but keeps the cap it was approved with. That's money-safe; if the new state's tax pushes the price past it, Zinc refuses it and the fix page takes over (price went up).
- **Budget.** The screen's fit, "over budget" line, "Buy anyway" and the over-the-allowance block use the re-priced Total; the server's `capsFor` uses the same totals, so a re-price that crosses the budget asks to confirm and one past the allowance is refused `over_budget`.

Once the purchase is accepted and a typed person address is saved, that person's *other* open ideas re-price (below).

**Re-pricing on save.** After an address is saved on an existing person (the person page, removing it, or the buy screen; a new person from `add_person` has no ideas), one SQL `update … where status = 'proposed'` re-prices every `proposed` idea for that buyer and person, on Gift ideas (no round) or in a round that's `generating`, `awaiting_approval`, `needs_attention` or `ordered`. It computes the new tax from `price_cents` at the new rate, sets `est_tax_cents`, `goods_cents` (price + shipping + tax) and `est_total_cents` (goods + the fee already in it), and, for an idea in a round, re-works `over_budget` the way the idea run judges it (the buyer's whole charge against the round's budget). An idea on Gift ideas keeps its `over_budget` until the next run: the run judged it against the next occasion's budget, which isn't saved anywhere SQL can read **[Claude's call]**. Because it's one statement filtered on `proposed`, an approval committing at the same moment can never have its `selected` idea overwritten: Postgres re-checks the filter after the row lock, so placing's cap re-check never sees a changed total. No idea run, AI or Zinc call, and no cost recorded. A re-price that fails is logged and never fails the address save.

**An idea run that overlaps a save.** The run prices with the rate it read when it started. After `save_ideas`, it calls the same re-price for its person, so an address saved during the run is caught. **Why not re-read the rate at save time:** the rate also decides which ideas the run keeps and whether each is over budget (`judgeCandidate`), so re-reading it means re-judging, not one line; and leaving `generating` rounds out of the re-price would miss the same case **[Claude's call]**.

### Acceptance criteria

Money criteria run against the local database (local-db Vitest or pgTAP, E5); Zinc and the AI are mocked.

| # | Given | When | Then |
|---|---|---|---|
| AC-1 | A person with their own Texas address, no order to that ZIP, `tax_by_address_enabled` 1 | The idea run keeps an idea priced $50.00 | `est_tax_cents` 410 (8.20%), and `est_total_cents` and `goods_cents` include it |
| AC-2 | The same person linked to a list whose owner shares a Washington address | The idea run keeps that idea | `est_tax_cents` 479 (9.57%) |
| AC-3 | A person with no address | The idea run keeps that idea | `est_tax_cents` 400 (`idea_tax_estimate_pct` 8) |
| AC-4 | The buyer's latest delivered order to the person's state and ZIP: subtotal $40.00, tax $3.10 (7.75%; Texas 8.20%) | An idea priced $20.00 is kept | `est_tax_cents` 155 (7.75%) |
| AC-5 | As AC-4, but that order's tax was $0 (0 bps), or $4.80 (1200 bps) | The idea is kept | The state rate is used (outside 3 points). A `failed`, `cancelled` or `refunded` order, one missing `tax_cents` or `subtotal_cents`, another buyer's order, and an order to a different ZIP in the same state are each ignored |
| AC-6 | Two qualifying orders to the same ZIP | The idea is kept | The later one's rate is used |
| AC-7 | An Oregon address | The idea is kept | `est_tax_cents` 0 |
| AC-8 | A person with no address: `proposed` ideas in an `awaiting_approval` round and on Gift ideas, a `selected` idea on an order and a `rejected` one | The buyer saves a California address on the person page | Each `proposed` idea's three totals move by the same tax difference (9.03% against 8%) and `over_budget` is re-worked; the `selected` and `rejected` ideas, and every order's `max_price_cents` and `max_charge_cents`, are unchanged; no AI or Zinc call and no cost row |
| AC-9 | The confirm screen, card buyer, a round with no budget, one pick priced $50.00 with no shipping, the person with no address, the buyer's Settings address in Texas; fees at the seeded settings (margin 45¢, Zinc 100¢, card 2.9% + 30¢) | It loads | The gift's figure (`goodsFor`) $54.00 (flat 8%), Total $57.42, "never more than" $57.42 (no budget: the cap is the Total) |
| AC-9b | The same screen | The buyer types a New York address for the person and taps "Ship here" | One `quoteAction` call; tax $4.27, gift $54.27, Total $57.70; "never more than" and `capGoodsCents` re-worked from it by `capsForPayer` |
| AC-9c | The same screen | The buyer switches to "My address" | One `quoteAction` call; gift $54.10, Total $57.52 (Texas 8.20%) |
| AC-9d | The same screen | The buyer switches back to the person | One `quoteAction` call; Total $57.70 again |
| AC-9e | The same screen | The buyer types an Oregon address instead | Tax $0.00, gift $50.00, Total $53.30 |
| AC-9f | Card buyer, a pick priced $90.00 with no shipping, budget $102.00, `over_budget_pct` 10: Total $101.91 at 8%, within | The buyer types a Louisiana address (10.13%) | Tax $9.12, Total $103.89; the screen says it's over budget and shows "Buy anyway"; Buy now without confirming is refused `needs_confirmation`, nothing ordered |
| AC-9g | The same pick with a $93.00 budget: $101.91 is over but within the $102.30 allowance | The buyer types the Louisiana address | Total $103.89 is past the allowance: the screen can't buy, and a forged Buy now is refused `over_budget` |
| AC-9h | Card buyer, a round with two `proposed` ideas, the person with no address | The buyer types a New York address and buys one (ALL-213 AC-6c) | The order's `max_price_cents` and `max_charge_cents` and the bought idea's saved totals are at 8.54%, and placing doesn't lower the cap; after the address is saved, the other idea re-prices at 8.54% |
| AC-9w | Wallet buyer, one pick priced $50.00 with no shipping saved at the flat 8% ($55.00 with Zinc's $1.00 fee), the person with no address | The buyer types a New York address, taps "Ship here", then Buy now | No `quoteAction` call; the screen still shows $55.00; no `shownMaxCents` is needed; the order's cap is worked from the saved $55.00, and the bought idea's totals stay at 8% (it's `selected`, so the address save doesn't re-price it) |
| AC-10 | Card buyer, a round with a $102.00 budget, `over_budget_pct` 10; an idea priced $90.00 with no shipping at 8%: Total $101.91, within | A California address (9.03%) is saved on the person | Tax $8.13, goods $98.13, `est_total_cents` $99.13, whole charge $102.87: it's marked over budget; buying it asks to confirm going over, or is refused `over_budget` past the allowance, as today. The heads-up already sent is unchanged; the next reminder shows the new total |
| AC-11 | The confirm screen, card buyer, person with no address | The buyer types a New York address, taps "Ship here", then Buy now | Approval doesn't refuse `price_changed`; the order's `max_price_cents` and `max_charge_cents` (the card hold) match the `capGoodsCents` and "never more than" shown for New York |
| AC-11b | A card buyer's screen quoted at Texas 8.20%; Texas's row is then raised to 900 | Buy now | Refused `price_changed` with the higher figure, nothing ordered, and the screen shows the new figure. Lowered instead, it goes through at the lower cap |
| AC-12 | A Buy sheet for a person with a Tennessee address (list buy and direct buy), whatever ship-to is chosen | Buy now re-checks the price | Both quotes use 9.61%; an unchanged item price never refuses `price_changed` |
| AC-13 | Card buyer. Failed order A (`price_up`) shipped to the person, whose own address has since changed from Oregon to Louisiana; failed order B (`price_up`) shipped to the buyer's Texas address | "Check today's price", then Buy, on each | A re-quotes at Louisiana 10.13% (the person's address re-read) and B at Texas 8.20% (the order's saved snapshot); the figure shown is the figure Buy checks. Buy saves the re-quote's tax as `est_tax_cents` with the new `est_total_cents` and `goods_cents`, through `replace_failed_order`'s `new_tax_cents`. A re-buy with a ship-to sent by the page prices at that ship-to |
| AC-14 | `tax_by_address_enabled` 0 | Ideas are made, quotes priced, an address saved | Every estimate uses `idea_tax_estimate_pct`; saving an address re-prices nothing |
| AC-15 | Texas's row changed to 850 with an `update`, no deploy | The next idea run | It uses 8.50% |
| AC-16 | Any of the above | The run, the quote or the re-price | No state, ZIP or street reaches the AI prompt, a Zinc call or an event; events carry ids and `tax_source` (`learned`, `state`, `flat`) only. A signed-in user can't read `sales_tax_rates` |
| AC-17 | A re-price whose database call fails | An address is saved | The address is saved, the page succeeds, `ideas.reprice_failed` is logged with ids |
| AC-18 | A fresh `db reset` | — | `sales_tax_rates` has 51 rows matching the appendix |
| AC-19 | Real database: an approval holding an idea's row as `approve_round` marks it `selected`, and an address save re-pricing the same person in a second connection | Both commit | The `selected` idea keeps the totals approval saved, its order's cap is unchanged after placing, and the round's other `proposed` ideas are re-priced |
| AC-20 | `quoteAction` with another user's round; with an idea from another round; with a typed address that fails `checkAddress`; with a typed person address while a list owner shares one; from a wallet buyer | It's called | `not_found`; `bad_ideas`; `no_address`; `no_address`; `not_card`. Nothing is saved, and no Zinc, AI or cost row is made |
| AC-21 | Real database: `approve_round` called with a pick whose tax is -1, whose goods ≠ price + shipping + tax, or whose total ≠ goods + the fee already in the idea's total | It runs | Refused, no order written, the idea unchanged |
| AC-22 | An idea run started at the flat rate; a Texas address saved on the person before the run saves its ideas | The run saves | Its ideas end at Texas 8.20% |
| AC-23 | Rounding | Tax for $50.00 at 957, and the learned rate for $3.10 on $40.00 | 479 and 775 in both TypeScript and SQL |
| AC-24 | Real database, privacy (T61, D38): the buyer's delivered order to list owner O's shared address in Austin, TX 78701, tax $3.10 on $40.00 (7.75%) | The buyer types 78701 and nearby Austin ZIPs (78702, 78704) for a person with no address, as "My address" and as another address, in `quoteAction`; a person whose own address is in 78701 has an idea run and an address save | Every one prices at Texas 8.20%, never 7.75%, so watching totals reveals nothing about O's ZIP. A person linked to O, whose shared address is in 78701, gets 7.75%; a person linked to a different owner sharing an address in 78701 gets 8.20% |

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
| Learned rate and shared addresses | An order to a list owner's shared address teaches a rate only for that same owner's shared address (matching `address_owner_id`); never for a typed address or the buyer's own entries. Other addresses learn only from orders not to a shared address (owner, 2026-12-04) | Otherwise a buyer could find a list owner's ZIP by typing ZIPs and watching totals (T61, D38, principle 6). AC-24 tests the probing case on the real database |
| Learned: stored or on read | On read: once per person per idea run, once per quote **[Claude's call]** | No new column to keep in step; a handful of orders per buyer |
| Rounding | Integer maths, halves up, the same formula in TypeScript and SQL (see "How the estimate works") **[Claude's call]** | One answer for the screen, approval and the database check |
| A run that overlaps an address save | The run calls the re-price for its person after saving its ideas **[Claude's call]** | Re-reading the rate at save time would mean re-judging the kept ideas |
| Which address drives it | Ideas, emails, the round screen and Gift ideas: the person's current address, else flat. The buy screen: the chosen ship-to once known (owner, 2026-12-04). The Buy sheet: the person's address until ALL-215 **[Claude's call]** | Each figure uses the best address known at that moment; the buy screen's total is what the buyer is charged against. The Buy sheet's quote is saved at the check, so re-pricing it for its ship-to isn't free |
| The fix page's re-quote | Prices at the address the re-buy will ship to: `replace.ts` works out the destination first, then prices; a failed order to the person re-reads their current address; a ship-to sent by the page overrides. `replace_failed_order` takes `new_tax_cents`, so `est_tax_cents` is saved with the new total (owner, 2026-12-04) | The re-buy is charged against the address it actually goes to, and the idea's saved parts stay consistent |
| The buy screen gets re-priced figures how | Card buyers: `quoteAction` on every "Ship here" and every ship-to switch; the page loads with the default's quote **[Claude's call]** | One pricing function and one code path, on the server. A rate table in the page would need the cap and card maths copied to the browser, and the learned rate would expose list owners' ZIPs (T61, D38) |
| Wallet buyers | No re-pricing on the buy screen and no new shown-total check: a wallet buyer buys at the saved estimate, as today (owner, 2026-12-04) | Every production account pays by card; the wallet path stays as it is, proven by AC-9w |
| Approval at the destination | Card buyers: prices at the chosen destination, checks against the shown quote's "never more than", and saves the re-priced totals on the picked ideas with the orders; `approve_round` refuses totals that don't add up **[Claude's call]** | The buyer is charged against what they saw, and the card hold equals the "never more than" shown; placing's cap re-check reads the same totals, so it can't shrink the cap |
| Which ideas re-price | `proposed` ideas of that buyer and person, on Gift ideas or in an open round, in one SQL update filtered on `proposed`; never `selected`. `over_budget` is re-worked for round ideas only **[Claude's call]** | A selected idea's totals feed its order's cap re-check at placing; one statement means a concurrent approval can't be overwritten. A Gift ideas idea was judged against the next occasion's budget, which isn't saved |
| Pushed over budget by a re-price | Marked over budget; approval's existing confirm or refusal applies **[Claude's call]** | No new rule; the buyer sees it before buying |
| Emails already sent | Left as they are; later emails read the new totals **[Claude's call]** | Emails are records; the next one is right |
| Re-price on a shared address change | Not built (Out of scope) **[Claude's call]** | Rare, and it crosses the lists boundary (T19) |
| Off switch | `tax_by_address_enabled` (1); 0 = the flat rate everywhere **[Claude's call]** | E7: a money estimate gets a switch, not only a rollback |
| Refreshing the table | Twice a year when the Tax Foundation publishes (January, July), by a data-only migration; an urgent fix is an `update` as the admin account, then the same migration **[Claude's call]** | The repo stays the source; no deploy needed to correct one row (T23) |

## Principles check

- **Simplest version?** No tax service, no per-ZIP table, no stored learned rate, no re-pricing on shared-address changes, and the Buy sheet waits for ALL-215. One new table, two settings, one rate function and one re-price function on the server, one new server action for every ship-to change.
- **Hard-coded values?** New: table `concierge.sales_tax_rates` (51 rows); settings `tax_by_address_enabled` (1) and `tax_learned_tolerance_bps` (300). `idea_tax_estimate_pct` (8) stays as the fallback.
- **Product boundaries?** All in the concierge module and `packages/core` (the rate becomes an input to `judgeCandidate`). The shared address is read through `shared_address_for_person`, as today. Nothing in lists changes.
- **New personal data?** None stored. A typed address is sent to `quoteAction` and used only to pick a rate; it's saved only by the buy, as in ALL-213 (T42), and only totals go back to the page. The idea run, the Buy sheet's quote and the re-price now read the person's state and ZIP (and the buyer's past order ZIPs, server-side) to pick a rate. Nothing leaves the app: not the AI prompt, not Zinc, not events (AC-16). This revises ALL-27 AC-21 ("the idea run never reads the address") for the state and ZIP only.
- **Scope freeze:** polishing what's live is outside the freeze (planning decision 70); a normal ticket.
- **Docs and decisions** that need updating: `design/technical-design.md` §4.2 (the estimate), §6.3 (the run reads state and ZIP) and §6.5 (a card buyer's approval prices at the destination; the fix page's re-quote); T115 in `design/decisions.md` (ALL-214 built) and T54's flat-rate line; a row in `design/operations.md` for the switch and the refresh; `design/database-map.html` via `pnpm db:map`, with a lane for the new table in `apps/web/scripts/db-map/layout.json`; `planning/ideas.md` > Parked (shared-address re-price). The `approve_round` migration counts as a round change for the `round-page` check: the PR body says `Round engine page: no change, <why>` (no status or move changes). The buy screen looks different as it re-prices, so the screens and emails page is refreshed with `pnpm gallery`.

**The table.** `concierge.sales_tax_rates`: `state_code text primary key` (one of `US_STATES`), `combined_rate_bps integer not null check (0 to 2000)`, `source text not null` (e.g. "Tax Foundation, midyear 2026"), `effective_on date not null`, `updated_at timestamptz` (the shared `set_updated_at` trigger). RLS on, no policies, `service_role` only, like `app_settings`. Seeded by the migration that creates it. A separate migration lets `approve_round` take each pick's re-priced totals, and `replace_failed_order` the new tax, as optional fields; without them each behaves as today, so old code keeps working after a rollback (E7).

## Plan

**Architecture:** the rate is picked in one SQL function, `concierge.tax_rate_bps` (switch, then learned, then state, then flat), so the idea run, every quote, approval, the fix page and the address-save re-price all get the same answer from the server. The tax and re-price arithmetic is one pair of pure functions in `packages/core/src/tax.ts`, mirrored by `concierge.tax_cents` in SQL (AC-23 proves they agree). A card buyer's buy screen asks the server for a fresh quote (`quoteAction` → `quoteRound`) on every ship-to change, and approval prices the same way and saves the re-priced totals through `approve_round`.

**Tech stack:** Postgres migrations and pgTAP (`supabase/tests/`), local-db Vitest (`apps/web/modules/concierge/__tests__/*-db.test.ts`, `localStack` from `apps/web/test/local-db.ts`), `packages/core`, Next.js server actions, React component tests, Playwright journeys against local Supabase.

**Migrations (three, so the SQL tasks can run side by side):**

| File | Task | What | Pages it trips |
|---|---|---|---|
| `supabase/migrations/20261205100000_sales_tax_rates.sql` | 1 | Table + seed + RLS, two settings, `tax_cents`, `learned_rate_bps`, `tax_rate_bps` | `db:map` (new table): run `pnpm db:map`, add a lane in `apps/web/scripts/db-map/layout.json`. `db:types` |
| `supabase/migrations/20261205110000_reprice_ideas.sql` | 3 | `reprice_person_ideas` | `round-page` (it reads `gift_rounds`). `db:types` |
| `supabase/migrations/20261205120000_order_tax_totals.sql` | 4 | `approve_round_orders` takes each pick's totals; `replace_failed_order` takes `new_tax_cents` (both copied whole from `20261204190000_direct_buy.sql` and `20261202150000_failed_gift_retry.sql`, lines marked `-- New.`) | `round-page` (`gift_rounds`, `reconcile_round`). No table change, so no `db:map`; signatures unchanged, so no `db:types` change |

**Round engine page:** these migrations count as round changes for `pnpm round-page:check`. Nothing about how a round moves changes (no status, step or move), so the PR body carries `Round engine page: no change, tax estimate and approval totals only; no round status or step changes`.

### Shared shapes (code to these exactly)

**`packages/core/src/tax.ts`** (Task 2), exported from `packages/core/src/index.ts`:

```ts
export type TaxSource = "learned" | "state" | "flat";
export type TaxRate = { bps: number; source: TaxSource };
/** (a × b + d div 2) div d for whole a, b ≥ 0 and d > 0: halves round up. Throws RangeError otherwise. */
export function mulDivHalfUp(a: number, b: number, d: number): number;
/** mulDivHalfUp(priceCents, rateBps, 10000). */
export function taxCentsAt(priceCents: number, rateBps: number): number;
/** mulDivHalfUp(taxCents, 10000, subtotalCents). */
export function learnedRateBps(taxCents: number, subtotalCents: number): number;
/** The idea at a new rate: tax on the price alone; goods = price + shipping + tax; total keeps the fee already in it (totalCents − old taxCents − price − shipping). */
export function repricedAt(
  i: { priceCents: number; shippingCents: number; taxCents: number; totalCents: number },
  rateBps: number,
): { taxCents: number; goodsCents: number; totalCents: number };
```

**SQL** (Tasks 1 and 3; all `security definer`, `set search_path = ''`; the last two revoked from `public, anon, authenticated`, granted to `service_role`):

```sql
concierge.tax_cents(p_price_cents integer, p_rate_bps integer) returns integer         -- immutable: (price::bigint * bps + 5000) / 10000
concierge.learned_rate_bps(p_tax_cents integer, p_subtotal_cents integer) returns integer -- immutable: (tax::bigint * 10000 + subtotal / 2) / subtotal
concierge.tax_rate_bps(p_user_id uuid, p_state text, p_zip text, p_owner_id uuid)
  returns table (rate_bps integer, source text)                                          -- stable
concierge.reprice_person_ideas(p_user_id uuid, p_person_id uuid)
  returns table (repriced integer, source text)
```

`tax_rate_bps`: `tax_by_address_enabled` ≠ 1, or `p_state` null, or no row for the state → (`idea_tax_estimate_pct` × 100, `'flat'`). Otherwise the learned candidate is the buyer's latest order (`created_at desc, id desc`) joined to `concierge.order_addresses` with `upper(state) = upper(p_state)`, `left(zip, 5) = left(p_zip, 5)`, status in (`placed`, `shipped`, `delivered`), `tax_cents is not null`, `subtotal_cents > 0`, and **`p_owner_id is null` → `address_source is distinct from 'shared'`; `p_owner_id` set → `address_source = 'shared' and address_owner_id = p_owner_id`**. Its `learned_rate_bps` is used when `abs(learned − state) <= tax_learned_tolerance_bps`, else the state rate. A missing setting raises, as `setting_int` callers do (T23).

**Approve and replace JSON fields** (Task 4):

- `approve_round` / `approve_round_orders` `p_orders[]` element: optional `est_tax_cents`, `est_total_cents`, `goods_cents` (integers, all three or none). Present: refused `approve_round: bad totals` unless tax ≥ 0, goods = idea's `price_cents + est_shipping_cents` + tax, and total = goods + (idea's `est_total_cents − goods_cents`); saved on the idea in the same `update … set status = 'selected'` statement. `over_budget` isn't touched (the order is approved).
- `replace_failed_order` `p_order`: optional `new_tax_cents` (integer ≥ 0, else `replace_failed_order: bad totals`), saved as `est_tax_cents` in the existing `update concierge.gift_ideas set est_total_cents = v_new_total …` (only when that update runs).

**Server modules:**

```ts
// apps/web/modules/concierge/purchase/tax-rate.ts (Task 5)
export type TaxPlace = { state: string; zip: string; sharedOwnerId: string | null };
export async function taxRateFor(deps: DbDeps, userId: string, place: TaxPlace | null): Promise<TaxRate>; // rpc tax_rate_bps; throws on error
export function destinationPlace(d: Destination): TaxPlace; // sharedOwnerId = d.address_source === "shared" ? d.address_owner_id : null
export async function personTaxPlace(deps: DbDeps, personId: string): Promise<TaxPlace | null>; // recipientAddress; null unless isShippableAddress

// apps/web/modules/concierge/ideas/reprice.ts (Task 3)
export async function repriceIdeas(db: AdminDb, ids: { userId: string; personId: string }): Promise<void>; // never throws
// events: ideas.repriced { user_id, person_id, ideas, tax_source }; ideas.reprice_failed { user_id, person_id, ...errorFields }

// apps/web/modules/concierge/purchase/payer.ts (Task 8)
export type PricedPick = { ideaId: string; taxCents: number; goodsCents: number; estTotalCents: number; chargeCents: number };
export function pricePicksAt(
  ideas: Pick<IdeaRow, "id" | "price_cents" | "est_shipping_cents" | "est_tax_cents" | "est_total_cents">[],
  rateBps: number,
  fees: FeeInputs,
): PricedPick[]; // repricedAt, then chargeCents(goods, fees)

// apps/web/modules/concierge/purchase/quote.ts (Task 8)
export type RoundQuote = { picks: PricedPick[]; totalCents: number; capGoodsCents: number | null; neverMoreThanCents: number | null; fit: BudgetFit; taxSource: TaxSource };
export type QuoteError = "not_found" | "bad_ideas" | "no_address" | "not_card";
export async function quoteRound(deps: PurchaseDeps, input: { userId: string; roundId: string; ideaIds: string[]; shipTo: ShipTo }): Promise<RoundQuote | QuoteError>;

// apps/web/app/rounds/actions.ts (Task 8)
export type QuoteActionResult =
  | { ok: true; goodsFor: Record<string, number>; totalCents: number; capGoodsCents: number | null; neverMoreThanCents: number | null }
  | { ok: false; error: QuoteError | "bad_form" | "session" };
export async function quoteAction(roundId: string, form: FormData): Promise<QuoteActionResult>; // form: ideas + the ship-to fields buyAction reads (shipToOf)
```

### Order and parallel work

`[P]` tasks share no files and define no types; every shared type above is fixed here. Wave 1: Tasks 1, 2, 4 **[P]**. Wave 2: Task 3 (after 1 for `tax_rate_bps` and the types, and after 4 for AC-19's approval), Task 5 (after 1 and 2); 3 and 5 **[P]**. Wave 3: Tasks 6, 7, 8, 10, 11 **[P]** (after 3 and 5; 8 and 11 also after 4). Wave 4: Task 9 (after 8). Wave 5: Task 12 (after 7 and 9). Task 13 **[P]** any time.

| Task | Owns these files |
|---|---|
| 1 | migration `…100000_sales_tax_rates.sql`, `supabase/tests/sales_tax_rates.test.sql`, `design/database-map.html`, `apps/web/scripts/db-map/layout.json`, `packages/core/src/database.types.ts` (regenerated) |
| 2 | `packages/core/src/tax.ts`, `tax.test.ts`, `index.ts` |
| 3 | migration `…110000_reprice_ideas.sql`, `supabase/tests/reprice_ideas.test.sql`, `apps/web/modules/concierge/ideas/reprice.ts`, `__tests__/reprice-db.test.ts`, `database.types.ts` (regenerated after Task 1's) |
| 4 | migration `…120000_order_tax_totals.sql`, `__tests__/order-tax-totals-db.test.ts` |
| 5 | `purchase/tax-rate.ts`, `__tests__/tax-rate-db.test.ts` |
| 6 | `packages/core/src/ideas.ts`, `ideas.test.ts`, `ideas/run.ts`, `ideas/store.ts`, `apps/web/scripts/ai-eval-ideas.ts`, `__tests__/idea-run.test.ts`, `__tests__/idea-tax-db.test.ts` |
| 7 | `people/service.ts`, `people/people.ts`, `app/people/actions.ts`, `apps/web/lib/wiring.ts`, `__tests__/people.test.ts`, `__tests__/fake-people-store.ts` |
| 8 | `purchase/approve.ts`, `purchase/payer.ts`, `purchase/quote.ts`, `app/rounds/actions.ts`, `__tests__/payer.test.ts`, `__tests__/approve-tax-db.test.ts`, `app/rounds/__tests__/buy-actions.test.ts` |
| 9 | `app/rounds/[id]/buy/page.tsx`, `confirm-screen.tsx`, `app/rounds/__tests__/confirm-screen-card.test.tsx`, `confirm-screen.test.tsx` |
| 10 | `purchase/list-buy.ts`, `__tests__/list-buy-db.test.ts` |
| 11 | `purchase/replace.ts`, `__tests__/replace.test.ts`, `__tests__/direct-buy-db.test.ts` (the fix-page cases) or a new `replace-tax-db.test.ts` |
| 12 | `apps/web/e2e/tax-by-address.spec.ts`, `apps/web/e2e/seed.ts` (helpers only) |
| 13 | `design/technical-design.md`, `design/decisions.md`, `design/operations.md`, `design/ui.md`, `planning/ideas.md` |

(Paths under `purchase/`, `ideas/`, `people/` and `__tests__/` are in `apps/web/modules/concierge/`.)

### Task 1: The rate table and the rate function (AC-4 to AC-7, AC-14, AC-15, AC-16, AC-18, AC-23, AC-24) [P]

- [ ] Write `supabase/tests/sales_tax_rates.test.sql` (pgTAP), failing: 51 rows, and spot rows TX 820, WA 957, OR 0, LA 1013, AK 182 (AC-18); `tax_cents(5000, 957) = 479` and `learned_rate_bps(310, 4000) = 775` (AC-23); `authenticated` can't select `sales_tax_rates` or execute `tax_rate_bps` (AC-16); `tax_rate_bps` for a Texas ZIP with no orders = (820, `state`), with null state = (800, `flat`), with `tax_by_address_enabled` 0 = (800, `flat`) (AC-14); an `update … set combined_rate_bps = 850 where state_code = 'TX'` is used at once (AC-15); learned cases of AC-4 to AC-6 (775 used; 0 and 1200 ignored; `failed`/`cancelled`/`refunded`, missing `tax_cents` or `subtotal_cents`, another buyer, a different ZIP ignored; the later of two used); AC-24 at this level: an order to a `shared` address of owner O in 78701 teaches `(p_owner_id = O)` but not `(p_owner_id null)` nor `(p_owner_id = another owner)`, and an `own` order teaches `(p_owner_id null)` only.
- [ ] Run `pnpm db:test`; expect failures.
- [ ] Write the migration: `concierge.sales_tax_rates` per "The table" (`state_code text primary key check (state_code in (…51 codes…))`, `combined_rate_bps integer not null check (combined_rate_bps between 0 and 2000)`, `source text not null`, `effective_on date not null`, `updated_at` with `public.set_updated_at`), RLS on with no policies, `revoke all … from anon, authenticated`; the appendix's 51 rows with `source 'Tax Foundation, midyear 2026'`, `effective_on '2026-07-01'`; settings `tax_by_address_enabled` (1) and `tax_learned_tolerance_bps` (300) with descriptions; the three functions in Shared shapes.
- [ ] `supabase db reset`, then `pnpm db:test` passes; `pnpm db:types`; `pnpm db:map`, then add a lane and one-line note for `sales_tax_rates` in `apps/web/scripts/db-map/layout.json` and run `pnpm db:map` again until it no longer reports the table in the bottom strip; `pnpm db:map:check` passes.
- [ ] Commit: `feat: state sales tax table and the rate function (ALL-214)`.

### Task 2: Tax arithmetic in packages/core (AC-1 to AC-3, AC-7, AC-23) [P]

- [ ] Write `packages/core/src/tax.test.ts`, failing: `taxCentsAt(5000, 957) === 479`; `taxCentsAt(5000, 820) === 410`; `taxCentsAt(5000, 800) === 400`; `taxCentsAt(5000, 0) === 0`; `taxCentsAt(5000, 854) === 427`; `taxCentsAt(9000, 1013) === 912`; `taxCentsAt(9000, 903) === 813`; `learnedRateBps(310, 4000) === 775`; a half rounds up (`mulDivHalfUp(1, 1, 2) === 1`); negatives, fractions and `d = 0` throw `RangeError`; `repricedAt({ priceCents: 5000, shippingCents: 0, taxCents: 400, totalCents: 5500 }, 854)` → `{ taxCents: 427, goodsCents: 5427, totalCents: 5527 }`.
- [ ] Run `pnpm --filter @gifts-af/core test tax`; expect fail.
- [ ] Implement the Shared shapes in `tax.ts`; export from `index.ts`.
- [ ] Tests pass; commit `feat: tax estimate arithmetic (ALL-214)`.

### Task 3: Re-price on save, in one SQL update (AC-8, AC-10, AC-14, AC-17, AC-19, AC-24) [P] — after Tasks 1 and 4

- [ ] Write `supabase/tests/reprice_ideas.test.sql` and `__tests__/reprice-db.test.ts` (real local database), failing:
  - AC-8: a person with no address; `proposed` ideas in an `awaiting_approval` round and on Gift ideas (`round_id` null, `person_id` set), one `selected` on an order, one `rejected`. Save a California address on `public.people`, call `reprice_person_ideas`: each `proposed` idea's `est_tax_cents`, `goods_cents`, `est_total_cents` move by the same difference (903 vs 800 bps); `selected` and `rejected` unchanged; every order's `max_price_cents` and `max_charge_cents` unchanged; no `costs` row.
  - AC-10 (card buyer): budget $102.00, $90.00 idea at flat → tax 813, goods 9813, total 9913, `over_budget` true (charge 10287 via `concierge.card_charge_cents` at today's settings); a wallet buyer's round idea compares `est_total_cents` with the budget; a Gift ideas idea's `over_budget` unchanged.
  - AC-14: `tax_by_address_enabled` 0 → `repriced` 0, nothing changed.
  - AC-19: two `pg` connections. A: `begin`, `approve_round` with the pick's totals (Task 4's fields), not committed. B: `reprice_person_ideas` (blocks). Commit A, then B returns: the `selected` idea keeps A's totals; the round's other `proposed` idea is re-priced.
  - AC-24 (save): the person's shared address is owner O's in 78701 → the learned 775 applies; their own address in 78701 → 820.
  - AC-17: `repriceIdeas` with a db whose rpc returns an error: resolves, logs `ideas.reprice_failed` with `user_id` and `person_id` only.
- [ ] Run; expect fail.
- [ ] Write the migration. `reprice_person_ideas(p_user_id, p_person_id)`: read the address (`public.shared_address_for_person(p_person_id)` first, its `owner_id` as `p_owner_id`; else the person's own `state`, `zip` where `user_id = p_user_id and deleted_at is null`; no state or ZIP → null state), then the rate from `tax_rate_bps`. Return (0, source) when `tax_by_address_enabled` ≠ 1. Then **one** `update concierge.gift_ideas i … from …` with `where i.user_id = p_user_id and i.status = 'proposed' and (i.person_id = p_person_id or r.person_id = p_person_id) and (i.round_id is null or r.status in ('generating', 'awaiting_approval', 'needs_attention', 'ordered')) and i.est_tax_cents is distinct from concierge.tax_cents(i.price_cents, v_bps)`, setting tax, `goods_cents = price_cents + est_shipping_cents + tax`, `est_total_cents = est_total_cents − est_tax_cents + tax`, and for `round_id is not null` `over_budget = coalesce(<the buyer's whole charge> > r.budget_cents, false)` (card: `card_charge_cents(goods, fee_part_ai + fee_part_running, zinc_fee_cents, card_fee_bps, card_fee_fixed_cents)` from settings; wallet: the new total). Grant to `service_role` only.
- [ ] Write `ideas/reprice.ts` per Shared shapes (calls the rpc, logs `ideas.repriced` with the row count and `tax_source`).
- [ ] `supabase db reset`, `pnpm db:types`; `pnpm db:test` and `pnpm test:db` pass. Commit `feat: re-price open ideas when an address is saved (ALL-214)`.

### Task 4: approve_round and replace_failed_order take the tax totals (AC-13, AC-19, AC-21) [P]

- [ ] Write `__tests__/order-tax-totals-db.test.ts` (real database), failing: `approve_round` with a pick carrying `est_tax_cents` 427, `goods_cents` 5427, `est_total_cents` 5527 saves them on the idea as it marks it `selected`; a pick with tax −1, with goods ≠ price + shipping + tax, with total ≠ goods + the idea's fee, or with only one or two of the three fields is refused `approve_round: bad totals` with no order written and the idea unchanged (AC-21); a pick with none of the three behaves as today (an `approve_round` call copied from `approval-db.test.ts`). `replace_failed_order` with `new_total_cents`, `new_goods_cents` and `new_tax_cents` 912 on a `price_up` re-buy saves `est_tax_cents` 912 (AC-13); `new_tax_cents` −1 is refused `bad totals`; without it, as today.
- [ ] Run; expect fail.
- [ ] Write the migration: `create or replace` both functions from their latest bodies, adding only the lines marked `-- New.` (the check before the insert loop; the `update … set status = 'selected', est_tax_cents = coalesce(...), …`; the `est_tax_cents = coalesce((p_order ->> 'new_tax_cents')::integer, est_tax_cents)` line). `approve_round` itself is unchanged (it wraps `approve_round_orders`); `buy_list_gift` and `buy_direct_gift` send no totals and keep working.
- [ ] Tests pass, `pnpm db:types` shows no diff. Commit `feat: approval saves the re-priced totals with the order (ALL-214)`.

### Task 5: Reading the rate for a place (AC-16, AC-24) — after Tasks 1 and 2

- [ ] Write `__tests__/tax-rate-db.test.ts`, failing: `taxRateFor(deps, buyer, null)` → `{ bps: 800, source: "flat" }`; Texas place → 820 `state`; the AC-24 fixture (a delivered order to owner O's shared 78701 address, tax 310 on 4000): `taxRateFor` for `{ state: "TX", zip: "78701", sharedOwnerId: null }`, `"78702"`, `"78704"` → 820 each; for `sharedOwnerId: O` → 775; for another owner → 820. `destinationPlace` of each `destinationFor` result (typed recipient, typed buyer, `other`, the shared recipient) gives `sharedOwnerId` only for the shared one. `personTaxPlace` → null for a person with no or an unshippable address.
- [ ] Run; expect fail. Implement `purchase/tax-rate.ts` per Shared shapes. Pass. Commit `feat: read the tax rate for an address (ALL-214)`.

### Task 6: The idea run prices at the person's rate (AC-1 to AC-7, AC-16, AC-22) [P] — after Tasks 3 and 5

- [ ] Change the failing tests first. `packages/core/src/ideas.test.ts`: `judgeCandidate` with `ctx.taxRateBps` 820 keeps a $50.00 offer at total 5000 + 410 + fee. `__tests__/idea-run.test.ts` (fake store): `inputs` returning `taxRate: { bps: 957, source: "state" }` saves `estTaxCents` 479 (AC-2), `bps: 800, source: "flat"` saves 400 (AC-3), 0 saves 0 (AC-7); list and AI ideas both use it; the `ideas.run` event carries `tax_source` and no state, ZIP or street (AC-16); the AI prompt fake sees no state or ZIP; after `save`, `store.reprice(userId, personId)` is called once (AC-22). `__tests__/idea-tax-db.test.ts` (real database, fake Zinc and AI): a Texas person's run keeps $50.00 at 410 (AC-1); AC-4's delivered order gives 155 on a $20.00 idea; AC-22: an address saved between `inputs` and `save` ends at 820.
- [ ] Run; expect fail.
- [ ] `packages/core/src/ideas.ts`: `JudgeContext.taxPct` → `taxRateBps: number`; `judgeCandidate` uses `taxCentsAt(offer.priceCents, ctx.taxRateBps)`. `ideas/store.ts`: drop `taxPct` from `IdeaSettings` and `SETTING_KEYS`; `IdeaInputs` gains `taxRate: TaxRate`, read in `inputs()` once with `taxRateFor(…, await personTaxPlace(…))`; `IdeaStore` gains `reprice(userId: string, personId: string): Promise<void>` (calls `repriceIdeas`). `ideas/run.ts`: `ctx.taxRateBps = inputs.taxRate.bps`; `taxCents(…)` at ~519 becomes `taxCentsAt(price, inputs.taxRate.bps)` for list (~459) and AI (`toKept`, ~707) ideas; after `store.save` succeeds (count ≥ 0), `await deps.store.reprice(req.userId, req.personId)`; `tax_source` on `ideas.run`. `apps/web/scripts/ai-eval-ideas.ts`: `taxPct: 8` → `taxRateBps: 800`, `taxCentsAt`. Update `__tests__/fake-store.ts` for the new members.
- [ ] `pnpm test` for the touched files and `pnpm typecheck` pass. Commit `feat: idea runs estimate tax from the person's address (ALL-214)`.

### Task 7: Saving or removing an address re-prices (AC-8, AC-17) [P] — after Task 3

- [ ] Failing tests in `__tests__/people.test.ts` (fake people store): `saveAddress(store, id, a, now, { placeAddressHeld, repriceIdeas })` calls `repriceIdeas(userId, id)` once after a successful save, and `removeAddress` the same after a successful removal; never on a refused save (shared address, not found); a `repriceIdeas` that throws leaves `{ ok: true }` and logs `person_address_reprice_failed` with ids only (AC-17).
- [ ] Run; expect fail.
- [ ] `people/service.ts`: `saveAddress` and `removeAddress` take `wiring: { placeAddressHeld?: PlaceAddressHeld; repriceIdeas?: (userId: string, personId: string) => Promise<void> }` and call it after `writeAddress` succeeds, in its own try/catch. `people/people.ts` passes it through. `apps/web/lib/wiring.ts`: `export const repriceIdeasFor = (userId: string, personId: string) => repriceIdeas(createAdminClient(), { userId, personId });`. `app/people/actions.ts`: `saveAddressAction` and `removeAddressAction` pass `repriceIdeas: repriceIdeasFor`.
- [ ] Tests pass. Commit `feat: saving a person's address re-prices their ideas (ALL-214)`.

### Task 8: quoteRound, quoteAction and approval at the destination (AC-9b to AC-9h, AC-9w, AC-11, AC-11b, AC-20, AC-24) [P] — after Tasks 3, 4 and 5

- [ ] Failing tests.
  - `__tests__/payer.test.ts`: `pricePicksAt` for $50.00 at 854 with the seeded fees (margin 45, Zinc 100, 290 bps, 30) → tax 427, goods 5427, total 5527, charge 5770; at 0 → charge 5330.
  - `__tests__/approve-tax-db.test.ts` (real database, fake Zinc), card buyer, round with no budget, $50.00 pick, person with no address, Settings in Texas: `quoteRound` with a typed NY recipient → `totalCents` 5770, `neverMoreThanCents` 5770 (AC-9b); buyer kind → 5752 (AC-9c); typed Oregon → 5330 (AC-9e). Budget $102.00, $90.00 pick, Louisiana → 10389, `fit` `over`; `approveAndBuy` without `overBudgetConfirmed` → `needs_confirmation`, no order (AC-9f); budget $93.00 → `neverMoreThanCents` null and `approveAndBuy` with `overBudgetConfirmed` → `over_budget` (AC-9g). `approveAndBuy` with `shownMaxCents` from that quote → ordered; the order's `max_price_cents` = the quote's `capGoodsCents`, `max_charge_cents` = its `neverMoreThanCents`; the idea's saved totals are 427/5427/5527; placing leaves the cap as saved; the round's other `proposed` idea is re-priced to 854 after the address is saved (AC-9h, AC-11). Texas row raised to 900 after a Texas quote → `price_changed` with the higher figure, nothing ordered; lowered → ordered at the lower cap (AC-11b). Wallet buyer, $55.00 saved: typed NY, no `shownMaxCents` → ordered, cap from 5500, the idea's totals unchanged (AC-9w). AC-20: another user's round `not_found`; a foreign idea `bad_ideas`; a bad typed address `no_address`; a typed person address while a list owner shares one `no_address`; a wallet buyer `not_card`; no Zinc call, no `costs` row. AC-24: with the owner-O fixture, `quoteRound` for typed 78701/78702/78704 (recipient, buyer, other) prices at 820.
  - `app/rounds/__tests__/buy-actions.test.ts`: `quoteAction` with a malformed form → `bad_form`; signed out → `session`; passes `shipToOf(form)` and the ideas through.
- [ ] Run; expect fail.
- [ ] `purchase/payer.ts`: `pricePicksAt`. `purchase/quote.ts`: `quoteRound` reads the round (owner check), the ideas (round check), the payer (`not_card` for a wallet), the account, `destinationFor` (null → `no_address`), `taxRateFor(destinationPlace(dest))`, prices with `pricePicksAt`, then `capsForPayer(round, charges, account, true, payer, marginPct, 0)`; `capGoodsCents` = sum of caps, `neverMoreThanCents`, `fit = classifyTotal(sum of charges, budget, pct)`. It writes nothing.
- [ ] `purchase/approve.ts` `approveAndBuy`: move step 4 (the address-on-file check and `destinationFor`) before step 3. For a card payer, `taxRateFor(destinationPlace(dest))` and `pricePicksAt` give the totals for `capsForPayer`, and each `p_orders` element gains `est_tax_cents`, `est_total_cents`, `goods_cents`; a `bad totals` refusal throws (a programming error). A wallet payer keeps `ideaTotalCents` and sends no totals. `order.approved` gains `tax_source`. `saveDestination`: after `savePersonAddress` succeeds, `await repriceIdeas(deps.db, { userId, personId })`.
- [ ] `app/rounds/actions.ts`: `quoteAction` per Shared shapes (zod as `buyAction`, `signedIn()`, `roundDbDeps`, no `buyingWiring` needed since it never buys).
- [ ] Tests pass; `pnpm typecheck`. Commit `feat: a card buyer's approval prices at the destination (ALL-214)`.

### Task 9: The buy screen re-prices on every ship-to change (AC-9 to AC-9g, AC-9w) — after Task 8

- [ ] Failing component tests in `app/rounds/__tests__/confirm-screen-card.test.tsx` (the action faked, as these tests already do; Task 8's db test is the real-thing test, E5): loads showing $54.00 / $57.42 (AC-9); "Ship here" with a typed NY address calls the fake `quoteAction` once with the ship-to, then shows $54.27 and Total $57.70, and Buy now sends `shownMaxCents` 5770 (AC-9b); switching to My address, back to the person, and to a typed Oregon address each call it once and show its figures (AC-9c to AC-9e); a quote with `fit` over shows "Buy anyway" (AC-9f); `neverMoreThanCents` null disables Buy (AC-9g); Buy is disabled while a quote is pending, so a stale figure is never sent. `confirm-screen.test.tsx` (wallet): no `quoteAction` call on a ship-to switch and the total stays $55.00 (AC-9w).
- [ ] Run; expect fail.
- [ ] `page.tsx`: for a card buyer, call `quoteRound` for `{ kind: "recipient" }`; on a quote, `goodsFor`, the totals, `capGoodsCents` and `neverMoreThanCents` come from it; on `no_address`, today's saved-estimate figures. Pass `quoteAction`. `confirm-screen.tsx`: a `quoted` state (the last `QuoteActionResult`), replaced whenever `setChoice` changes the ship-to for a card buyer; the total, `fit` (`classifyTotal`), `goodsFor`, `capGoodsCents` and `neverMoreThan` read from it; `useTransition` pending disables Buy; a failed quote shows the error as `STAY` errors are shown. No new visual element.
- [ ] Tests pass. Commit `feat: the buy screen re-prices for where it ships (ALL-214)`.

### Task 10: The Buy sheet prices at the person's rate (AC-12) [P] — after Task 5

- [ ] Failing case in `__tests__/list-buy-db.test.ts`: a Tennessee person, list buy and direct buy: the check's quote and Buy now's re-check both have `taxCents` = `taxCentsAt(price, 961)`; unchanged price → not `price_changed`, with each ship-to choice.
- [ ] `purchase/list-buy.ts` `priceGift`: drop the `idea_tax_estimate_pct` read; take `rateBps` read once by its two callers (~237, ~303) with `taxRateFor(deps, userId, await personTaxPlace(deps, ctx.personId))`; `build` uses `taxCentsAt`. Pass. Commit `feat: the Buy sheet estimates tax from the person's address (ALL-214)`.

### Task 11: The fix page re-quotes at the re-buy's destination (AC-13) [P] — after Tasks 4 and 5

- [ ] Failing real-database tests (fake Zinc returns the same price): AC-13's order A (shipped to the person, whose address moved Oregon → Louisiana): `quoteFailedOrder` → `newCents` priced at 1013; order B (`ship_to` buyer, Texas snapshot): at 820; `replaceFailedOrder` with the shown total → ordered, the idea's `est_tax_cents` = the re-quote's tax; a `shipTo` sent to `replaceFailedOrder` prices at that ship-to.
- [ ] `purchase/replace.ts`: `requote(deps, idea, feeCents, rateBps, ids, bill)` returns `{ totalCents, goodsCents, taxCents }`, tax by `taxCentsAt`. `quoteFailedOrder`: `replacementDestination(deps, failed, round.person_id, false, undefined)` first (null → `unavailable`), then `taxRateFor(destinationPlace(dest))`, then `requote`. `replaceUnderLease`: move `replacementDestination` above the re-quote; price with the destination's rate; send the re-quote's own `taxCents` as `new_tax_cents` beside `new_total_cents` and `new_goods_cents` (never worked back from a card total, whose goods come from `goodsCapCents` and can differ by rounding). Only when there was a re-quote; a re-buy at the saved estimate (no lookup key) sends none.
- [ ] Pass. Commit `feat: the fix page re-quotes at the address it ships to (ALL-214)`.

### Task 12: Browser journeys (AC-9, AC-9b, AC-9c, AC-9e, AC-9f, AC-11) — after Tasks 7 and 9

- [ ] `apps/web/e2e/tax-by-address.spec.ts` (iPhone; not `@layout`, nothing about fit changes), `signIn(page)`, fake Zinc: a card buyer's round, person with no address. Load the buy screen: Total $57.42. Type a NY address, "Ship here": Total $57.70. "My address" (Texas): $57.52. Type Oregon: $53.30. Back to the NY address, Buy now: ordered, and the order row's `max_charge_cents` equals the "never more than" read off the page (AC-11). A second test: Louisiana over budget shows "Buy anyway" (AC-9f). A third: save a California address on the person page, then Gift ideas shows the re-priced total (AC-8).
- [ ] `pnpm e2e tax-by-address` passes. Commit `test: tax by address journeys (ALL-214)`.

### Task 13: Docs (no AC; principle 7) [P]

- [ ] `design/technical-design.md` §4.2 (the estimate: learned → state → flat, the shared-address rule, rounding, the re-price), §6.3 (the run reads state and ZIP for the rate only; revises ALL-27 AC-21), §6.5 (a card buyer's buy screen and approval price at the destination; the fix page re-quotes at the re-buy's destination).
- [ ] `design/decisions.md`: T54's flat-rate line gets "**Revised by T116 (ALL-214)**"; T115 part (2) says ALL-214 built; new **T116** row: the rate order, the table and its refresh, the shared-address rule, card-only re-pricing at the buy, the switch.
- [ ] `design/operations.md` settings table: `tax_by_address_enabled` (1; 0 = the flat rate everywhere, no re-pricing), `tax_learned_tolerance_bps` (300); `idea_tax_estimate_pct`'s row says it's the fallback. A short "Refreshing the sales tax table" runbook (January and July, a data-only migration; an urgent `update` as the admin account, then the same migration).
- [ ] `design/ui.md` > Approval screens: a card buyer's figures re-price on every ship-to change; a wallet buyer's don't.
- [ ] `planning/ideas.md` > Parked: re-price when a list owner changes or stops sharing, or a person is linked or unlinked.
- [ ] Commit `docs: tax by address (ALL-214)` (on the ticket branch, with the code).

### In the PR

- **How we'll see it working on production (E9):** `ideas.run` events show `tax_source` `state` or `learned` for people with addresses; `ideas.repriced` follows an address save; `order.approved` carries `tax_source`. Live check with `pnpm live-check` as the QA account: a person with a Texas address shows totals at 8.20% on Gift ideas; on a buy screen, switching ship-to changes the Total; after the next real order lands, a quote for that ZIP shows `learned`.
- **How we turn it off (E7):** `update concierge.app_settings set value = '0' where key = 'tax_by_address_enabled'` (admin account): every estimate uses the flat `idea_tax_estimate_pct`, quotes and approval price at it, and saves re-price nothing. Vercel's rollback works too: the migrations only add (the new JSON fields are optional), so old code runs on the new schema.
- **Round engine page:** `Round engine page: no change, tax estimate and approval totals only; no round status or step changes` (the reprice and approve migrations trip `round-page`).
- **Database map:** regenerated in Task 1 (`pnpm db:map`); published after merge by the page hook.
- **Screens and emails page:** the screens look the same with different figures; run `pnpm gallery` and republish after merge only if the shots changed.

## Before coding: consistency check

- [x] Every acceptance criterion maps to a task and a test: AC-1 to AC-7 (Tasks 1, 2, 6), AC-8 (3, 7, 12), AC-9 series (8, 9, 12), AC-9w (8, 9), AC-10 (3), AC-11/11b (8, 12), AC-12 (10), AC-13 (4, 11), AC-14 (1, 3), AC-15 (1), AC-16 (1, 5, 6), AC-17 (3, 7), AC-18 (1), AC-19 (3), AC-20 (8), AC-21 (4), AC-22 (6), AC-23 (1, 2), AC-24 (1, 3, 5, 8).
- [x] Every task traces back to a story or criterion (Task 13 to principle 7).
- [x] No open questions are left.
- [ ] Adversarial review of the plan (fresh agent, `design/plans/TEMPLATE.md` > Adversarial review); blockers fixed, owner decisions answered.

## Done: evidence on the ticket (T44)

- [ ] Test evidence on ALL-214: the tests above, each shown failing first, suite counts, lint, typecheck and CI.
- [ ] Screenshots of the buy screen before and after a ship-to switch (phone and desktop, light and dark), and Gift ideas after an address save.
- [ ] Live check after deploy (as in the PR), or listed as **Still open**.
- [ ] Every acceptance-criteria box ticked with a pointer to its evidence.

## Review focus

1. **The shared-address leak (AC-24).** The `p_owner_id` branch in `tax_rate_bps` is the whole privacy guard; a typed ZIP must never reach a `shared` order. Covered by Task 1's pgTAP and Tasks 5 and 8's probing cases.
2. **The card hold equals what was shown (AC-11, AC-11b).** `approveAndBuy` must price the picks with the same rate and `pricePicksAt` as `quoteRound`, after `destinationFor`, and refuse a higher figure. Covered by Task 8's db test and Task 12's journey.
3. **Placing can't shrink the cap (AC-9h, AC-19).** The totals saved by `approve_round` and the re-price's `status = 'proposed'` filter. Covered by Tasks 3 and 4.
4. **A stale quote sent with Buy now.** Buy is disabled while a quote is pending, and approval refuses a higher figure anyway. Covered by Task 9's pending test and AC-11b.
5. **Rounding drift between TypeScript and SQL (AC-23).** Both halves tested with the same figures (Tasks 1 and 2); the re-price uses `tax_cents`, quotes use `taxCentsAt`.

## Appendix: the seed

**Source:** Tax Foundation, "State and Local Sales Tax Rates, Midyear 2026", Abir Mandal, published 2026-07-06, rates as of 2026-07-01 (https://taxfoundation.org/data/all/state/2026-sales-tax-rates-midyear/). Local rates are population-weighted by ZIP. The seed is the published combined rate.

- **No statewide sales tax:** Alaska, Delaware, Montana, New Hampshire, Oregon. Only **Alaska** has local sales taxes (average 1.82%, up to 7.85%).
- **Checked against the source 2026-12-04:** all 51 rows match the published table. Louisiana is the table's 10.13% (the article's text says 10.11%); Missouri is the published 8.44% (4.23 + 4.22 rounds to 8.45); New Jersey's negative local average is Salem County's half-rate zone.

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
