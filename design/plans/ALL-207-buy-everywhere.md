# ALL-207 Offer Buy everywhere a gift can be bought through GiftsAF: Spec and Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** wherever a buyer can claim a gift or go to the store for it, they can also **Buy** it through GiftsAF, on the same Buy page as a list buy (price check, one Total, the cap line, the saved card, Buy now). Where we can't buy it, the Buy page says why in true words.

**Links:** [ALL-207](https://linear.app/allens-forever/issue/ALL-207) (owner, 2026-12-04, scope-freeze exception). Must land before [ALL-193](https://linear.app/allens-forever/issue/ALL-193) is switched on. Builds on [ALL-196](https://linear.app/allens-forever/issue/ALL-196) ([plan](ALL-196-buy-from-list.md), T104) and the round approval (ALL-29, T80, T81). Decisions: T104, T109, T80, T81, T82, T26, T19, T23, T42, T61; planning 54 (saved gifts are private).

## The rule (owner, 2026-12-04)

> "anywhere something can be bought through us we should offer an easy buy option. we want all buy opportunities before concierge launch."
>
> "anywhere we offer Claim, or buy from the shop (Buy it yourself / Open the store's page / View on Amazon), we should also offer Buy through us."

So the test for every screen and email: **if it offers Claim or a store link for a gift, a buyer who can buy also gets Buy through GiftsAF next to it.** A store Zinc can't order from doesn't hide Buy: Buy shows, and the Buy page says why. "A buyer who can buy" is T104's gate (`listBuyOpen`: paid features from a saved card, `funding_mode` `connect`, `connect_enabled`, `zinc_ordering_enabled`, `list_buy_enabled`).

## The answer in one paragraph

Most of it is reuse. **Every gift on the person's linked list gets the list buy (`checkListGift` / `buyFromList`) wherever it shows**: the round screen's "From their list", the "Going to buy it?" box on the shared list, and list gifts on the Gift ideas screen. That needs no new money code, only one action pair keyed by person and list gift that every page calls (the share page included). **Two screens show gifts on no list: AI ideas on Gift ideas, and Saved gifts.** Both have store links, so the rule covers them, and buying them needs one new money path: `buy_list_gift` and its check table generalised to a source (`list`, `idea`, `saved`), with a double-buy key per source and its own off switch. **Round ideas keep the round approval**, as today. Screens that show only a gift already bought, a made-up gift or your own get no Buy.

## Inventory: every screen and email that shows a specific gift

"Zinc route" is `listGiftRoute` in `modules/concierge/zinc/products.ts`: Amazon (an ASIN matching an amazon.com link) and Walmart (`/ip/<id>`) are priced live from offers; Etsy (`/listing/<id>`) and Shopify (`/products/<handle>`) from product details; Best Buy and every other store only through Zinc's store check, at a list price the list's owner set (T82); an Amazon link whose saved ASIN is from another marketplace or doesn't match is refused.

| # | Surface | File | Who sees it | Offers today | Recommendation |
|---|---|---|---|---|---|
| 1 | Shared list, each gift's row | `app/share/[token]/page.tsx`, `list-buy.tsx`, `modules/lists/components/shared-list.tsx` | Anyone with the link | Claim; **Buy** for a card buyer whose person is linked (ALL-196) | **Done** (ALL-196, on with its Task 6). Moves to the shared action pair |
| 2 | Shared list, "Going to buy it?" box (tap a gift's photo or name) | `modules/lists/components/view-dialog.tsx` | Same | "Open on <store>" only | **List buy:** Buy above the store link |
| 3 | Shared list, signed-in card buyer who hasn't linked the person | `app/share/[token]/list-card.tsx` | That buyer | Claim, and "Add Jennifer to your people" | **Buy that explains** (owner decision B): "Add Jennifer to your people to buy this," with the add card |
| 4 | Shared list, signed out or without card payments | same | Guests; buyers without a card | Claim | **No Buy:** not a buyer who can buy. ALL-193's Add a card prompt is their way in |
| 5 | Person page, "Jennifer's GiftsAF list" card | `app/people/[id]/linked-list.tsx` | The buyer | Up to 3 photos, each opening the list at that gift | **No change:** no Claim or store link; each photo lands on a row with Buy |
| 6 | Person page, "Their list" row | `app/people/[id]/list/page.tsx` | The buyer | Redirects to the shared list | **No change** (lands on #1) |
| 7 | Round screen, "From their list" (list gifts not among the round's ideas: past T105's cap, or not priced in the run) | `app/rounds/[id]/round-screen.tsx` (`BuyYourselfRow`), `modules/concierge/rounds/approval.ts` (`buyYourself`) | The buyer, on any round not closed | **"Buy it yourself"** (store link), and "We can't buy these for you, but the store can.", which is already untrue for gifts past the cap | **List buy** beside "Buy it yourself", For on this round's occasion |
| 8 | Round screen, list and AI ideas | `round-screen.tsx` (`IdeaCard`) | The buyer | Tick and **Buy N gifts** while choosing; no action otherwise; no store link | **Done** (round approval). No Claim or store link, so the rule doesn't add Buy after a gift is ordered |
| 9 | Round Buy page for picks | `app/rounds/[id]/buy/confirm-screen.tsx` | The buyer | Buy now (round approval) | **Done** |
| 10 | Gift ideas screen, list gifts (`source = 'list'`) | `app/people/[id]/ideas/ideas-screen.tsx`, `modules/concierge/ideas/read.ts` | The buyer, with concierge access | Save; the title links to the store | **List buy**, by the idea's `list_item_id` |
| 11 | Gift ideas screen, AI ideas | same | same | Save; store link | **Direct buy** (the new path) |
| 12 | Saved gifts | `app/people/[id]/saved-gifts/page.tsx` (screen), `app/people/[id]/saved-gifts.tsx` (component), `modules/concierge/saved-gifts/` | The buyer only (planning 54) | Store link (when saved with one), Remove | **Direct buy** for a gift with a link; none without one |
| 13 | Gifts in progress (Give, the gifts page, the person page) | `components/gifts-in-progress.tsx`, `app/gifts/gifts-list.tsx`, `app/people/[id]/person-gifts.tsx` | The buyer | One row per round, opening it | **No Buy:** shows rounds, not gifts |
| 14 | Fix page and failed-gift choices | `app/rounds/[id]/fix/[orderId]/fix-screen.tsx`, `app/rounds/failed-gift-choices.ts`, `app/rounds/ways-out.tsx` | The buyer | Buy again, Buy at $new, next-best idea; "See Jennifer's list" for a failed list buy | **Done** for round and list gifts. A failed direct buy gets the same-gift fixes (AC-12) |
| 15 | Gift-idea emails (`heads_up`, `reminder`, `final_notice`) | `modules/concierge/notify/templates.ts`, `modules/concierge/rounds/emails.ts` | The buyer | **"Buy this"** per idea; Pick a gift; no store links | **Done** (round approval) |
| 16 | Ordered, late, on-time, delivered, failure, hold and reaction emails | `templates.ts` | The buyer | The bought gift; links to its round or fix page; tracking | **No Buy:** already bought; no store link |
| 17 | Past gifts, reaction page | `app/people/[id]/gifts/past-gifts.tsx`, `app/rounds/[id]/reaction/` | The buyer | Gifts given; no store link | **No Buy** |
| 18 | My list, the extension, home and tours | `app/lists/`, `modules/lists/components/gift-card.tsx`, `app/tour/`, `components/home/` | The list's owner; visitors | Own gifts with store links; made-up gifts | **No Buy:** never on your own list (T104); tour gifts aren't real |
| 19 | What we know, a fact's source link | `app/people/[id]/what-we-know.tsx` | The buyer | Link to the page a fact came from | **No Buy:** a source page, not a gift |

## Spec: what it does

### Who it's for and what they can do

1. **Buy from the round screen:** as a card buyer on Katie's Christmas round, I can tap Buy on a gift in "From their list" and buy it for Christmas on the same Buy page as a shared list.
2. **Buy from the "Going to buy it?" box:** on a shared list, the box that opens when I tap a gift offers Buy too.
3. **Buy a list gift from Gift ideas:** a list gift among Katie's ideas has Buy, bought as a list buy.
4. **Buy an AI idea or a saved gift:** I can tap Buy on an AI idea or a saved gift with a link and buy it for one of Katie's occasions, with the same price check, Total, cap line and card.
5. **Know why not:** when I tap Buy on a gift we can't buy (a store Zinc can't order from, a price we can't check, an occasion that's busy or too close), the Buy page says why and keeps the store link.
6. **Turn it off (owner):** `list_buy_enabled` hides every list-buy entry point; `direct_buy_enabled` hides the direct buy.

### Acceptance criteria

**Who sees Buy.** One rule for every list gift, on every screen: unclaimed or claimed by the buyer by hand, not on one of the buyer's live orders, has a link, and (on a round) not an idea the buyer rejected on this round. Buy is a button running a server action, never a link a prefetch could load (T80). Nothing is looked up until a tap.

| # | Given | When | Then |
|---|---|---|---|
| AC-1 | A card buyer on a round screen whose "From their list" has a gift meeting the rule | The screen loads | That row shows **Buy** beside "Buy it yourself". The section's line reads "Buy here, or at the store." A gift claimed by the buyer by hand reads "You claimed this" with Buy; "Already on one of your orders" is only for a gift on a live order |
| AC-2 | AC-1's row | The buyer taps Buy | The Buy page opens in place with ALL-196's figures and copy (T104 AC-3 to AC-5, AC-13, AC-15, AC-17). **For** is this round's occasion. If that occasion can't take it now (busy, needs you first, generating, wallet, or past its ship-by), the page names the occasion and gives its reason (T104 AC-6's words), and the picker offers the others, each by name and date. It never silently switches occasion. After a buy the round screen shows the gift under "Your gifts" if it was for this round, or "Bought for <occasion>" on the row if another |
| AC-3 | A card buyer and any list gift meeting the rule whose route is `refused`, or a check-only store with no list price | They tap Buy | The Buy page opens and says "We can't buy from this store. Buy it on their site." with the store link and no Buy now (T104 AC-15). No Zinc lookup is made, and the tap doesn't use up a daily price check (a small change to `checkListGift`, which today takes the check before it reads the route) |
| AC-4 | A shared list where a gift's row shows Buy | The buyer taps its photo or name ("Going to buy it?") | The box shows **Buy** first, which closes the box and runs the row's Buy; the store link stays below |
| AC-5 | (Owner decision B) A signed-in card buyer on a shared list not linked to any of their people | They tap Buy on a gift with a link | The Buy page says "Add Jennifer to your people to buy this." with the same add or link card as above the list (T78), and no lookup. Once linked, the list shows Buy as in #1 |
| AC-6 | A card buyer on Gift ideas with a list-sourced idea whose list gift meets the rule | The screen loads, then they tap Buy | Buy shows and runs the list buy for the idea's `list_item_id`. A list gift that's gone or no longer shared shows no Buy |
| AC-7 | A card buyer on Gift ideas with an AI idea, or on Saved gifts with a gift that has a link, `direct_buy_enabled` 1 | They tap Buy | One counted price check against the list buy's daily limits (T104 AC-16), then the same Buy page: photo, store, Arrives by, Total, the cap line (T109), For (the person's reachable occasions, T104 AC-4), the budget line, Ships to, gift note, card, Buy now. Nothing but the check is saved. A saved gift on a check-only store is refused as in AC-3 whatever price was typed (owner decision A) |
| AC-8 | AC-7's Buy page | Buy now | The same SQL function as a list buy, with source `idea` or `saved`: the check id used once, a second price check, the cap read from the check row and never above what was shown (T104 AC-7), one transaction that finds or creates the occasion's round, adds the gift as an idea carrying its source key, and orders it with its own cap like a `list_buy` order (T104 AC-21). The round budget is shown, never enforced; over it needs "Buy anyway" (T104 AC-13, owner decision C). Refusals as T104 AC-6, AC-10, AC-11 |
| AC-9 | A direct buy, two tabs or a second Buy now on the same saved gift or AI idea (or the same product from both screens) while the first is live | The second Buy now | Refused "You've already bought this" (`already_bought`): the transaction checks the buyer's live orders for the same source key, and for the same store and product id, as the list buy does for a list gift |
| AC-10 | Any buy from a new entry point | Afterwards | An ordinary gift: its own "ordered" email, tracking, Gifts in progress (T104 AC-14a to 14d). The screen shows it bought: "Claimed by you · Ordered" on a list, "Ordered" on an idea or saved gift (read from the source key). A saved gift stays saved |
| AC-11 | Address missing on a Buy page from the round screen, Gift ideas or Saved gifts | The buyer taps "Add Katie's address" | The address screen comes back to that page: `addressReturnPath` also accepts `/people/<uuid>/ideas` and `/people/<uuid>/saved-gifts` (revises T80 again, after T104) |
| AC-12 | A failed direct buy | Its fix page opens | Only same-gift fixes: "Check today's price" then **Buy at $new** (a live-priced store only), the address or card fix, and **Remove this gift**. No next-best idea, no "See their list". Remove resolves the failure as T104 AC-20 and AC-22 do, and doesn't count as rejecting the product: it can be suggested again later |
| AC-13 | `list_buy_enabled` 0, or `direct_buy_enabled` 0 | Any entry point it covers | No Buy shows; a Buy page already open is refused at Buy now with nothing written. The round screen keeps "Buy it yourself" |
| AC-14 | The list's owner | Any of their own gifts, anywhere | Never Buy (T104) |
| AC-15 | Every Buy, Buy now and refusal from a new entry point | It happens | One event, ids and codes only, with the entry point (`share`, `box`, `round`, `ideas`, `saved`) and the source; never the product link, title or Shopify handle (E6) |

### Out of scope

- **AI ideas on a round after its gift is ordered** (#8): no Claim or store link there, and T104 decision B keeps round ideas under the round budget.
- **Guests and buyers without card payments** (#4): ALL-193's Add a card prompt.
- **Wallet buyers.** Wallets are being retired (planning 66); they keep "Buy it yourself".
- **Emails** (#15, #16): idea emails already have "Buy this"; the rest show bought gifts.
- **Buying again from Past gifts** (#17). Parked in `planning/ideas.md`.

### Open questions

- **[Claude's call]** One action pair, keyed by person and list gift, replaces the share page's token pair; every page calls it and passes the path to refresh. The server already checks the person is the buyer's and the gift is shared with them (`readContext`, `buy_list_gift`). Why: three callers, one place (E2).
- **[Claude's call]** The direct buy generalises `buy_list_gift` and `list_buy_checks` with a source, rather than copying them. Why: about 230 lines of money SQL, already fixed once (`20261202190000_list_buy_link.sql`); a copy would drift (E2, E7). The source key on the idea is a data-shape change: it gets a T# before the plan.
- **[Claude's call]** The Buy page component moves out of `app/share/[token]/` to one shared place.
- **[Verify]** ALL-196 Task 6 (switching `list_buy_enabled` on) waits on Zinc's answer about `retailer_unavailable`. ALL-207's list entry points ride the same switch.

## Owner decisions

- **A.** A saved gift on a store Zinc can only check: refuse it ("We can't check this store's price"), never trust the price you typed as the cap? My pick: yes, refuse.
- **B.** On a shared list you haven't linked to one of your people, show Buy, and have its page say "Add Jennifer to your people to buy this"? My pick: yes.
- **C.** An AI idea or saved gift bought this way has its own cap and only shows the occasion's budget (Buy anyway over it), like a list buy? My pick: yes.
- **D.** A list gift with no store link (Claim only): no Buy, since there's nothing to order? My pick: no Buy.

## What was decided, and why

| Question | Answer | Why |
|---|---|---|
| Which surfaces get Buy? | Every one with Claim or a store link, for a buyer who can buy | Owner, 2026-12-04 (the rule) |
| A store Zinc can't order from | Buy shows; the page says why | Owner, 2026-12-04: no silent hiding |
| AI ideas and saved gifts | Buy, through one new money path (the direct buy) | Owner's rule; they have store links. The new path is justified because neither sits on a list or an open round |
| A gift on the person's list, wherever it shows | The list buy | One money path, already reviewed and tested (T104) |
| A round's ideas while choosing | Round approval, unchanged | The round budget and multi-pick live there (T80, T109) |
| A list buy from an `awaiting_approval` round | Counts as the occasion's gift and ends choosing; the Buy page says so | T104 (owner, 2026-11-29) |

## Principles check

- **Simplest version?** Reuse the list buy for every list gift; one generalised SQL function for the direct buy, not a copy; one action pair. Cut: emails, past gifts, guests, wallets, AI ideas on an ordered round.
- **Hard-coded values?** New: `direct_buy_enabled` (0 until its live check). Reused: `list_buy_enabled`, the check limits and expiry.
- **Product boundaries (T19)?** The box (#2) gets Buy through the existing `list-buy-slot` context, so `lists` never imports the concierge. Gift ideas and Saved gifts are concierge pages.
- **New personal data (T42)?** None. The source key holds ids. Events carry ids and codes only.
- **Money (E7)?** List entry points add no money code. The direct buy reuses every `buy_list_gift` guard (single-use check, cap from the check row, one transaction, lock order) plus its own `already_bought` key, and has its own off switch.
- **Docs and decisions:** a T# for the direct buy and its source key (revising T104's list-only shape and T80's return paths); `design/ui.md` (Buy entry points); `design/technical-design.md` §6.5; the round engine page if the round can gain a direct-bought gift; the screens and emails page.

## Plan

Written after the owner answers A to D.

## Before coding: consistency check

- [ ] Every acceptance criterion maps to a task and a test.
- [ ] Every task traces back to a story or criterion (nothing extra).
- [ ] No open questions are left.
- [ ] Adversarial review of the spec done, and again of the plan (below); blockers fixed, owner decisions answered.

## Done: evidence on the ticket (T44)

- [ ] Test evidence posted on the Linear ticket: tests added (and that they failed first), suite and CI results.
- [ ] Screenshots of each new Buy entry point, phone light and dark.
- [ ] Live check after deploy, or listed as **Still open**.
- [ ] Every acceptance-criteria box in the ticket description ticked, each with a pointer to its evidence.

## Adversarial review (T55)

### Spec review, 2026-12-04

A fresh reviewer read the first draft against the code. The owner's rule (Claim or a store link means Buy, no silent hiding) came in at the same time; this draft is written to both.

| Finding | Rank | Fix |
|---|---|---|
| A direct buy had no double-buy guard: no list item, no claim, a new idea each time | Blocker | A source key on the idea and an `already_bought` check on it and on store plus product id (AC-9) |
| Direct buy against decision B's budget reason | Blocker | B dropped (round ideas have no Claim or store link); the direct buy's budget rule stated and put to the owner (AC-8, decision C) |
| "Copies buy_list_gift's guards" meant a second copy of the money SQL | Blocker | Generalise `buy_list_gift` and `list_buy_checks` with a source |
| A second action pair was unneeded | Should-fix | One pair keyed by person and gift replaces the token pair |
| Address return paths from Gift ideas and Saved gifts | Should-fix | AC-11, revising T80 |
| Buy on rounds the function always refuses | Should-fix | Owner's rule: Buy shows, the page says why (AC-2); never a silent switch of occasion |
| AC-2 could buy for another occasion without saying so | Should-fix | AC-2 names the occasion and its reason; the result says which occasion |
| A failed direct buy had no way out | Should-fix | AC-12 |
| Saved gifts priced by hand | Should-fix | AC-7, owner decision A |
| Story 5 untestable without a lookup | Should-fix | Story 5 and AC-3 are about the Buy page after a tap |
| Claim rules differed between entry points | Should-fix | One rule above the table; AC-1's labels |
| Inventory paths and "From their list" copy | Nit | Rows 7 and 12 |
| "Never two ways to buy the same idea" untrue | Nit | Dropped |
| CLAUDE.md exception; events without links | Nit | Exception added; AC-15 |
