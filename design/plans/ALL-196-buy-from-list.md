# ALL-196 Buy a gift straight from someone's list: Spec

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a card buyer looking at someone's list can tap **Buy** on a gift, see the same Buy page as a round's gift (live price, GiftsAF fee, "Most you'll pay", their saved card), tap **Buy now**, and from then on it's an ordinary gift: claimed on the list, tracked, emailed and listed in Gifts in progress.

**Links:** [ALL-196](https://linear.app/allens-forever/issue/ALL-196) (owner, 2026-11-29, scope-freeze exception). Builds on [ALL-98](https://linear.app/allens-forever/issue/ALL-98) (card payments, [plan](ALL-98-card-payments.md)) and [ALL-193](https://linear.app/allens-forever/issue/ALL-193) (a saved card turns on paid features, [spec](ALL-193-open-concierge.md)). Decisions: T80 (pages only read; actions do), T81 (one fix page), T82 (list gifts in rounds, store routes, `lists` functions), T101 (card payments), T19, T23, T42; planning 36, 37, 53, 66, 67. Design §4.1, §4.2, §5, §6.3 step 2a, §6.5. Mock-ups: [`mockups/ALL-196-buy-from-list.html`](../mockups/ALL-196-buy-from-list.html).

## The answer in one paragraph

**A list purchase is a round purchase.** Buy now finds this year's round for the person's chosen occasion, or creates it if the tick hasn't yet, adds the list gift to it as a list idea (`gift_ideas.source = 'list'`, as T82's idea run does), and approves it through the same order path as the round screen. Everything after that (placing, the claim, the "ordered" email, tracking, the fix page, Gifts in progress, reactions) is the existing round machinery, unchanged. The occasion defaults to the person's next one the gift can still reach in time. Nothing is saved until Buy now: tapping **Buy** checks today's price and opens the Buy page in place; leaving it leaves no round behind. An occasion that already has a gift on its way is refused for now (one approval per round stays the rule).

```mermaid
flowchart LR
  L[Their linked list: Buy] -->|price check, 1¢| P[Buy page: for Christmas, Most you'll pay]
  P -->|Buy now: price checked again, never above what was shown| R{This year's Christmas round?}
  R -->|none yet| C[Create it, already leased]
  R -->|open, nothing bought yet| A[Claim its lease, add the list gift]
  R -->|gift on its way, needs a fix, busy| X[Refused, with the reason]
  C --> A2[Add the list gift] --> O[approve_round and placing: same path as the round screen]
  A --> O
  O --> T[Claimed on the list, ordered email, tracking, Gifts in progress]
```

## Spec: what it does

### Who it's for and what they can do

1. **Buy from a linked list:** as a card buyer looking at the list of someone in my people, I can tap Buy on a gift and buy it in two taps, so I don't wait for a gift round that may never offer it.
2. **Pick the occasion:** as that buyer, I can see which occasion the gift is for (the next one it can reach in time) and change it, so the budget, the emails and Gifts in progress say the right thing.
3. **Trust the price:** as that buyer, I see today's price, the GiftsAF fee and "Most you'll pay" before I buy, and I'm never charged more than that.
4. **Follow it like any gift:** after buying, the gift shows as claimed by me on the list, I get the usual "ordered" email, and it's in Gifts in progress with tracking, the fix page if it fails, and the reaction ask after.
5. **Turn it off (owner):** one setting hides Buy and refuses list purchases, without touching anything already bought.

### Acceptance criteria

| # | Given | When | Then |
|---|---|---|---|
| AC-1 | A buyer with concierge access, paid features from a saved card (ALL-193), `funding_mode` `connect`, `connect_enabled` 1, `zinc_ordering_enabled` 1 and `list_buy_enabled` 1, on the shared list of someone linked to one of their people | They view the list | Each gift with a link that nobody else has claimed shows **Buy** beside Claim. A gift claimed by someone else, already on one of their live orders, or with no link shows no Buy. The list's owner never sees Buy on their own list |
| AC-2 | Any one of AC-1's conditions is false (no card, wallet buyer, a switch off, signed out, or the list isn't linked to one of their people) | They view the list | No Buy anywhere, and the page is otherwise unchanged; nothing is looked up. An unlinked list keeps today's card above it ("Add Jennifer to your people", T78), which is the way in |
| AC-3 | A gift from AC-1 | The buyer taps Buy | One price check runs through T82's store routes, at most one Zinc lookup, counted against the price-check limits (AC-16). The Buy page opens in place with the gift's photo, store, "Arrives by", Price, shipping and tax, the GiftsAF fee (i), Estimated total, Most you'll pay, **For**, Ships to (city and state only for a list owner's shared address, T61), Gift note, the saved card, the money notice and **Buy now · about $total**. No round, idea or order row is written |
| AC-4 | The person has enabled occasions | The Buy page opens | **For** defaults to the nearest occasion in the next 12 months that passes both tests on the engine's UTC day: this gift's own ship-by day (occasion − its slowest delivery − `safety_buffer_days`) is after today, **and** the round's `ship_by_deadline` (the existing round's, or the one §4.1's schedule code would give a new round, from `planning_delivery_days`) is after today. The picker lists only occasions that pass both, each with its date. So an occasion offered is one `approve_round` will accept |
| AC-5 | No occasion of the person's passes AC-4 (none set, or every one too close) | The buyer taps Buy | The Buy page says why ("Jennifer has no occasions yet. Add one to buy from her list." with a link to Occasions, or "This can't arrive in time for any of Jennifer's occasions.") and offers no Buy now |
| AC-6 | The chosen occasion's round has a gift held, being ordered or on its way (`ordered`, `delivered`, `complete`), is `needs_attention`, is closed, or its lease is held (an idea run, the tick, another tab) | The Buy page opens or Buy now is tapped | No Buy now, with the reason: "Jennifer's Christmas gift is already on its way. Pick another occasion.", "Fix Jennifer's other Christmas gift first." (with a link to its fix page), or "We're busy with Jennifer's Christmas gift right now. Try again in a few minutes." Nothing is bought |
| AC-7 | The Buy page is showing "Most you'll pay" M | The buyer taps Buy now | The price is checked once more (a second lookup, not counted against the limits). If the new figures fit under M: it buys (AC-8), and the order's `max_price` is the lower of the new cap and the cap that M was shown for, so `max_charge_cents` is never above M. If they don't fit: nothing is bought, and the page shows the new figures with **Buy at about $new**, as the fix page does (T81). A check-only store's gift (AC-15) has no second lookup; its cap is the one shown |
| AC-8 | Buy now with no round for this occasion and year yet | It succeeds | One `gift_rounds` row is created, already leased to this request, with the dates §4.1's schedule code gives that occasion and the budget `round_candidates` gives it (T73). The list gift is saved as a new `source = 'list'` idea with `list_item_id`, and the round is approved and placed through `approve_round` and the same placing code as the round screen. The round ends `ordered`; the daily tick later creates no second round for that occasion and year (the unique key) |
| AC-9 | Buy now with a round that's `awaiting_approval`, or `generating` or `needs_address` with no live order | It succeeds | The request claims the round's lease the way the round screen does (busy means AC-6's refusal), adds the list gift as a new list idea, and orders it alone; the round's other ideas are left as they are. The round ends `ordered`, so its approval reminders stop and no more ideas are searched for this occasion |
| AC-10 | Two Buy nows at once for the same gift: two taps, two tabs, or two tabs on different occasions | Both reach the server | One order. The function locks the round, then the account, before any check, so the second sees the first's order and gets "You've already bought this" (the `already_bought` guard) |
| AC-11 | Someone else claims the gift between Buy and Buy now, or the list stops being shared | Buy now is tapped | Nothing is bought; the page says "Someone else just claimed this" or "This gift is no longer shared" (`approve_round`'s `claimed` and `not_shared`) |
| AC-12 | The buyer had claimed the gift by hand | They buy it | The approval takes over their claim (`lists.claim_for_order`), so the list still shows one claim, by them |
| AC-13 | The round has a budget and this gift is over it | The Buy page opens | It says how far over ("$10 over your $30 Christmas budget for Jennifer") and the button reads **Buy anyway · about $total**. Past the over-budget allowance it can still be bought this way (owner decision 1) |
| AC-14a | A buy succeeded | The buyer goes back to the list | The gift shows "Claimed by you · Ordered" and a line at the top links to Gifts in progress |
| AC-14b | A buy succeeded | The "ordered" email goes | It's the card-buyer "ordered" email (ALL-98), naming the gift and the occasion |
| AC-14c | A buy succeeded | The buyer opens Give or the person's page | Gifts in progress shows the round's row ("Christmas gift · Ordered") |
| AC-14d | The order fails | Zinc reports it | The usual failure email and fix page, as for any round's gift |
| AC-15 | A store Zinc can only check, with a saved list price | The buyer taps Buy | It's priced as a round prices it (T82): the list's price plus the tax estimate, labelled "Price from their list", arriving in `planning_delivery_days`. With no saved price, or a store Zinc can't buy from: "We can't buy from this store. Buy it on their site." with the product link and Claim, and no Buy now |
| AC-16 | A buyer reaches `list_buy_checks_per_day` (20), or everyone together reaches `list_buy_checks_per_day_total` (200) | They tap Buy | No lookup; "You've checked a lot of prices today. Try again tomorrow." (or "Price checks are busy today. Try again tomorrow."). Counted the way Amazon paste lookups are (`take_amazon_lookup`'s pattern), and `list_buy.check_refused` is logged with the reason |
| AC-17 | The person has no shippable address (no saved address, no shared one) and the buyer has none either | The Buy page opens | "Add Jennifer's address to buy this." with a link to her address screen that comes back to the list (`?next=` accepts `/share/` paths too), and no Buy now. Ships to offers the person or the buyer; another address isn't offered here |
| AC-18 | `list_buy_enabled` set to 0 | A buyer views a list, or a Buy page already open sends Buy now | No Buy shows, and Buy now is refused with nothing bought. Gifts already bought carry on |
| AC-19 | Every list purchase | It's checked, refused or bought | One event each (`list_buy.checked`, `list_buy.check_refused`, `list_buy.bought`, `list_buy.refused` with a reason code), carrying user, person, round, idea, order and list item ids only (E6) |
| AC-20 | A round this created holds only the failed list gift | The buyer taps **Pick a different gift** on the fix page | The round goes back to `generating` rather than `awaiting_approval`, so it finds ideas like any round, and Buy from the list works for it again. A round with other ideas behaves as T102 says today |

### Out of scope

- **A second gift for an occasion that already has one on its way** (AC-6). Today a round is approved once; letting a second approval in touches the budget ceiling, the hold and deadline paths, and the ways out of a failure (T102). Refused for now; owner decision 3.
- **Buying from a list that isn't linked to one of your people.** The card above the list already adds or links them (T78), and a link decides where a gift ships (T61, T88), so it isn't squeezed into the middle of a purchase.
- **Wallet buyers.** Buy shows only to card buyers (`connect`); wallets are being retired (planning 66).
- **Several list gifts in one go.** One gift per Buy.
- **An occasion that isn't on the person** ("just because"). A round needs one of the person's occasions; AC-5 sends them to add one.
- **Another address** on this Buy page. The person's or the buyer's own; a gift for elsewhere goes through a round.
- **Buying for a round that needs a fix** (AC-6). Refused with a link to the fix.
- **Your own gifts on My list.**
- **ALL-194, ALL-195** (room for AI ideas next to list gifts; reusing a list photo). Separate tickets.

### Open questions

Each has my recommended answer, **[Claude's call]** until the owner confirms. The ones about money or the engine are also in **Owner decisions** below.

1. **Which occasion is it for?** **[Claude's call]** The nearest of the person's enabled occasions in the next 12 months that both this gift and the round's deadline can still make (AC-4), with a picker to change it. Not "ask every time": one fewer tap, and the default is right almost always. Not "no occasion": a round needs one, and the emails, budget and Gifts in progress all speak in occasions. A far-off occasion (a March birthday, bought in November) is allowed; the gift ships now, and the page says when it arrives (owner decision 4).
2. **Does it create a round behind the scenes?** **[Claude's call]** Yes, or reuses this year's (AC-8, AC-9). This is the simplest thing that works: tracking, the "ordered" email, the fix page, Gifts in progress, reactions and the claim all hang off a round and an order already, so a separate "list order" path would copy all of them. The new work is one database function that finds or creates the round and adds the list idea, then hands over to `approve_round`'s guards and order insert, unchanged.
3. **When is the round created?** **[Claude's call]** Only at Buy now, inside the same transaction as the approval. Tapping Buy only checks the price (pages only read, T80; the check is the tap). So a buyer who looks and leaves leaves nothing behind: no early round that would send reminders or stand in for the occasion's real round later.
4. **A round that already exists.** **[Claude's call]** Join it when nothing is bought yet (`awaiting_approval`, or `generating` or `needs_address` with no live order) by claiming its lease the way the round screen does; refuse it when a gift is held, being ordered or on its way, it needs a fix, or someone holds its lease (AC-6). `approve_round` keeps its "one approval per round" rule untouched, so no new path into a second order exists. The function inserts only its own new list idea and never takes an idea id from the caller.
5. **Does buying from the list end the round?** **[Claude's call]** Yes: the round becomes `ordered`, so its approval reminders stop and no more ideas are searched for that occasion, exactly as after buying from the round screen. The Buy page says so under For: "This counts as Jennifer's Christmas gift. We'll stop Christmas reminders." (owner decision 2).
6. **Is there a delivery date to check?** **[Claude's call]** Yes, two, on the engine's UTC day: the gift's own ship-by day (its slowest delivery, `handling_days_max + delivery_days_max` from the live check or `planning_delivery_days` for a check-only store, plus `safety_buffer_days`, before the occasion) and the round's `ship_by_deadline`, which `approve_round` checks and which comes from `planning_delivery_days` (§4.1). An occasion is offered only when both are after today (AC-4), so the picker never offers one Buy now would refuse. The page shows "Arrives by Thu, Dec 3 · in time for Christmas".
7. **How does the claim work?** **[Claude's call]** Unchanged: `approve_round` claims the list gift through `lists.claim_for_order` at approval, as a round's list pick does, and a failed or cancelled order gives it back (`release_for_order`). Others see "Claimed by Aaron", the list's owner sees nothing (planning 39). A gift someone else claimed shows no Buy (AC-1) and is refused if claimed in between (AC-11).
8. **Who sees Buy?** **[Claude's call]** Only a buyer with a saved card and paid features (ALL-193), on card payments, with every switch on, on a list linked to one of their people (AC-1, AC-2). No "Buy" that leads to Add a card on the list: the person page and Give already carry that prompt (ALL-193), and the list stays a calm place to claim.
9. **Why check the price twice, and what's the ceiling?** **[Claude's call]** The first check (on Buy) is shown; nothing is saved, because saving a quote needs a round. Buy now checks again. "Most you'll pay" is a promise, so the order's `max_price` is the lower of the new cap and the one shown, and the charge can't pass it (AC-7). A rise past it buys nothing and asks again, as the fix page does (T81). Two lookups cost 2¢ a purchase, which is cheaper than a quote store.
10. **Where does the Buy page live?** **[Claude's call]** It opens in place over the list (full height on a phone, the centred column on a computer), built from the same Buy page component as `/rounds/<id>/buy`. Reloading goes back to the list. It can't be a plain URL, because loading a URL may not spend (T80) and the price check costs a lookup.
11. **Budget.** **[Claude's call]** The round's budget (from `round_candidates`, T73) applies as on the round screen, with one change: past the over-budget allowance the buyer can still buy after "Buy anyway", because they chose this exact gift. That changes PRD B-4 for this path only (owner decision 1).
12. **Limits on price checks.** **[Claude's call]** `list_buy_checks_per_day` = 20 per account and `list_buy_checks_per_day_total` = 200 for everyone (T23), counted like Amazon paste lookups. Buy now's second check isn't counted, so nobody is stopped between Buy and Buy now. These are about lookups, not idea runs, so they don't revise planning 67 (3). **[Verify]** which Zinc balance pays lookups: `operations.md` > Launch day says the shared wallet keeps $12.47 and pays every 1¢ Data API call; the plan confirms before launch.
13. **A failed gift on a round this created.** **[Claude's call]** "Pick a different gift" puts a round with no other ideas back to `generating`, not `awaiting_approval` with nothing to pick, so it finds ideas like any round and Buy from the list works for it again (AC-20). That's a small change to `drop_failed_order` and the round engine page.

## What was decided, and why

Filled in once the owner answers. Until then, the open questions above carry the recommendations.

## Owner decisions

1. Can a list gift be bought past the budget's over-budget allowance, after "Buy anyway"? My pick: yes.
2. Does buying from the list count as that occasion's gift, so its reminders and idea search stop? My pick: yes.
3. Can a second gift be bought for an occasion that already has one on its way? My pick: not now; a later ticket if wanted.
4. Can it be bought for a far-off occasion (a March birthday in November), shipping now? My pick: yes, nearest occasion by default.
5. Price-check limits of 20 per person and 200 in all a day? My pick: yes.

## Principles check

- **Simplest version?** Reuse the round, the order path and the Buy page; no new statuses, pages or emails, and `approve_round` unchanged. Cut: a second gift on a bought round, buying from an unlinked list, buying several at once, "just because" occasions, another address, wallets, saved quotes.
- **Hard-coded values?** New settings: `list_buy_enabled` (0 until launch, then 1), `list_buy_checks_per_day` (20), `list_buy_checks_per_day_total` (200). Reused: `safety_buffer_days`, `planning_delivery_days`, `order_price_margin_pct`, the card fee settings, `over_budget_pct`.
- **Product boundaries (T19)?** The list page (`lists` module) gets a Buy slot filled by the app page, as Add to my list's action is today, so `lists` never imports the concierge. The concierge reads the gift only through `lists` functions (`item_shared`, `claim_holder`, `person_list`, or a new `lists.item_for_buy` if those don't return the link and price), and claims only through `claim_for_order`.
- **New personal data (T42)?** None. The idea row holds the same fields a round's list idea holds; the list title never goes into facts or AI (T82). A shared address shows city and state only (T61). Events carry ids only (E6). The price-check counter holds a user id and a day, like `lists.amazon_lookups`.
- **Money (E7)?** "Most you'll pay" is a hard ceiling on `max_price` and the charge; `approve_round`'s guards all stay (lease, `already_bought`, `claimed`, `not_shared`, ship-by, card checks); lock order round then account; price checks capped per person and in all. Off switches: `list_buy_enabled`, `connect_enabled`, `zinc_ordering_enabled`.
- **Docs and decisions** to update once approved: a new T# in `design/decisions.md` (list purchases are round purchases; the ceiling; the budget change; drop back to `generating`); technical design §6.5 (a step for buying from a list); `design/operations.md` (a "Buying from a list" section with the settings, events and off switch); `design/ui.md` (Buy on the shared list); `design/round-engine.html` (a round created and approved in one step; the drop change); the database map (the counter table).

## Plan

Written after the owner approves this spec and the mock-ups. Sketch, for the reviewer:

**Architecture:** one new SQL function, `concierge.buy_list_gift`. For a new round it inserts the round already leased (under the unique key, so a racing tick's insert is a no-op); for an existing one it claims the lease as `claim_round_now` does and refuses a held lease. Then it locks the account, checks the round's status (AC-6), inserts its own list idea and calls `approve_round` with that idea and the capped `max_price`. The Buy now server action does the second price check, calls it, then runs the round screen's placing. The Buy action does the first check (counted) and returns the figures to the client. The round's dates come from the same `packages/core` schedule code the tick uses (`planRoundStart` and friends), with a variant that doesn't wait for the start date, and its budget from `round_candidates`.

**Tech stack:** a migration (the function, the counter table, three settings, the `drop_failed_order` change), `modules/concierge` (a list-buy action and the price check through `ideas`' list lookup), `modules/lists` (the Buy slot), `app/share/[token]`, the Buy page component, the address screens' `?next=`.

## Before coding: consistency check

- [ ] Every acceptance criterion maps to a task and a test.
- [ ] Every task traces back to a story or criterion (nothing extra).
- [ ] No open questions are left.
- [ ] Adversarial review of the spec done, and again of the plan; blockers fixed, owner decisions answered.

## Done: evidence on the ticket (T44)

- [ ] Test evidence posted on the Linear ticket: tests added (and that they failed first), suite and CI results.
- [ ] Screenshots: the list with Buy, the Buy page and its refusals, phone light and dark and desktop; the mock-ups.
- [ ] Live check: one real list purchase on production, the round and claim seen, or listed as **Still open**.
- [ ] Every acceptance-criteria box in the ticket description ticked, each with a pointer to its evidence.

## Review focus

- Two Buy nows at once, same or different occasions (AC-10), and a Buy now racing the tick's round creation or an idea run (AC-8, AC-6): real-database tests.
- The ceiling (AC-7): a second check that's higher but inside "Most you'll pay" never raises `max_price` or `max_charge_cents` above what was shown.
- The occasion test (AC-4) agrees with `approve_round` on the deadline day itself.
- The off switch and the gating (AC-1, AC-2, AC-18): no Buy, no lookup.

## Adversarial review (T55)

### Spec review, 2026-11-29

A fresh agent reviewed the first draft against CLAUDE.md and both decisions logs. Every finding is fixed above:

| Finding | Rank | Fix |
|---|---|---|
| "Most you'll pay" wasn't a ceiling: a second check inside it recomputed a higher cap | Blocker | `max_price` is the lower of the new and shown caps (AC-7, Q9) |
| The occasion test used the gift's delivery; `approve_round` uses the round's deadline from `planning_delivery_days` | Blocker | Both tests, on the engine's UTC day (AC-4, Q6) |
| Adding a gift to an `ordered` round broke the budget ceiling, holds and the ways out of a failure | Blocker | Refused for now (AC-6, Q4, owner decision 3) |
| No path for a person with no address | Should-fix | AC-17; `?next=` accepts `/share/` |
| "Round lock" was ambiguous next to the lease an idea run holds | Should-fix | Claim or create the lease; never take an idea id (Q4, Plan) |
| Two tabs on different occasions could both buy | Should-fix | Lock round then account; test (AC-10) |
| A per-account check cap with no app-wide one, no table | Should-fix | Both limits, counted like Amazon lookups; Buy now's check uncounted (AC-16, Q12) |
| "Pick a different gift" on a round this created left nothing to pick | Should-fix | Back to `generating` (AC-20, Q13) |
| Buying from an unlinked list was extra scope that dead-ended | Should-fix | Cut; the card above the list is the way in (AC-2) |
| Claim timing, check-only re-quote, AC-14 bundled, shared address, which balance pays | Nits | Fixed in Q7, AC-7, AC-14a–d, AC-3, Q12 |
