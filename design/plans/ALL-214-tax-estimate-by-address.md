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

1. **Learned:** the buyer's own most recent order to the same state and 5-digit ZIP with status `placed`, `shipped` or `delivered`, and both `tax_cents` and `subtotal_cents` saved, `subtotal_cents > 0`. Rate in basis points = round(`tax_cents` × 10000 / `subtotal_cents`). Used as it is, with no buffer, and only when it's within `tax_learned_tolerance_bps` (300) of the state's table rate (before the buffer), both in basis points, so one untaxed item (clothing in Pennsylvania) or odd order can't set it. Computed on read, not stored; an idea run reads it once per person, not per idea.
   **Shared addresses teach only themselves** (owner, 2026-12-04; T61, D38, principle 6). An order to a list owner's shared address (`address_source` `'shared'`) teaches a rate only for that same owner's shared address (matching `address_owner_id`). Any other address (typed at the buy, the person's own, "My address", another address) learns only from orders whose `address_source` isn't `'shared'`. So no buyer can learn anything about a list owner's ZIP by typing ZIPs and watching totals.
2. **State:** `concierge.sales_tax_rates` for the address's state, **plus `tax_estimate_buffer_bps` (100)** (owner, 2026-12-04). The table holds each state's *average*, so a ZIP whose local tax runs above it would push the real price past the order's cap when the budget leaves no margin, and Zinc would refuse the order. Texas is 820 + 100 = 920 (9.20%). The buffer goes on this step only, and not on a state whose table rate is 0 (Oregon, Delaware, Montana, New Hampshire: no sales tax, so no local tax to run above the average; owner, 2026-12-04): Oregon is 0. Alaska (local taxes only, 182) keeps it: 282. `0` gives the plain table rate.
3. **Flat:** `idea_tax_estimate_pct` when there's no shippable address, or the state isn't in the table. No buffer.

**Tax = round(`price_cents` × rate_bps / 10000)**, on the item price alone, as today. The flat setting counts as `idea_tax_estimate_pct` × 100 basis points.

**Rounding, everywhere:** integer maths, halves rounded up: `(a × b + d / 2) div d` for whole, non-negative `a`, `b` and `d`. That gives tax = `(price_cents × rate_bps + 5000) div 10000` (so $50.00 at 957 is 479), the same in TypeScript and SQL, and learned rate = `(tax_cents × 10000 + subtotal_cents div 2) div subtotal_cents`, worked out only in SQL. Every figure in this spec follows it.

Shipping, fees and the totals built from tax are unchanged. One server function picks the rate for an address (`tax_rate_bps`, read through `taxRateFor`) and one re-prices at a rate; everything below calls those two. The safety buffer on the state rate is added in that one place (`tax_rate_bps`), so every figure below that uses a state rate already includes it.

**Which address** (owner, 2026-12-04):

- **Ideas, emails, the round screen and Gift ideas:** the person's current address (their own, or a list owner's shared one), else flat.
- **The buy screen:** the chosen ship-to once it's known (below).
- **The fix page's re-quote:** the address the re-buy will actually ship to (owner, 2026-12-04). `replace.ts` works out the destination first (`replacementDestination`), then prices at it: a failed order that shipped to the person re-reads the person's current address; one that shipped to the buyer or another address uses its saved snapshot. (Only price rises, cards that couldn't be charged and store retries are re-quoted, `replace.ts` `atToday`; an address failure is re-bought at its saved estimate.) The new total and goods are saved as today; `est_tax_cents` isn't, since nothing reads it and a card total's parts can't be split back exactly.
- **The Buy sheet** (list buy and direct buy): **unchanged, flat**, until ALL-215 prices it at the chosen ship-to. **Superseded by ALL-215:** the Buy sheet now prices at the chosen ship-to, like the buy screen. Pricing it at the person's address whatever the ship-to would give a person in a 0% state, shipped to a high-tax address, a cap below the real price (`payer.ts` `listBuyCapsForPayer`: goods plus 10%), so Zinc would refuse it every time.

### The buy screen re-prices for where it ships

**For card buyers** (owner, 2026-12-04: every production account pays by card). When the buyer taps "Ship here" with an address typed, or switches between the person, "My address" and another address, the tax, each gift's figure (`goodsFor`), the Total (the whole charge), "never more than", the (i) breakdown's `capGoodsCents` and the budget line all change to that destination's rate, before Buy now. Approval then prices at the same destination, so the figure the buyer last saw is the one it checks, and the card hold (`max_charge_cents`) equals the "never more than" shown.

**A wallet buyer's screen and buy are unchanged:** the page shows the saved estimate, calls no quote on a ship-to switch, sends no `shownMaxCents`, and approval buys at the saved estimate as today (owner, 2026-12-04). No new check is added for wallet buyers.

- **Getting the figures: one server action, on every change.** A card buyer's page loads with the server's quote for the default ship-to (the person's address, when there is one; with none, the saved flat-rate figures until one is typed). Every "Ship here" and every switch of ship-to calls `quoteAction(roundId, ideaIds, shipTo)`, which returns each pick's tax, goods and charge, the Total, `capGoodsCents` and `neverMoreThanCents`. One code path for every destination, rather than quotes sent ahead for the known ones (principle 1) **[Claude's call]**. **Why not send the rate table to the page:** the browser would need its own copy of the tax, card-charge and cap maths, a second pricing function to keep in step. The learned rate also can't go to the page, because the buyer's past order ZIPs include list owners' shared addresses, which the buyer must never see (T61, D38).
- **`quoteAction`'s guards (E4).** It takes the user from the session and validates the form with zod, as `buyAction` does. Someone else's round is `not_found`, and ideas not on that round are `bad_ideas`, as `approveAndBuy` answers them. A typed address must pass `checkAddress`; a typed person address while a list owner shares one is refused `no_address`, exactly as `destinationFor` refuses it. A wallet buyer is refused `not_card`. It makes no Zinc, AI or other vendor call and records no cost: one read of the round, its ideas, the payer and the rate, so repeated calls cost nothing but a database read.
- **Approval checks the quote the screen showed (card buyers).** The page sends that quote's `neverMoreThanCents` as `shownMaxCents` with Buy now, as it does today. For a card buyer, `approveAndBuy` reads the destination first (step 4 before step 3), re-prices each pick at that destination's rate with the same function `quoteAction` uses, runs the budget fit and caps on those charges, and compares its "never more than" with `shownMaxCents`. Higher (a rate, fee or price changed on the server since the quote): nothing is bought and the new figure comes back as `price_changed`, as today. The same or lower: it goes through at the lower cap. A wallet buyer's approval prices from the saved estimate, as today.
- **The re-priced totals are saved with the orders.** `approve_round` takes each pick's `est_tax_cents`, `est_total_cents` and `goods_cents` as optional fields on its order, the way `replace_failed_order` takes `new_total_cents`, and saves them on the idea in the same transaction. It refuses figures that don't add up, comparing with `is distinct from` so a null never passes: tax below 0, goods not equal to the idea's `price_cents` + `est_shipping_cents` + tax, or a total not equal to goods + the fee already in the idea's total (`est_total_cents` − `goods_cents`, the one fee definition, in SQL). `approveAndBuy` answers that refusal as `price_changed` (the idea changed under the quote), never by throwing. So placing's cap re-check (`place.ts` `recheckedCaps`: min of saved cap and re-worked cap) works from the same figures and can't shrink the cap.
- **The cap and the card hold follow.** Each pick's cap is worked out from the re-priced charge as today (T56, T109: goods + `order_price_margin_pct`, `capsForPayer`), and `max_charge_cents` (the card hold) follows from it in SQL, so it equals the "never more than" shown.
- **A held order placed later.** An order held (funds, setup, address) and placed after the person's address changed ships to the new address but keeps the cap it was approved with. That's money-safe; if the new state's tax pushes the price past it, Zinc refuses it and the fix page takes over (price went up).
- **Budget.** The screen's fit, "over budget" line, "Buy anyway" and the over-the-allowance block use the re-priced Total; the server's `capsFor` uses the same totals, so a re-price that crosses the budget asks to confirm and one past the allowance is refused `over_budget`.

Once the purchase is accepted and a typed person address is saved, that person's *other* open ideas re-price (below).

**Re-pricing on save.** After an address is saved on an existing person (the person page, removing it, or the buy screen; a new person from `add_person` has no ideas), TypeScript works out the person's rate with the same `taxRateFor(personTaxPlace(…))` every other path uses, and one SQL `update … where status = 'proposed'` (`reprice_person_ideas(user, person, rate_bps)`, which reads no address itself) re-prices every `proposed` idea for that buyer and person, on Gift ideas (no round) or in a round that's `generating`, `awaiting_approval`, `needs_attention` or `ordered`. It computes the new tax from `price_cents` at that rate, sets `est_tax_cents`, `goods_cents` (price + shipping + tax) and `est_total_cents` (goods + the fee already in it), and, for an idea in a round, re-works `over_budget` the way the idea run judges it (the buyer's whole charge against the round's budget; an account with no row counts as a card buyer, as `payer.ts` `readPayer` reads it). An idea on Gift ideas keeps its `over_budget` until the next run: the run judged it against the next occasion's budget, which isn't saved anywhere SQL can read **[Claude's call]**. Because it's one statement filtered on `proposed`, an approval committing at the same moment can never have its `selected` idea overwritten: Postgres re-checks the filter after the row lock, so placing's cap re-check never sees a changed total. No idea run, AI or Zinc call, and no cost recorded. A re-price that fails is logged and never fails the address save. Ideas a "None of these" rejected and a later empty run puts back to `proposed` (`20261127140000_no_new_ideas.sql`) keep the tax they were priced at, if an address was saved while they were rejected: that takes a rejection, an address save and an empty run in that order, and the cap bounds it (scope freeze rule 2) **[Claude's call]**.

**An idea run that overlaps a save.** The run prices with the rate it read when it started. After `save_ideas`, it calls the same re-price for its person, so an address saved during the run is caught. **Why not re-read the rate at save time:** the rate also decides which ideas the run keeps and whether each is over budget (`judgeCandidate`), so re-reading it means re-judging, not one line; and leaving `generating` rounds out of the re-price would miss the same case **[Claude's call]**.

### Acceptance criteria

Money criteria run against the local database (local-db Vitest or pgTAP, E5); Zinc and the AI are mocked.

| # | Given | When | Then |
|---|---|---|---|
| AC-1 | A person with their own Texas address, no order to that ZIP, `tax_by_address_enabled` 1 | The idea run keeps an idea priced $50.00 | `est_tax_cents` 460 (Texas 8.20% plus the 1-point buffer: 9.20%), and `est_total_cents` and `goods_cents` include it |
| AC-2 | The same person linked to a list whose owner shares a Washington address | The idea run keeps that idea | `est_tax_cents` 529 (9.57% plus the buffer: 10.57%) |
| AC-3 | A person with no address | The idea run keeps that idea | `est_tax_cents` 400 (`idea_tax_estimate_pct` 8) |
| AC-4 | The buyer's latest delivered order to the person's state and ZIP: subtotal $40.00, tax $3.10 (7.75%; Texas 8.20%) | An idea priced $20.00 is kept | `est_tax_cents` 155 (7.75%: a learned rate carries no buffer) |
| AC-5 | As AC-4, but that order's tax was $0 (0 bps), or $4.80 (1200 bps) | The idea is kept | The state rate plus the buffer, 9.20%, is used (outside 3 points of the table's 8.20%). A `failed`, `cancelled` or `refunded` order, one missing `tax_cents` or `subtotal_cents`, another buyer's order, and an order to a different ZIP in the same state are each ignored |
| AC-6 | Two qualifying orders to the same ZIP | The idea is kept | The later one's rate is used |
| AC-7 | An Oregon address | An idea priced $50.00 is kept | `est_tax_cents` 0 (Oregon's 0%: no buffer on a 0 rate) |
| AC-8 | A person with no address: `proposed` ideas in an `awaiting_approval` round and on Gift ideas, a `selected` idea on an order and a `rejected` one | The buyer saves a California address on the person page | Each `proposed` idea's three totals move by the same tax difference (California 9.03% plus the buffer, 10.03%, against 8%) and `over_budget` is re-worked; the `selected` and `rejected` ideas, and every order's `max_price_cents` and `max_charge_cents`, are unchanged; no AI or Zinc call and no cost row |
| AC-9 | The confirm screen, card buyer, a round with no budget, one pick priced $50.00 with no shipping, the person with no address, the buyer's Settings address in Texas; fees at the seeded settings (margin 45¢, Zinc 100¢, card 2.9% + 30¢) | It loads | The gift's figure (`goodsFor`) $54.00 (flat 8%), Total $57.42, "never more than" $57.42 (no budget: the cap is the Total) |
| AC-9b | The same screen | The buyer types a New York address for the person and taps "Ship here" | One `quoteAction` call; tax $4.77, gift $54.77, Total $58.21 (New York 8.54% plus the buffer: 9.54%); "never more than" and `capGoodsCents` re-worked from it by `capsForPayer` |
| AC-9c | The same screen | The buyer switches to "My address" | One `quoteAction` call; gift $54.60, Total $58.04 (Texas 9.20% with the buffer) |
| AC-9d | The same screen | The buyer switches back to the person | One `quoteAction` call; Total $58.21 again |
| AC-9e | The same screen | The buyer types an Oregon address instead | Tax $0.00, gift $50.00, Total $53.30 (Oregon 0%: no buffer on a 0 rate) |
| AC-9f | Card buyer, a pick priced $90.00 with no shipping, budget $102.00, `over_budget_pct` 10: Total $101.91 at 8%, within | The buyer types a Louisiana address (10.13% plus the buffer: 11.13%) | Tax $10.02, Total $104.81; the screen says it's over budget and shows "Buy anyway"; Buy now without confirming is refused `needs_confirmation`, nothing ordered |
| AC-9g | The same pick with a $93.00 budget: $101.91 is over but within the $102.30 allowance | The buyer types the Louisiana address | Total $104.81 is past the allowance: the screen can't buy, and a forged Buy now is refused `over_budget` |
| AC-9h | Card buyer, a round with two `proposed` ideas, the person with no address | The buyer types a New York address and buys one (ALL-213 AC-6c) | The order's `max_price_cents` and `max_charge_cents` and the bought idea's saved totals are at 9.54% (New York plus the buffer), and placing doesn't lower the cap; after the address is saved, the other idea re-prices at 9.54% |
| AC-9w | Wallet buyer, one pick priced $50.00 with no shipping saved at the flat 8% ($55.00 with Zinc's $1.00 fee), the person with no address | The buyer types a New York address, taps "Ship here", then Buy now | No `quoteAction` call; the screen still shows $55.00; no `shownMaxCents` is needed; the order's cap is worked from the saved $55.00, and the bought idea's totals stay at 8% (it's `selected`, so the address save doesn't re-price it) |
| AC-10 | Card buyer, a round with a $102.00 budget, `over_budget_pct` 10; an idea priced $90.00 with no shipping at 8%: Total $101.91, within | A California address (9.03% plus the buffer: 10.03%) is saved on the person | Tax $9.03, goods $99.03, `est_total_cents` $100.03, whole charge $103.79: it's marked over budget; buying it asks to confirm going over, or is refused `over_budget` past the allowance, as today. The heads-up already sent is unchanged; the next reminder's figures (`rounds/store.ts` `roundContext`) show $100.03 |
| AC-11 | The confirm screen, card buyer, person with no address | The buyer types a New York address, taps "Ship here", then Buy now | Approval doesn't refuse `price_changed`; the order's `max_price_cents` and `max_charge_cents` (the card hold) match the `capGoodsCents` and "never more than" shown for New York |
| AC-11b | A card buyer's screen quoted at Texas 9.20% (8.20% plus the buffer); Texas's row is then raised to 900 (10.00% with the buffer) | Buy now | Refused `price_changed` with the higher figure, nothing ordered, and the screen shows the new figure. Lowered instead, it goes through at the lower cap |
| AC-12 | A Buy sheet for a person with a Tennessee address (list buy and direct buy) | The sheet is checked and Buy now re-checks | Unchanged: both quotes use the flat `idea_tax_estimate_pct` (8%), until ALL-215. **Superseded by ALL-215** (its AC-12 to AC-16) |
| AC-13 | Card buyer. Failed order A (`price_up`) shipped to the person, whose own address has since changed from Oregon to Louisiana; failed order B (`price_up`) shipped to the buyer's Texas address | "Check today's price", then Buy, on each | A re-quotes at Louisiana 11.13% (10.13% plus the buffer; the person's address re-read) and B at Texas 9.20% (the order's saved snapshot); the figure shown is the figure Buy checks, and Buy saves the new `est_total_cents` and `goods_cents` as today |
| AC-14 | `tax_by_address_enabled` 0 | Ideas are made, quotes priced, an address saved | Every estimate uses `idea_tax_estimate_pct`; saving an address re-prices nothing |
| AC-15 | Texas's row changed to 850 with an `update`, no deploy | The next idea run | It uses 9.50% (8.50% plus the buffer) |
| AC-16 | Any of the above | The run, the quote or the re-price | No state, ZIP or street reaches the AI prompt, a Zinc call or an event; events carry ids and `tax_source` (`learned`, `state`, `flat`) only. A signed-in user can't read `sales_tax_rates` |
| AC-17 | A re-price whose database call fails | An address is saved | The address is saved, the page succeeds, `ideas.reprice_failed` is logged with ids |
| AC-18 | A fresh `db reset` | — | `sales_tax_rates` has 51 rows matching the appendix |
| AC-19 | Real database: an approval holding an idea's row as `approve_round` marks it `selected`, and an address save re-pricing the same person in a second connection | Both commit | The `selected` idea keeps the totals approval saved, its order's cap is unchanged after placing, and the round's other `proposed` ideas are re-priced |
| AC-20 | `quoteAction` with another user's round; with an idea from another round; with a typed address that fails `checkAddress`; with a typed person address while a list owner shares one; from a wallet buyer | It's called | `not_found`; `bad_ideas`; `no_address`; `no_address`; `not_card`. Nothing is saved, and no Zinc, AI or cost row is made |
| AC-21 | Real database: `approve_round` called with a pick whose tax is -1, whose goods ≠ price + shipping + tax, whose total ≠ goods + the fee already in the idea's total, with only some of the three totals, or with a null among them | It runs | Refused, no order written, the idea unchanged; `approveAndBuy` answers `price_changed`, never an error |
| AC-22 | An idea run started at the flat rate; a Texas address saved on the person before the run saves its ideas | The run saves | Its ideas end at Texas 9.20% (with the buffer) |
| AC-23 | Rounding | Tax for $50.00 at 957, and the learned rate for $3.10 on $40.00 | Tax 479 in both TypeScript (`taxCentsAt`) and SQL (`tax_cents`); learned 775 from `tax_rate_bps` (SQL only) |
| AC-24 | Real database, privacy (T61, D38): the buyer's delivered order to list owner O's shared address in Austin, TX 78701, tax $3.10 on $40.00 (7.75%) | The buyer types 78701 and nearby Austin ZIPs (78702, 78704) for a person with no address, as "My address" and as another address, in `quoteAction`; a person whose own address is in 78701 has an idea run and an address save | Every one prices at Texas 9.20% (the state rate with the buffer), never 7.75%, so watching totals reveals nothing about O's ZIP. A person linked to O, whose shared address is in 78701, gets 7.75%; a person linked to a different owner sharing an address in 78701 gets 9.20% |
| AC-25 | Real database: `tax_estimate_buffer_bps` 100 (owner, 2026-12-04) | `tax_rate_bps` is asked for a Texas ZIP with no order, a ZIP with AC-4's learned order, and no address; then with the buffer at 0 and at 250; and Oregon and Alaska | 920 `state`, 775 `learned`, 800 `flat`; Oregon 0 `state` (no buffer on a 0 rate), Alaska 282 `state`; at 0: 820 `state`, 775 `learned`, 800 `flat`; at 250: 1070 `state`, 800 `flat`. The learned rate's 3-point band is measured from the table's 820, not 920: a learned 530 is used. A missing or negative buffer setting raises (T23) |

### Out of scope

- **Items a state taxes less or not at all** (clothing, groceries, some books). The learned rate's 3-point band keeps one such order from skewing the next estimate; the cap covers the rest.
- **An outside tax service** or a per-ZIP rate table (owner: no service, T42, T51).
- **Re-pricing when a list owner changes or stops sharing their address, or a person is linked or unlinked.** Rare; the lists module would have to call into the concierge (T19). Those ideas keep their estimate until the next run; the cap bounds it. One line in `planning/ideas.md` > Parked.
- **The Buy sheet:** stays at the flat rate. Pricing it at the chosen ship-to is ALL-215, with the sheet's own address-in-place step (see "Which address"). **Superseded by ALL-215.**
- **Ideas put back after an empty run** (`proposed` again after a rejection) keep the tax they were priced at; see "Re-pricing on save".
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
| Learned rate's sanity bound | Within `tax_learned_tolerance_bps` (300) of the state rate, else ignored (owner, 2026-12-04). Measured from the table's rate, before the buffer **[Claude's call]** | One untaxed or odd item can't set an absurd rate. Cost: Alaska towns well above its 1.82% average fall back to the state rate |
| Safety buffer on the state rate | `tax_estimate_buffer_bps` (100) added to the state's table rate inside `tax_rate_bps`; never to a learned rate, the flat rate, or a state whose rate is 0; `0` gives the plain table rate; a missing or negative setting raises (owner, 2026-12-04) | The table is each state's average, so a ZIP whose local tax runs above it would put the real price over the order's cap when the budget leaves no margin, and Zinc would refuse it. A learned rate is what the store really charged, and the flat rate is the no-address fallback. Not on a state whose rate is 0 (owner, 2026-12-04): with no sales tax there's no local tax to run above the average, so Oregon, Delaware, Montana and New Hampshire estimate no tax; Alaska (local taxes only) keeps it. Cost: every nonzero state-rate estimate reads about 1 point high |
| Learned: whose orders | The buyer's own only **[Claude's call]** | No rate learned from another account's orders (privacy by default) |
| Learned rate and shared addresses | An order to a list owner's shared address teaches a rate only for that same owner's shared address (matching `address_owner_id`); never for a typed address or the buyer's own entries. Other addresses learn only from orders not to a shared address (owner, 2026-12-04) | Otherwise a buyer could find a list owner's ZIP by typing ZIPs and watching totals (T61, D38, principle 6). AC-24 tests the probing case on the real database |
| Learned: stored or on read | On read: once per person per idea run, once per quote **[Claude's call]** | No new column to keep in step; a handful of orders per buyer |
| Rounding | Integer maths, halves up, the same tax formula in TypeScript and SQL; the learned rate only in SQL (see "How the estimate works") **[Claude's call]** | One answer for the screen, approval and the database check |
| A run that overlaps an address save | The run calls the re-price for its person after saving its ideas **[Claude's call]** | Re-reading the rate at save time would mean re-judging the kept ideas |
| Which address drives it | Ideas, emails, the round screen and Gift ideas: the person's current address, else flat. The buy screen: the chosen ship-to once known (owner, 2026-12-04). The Buy sheet: flat until ALL-215 (adversarial review). **Superseded by ALL-215:** the Buy sheet prices at the chosen ship-to | Each figure uses the best address known at that moment; the buy screen's total is what the buyer is charged against. The Buy sheet priced at the person's address whatever the ship-to would cap a high-tax ship-to below its real price |
| The fix page's re-quote | Prices at the address the re-buy will ship to: `replace.ts` works out the destination first, then prices; a failed order to the person re-reads their current address; one to the buyer or another address uses its snapshot (owner, 2026-12-04). `est_tax_cents` isn't saved (adversarial review) | The re-buy is charged against the address it actually goes to. Nothing reads `est_tax_cents`, and a card total's parts can't be split back exactly |
| The buy screen gets re-priced figures how | Card buyers: `quoteAction` on every "Ship here" and every ship-to switch; the page loads with the default's quote **[Claude's call]** | One pricing function and one code path, on the server. A rate table in the page would need the cap and card maths copied to the browser, and the learned rate would expose list owners' ZIPs (T61, D38) |
| Wallet buyers | No re-pricing on the buy screen and no new shown-total check: a wallet buyer buys at the saved estimate, as today (owner, 2026-12-04) | Every production account pays by card; the wallet path stays as it is, proven by AC-9w |
| Approval at the destination | Card buyers: prices at the chosen destination, checks against the shown quote's "never more than", and saves the re-priced totals on the picked ideas with the orders; `approve_round` refuses totals that don't add up **[Claude's call]** | The buyer is charged against what they saw, and the card hold equals the "never more than" shown; placing's cap re-check reads the same totals, so it can't shrink the cap |
| Which ideas re-price | `proposed` ideas of that buyer and person, on Gift ideas or in an open round, in one SQL update filtered on `proposed`, at the rate TypeScript works out (`taxRateFor`; the SQL reads no address); never `selected`. `over_budget` is re-worked for round ideas only **[Claude's call]** | A selected idea's totals feed its order's cap re-check at placing; one statement means a concurrent approval can't be overwritten. A Gift ideas idea was judged against the next occasion's budget, which isn't saved |
| Pushed over budget by a re-price | Marked over budget; approval's existing confirm or refusal applies **[Claude's call]** | No new rule; the buyer sees it before buying |
| Emails already sent | Left as they are; later emails read the new totals **[Claude's call]** | Emails are records; the next one is right |
| Re-price on a shared address change | Not built (Out of scope) **[Claude's call]** | Rare, and it crosses the lists boundary (T19) |
| Off switch | `tax_by_address_enabled` (1); 0 = the flat rate everywhere **[Claude's call]** | E7: a money estimate gets a switch, not only a rollback |
| Shipping it | Two PRs: the three migrations first (additive; today's code runs unchanged against them), merged with CI's `migrate` job green on prod; then the code (adversarial review; `design/operations.md` > My list saving > Ship order) | CI's `migrate` runs while Vercel deploys the merge, so code calling the new functions would otherwise reach prod before them |
| Refreshing the table | Twice a year when the Tax Foundation publishes (January, July), by a data-only migration; an urgent fix is an `update` as the admin account, then the same migration **[Claude's call]** | The repo stays the source; no deploy needed to correct one row (T23) |

## Principles check

- **Simplest version?** No tax service, no per-ZIP table, no stored learned rate, no re-pricing on shared-address changes, the Buy sheet stays flat until ALL-215, and the fix page doesn't save the tax part. One new table, three settings, one rate function and one re-price function on the server, one new server action for every ship-to change.
- **Hard-coded values?** New: table `concierge.sales_tax_rates` (51 rows); settings `tax_by_address_enabled` (1), `tax_learned_tolerance_bps` (300) and `tax_estimate_buffer_bps` (100). `idea_tax_estimate_pct` (8) stays as the fallback.
- **Product boundaries?** All in the concierge module and `packages/core` (the rate becomes an input to `judgeCandidate`). The shared address is read through `shared_address_for_person`, as today. Nothing in lists changes.
- **New personal data?** None stored. A typed address is sent to `quoteAction` and used only to pick a rate; it's saved only by the buy, as in ALL-213 (T42), and only totals go back to the page. The idea run and the re-price now read the person's state and ZIP (and the buyer's past order ZIPs, server-side) to pick a rate. Nothing leaves the app: not the AI prompt, not Zinc, not events (AC-16). This revises ALL-27 AC-21 ("the idea run never reads the address") for the state and ZIP only.
- **Scope freeze:** polishing what's live is outside the freeze (planning decision 70); a normal ticket.
- **Docs and decisions** that need updating: `design/technical-design.md` §4.2 (the estimate), §6.3 (the run reads state and ZIP) and §6.5 (a card buyer's approval prices at the destination; the fix page's re-quote); T115 in `design/decisions.md` (ALL-214 built) and T54's flat-rate line; a row in `design/operations.md` for the switch and the refresh; `design/database-map.html` via `pnpm db:map`, with a lane for the new table in `apps/web/scripts/db-map/layout.json`; `planning/ideas.md` > Parked (shared-address re-price). PR 1's migrations count as round changes for the `round-page` check: its body says `Round engine page: no change, <why>` (no status or move changes). The buy screen looks different as it re-prices, so the screens and emails page is refreshed with `pnpm gallery`.

**The table.** `concierge.sales_tax_rates`: `state_code text primary key` (one of `US_STATES`), `combined_rate_bps integer not null check (0 to 2000)`, `source text not null` (e.g. "Tax Foundation, midyear 2026"), `effective_on date not null`, `updated_at timestamptz` (the shared `set_updated_at` trigger). RLS on, no policies, `service_role` only, like `app_settings`. Seeded by the migration that creates it. A separate migration lets `approve_round` take each pick's re-priced totals as optional fields; without them it behaves as today, so today's code keeps working with the new schema, before PR 2 and after a rollback (E7).

## Plan

**Architecture:** the rate is picked in one SQL function, `concierge.tax_rate_bps` (switch, then learned, then state, then flat), read through one TypeScript function, `taxRateFor`, so the idea run, every quote, approval, the fix page and the address-save re-price all get the same answer. Tax is one pure function, `taxCentsAt` in `packages/core/src/tax.ts`, mirrored by `concierge.tax_cents` in SQL (AC-23 proves they agree). A card buyer's buy screen asks the server for a fresh quote (`quoteAction` → `quoteRound`) on every ship-to change; approval prices the same way and saves the re-priced totals through `approve_round`.

**Tech stack:** Postgres migrations and pgTAP (`supabase/tests/`, `pnpm db:test`), local-db Vitest (`apps/web/modules/concierge/__tests__/*-db.test.ts`, `localStack` from `apps/web/test/local-db.ts`, `pnpm test:db`), `packages/core`, Next.js server actions, React component tests, Playwright journeys against local Supabase (`pnpm e2e`).

**Two PRs (E7).** CI's `migrate` job applies migrations while Vercel deploys the same merge, so code that calls a new function could reach production before the function does. As `design/operations.md` > My list saving > Ship order does it:

- **PR 1, the migrations only** (`feat: sales tax rates and re-price functions (ALL-214)`, `Part of ALL-214`): Tasks 1 to 3. Every change is additive: two new functions nobody calls yet, a new table and three settings, and `approve_round_orders` taking three **optional** JSON fields on each order (its signature, and `approve_round`'s, `buy_list_gift`'s and `buy_direct_gift`'s, are unchanged; without the fields it behaves exactly as today). Today's code runs unchanged against it. Merge it, then wait for CI's `migrate` job to finish green on dev and prod.
- **PR 2, the code** (`feat: estimate tax from the address (ALL-214)`, `Closes ALL-214`): Tasks 4 to 12, opened only after PR 1's `migrate` is green on prod. Rolling PR 2 back leaves today's code on the new schema, which PR 1 already proved works.

**Migrations (all in PR 1):**

| File | Task | What | Checks it trips |
|---|---|---|---|
| `supabase/migrations/20261205100000_sales_tax_rates.sql` | 1 | Table + seed + RLS, three settings, `tax_cents`, `tax_rate_bps` | `db:map` (new table: `pnpm db:map`, plus a lane in `apps/web/scripts/db-map/layout.json`); `db:types` |
| `supabase/migrations/20261205110000_approve_round_totals.sql` | 2 | `approve_round_orders` saves each pick's optional totals (copied whole from `20261204190000_direct_buy.sql`, new lines marked `-- New.`) | `round-page` (`gift_rounds`, `reconcile_round`). No table change, no signature change: no `db:map` or `db:types` diff |
| `supabase/migrations/20261205120000_reprice_ideas.sql` | 3 | `reprice_person_ideas` | `round-page` (reads `gift_rounds`); `db:types` |
| `supabase/migrations/20261205130000_tax_buffer_zero_rate.sql` | 1 (follow-up) | `tax_rate_bps` adds no buffer to a 0 state rate (owner, 2026-12-04); a new migration because the first was already applied to the shared local database | none |

`replace_failed_order` is not changed (the fix page saves no tax part).

**Round engine page:** PR 1's body carries `Round engine page: no change, tax estimate and approval totals only; no round status or step changes`. PR 2 touches no file the `round-page` check watches (`modules/concierge/rounds/` is only read by a test).

**The safety buffer** (owner, 2026-12-04): `tax_estimate_buffer_bps` is added in `tax_rate_bps`'s state branch (Task 1); everything downstream prices from the returned `bps`, so no other code changes.

### Shared shapes (code to these exactly)

**`packages/core/src/tax.ts`** (Task 4), exported from `packages/core/src/index.ts`:

```ts
export type TaxSource = "learned" | "state" | "flat";
export type TaxRate = { bps: number; source: TaxSource };
/** (a × b + d div 2) div d for whole a, b ≥ 0 and whole d > 0: halves round up. Throws RangeError otherwise. */
export function mulDivHalfUp(a: number, b: number, d: number): number;
/** mulDivHalfUp(priceCents, rateBps, 10000). */
export function taxCentsAt(priceCents: number, rateBps: number): number;
/** The idea at a new rate: tax on the price alone; goods = price + shipping + tax; total = goods + the fee already in it (totalCents − taxCents − priceCents − shippingCents). */
export function repricedAt(
  i: { priceCents: number; shippingCents: number; taxCents: number; totalCents: number },
  rateBps: number,
): { taxCents: number; goodsCents: number; totalCents: number };
```

No TypeScript learned-rate function: only SQL works it out.

**SQL** (PR 1; `set search_path = ''` on each):

```sql
-- immutable, security invoker, granted to service_role: (p_price_cents::bigint * p_rate_bps + 5000) / 10000
concierge.tax_cents(p_price_cents integer, p_rate_bps integer) returns integer
-- stable, security definer; revoked from public, anon, authenticated; granted to service_role
concierge.tax_rate_bps(p_user_id uuid, p_state text, p_zip text, p_owner_id uuid)
  returns table (rate_bps integer, source text)
-- security definer; revoked from public, anon, authenticated; granted to service_role
concierge.reprice_person_ideas(p_user_id uuid, p_person_id uuid, p_rate_bps integer)
  returns integer  -- ideas re-priced
```

`tax_rate_bps`: `tax_by_address_enabled` ≠ 1, or `p_state` null, or no row for the state → (`idea_tax_estimate_pct` × 100, `'flat'`). Otherwise the learned candidate is the buyer's latest order (`created_at desc, id desc`) joined to `concierge.order_addresses` with `upper(state) = upper(p_state)`, `left(zip, 5) = left(p_zip, 5)`, status in (`placed`, `shipped`, `delivered`), `tax_cents is not null`, `subtotal_cents > 0`, and **`p_owner_id is null` → `address_source is distinct from 'shared'`; `p_owner_id` set → `address_source = 'shared' and address_owner_id = p_owner_id`**. Its rate, `(tax_cents::bigint * 10000 + subtotal_cents / 2) / subtotal_cents` inline, is used as it is when `abs(learned − state) <= tax_learned_tolerance_bps` (the table's rate, before the buffer), else (state + `tax_estimate_buffer_bps`, `'state'`). A missing setting, or a negative one, raises (T23).

`reprice_person_ideas`: returns 0 and changes nothing when `tax_by_address_enabled` ≠ 1 or `p_rate_bps` is null or outside 0 to 2000. Otherwise **one** `update concierge.gift_ideas i … from …` with `where i.user_id = p_user_id and i.status = 'proposed' and (i.person_id = p_person_id or r.person_id = p_person_id) and (i.round_id is null or r.status in ('generating', 'awaiting_approval', 'needs_attention', 'ordered')) and i.est_tax_cents is distinct from concierge.tax_cents(i.price_cents, p_rate_bps)`, setting tax, `goods_cents = price_cents + est_shipping_cents + tax`, `est_total_cents = est_total_cents − est_tax_cents + tax`, and, when `round_id is not null`, `over_budget = coalesce(<whole charge> > r.budget_cents, false)`: a card buyer's charge is `card_charge_cents(goods, fee_part_ai_cents + fee_part_running_cents, zinc_fee_cents, card_fee_bps, card_fee_fixed_cents)` from settings, a wallet buyer's is the new total; **no account row counts as card**, as `readPayer` reads it (`coalesce(a.funding_mode, 'connect')`). It reads no address.

**`approve_round` order element** (Task 2): optional `est_tax_cents`, `est_total_cents`, `goods_cents`. When any of the three keys is present, refused `approve_round: bad totals` unless all three are present and `est_tax_cents >= 0`, `goods_cents is not distinct from i.price_cents + i.est_shipping_cents + est_tax_cents`, and `est_total_cents is not distinct from goods_cents + (i.est_total_cents − i.goods_cents)` (the one fee definition; an idea with no `goods_cents` saved makes it null, so it's refused). Saved in the existing `update concierge.gift_ideas set status = 'selected'` statement. `over_budget` isn't touched.

**Server modules (PR 2):**

```ts
// apps/web/modules/concierge/purchase/tax-rate.ts (Task 5)
export type TaxPlace = { state: string; zip: string; sharedOwnerId: string | null };
export async function taxRateFor(deps: DbDeps, userId: string, place: TaxPlace | null): Promise<TaxRate>; // rpc tax_rate_bps; throws on error
export function destinationPlace(d: Destination): TaxPlace; // sharedOwnerId = d.address_source === "shared" ? d.address_owner_id : null
export async function personTaxPlace(deps: DbDeps, personId: string): Promise<TaxPlace | null>; // recipientAddress; null unless isShippableAddress

// apps/web/modules/concierge/ideas/reprice.ts (Task 5)
export async function repriceIdeas(deps: DbDeps, ids: { userId: string; personId: string }): Promise<void>;
// taxRateFor(personTaxPlace) then rpc reprice_person_ideas; never throws.
// events: ideas.repriced { user_id, person_id, ideas, tax_source }; ideas.reprice_failed { user_id, person_id, ...errorFields }

// apps/web/modules/concierge/purchase/payer.ts (Task 8a)
export type PricedPick = { ideaId: string; taxCents: number; goodsCents: number; estTotalCents: number; chargeCents: number };
export function pricePicksAt(
  ideas: Pick<IdeaRow, "id" | "price_cents" | "est_shipping_cents" | "est_tax_cents" | "est_total_cents">[],
  rateBps: number,
  fees: FeeInputs,
): PricedPick[]; // repricedAt, then chargeCents(goods, fees)

// apps/web/modules/concierge/purchase/quote.ts (Task 8a)
export type RoundQuote = { picks: PricedPick[]; totalCents: number; capGoodsCents: number | null; neverMoreThanCents: number | null; fit: BudgetFit; taxSource: TaxSource };
export type QuoteError = "not_found" | "bad_ideas" | "no_address" | "not_card";
export async function quoteRound(deps: PurchaseDeps, input: { userId: string; roundId: string; ideaIds: string[]; shipTo: ShipTo }): Promise<RoundQuote | QuoteError>;

// apps/web/app/rounds/actions.ts (Task 8a)
export type QuoteActionResult =
  | { ok: true; goodsFor: Record<string, number>; totalCents: number; fit: BudgetFit; capGoodsCents: number | null; neverMoreThanCents: number | null }
  | { ok: false; error: QuoteError | "bad_form" | "session" };
export async function quoteAction(roundId: string, form: FormData): Promise<QuoteActionResult>; // form: ideas + the ship-to fields buyAction reads (shipToOf)
```

### Order and parallel work

`[P]` tasks share no files and define no types; every shared type is fixed above.

- **PR 1:** Tasks 1 and 2 **[P]**; Task 3 after both (it regenerates `database.types.ts` after Task 1, and AC-19 calls Task 2's `approve_round`).
- **PR 2** (after PR 1's `migrate` is green on prod): Task 4, then Task 5. Then Tasks 6, 7, 8a and 10 **[P]**. Then Tasks 8b and 9 **[P]** (both after 8a). Task 11 after 7, 8b and 9. Task 12 **[P]** any time.

| Task | PR | Owns these files |
|---|---|---|
| 1 | 1 | migration `…100000_sales_tax_rates.sql`, `supabase/tests/sales_tax_rates.test.sql`, `design/database-map.html`, `apps/web/scripts/db-map/layout.json`, `packages/core/src/database.types.ts` |
| 2 | 1 | migration `…110000_approve_round_totals.sql`, `__tests__/approve-round-totals-db.test.ts` |
| 3 | 1 | migration `…120000_reprice_ideas.sql`, `supabase/tests/reprice_ideas.test.sql`, `__tests__/reprice-db.test.ts`, `packages/core/src/database.types.ts` (after Task 1) |
| 4 | 2 | `packages/core/src/tax.ts`, `tax.test.ts`, `index.ts` |
| 5 | 2 | `purchase/tax-rate.ts`, `ideas/reprice.ts`, `__tests__/tax-rate-db.test.ts` |
| 6 | 2 | `packages/core/src/ideas.ts`, `packages/core/src/ideas.test.ts`, `ideas/run.ts`, `ideas/store.ts`, `apps/web/scripts/ai-eval-ideas.ts`, `__tests__/idea-run.test.ts` (holds the `FakeStore` that implements `IdeaStore`), `__tests__/idea-store.test.ts`, `__tests__/idea-tax-db.test.ts` |
| 7 | 2 | `people/service.ts`, `people/people.ts`, `app/people/actions.ts`, `apps/web/lib/wiring.ts`, `__tests__/people.test.ts`, `__tests__/fake-people-store.ts` |
| 8a | 2 | `purchase/payer.ts`, `purchase/quote.ts`, `app/rounds/actions.ts`, `__tests__/payer.test.ts`, `__tests__/quote-db.test.ts`, `app/rounds/__tests__/buy-actions.test.ts` |
| 8b | 2 | `purchase/approve.ts`, `__tests__/approve-tax-db.test.ts` |
| 9 | 2 | `app/rounds/[id]/buy/page.tsx`, `confirm-screen.tsx`, `app/rounds/__tests__/confirm-screen-card.test.tsx`, `confirm-screen.test.tsx` |
| 10 | 2 | `purchase/replace.ts`, `__tests__/replace.test.ts`, `__tests__/replace-tax-db.test.ts`, `__tests__/list-buy-db.test.ts` (one guard case) |
| 11 | 2 | `apps/web/e2e/tax-by-address.spec.ts`, `apps/web/e2e/seed.ts` (helpers only) |
| 12 | 2 | `design/technical-design.md`, `design/decisions.md`, `design/operations.md`, `design/ui.md`, `planning/ideas.md` |

(Paths under `purchase/`, `ideas/`, `people/` and `__tests__/` are in `apps/web/modules/concierge/`. `__tests__/fake-store.ts` is the notify store's fake; no task touches it.)

### PR 1: the migrations

#### Task 1: The rate table and the rate function (AC-4 to AC-7, AC-14, AC-15, AC-16, AC-18, AC-23, AC-24, AC-25) [P]

- [ ] Write `supabase/tests/sales_tax_rates.test.sql` (pgTAP), failing: 51 rows, spot rows TX 820, WA 957, OR 0, LA 1013, AK 182 (AC-18); `tax_cents(5000, 957) = 479` (AC-23); a delivered order with tax 310 on subtotal 4000 gives `tax_rate_bps` = (775, `learned`) (AC-23, AC-4); `authenticated` can't select `sales_tax_rates` or execute `tax_rate_bps` (AC-16); a Texas ZIP with no orders = (920, `state`); null state = (800, `flat`); `tax_by_address_enabled` 0 = (800, `flat`) (AC-14); after `update … set combined_rate_bps = 850 where state_code = 'TX'` = (950, `state`) (AC-15); tax 0 and 480 on 4000 fall back to 920; the buffer (AC-25): at 0 Texas is (820, `state`), at 250 (1070, `state`), the learned and flat rates never change with it, a learned 530 is inside the band (measured from 820), and a missing or negative buffer raises; `failed`, `cancelled`, `refunded`, a null `tax_cents` or `subtotal_cents`, another buyer's order and a different ZIP are ignored (AC-5); of two orders the later is used (AC-6); Oregon = (0, `state`): no buffer on a 0 rate (AC-7); Alaska = (282, `state`). AC-24: an order to owner O's `shared` address in 78701 is learned for `p_owner_id = O` only, never for `p_owner_id` null (78701, 78702, 78704) or another owner; an `own` order in 78701 is learned for `p_owner_id` null only.
- [ ] Run `pnpm db:test`; expect failures.
- [ ] Write the migration: `concierge.sales_tax_rates` per "The table" (`state_code` checked against the 51 codes, `combined_rate_bps integer not null check (combined_rate_bps between 0 and 2000)`, `source`, `effective_on`, `updated_at` with `public.set_updated_at`), RLS on with no policies, revoked from `anon` and `authenticated`; the appendix's 51 rows (`source 'Tax Foundation, midyear 2026'`, `effective_on '2026-07-01'`); settings `tax_by_address_enabled` (1), `tax_learned_tolerance_bps` (300) and `tax_estimate_buffer_bps` (100) with descriptions, added to `supabase/tests/app_settings.test.sql`'s list; `tax_cents` and `tax_rate_bps` as in Shared shapes.
- [ ] `supabase db reset`, then `pnpm db:test` passes; `pnpm db:types`; `pnpm db:map`, add a lane and one-line note for `sales_tax_rates` in `apps/web/scripts/db-map/layout.json`, `pnpm db:map` again; `pnpm db:map:check` and `pnpm db:types:check` pass.
- [ ] Commit `feat: state sales tax table and the rate function (ALL-214)`.

#### Task 2: approve_round saves the re-priced totals (AC-19, AC-21) [P]

- [ ] Write `__tests__/approve-round-totals-db.test.ts` (real database; the round, lease and card setup copied from `approval-db.test.ts`), failing: an order element with `est_tax_cents` 427, `goods_cents` 5427, `est_total_cents` 5527 on a $50.00 idea saved at 400/5400/5500 saves them as the idea turns `selected`. Refused `approve_round: bad totals`, no order written and the idea unchanged, for: tax −1; goods 5428; total 5528; only `est_tax_cents`; `goods_cents` null; an idea whose `goods_cents` is null (AC-21). No totals at all: ordered as today, the idea's totals unchanged. `buy_list_gift`'s path (a list-buy test call copied from `list-buy-db.test.ts`) still orders.
- [ ] Run `pnpm test:db`; expect fail.
- [ ] Write the migration: `create or replace function concierge.approve_round_orders(…)` with its whole latest body plus the check (after the `replaced` check, before the insert loop) and the three `coalesce((v_el ->> '…')::integer, …)` columns in its `update … set status = 'selected'`, each marked `-- New.` `approve_round` stays the one-line wrapper from `20261202130000_list_buy.sql`.
- [ ] Tests pass; `pnpm db:types:check` shows no diff. Commit `feat: approval can save each pick's re-priced totals (ALL-214)`.

#### Task 3: Re-price at a given rate, in one SQL update (AC-8, AC-10, AC-14, AC-19) — after Tasks 1 and 2

- [ ] Write `supabase/tests/reprice_ideas.test.sql` and `__tests__/reprice-db.test.ts` (real database), failing:
  - AC-8: `proposed` ideas in an `awaiting_approval` round and on Gift ideas (`round_id` null, `person_id` set), one `selected` on an order, one `rejected`, all at 800. `reprice_person_ideas(buyer, person, 1003)` (California with the buffer) returns 2; each `proposed` idea's `est_tax_cents`, `goods_cents` and `est_total_cents` move by the same difference; `selected` and `rejected` unchanged; every order's `max_price_cents` and `max_charge_cents` unchanged; no `costs` row. Another buyer's and another person's ideas unchanged.
  - AC-10 (card buyer): budget $102.00, $90.00 idea at 1003 → tax 903, goods 9903, total 10003, `over_budget` true (charge 10379). Then `createSupabaseRoundStore`'s reminder read (`rounds/store.ts` `roundContext`, the figures the next reminder sends) shows 10003. A wallet buyer's round idea compares the new total with the budget. An account with no `accounts` row is judged as card. A Gift ideas idea's `over_budget` unchanged.
  - AC-14: `tax_by_address_enabled` 0 → returns 0, nothing changed. A null or 2001 rate → 0.
  - AC-19: two `pg` connections. A: `begin`, `approve_round` with the pick's totals (Task 2), not committed. B: `reprice_person_ideas` blocks. Commit A; B returns. The `selected` idea keeps A's totals; the round's other `proposed` idea is re-priced; placing (`placeRound` with fake Zinc) leaves the order's cap as saved.
- [ ] Run; expect fail.
- [ ] Write the migration per Shared shapes. `supabase db reset`, `pnpm db:types`; `pnpm db:test` and `pnpm test:db` pass.
- [ ] Commit `feat: re-price a person's open ideas at a rate (ALL-214)`. Open PR 1 with the round-page line; merge; confirm `migrate` green on dev and prod before PR 2.

### PR 2: the code

#### Task 4: Tax arithmetic in packages/core (AC-1 to AC-3, AC-7, AC-23)

- [ ] Write `packages/core/src/tax.test.ts`, failing: `taxCentsAt(5000, 957) === 479`; `(5000, 820) === 410`; `(5000, 800) === 400`; `(5000, 0) === 0`; `(5000, 854) === 427`; `(9000, 1013) === 912`; `(9000, 903) === 813`; with the buffer: `(5000, 920) === 460`, `(5000, 954) === 477`, `(5000, 1057) === 529`, `(9000, 1113) === 1002`, `(9000, 1003) === 903`; `mulDivHalfUp(1, 1, 2) === 1`; negatives, fractions and `d = 0` throw `RangeError`; `repricedAt({ priceCents: 5000, shippingCents: 0, taxCents: 400, totalCents: 5500 }, 854)` → `{ taxCents: 427, goodsCents: 5427, totalCents: 5527 }`.
- [ ] Run `pnpm --filter @gifts-af/core test tax`; expect fail. Implement; export from `index.ts`. Pass. Commit `feat: tax estimate arithmetic (ALL-214)`.

#### Task 5: Reading the rate, and re-pricing from TypeScript (AC-16, AC-17, AC-24) — after Task 4

- [ ] Write `__tests__/tax-rate-db.test.ts`, failing: `taxRateFor(deps, buyer, null)` → `{ bps: 800, source: "flat" }`; Texas → 920 `state`. AC-24 fixture (a delivered order to owner O's shared 78701 address, tax 310 on 4000): `{ state: "TX", zip: "78701" | "78702" | "78704", sharedOwnerId: null }` → 920; `sharedOwnerId: O` → 775; another owner → 920. `destinationPlace` of each `destinationFor` result (typed recipient, typed buyer, `other`, the shared recipient) sets `sharedOwnerId` only for the shared one. `personTaxPlace` → null for no or an unshippable address. `repriceIdeas` for a person with a California address re-prices their `proposed` ideas at 1003 and logs `ideas.repriced` with ids and `tax_source` only; with an rpc that errors, it resolves and logs `ideas.reprice_failed` with `user_id` and `person_id` only (AC-17).
- [ ] Run; expect fail. Implement `purchase/tax-rate.ts` and `ideas/reprice.ts` per Shared shapes. Pass. Commit `feat: read the tax rate for an address (ALL-214)`.

#### Task 6: The idea run prices at the person's rate (AC-1 to AC-7, AC-16, AC-22) [P] — after Task 5

- [ ] Failing tests. `packages/core/src/ideas.test.ts`: `judgeCandidate` with `ctx.taxRateBps` 920 keeps a $50.00 offer at total 5000 + 460 + fee. `__tests__/idea-run.test.ts` (its `FakeStore`): `inputs` returning `taxRate: { bps: 1057, source: "state" }` saves `estTaxCents` 529 (AC-2); flat 800 saves 400 (AC-3); Oregon's 0 saves 0 (AC-7); list and AI ideas both use it; the `ideas.run` event carries `tax_source` and no state, ZIP or street, and the AI fake's prompt holds neither (AC-16); after `save`, `store.reprice(userId, personId)` is called once (AC-22). `__tests__/idea-tax-db.test.ts` (real database, fake Zinc and AI): a Texas person's run keeps $50.00 at 460 (AC-1); AC-4's delivered order gives 155 on $20.00; AC-22: an address saved between `inputs` and `save` ends the ideas at 920.
- [ ] Run; expect fail.
- [ ] `packages/core/src/ideas.ts`: `JudgeContext.taxPct` → `taxRateBps: number`; `judgeCandidate` uses `taxCentsAt`. `ideas/store.ts`: drop `taxPct` from `IdeaSettings` and `SETTING_KEYS`; `IdeaInputs` gains `taxRate: TaxRate`, read once in `inputs()` with `taxRateFor(…, await personTaxPlace(…))`; `IdeaStore` gains `reprice(userId: string, personId: string): Promise<void>` (calls `repriceIdeas`). `ideas/run.ts`: `ctx.taxRateBps = inputs.taxRate.bps`; the local `taxCents` (~519) is replaced by `taxCentsAt(price, inputs.taxRate.bps)` at ~459 and ~707; after `store.save` returns ≥ 0, `await deps.store.reprice(req.userId, req.personId)`; `tax_source` on `ideas.run`. `apps/web/scripts/ai-eval-ideas.ts`: `taxPct: 8` → `taxRateBps: 800`, `taxCentsAt`.
- [ ] Tests and `pnpm typecheck` pass. Commit `feat: idea runs estimate tax from the person's address (ALL-214)`.

#### Task 7: Saving or removing an address re-prices (AC-8, AC-17) [P] — after Task 5

- [ ] Failing tests in `__tests__/people.test.ts` (fake people store): `saveAddress(store, id, a, now, { placeAddressHeld, repriceIdeas })` calls `repriceIdeas(userId, id)` once after a successful save, and `removeAddress` the same after a removal; never on a refused save (shared address, not found); a `repriceIdeas` that throws leaves `{ ok: true }` and logs `person_address_reprice_failed` with ids only (AC-17).
- [ ] Run; expect fail.
- [ ] `people/service.ts`: `saveAddress` and `removeAddress` take `wiring: { placeAddressHeld?: PlaceAddressHeld; repriceIdeas?: (userId: string, personId: string) => Promise<void> }` and call it after `writeAddress` succeeds, in its own try/catch. `people/people.ts` passes it through. `apps/web/lib/wiring.ts`: `export const repriceIdeasFor = (userId: string, personId: string) => repriceIdeas({ db: createAdminClient(), now: new Date() }, { userId, personId });`. `app/people/actions.ts`: `saveAddressAction` and `removeAddressAction` pass `repriceIdeas: repriceIdeasFor`.
- [ ] Pass. Commit `feat: saving a person's address re-prices their ideas (ALL-214)`.

#### Task 8a: quoteRound and quoteAction (AC-9b to AC-9e, AC-9g, AC-20, AC-24) [P] — after Task 5

- [ ] Failing tests.
  - `__tests__/payer.test.ts`: `pricePicksAt` for $50.00 at 954 with fees (margin 45, Zinc 100, 290 bps, 30) → tax 477, goods 5477, total 5577, charge 5821; at 100 → charge 5382.
  - `__tests__/quote-db.test.ts` (real database), card buyer, round with no budget, $50.00 pick, person with no address, Settings in Texas: typed NY recipient → `totalCents` 5821, `neverMoreThanCents` 5821 (AC-9b); `{ kind: "buyer" }` → 5804 (AC-9c); typed Oregon → 5330 (AC-9e); budget $93.00 with a $90.00 pick and Louisiana → `fit` `dropped`, `neverMoreThanCents` null (AC-9g). AC-20: another user's round `not_found`; a foreign idea `bad_ideas`; a bad typed address `no_address`; a typed person address while a list owner shares one `no_address`; a wallet buyer `not_card`; no Zinc call, no `costs` row, nothing written. AC-24: with owner O's fixture, typed 78701/78702/78704 as recipient, buyer and `other` all price at 920.
  - `app/rounds/__tests__/buy-actions.test.ts`: `quoteAction` with a malformed form → `bad_form`; signed out → `session`; it passes `shipToOf(form)` and the ideas through.
- [ ] Run; expect fail.
- [ ] `purchase/payer.ts`: `pricePicksAt`. `purchase/quote.ts`: `quoteRound` reads the round (owner check), the ideas (round check), the payer (`not_card` for a wallet), the account, `destinationFor` (null → `no_address`), `taxRateFor(destinationPlace(dest))`, prices with `pricePicksAt`, then `capsForPayer(round, charges, account, true, payer, marginPct, 0)`: `capGoodsCents` = sum of caps, `neverMoreThanCents`; `fit = classifyTotal(sum of charges, budget, pct)`. Writes nothing. `app/rounds/actions.ts`: `quoteAction` (zod as `buyAction`, `signedIn()`, `roundDbDeps`).
- [ ] Pass; `pnpm typecheck`. Commit `feat: quote a card buyer's picks at a ship-to (ALL-214)`.

#### Task 8b: Approval prices at the destination (AC-9f, AC-9h, AC-9w, AC-11, AC-11b, AC-21) [P] — after Task 8a

- [ ] Failing `__tests__/approve-tax-db.test.ts` (real database, fake Zinc). Card buyer: `approveAndBuy` with a typed NY address and `shownMaxCents` from `quoteRound` → ordered; `max_price_cents` = the quote's `capGoodsCents`, `max_charge_cents` = its `neverMoreThanCents`; the idea's saved totals are 477/5477/5577; placing leaves the cap as saved; after the address save, the round's other `proposed` idea is at 954 (AC-9h, AC-11). Budget $102.00, $90.00 pick, Louisiana, not confirmed → `needs_confirmation`, nothing ordered (AC-9f). Texas row raised to 900 after a Texas quote → `price_changed` with the higher figure, nothing ordered; lowered → ordered at the lower cap (AC-11b). An idea changed between quote and approval so `approve_round` refuses `bad totals` → `{ ok: false, error: "price_changed" }`, no throw (AC-21). Wallet buyer, $55.00 saved: typed NY, no `shownMaxCents` → ordered, cap from 5500, the idea's totals unchanged (AC-9w).
- [ ] Run; expect fail.
- [ ] `purchase/approve.ts` `approveAndBuy`: move step 4 (the address-on-file check and `destinationFor`) above step 3. Card payer: `taxRateFor(destinationPlace(dest))` and `pricePicksAt` give the charges for `capsForPayer`; each `p_orders` element gains `est_tax_cents`, `est_total_cents`, `goods_cents`. Wallet payer: `ideaTotalCents` and no totals, as today. The refusal branch maps `bad totals` to `price_changed` (logged `order.approve_refused`). `order.approved` gains `tax_source`. `saveDestination`: after `savePersonAddress` succeeds, `await repriceIdeas(deps, { userId, personId })`.
- [ ] Pass. Commit `feat: a card buyer's approval prices at the destination (ALL-214)`.

#### Task 9: The buy screen re-prices on every ship-to change (AC-9 to AC-9g, AC-9w, AC-11b) [P] — after Task 8a

- [ ] Failing component tests, `quoteAction` and `buyAction` faked as these tests already fake actions (Tasks 8a and 8b are the real-thing tests, E5). `confirm-screen-card.test.tsx`: loads showing $54.00 / $57.42 (AC-9); "Ship here" with a typed NY address calls `quoteAction` once with that ship-to, then shows $54.77 and $58.21, and Buy now sends `shownMaxCents` 5821 (AC-9b); My address, back to the person, and a typed Oregon address each call it once and show their figures (AC-9c to AC-9e); a quote with `fit` `over` shows "Buy anyway" (AC-9f); `neverMoreThanCents` null disables Buy (AC-9g); Buy is disabled while a quote is pending. **Stale cap:** in New York, Buy now refused `price_changed` with 5900 shows $59.00; switching to Oregon shows Oregon's 5330 and the next Buy now sends `shownMaxCents` 5330, not 5900; likewise a `needs_confirmation` in Louisiana no longer shows "Buy anyway" after switching to Oregon. `confirm-screen.test.tsx` (wallet): no `quoteAction` call on a ship-to switch; the total stays $55.00 (AC-9w).
- [ ] Run; expect fail.
- [ ] `page.tsx`: for a card buyer, `quoteRound` for `{ kind: "recipient" }`; on a quote its figures feed the page; on `no_address`, today's saved-estimate figures. Pass `quoteAction`. `confirm-screen.tsx`: a `quoted` state (the last ok `QuoteActionResult`); every ship-to change by a card buyer calls `quoteAction`, and **every new quote clears `maxNow` and `overNow`**; the total, `fit`, `goodsFor`, `capGoodsCents` and `neverMoreThan` read from `quoted` (then `maxNow`); a pending quote disables Buy; a failed quote shows its error as `STAY` errors are shown. No new visual element.
- [ ] Pass. Commit `feat: the buy screen re-prices for where it ships (ALL-214)`.

#### Task 10: The fix page re-quotes at the re-buy's destination; the Buy sheet stays flat (AC-12, AC-13) [P] — after Task 5

- [ ] Failing `__tests__/replace-tax-db.test.ts` (fake Zinc returns the same price): AC-13's order A (to the person, whose own address moved Oregon → Louisiana): `quoteFailedOrder` → `newCents` priced at 1113; order B (`ship_to` buyer, Texas snapshot): at 920; `replaceFailedOrder` with each shown total → ordered, the idea's `est_total_cents` and `goods_cents` saved as today. A person with no address left: priced flat. And in `__tests__/list-buy-db.test.ts`, a guard: a person with a Tennessee address, a direct buy's check and Buy now's re-check both carry `taxCents` at `idea_tax_estimate_pct` (8%), not 10.61% (Tennessee with the buffer) (AC-12; it passes from the start, since `list-buy.ts` isn't changed).
- [ ] Run; expect fail.
- [ ] `purchase/replace.ts`: `requote(deps, idea, feeCents, rateBps, ids, bill)` uses `taxCentsAt` (the `idea_tax_estimate_pct` read goes). `quoteFailedOrder`: `replacementDestination(deps, failed, round.person_id, false, undefined)` first, then `taxRateFor(dest ? destinationPlace(dest) : null)`, then `requote`. `replaceUnderLease`: move `replacementDestination` above the re-quote and price at its rate; with no destination it still returns `no_address`, after the paid lookup is skipped. `replace.test.ts`'s flat-rate expectations still hold (half-up at 800 bps equals `Math.round` at 8%); fix only what breaks.
- [ ] Pass. Commit `feat: the fix page re-quotes at the address it ships to (ALL-214)`.

#### Task 11: Browser journeys (AC-8, AC-9, AC-9b, AC-9c, AC-9e, AC-9f, AC-11) — after Tasks 7, 8b and 9

- [ ] `apps/web/e2e/tax-by-address.spec.ts` (iPhone, not `@layout`), `signIn(page)`, fake Zinc: a card buyer's round, person with no address. The buy screen shows $57.42; a typed NY address and "Ship here" → $58.21; My address (Texas) → $58.04; typed Oregon → $53.30; back to NY, Buy now → ordered, and the order's `max_charge_cents` equals the "never more than" read off the page (AC-11). Second test: Louisiana over budget shows "Buy anyway" (AC-9f). Third: save a California address on the person page; Gift ideas shows the re-priced total (AC-8).
- [ ] `pnpm e2e tax-by-address` passes. Commit `test: tax by address journeys (ALL-214)`.

#### Task 12: Docs (principle 7) [P]

- [ ] `design/technical-design.md` §4.2 (learned → state → flat, the shared-address rule, rounding, the re-price), §6.3 (the run reads state and ZIP for the rate only; revises ALL-27 AC-21), §6.5 (a card buyer's buy screen and approval price at the destination; the fix page's re-quote), §6.5b (the Buy sheet stays flat until ALL-215).
- [ ] `design/decisions.md`: T54's flat-rate line gets "**Revised by T116 (ALL-214)**"; T115 part (2) says ALL-214 built; new **T116**: the rate order, the table and its refresh, the state-rate buffer, the shared-address rule, card-only re-pricing at the buy, the Buy sheet flat until ALL-215, the switch, the two-PR ship.
- [ ] `design/operations.md` settings table: `tax_by_address_enabled` (1; 0 = flat everywhere, no re-pricing), `tax_learned_tolerance_bps` (300), `tax_estimate_buffer_bps` (100; added to the state rate only, 0 = the plain table rate); `idea_tax_estimate_pct` as the fallback and the Buy sheet's rate. A short "Refreshing the sales tax table" runbook (January and July, a data-only migration; an urgent `update` as the admin account, then the same migration).
- [ ] `design/ui.md` > Approval screens: a card buyer's figures re-price on every ship-to change; a wallet buyer's don't.
- [ ] `planning/ideas.md` > Parked: re-price on a list owner's address change or a link change; ideas put back after an empty run.
- [ ] Commit `docs: tax by address (ALL-214)`.

### In the PRs

- **PR 1:** "How we'll see it working": `migrate` green on prod, and `select count(*) from concierge.sales_tax_rates` = 51 there. "How we turn it off": nothing calls the new functions yet; `tax_by_address_enabled` 0 makes them answer flat and re-price nothing. The round-page line above. Database map regenerated; published after merge by the page hook.
- **PR 2, how we'll see it working on production (E9):** `ideas.run` shows `tax_source` `state` or `learned` for people with addresses; `ideas.repriced` follows an address save; `order.approved` carries `tax_source`. Live check with `pnpm live-check` as the QA account: a person with a Texas address shows totals at 9.20% (8.20% plus the buffer) on Gift ideas; on a buy screen, switching ship-to changes the Total.
- **PR 2, how we turn it off (E7):** `update concierge.app_settings set value = '0' where key = 'tax_by_address_enabled'` (admin account): every estimate, quote and approval prices at the flat `idea_tax_estimate_pct`, and saves re-price nothing. Or Vercel's instant rollback: today's code runs on PR 1's schema.
- **Screens and emails page:** the screens look the same with different figures; run `pnpm gallery` and republish after merge only if the shots changed.

## Before coding: consistency check

- [x] Every acceptance criterion maps to a task and a test: AC-1 to AC-7 (Tasks 1, 4, 6), AC-8 (3, 7, 11), AC-9 to AC-9g (8a, 9, 11), AC-9f (8b, 9), AC-9h (8b), AC-9w (8b, 9), AC-10 (3), AC-11 (8b, 11), AC-11b (8b, 9), AC-12 (10: a guard that the Buy sheet stays flat), AC-13 (10), AC-14 (1, 3), AC-15 (1), AC-16 (1, 5, 6), AC-17 (5, 7), AC-18 (1), AC-19 (3), AC-20 (8a), AC-21 (2, 8b), AC-22 (6), AC-23 (1, 4), AC-24 (1, 5, 8a), AC-25 (1).
- [x] Every task traces back to a story or criterion (Task 12 to principle 7).
- [x] No open questions are left in the spec; the review's one owner question (a margin on the state rate) was settled 2026-12-04 as `tax_estimate_buffer_bps` (100), built in Task 1.
- [x] Adversarial review of the plan done (2026-12-04); its findings are applied above.
- [ ] A fresh adversarial review of PR 1 and PR 2 before each merge.

## Done: evidence on the ticket (T44)

- [ ] Test evidence on ALL-214: the tests above, each shown failing first, suite counts, lint, typecheck and CI, for both PRs; PR 1's `migrate` green on prod before PR 2.
- [ ] Screenshots of the buy screen before and after a ship-to switch (phone and desktop, light and dark), and Gift ideas after an address save.
- [ ] Live check after PR 2 deploys (as above), or listed as **Still open**.
- [ ] Every acceptance-criteria box ticked with a pointer to its evidence.

## Review focus

1. **Deploy order.** PR 2 must not merge before PR 1's `migrate` is green on prod, and PR 1 must leave today's code working: Task 2's no-totals and list-buy cases prove it.
2. **The shared-address leak (AC-24).** The `p_owner_id` branch of `tax_rate_bps` is the whole privacy guard, and `destinationPlace` must set `sharedOwnerId` only for a shared destination. Covered by Tasks 1, 5 and 8a.
3. **The card hold equals what was shown (AC-11, AC-11b).** `approveAndBuy` prices with the same `taxRateFor` and `pricePicksAt` as `quoteRound`, after `destinationFor`, and refuses a higher figure; `bad totals` becomes `price_changed`. Covered by Task 8b and Task 11.
4. **A stale cap on the screen.** Every new quote clears `maxNow` and `overNow`, and a pending quote blocks Buy. Covered by Task 9's New York → Oregon test.
5. **Placing can't shrink the cap (AC-9h, AC-19).** The totals saved by `approve_round` and the re-price's `status = 'proposed'` filter. Covered by Tasks 2, 3 and 8b.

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
