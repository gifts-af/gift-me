# ALL-196 Buy a gift straight from someone's list: Spec and Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a card buyer looking at someone's list can tap **Buy** on a gift, see the same Buy page as a round's gift (live price, GiftsAF fee, "Most you'll pay", their saved card), tap **Buy now**, and from then on it's an ordinary gift: claimed on the list, tracked, emailed and listed in Gifts in progress. That works even when the occasion already has a gift on its way.

**Links:** [ALL-196](https://linear.app/allens-forever/issue/ALL-196) (owner, 2026-11-29, scope-freeze exception). Builds on [ALL-98](https://linear.app/allens-forever/issue/ALL-98) (card payments, [plan](ALL-98-card-payments.md)) and [ALL-193](https://linear.app/allens-forever/issue/ALL-193) (a saved card turns on paid features, [spec](ALL-193-open-concierge.md)). Decisions: T104 (this design), T80, T81, T82, T56, T92, T101, T102, T19, T23, T42; planning 36, 37, 53, 66, 67. Design §4.1, §4.2, §5, §6.3 step 2a, §6.5. Mock-ups (owner-approved 2026-11-29): [`mockups/ALL-196-buy-from-list.html`](../mockups/ALL-196-buy-from-list.html).

**The case it was written for:** on 2026-11-29 the owner wants the Lotus Biscoff cookie butter from Jennifer's list for her birthday on Dec 31, next to the cake tester already ordered for it.

## The answer in one paragraph

**A list purchase is a round purchase, and a second gift is just another order on that round.** Tapping **Buy** checks the price (a counted lookup) and saves nothing else. **Buy now** checks the price once more, then makes **one database transaction**: find this year's round for the chosen occasion (or create it), take its lease, reuse or add the list gift's idea, and order it through `approve_round`. Any refusal rolls the whole transaction back, so an abandoned or refused buy leaves no round behind. Then the round screen's own placing code places it. An order bought this way is marked `list_buy`: `approve_round` accepts one such order on a round that already has gifts, while the round screen keeps "one approval per round". A `list_buy` order has **its own budget**: its cap is its own estimate plus the usual price margin, never above the "Most you'll pay" shown, and it's left out of the round's committed spend both ways. Everything after that is already per order (the "ordered", failure, hold and late emails, tracking, the claim); Gifts in progress shows the round's row as for any round with several gifts. A failed `list_buy` gift is fixed as the same gift or removed, and removing one from a round the list buy created hands the occasion back to its normal round.

```mermaid
flowchart LR
  L[Their linked list: Buy] -->|counted price check| P[Buy page: for her birthday, Most you'll pay]
  P -->|Buy now: second check, capped at what was shown| T{{One transaction}}
  T --> R{This year's birthday round?}
  R -->|none yet| C[Create it, leased]
  R -->|open, nothing held or being placed| A[Take its lease]
  R -->|arrived, closed, busy, held, past ship-by| X[Refused: nothing written]
  C --> I[Reuse or add the list idea] --> O[approve_round: one order marked list_buy]
  A --> I
  O --> PL[Placing, as the round screen] --> E[Its own ordered email, tracking, claim; the round's row in Gifts in progress]
```

## Spec: what it does

### Who it's for and what they can do

1. **Buy from a linked list:** as a card buyer looking at the list of someone in my people, I can tap Buy on a gift and buy it in two taps, so I don't wait for a gift round that may never offer it.
2. **Add another gift:** as that buyer, I can buy a list gift for an occasion that already has a gift on its way, so Jennifer gets the cookie butter and the cake tester for her birthday.
3. **Pick the occasion:** I can see which occasion the gift is for (the next one it can reach in time) and change it, so the budget, the emails and Gifts in progress say the right thing.
4. **Trust the price:** I see today's price, the GiftsAF fee and "Most you'll pay" before I buy, and I'm never charged more than that.
5. **Follow it like any gift:** after buying, the gift shows as claimed by me on the list, I get its own "ordered" email, and it's in Gifts in progress with tracking; if it fails I can fix it or remove it without touching the other gift.
6. **Turn it off (owner):** one setting hides Buy and refuses list purchases, without touching anything already bought.

### Acceptance criteria

| # | Given | When | Then |
|---|---|---|---|
| AC-1 | A buyer with concierge access, paid features from a saved card (ALL-193), `funding_mode` `connect`, `connect_enabled` 1, `zinc_ordering_enabled` 1 and `list_buy_enabled` 1, on the shared list of someone linked to one of their people | They view the list | Each gift with a link that nobody else has claimed shows **Buy** beside Claim, a button that runs a server action (never a link a prefetch could load, T80). A gift claimed by someone else, already on one of their live orders, or with no link shows no Buy. The list's owner never sees Buy on their own list |
| AC-2 | Any one of AC-1's conditions is false (no card, wallet buyer, a switch off, signed out, or the list isn't linked to one of their people) | They view the list | No Buy anywhere, and the page is otherwise unchanged; nothing is looked up. An unlinked list keeps today's card above it ("Add Jennifer to your people", T78), which is the way in |
| AC-3 | A gift from AC-1 | The buyer taps Buy | One price check (`listGiftQuote`, T82's store routes, at most one Zinc lookup) is counted (AC-16) and returns a **check id**. The Buy page opens in place with the gift's photo, store, "Arrives by", Price, shipping and tax, the GiftsAF fee (i), Estimated total, Most you'll pay, **For**, the occasion's budget line (AC-13), Ships to (city and state only for a list owner's shared address, T61), Gift note, the saved card, the money notice and **Buy now · about $total**. No round, idea or order row is written |
| AC-4 | The person has enabled occasions | The Buy page opens | **For** defaults to the nearest occasion in the next 12 months that passes both tests on the engine's UTC day: this gift's own ship-by day (occasion − its slowest delivery − `safety_buffer_days`) is after today, **and** the round's `ship_by_deadline` (the existing round's, or the one `planRoundStart` gives a new round, from `planning_delivery_days`) is after today. The picker lists only occasions that pass both, each with its date. So an occasion offered is one `approve_round` will accept |
| AC-5 | No occasion of the person's passes AC-4 (none set, or every one too close) | The buyer taps Buy | The Buy page says why ("Jennifer has no occasions yet. Add one to buy from her list." with a link to Occasions, or "This can't arrive in time for any of Jennifer's occasions.") and offers no Buy now |
| AC-6 | The chosen occasion's round is `delivered`, `complete`, `skipped` or closed; or it's `generating` (an idea search may be under way); or its lease is held (an idea run, the tick, another tab); or it has an order that's `held`, `placing` or `unconfirmed`; or it has a live wallet order | The Buy page opens or Buy now is tapped | No Buy now, with the reason: "Jennifer's birthday gift has already arrived. Pick another occasion.", "We're busy with Jennifer's birthday gift right now. Try again in a few minutes." (generating, lease, held, placing, unconfirmed), or "Jennifer's other birthday gift was paid another way. Pick another occasion." (wallet, so a round never mixes how it's paid). Nothing is bought or written |
| AC-7 | The Buy page is showing "Most you'll pay" M, with check id K | The buyer taps Buy now | Buy now needs K: unused, this user's, this list gift's, made within `list_buy_check_minutes` (30). K is checked and marked used **before** the second lookup, so a replayed or foreign K costs nothing; M is read from K's row, never from the page. The price is checked once more before anything else is written, and that lookup is counted too (AC-16). If the new figures fit under M: it buys, and the order's `max_price` is the lower of the new per-gift cap (AC-21) and the cap M was shown for, so `max_charge_cents` is never above M. If they don't fit: nothing is written, and the page shows the new figures with **Buy at about $new** and a fresh check id, as the fix page does (T81). A check-only store's gift (AC-15) has no second lookup; its cap is the one shown |
| AC-8 | Buy now with no round for this occasion and year yet | It succeeds | In one transaction: one `gift_rounds` row is created, leased to this request, with the dates `planRoundStart` gives that occasion and the budget `round_candidates` gives it (T73); the list gift is saved as a `source = 'list'` idea with `list_item_id`; one `list_buy` order is inserted by `approve_round`. Then the round screen's placing code places it. The round's status comes from its orders. The daily tick later creates no second round for that occasion and year (the unique key). Two tabs creating the same round at once: the second gets "busy" |
| AC-9 | Buy now with a round that's `scheduled`, `awaiting_approval` or `needs_address` with no order, or `ordered` or `needs_attention` with nothing held, placing or unconfirmed | It succeeds | The transaction takes the round's lease itself (refused as busy when someone holds it), reuses the round's idea for this list gift if it has one (every quote field overwritten from the new quote: price, shipping, tax, totals, `goods_cents`, `offer_id`, seller, `retailer_product_id`, delivery days, `arrive_by`; put back to `proposed` if it was `rejected`; refused if it's `selected`, which keeps T81's once rule) or adds one, and orders it alone. The round's other ideas and orders are left as they are; `approved_at` keeps its first value. The round's status comes from its orders (`reconcile_round`), so an open round becomes `ordered`: its approval reminders stop and no more ideas are searched for this occasion |
| AC-10 | Two Buy nows at once: two taps, two tabs, the same gift on two occasions | Both reach the server | One order. The transaction locks the round, then the account, before any check, and a check id works once, so the second gets "You've already bought this" (`already_bought`) or "busy" |
| AC-11 | Someone else claims the gift between Buy and Buy now, or the list stops being shared | Buy now is tapped | Nothing is written; the page says "Someone else just claimed this" or "This gift is no longer shared" (`approve_round`'s `claimed` and `not_shared`, rolled back with the rest) |
| AC-12 | The buyer had claimed the gift by hand | They buy it | The approval takes over their claim (`lists.claim_for_order`), so the list still shows one claim, by them |
| AC-13 | The round has a budget | The Buy page opens | A line shows it with what's already ordered (the round's other orders, at what they hold): "Your $30 birthday budget for Jennifer · $22.40 already ordered". When this gift takes the total over, it says how far ("$7.54 over with this one") and the button reads **Buy anyway · about $total**. It's never refused for the budget (owner, 2026-11-29), but Buy now over the budget needs the page's "Buy anyway" (`overBudgetConfirmed`), so a page that didn't show the over line can't buy over it |
| AC-14a | A buy succeeded | The buyer goes back to the list | The gift shows "Claimed by you · Ordered" and a line at the top links to Gifts in progress. Other viewers see "Claimed by Aaron"; the list's owner sees nothing (planning 39) |
| AC-14b | A buy succeeded, on a round with or without another gift | The order is placed | Its own "ordered" email goes (`ordered:<order id>`), card wording (ALL-98), naming this gift and the occasion. The other gift's emails are unchanged |
| AC-14c | A buy succeeded | The buyer opens Give or the person's page | Gifts in progress shows the round's one row ("Birthday gift"), whose line follows the gift that most needs the buyer, as for any round with several gifts (ui.md > Gifts in progress); the round page lists both gifts |
| AC-14d | Tracking and the end of the round | Each gift ships, is late or arrives | Late and back-on-time news are per gift (`late:<id>`, `ontime:<id>`); the round becomes `delivered` and its one "delivered" email goes only when every given gift has arrived; the reaction ask covers each delivered gift |
| AC-15 | A store Zinc can only check, with a saved list price | The buyer taps Buy | It's priced as a round prices it (T82): the list's price plus the tax estimate, labelled "Price from their list", arriving in `planning_delivery_days`. With no saved price, or a store Zinc can't buy from: "We can't buy from this store. Buy it on their site." with the product link and Claim, and no Buy now |
| AC-16 | A buyer has made `list_buy_checks_per_day` (20) price checks today, or everyone together `list_buy_checks_per_day_total` (200); every lookup counts, Buy's and Buy now's | They tap Buy or Buy now | No lookup; "You've checked a lot of prices today. Try again tomorrow." (or "Price checks are busy today. Try again tomorrow."). Counted under one lock in `concierge.list_buy_checks` (one row per lookup: user, list gift, time, the M it showed, used), which only the server can read or write, and `list_buy.check_refused` is logged with the reason. Rows older than 2 days are deleted by the same call that counts (T42), as `take_amazon_lookup` does |
| AC-17 | The person has no shippable address (no saved address, no shared one) and the buyer has none either | The Buy page opens | "Add Jennifer's address to buy this." with a link to her address screen that comes back to the list: `?next=` accepts `/share/<token>` paths as well as `/rounds/` ones (revises T80's rule), and nothing else. Ships to offers the person or the buyer; another address isn't offered here |
| AC-18 | `list_buy_enabled` set to 0 | A buyer views a list, or a Buy page already open sends Buy now | No Buy shows, and Buy now is refused with nothing written. Gifts already bought carry on |
| AC-19 | Every list purchase | It's checked, refused or bought | One event each (`list_buy.checked`, `list_buy.check_refused`, `list_buy.bought`, `list_buy.refused` with a reason code), carrying user, person, round, idea, order and list item ids only (E6) |
| AC-20 | A round whose only idea is a failed `list_buy` gift (the list buy created it) | The buyer taps **Remove this gift** | The failure is resolved, the claim given back, the list idea marked `rejected` (so the idea run saves fresh ideas, §6.3 step 6), `attention_reason` cleared, and the round goes back to `scheduled`, due on its normal start date (`roundStartDate`, or today if that has passed). From there it's the occasion's normal round |
| AC-21 | A `list_buy` order on a round with other orders | Its cap is set, or any later cap is worked out (placing's re-check, the fix page's re-buy of either gift) | The `list_buy` order's cap is its own: its estimate plus `order_price_margin_pct`, never above the cap shown (AC-7). It's left out of the round's committed spend and approval ceiling for every other order, and they're left out of its own. So adding the cookie butter never lowers the cake tester's cap or blocks its re-buy, and the other way round |
| AC-22 | A failed gift on a round where another gift is in play (either one, list-bought or not) | The buyer opens the failed gift's fix page | It offers the fixes its failure allows, plus **Remove this gift** (outline, with "Nothing will be bought in its place. Jennifer's other birthday gift isn't affected."). Remove resolves the failure, gives its list claim back unless another live order of the buyer's has it, and the round's status comes from its other orders again. No later email tells that failure (T102's rule for failures the buyer acted on) |
| AC-23 | A failed `list_buy` gift | Its fix page opens | Only same-gift fixes: "Check today's price" then **Buy at about $new** (a new `list_buy` order, through `replace_failed_order`, once per gift, T81), or the address or card fix; plus **Remove this gift** and **See Jennifer's list**. No next-best idea from the round is offered |
| AC-24 | The round screen's path (`approveAndBuy`, no `list_buy` mark) | It calls `approve_round` on a round that already has a live order | Still refused ("round already has a live order"). `approve_round` takes a `list_buy` order only one per call, only for a `source = 'list'` idea, and only from `buy_list_gift` |
| AC-25 | The ship-by day of a round with a `list_buy` order | It arrives | The close works as for any round with several gifts: nothing can be held or being placed by the list buy's own rule (AC-6), a placed gift carries on, and the round ends `ordered` if anything was placed |

### Known gaps, rare (scope freeze rule 2)

- A failed list gift the buyer ignores keeps the round it created until that round's ship-by day; the failure email and fix page offer Remove, which hands the occasion back (AC-20). If ignored, that occasion gets no idea round this year.
- Moving the occasion's date after a gift is bought keeps the round's date (T92's rule for rounds with a gift); far-off list buys make that more likely. Unchanged here.

### Out of scope

- **A gift for an occasion whose gift has already arrived** (`delivered`, AC-6). The "delivered" email and the reaction ask are once per round.
- **Buying from a list that isn't linked to one of your people.** The card above the list already adds or links them (T78), and a link decides where a gift ships (T61, T88).
- **Wallet buyers**, and adding to a round with a wallet order (AC-6). Wallets are being retired (planning 66).
- **Several list gifts in one go.** One gift per Buy; a second Buy adds the second.
- **An occasion that isn't on the person** ("just because"). AC-5 sends them to add one.
- **Another address** on this Buy page.
- **Your own gifts on My list.**
- **ALL-194, ALL-195.** Separate tickets.

## What was decided, and why

Owner's answers, 2026-11-29, and the redesign they asked for. Recorded as T104.

| Question | Answer | Why |
|---|---|---|
| Past the budget's over-budget allowance? | **Allowed after "Buy anyway"** (owner). PRD B-4 stays for rounds | The buyer chose this exact gift |
| Does buying from the list count as that occasion's gift? | **Yes** (owner): an open round becomes `ordered` | Same as buying from the round screen |
| A second gift for an occasion that already has one on its way? | **Yes, now** (owner, changed from Claude's pick) | Jennifer's cookie butter next to the cake tester |
| A far-off occasion, shipping now? | **Yes** (owner), nearest by default | The page says when it arrives |
| Price-check limits? | **20 a person, 200 in all, a day** (owner) | Each check is a 1¢ lookup |
| How does a second gift fit the round? | **Another order on the same round, marked `list_buy`** (Claude's call) | Emails, tracking, claims and Gifts in progress are already per order or handle several gifts |
| Per-gift or per-round budget? | **Per gift for `list_buy` orders**, both ways (Claude's call); the round budget is shown, never enforced | A shared ceiling would let one gift squeeze the other's cap or re-buy |
| When is anything written? | **Only in Buy now's one transaction, after its price check** (Claude's call, review 2) | A refusal or an abandoned page leaves nothing behind |
| A round with a gift held, being placed or unconfirmed? | **Refused as busy** (Claude's call; owner decision A) | Placing would carry the other gift along, or the new one would wait on its hold |
| A failed `list_buy` gift? | **Same gift, Remove, or See their list; no next-best idea** (Claude's call; owner decision B) | A round idea bought as `list_buy` would escape the round budget |
| Removing the only gift of a round the list buy made? | **The round goes back to `scheduled` at its normal start** (Claude's call; owner decision C) | The occasion keeps its normal idea round |
| `?next=` for the address screen | **`/share/<token>` too**, revising T80's `/rounds/`-only rule | AC-17's way back |
| Which occasion; the delivery check; the claim; who sees Buy; where the Buy page lives | As in the first draft: nearest occasion both tests pass; gift ship-by and round deadline; claim at approval; card buyers on a linked list; in place over the list | AC-1, AC-3, AC-4, AC-12 |

## Owner decisions

**All answered by the owner, 2026-11-29, each with Claude's pick:** A yes, B yes, C yes, D not in this ticket, E yes, F yes. The plan is written to these.

- **A.** No list buy while the occasion's other gift is held, being placed or unconfirmed ("Try again in a few minutes")? My pick: yes.
- **B.** A failed list gift offers only the same gift again, Remove, or "See their list", no next-best idea from the round? My pick: yes.
- **C.** Removing the only gift of a round the list buy created gives the occasion back to its normal round at its usual time? My pick: yes.
- **D.** A gift for an occasion whose first gift has already arrived? My pick: not in this ticket.
- **E.** "Remove this gift" on any failed gift that has another gift in play, round-screen picks included? My pick: yes.
- **F.** No list buy while the occasion's round is still looking for ideas (`generating`): "Try again in a few minutes"? My pick: yes.

## Principles check

- **Simplest version?** One flag (`orders.list_buy`), one counter table, one new database function; `approve_round`, `drop_failed_order` and `replace_failed_order` each gain one branch. No new statuses, pages, emails or round kinds. Cut: an occasion whose gift arrived, unlinked lists, several at once, "just because", another address, wallets, saved quotes.
- **Hard-coded values?** New settings: `list_buy_enabled` (0 until launch, then 1), `list_buy_checks_per_day` (20), `list_buy_checks_per_day_total` (200). Reused: `safety_buffer_days`, `planning_delivery_days`, `order_price_margin_pct`, the card fee settings, `round_lock_minutes`.
- **Product boundaries (T19)?** The list page (`lists` module) gets a Buy slot filled by the app page, so `lists` never imports the concierge. The concierge reads the gift only through `lists` functions, and claims only through `claim_for_order`.
- **New personal data (T42)?** None. `orders.list_buy` is a yes/no; `list_buy_checks` holds ids and a day, pruned after 2 days. A shared address shows city and state only (T61). Events carry ids only (E6).
- **Money (E7)?** Nothing is written before Buy now's checks pass; "Most you'll pay" caps `max_price` and the charge; `approve_round`'s per-gift guards stay; the unmarked path keeps one approval per round; lock order round then account; a check id works once; lookups capped. Off switches: `list_buy_enabled`, `connect_enabled`, `zinc_ordering_enabled`.
- **Docs and decisions:** T104 in `design/decisions.md`. In the build (Task 6): technical design §4.2, §5, §6.5; `design/operations.md`; `design/ui.md`; `design/round-engine.html`; the database map.

## Plan

**Goal:** build the spec in five PRs, then switch it on and buy Jennifer's cookie butter.

**Architecture:** one migration holds the money path in SQL (`orders.list_buy`, the check table, `buy_list_gift`, an inner approval function behind `approve_round`, and the `drop_failed_order` and `replace_failed_order` branches). `packages/core` gets the two pure rules (per-gift cap, eligible occasions). `modules/concierge/purchase/list-buy.ts` runs Buy (count, look up) and Buy now (use the check, look up, one transaction, placing). The share page renders Buy and the in-place Buy view; the fix page gets Remove this gift.

**Tech stack:** Supabase migrations and pgTAP, local-db Vitest (`pnpm test:db`, real database for every money test, E5), `packages/core` Vitest, Next.js server actions with zod, component tests, one Playwright journey (`pnpm e2e`).

### Global constraints

- Settings with these defaults: `list_buy_enabled` 0, `list_buy_checks_per_day` 20, `list_buy_checks_per_day_total` 200, `list_buy_check_minutes` 30. No fallback constants (T23).
- The migration is expand-only (E7): a column with a default, a table, new functions, `create or replace` of existing functions with the same signatures; older code runs on it.
- `concierge.list_buy_checks` gets RLS on and `revoke all ... from public, anon, authenticated`; every new function is granted to `service_role` only (copy `lists.amazon_lookups`).
- Every Zinc lookup goes through `listGiftQuote`, is counted before it's made, and is recorded through cost tracking as `quoteFailedOrder` records its lookup.
- Nothing is written to `gift_rounds`, `gift_ideas` or `orders` outside `buy_list_gift`, and that only after Buy now's checks pass.
- Money units: a card order's cap is worked on the whole charge with fee 0 and turned into a goods cap with `goodsCapCents`, as `capsForPayer` does; a wallet order's on its estimate with Zinc's fee. `listBuyCapCents` follows the same split.
- Events ids only (E6); copy exactly as in the acceptance criteria.
- PRs touching `modules/concierge/rounds/`, the tick or `purchase/store.ts` either change `design/round-engine.html` or carry the line `Round engine page: no change, <why>` (CLAUDE.md).

### Review focus

- Buy now's second lookup comes back higher but inside M: the new cap is never above the shown one, with M read from the check row (Task 1 pgTAP on `max_charge_cents`; Task 3 local-db test).
- The tick creating the same round in the same second as Buy now: one round; the buyer gets the buy or busy, never an error page (Task 1 pgTAP inserting the round first, then calling `buy_list_gift`).
- A refusal inside the approval (claimed) after `buy_list_gift` created the round: no `gift_rounds` row left (Task 1 pgTAP).
- Cake tester placed, cookie butter added, cake tester fails and is re-bought higher on the fix page: the page's "Most you'll pay" and `replaceFailedOrder` both ignore the cookie butter (Task 3 tests).
- A check id replayed, another user's, or 31 minutes old: refused with no Zinc call (Task 1 pgTAP, Task 3 test).

### Which tasks run in parallel

| Wave | Tasks | Why |
|---|---|---|
| 1 | **Task 1** (SQL), **Task 2** (core rules) | No shared files |
| 2 | **Task 3** (purchase module, after 1 and 2) | Owns `place.ts`, `replace.ts`, the fix page's committed-spend call and `concierge/index.ts`'s new exports |
| 3 | **Task 4** (share page and Buy view, after 3), **Task 5** (fix page's Remove, after 3) | Different files: `app/share/`, `modules/lists`, `lib/safe-next.ts` against `app/rounds/` |
| 4 | **Task 6** (docs, switch on, Jennifer's live buy) | After everything is on production |

### Task 1: The money path in SQL (AC-6 to AC-11, AC-16, AC-20 to AC-25) [P]

**Files:**
- Create: `supabase/migrations/<timestamp>_list_buy.sql`, `supabase/tests/list_buy.test.sql`
- Modify: `design/round-engine.html` (a round created and approved in one step; an `ordered` round gaining a gift; the two drop branches)
- Regenerate: `packages/core/src/database.types.ts`, `design/database-map.html` (`list_buy_checks` given a lane in `apps/web/scripts/db-map/layout.json`)

**Interfaces:**
- Produces:
  - `orders.list_buy boolean not null default false`.
  - `concierge.list_buy_checks (id uuid pk, user_id uuid, list_item_id uuid, created_at timestamptz, shown_max_cents integer, used_at timestamptz)`.
  - `concierge.take_list_buy_check(p_user_id uuid, p_list_item_id uuid) returns jsonb` → `{"ok": true, "check_id"}` or `{"ok": false, "reason": "user_limit" | "total_limit"}`; locks the user then a fixed total key, deletes this user's rows older than 2 days, counts the last 24 hours.
  - `concierge.show_list_buy_check(p_check_id uuid, p_shown_max_cents integer) returns void`: saves the M the page showed.
  - `concierge.use_list_buy_check(p_user_id uuid, p_list_item_id uuid, p_check_id uuid) returns integer` (the saved M): raises `check` when the id is missing, used, another user's or item's, or older than `list_buy_check_minutes`; marks it used.
  - `concierge.approve_round_orders(p_round_id, p_user_id, p_lock, p_orders, p_list_buy boolean)`: not granted to anyone; today's `approve_round` body. `approve_round(p_round_id, p_user_id, p_lock, p_orders)` keeps its signature and calls it with false. With true: exactly one order, its idea `source = 'list'`, the status rule "open and not `delivered`, `complete`, `skipped` or `generating`", the live-order rule skipped, `approved_at` kept if already set, the order inserted with `list_buy` true.
  - `concierge.buy_list_gift(p_user_id uuid, p_person_id uuid, p_occasion_id uuid, p_list_item_id uuid, p_shown_max_cents integer, p_round jsonb, p_idea jsonb, p_order jsonb, p_now timestamptz) returns jsonb` → `{"round_id", "lock", "order_id"}`. Checks first: `list_buy_enabled` is 1; the person is the user's and linked to the list holding the item; the occasion is the person's, enabled; `p_round`'s dates are the occasion's next date, a ship-by after today and a start date on or before it. Then: lock or insert the round, a new one with its budget by the rule of ound_candidates for this one person and occasion, not a scan of every user (unique violation → `busy`), lock the account, the AC-6 refusals, reuse or insert the idea (AC-9's field list; `selected` refused), `approve_round_orders(..., true)`, and `max_charge_cents` ≤ `p_shown_max_cents` (refused `price_changed`). Raises `P0001` with one of: `off`, `not_yours`, `bad_dates`, `busy`, `arrived`, `closed`, `generating`, `wallet`, `past_ship_by`, `price_changed`, or the approval's own words (`claimed`, `not_shared`, `already_bought`, `fees_changed` and the card refusals), always prefixed `buy_list_gift:` so the app parses one prefix.
  - `drop_failed_order`: with another order in play, resolve, release the claim unless another live order has it, `reconcile_round`; with no other idea and no other order, mark the list idea `rejected`, clear `attention_reason`, set `scheduled` with `next_action_at` = greatest(start date, now). Its "only gift" path unchanged.
  - `replace_failed_order`: the new order inherits `list_buy`; a `list_buy` failure can be replaced only by its own idea.

- [x] **Step 1: Write the failing pgTAP tests:** the grants (as `authenticated`, no select, insert, update or delete on `list_buy_checks`, no execute on the new functions); create-and-buy on an empty occasion; a `claimed` refusal leaving no round; `use_list_buy_check` refusing used, foreign, other-item and 31-minute-old ids; the unique-key race giving the buy on the existing round, and a held lease giving `busy`; an `ordered` round gaining a second order with the first untouched and `approved_at` unchanged; refusals `busy` (held, placing, unconfirmed), `generating`, `arrived`, `wallet`, `past_ship_by`, `not_yours` (another user's person, an occasion of another person), `bad_dates`, `off`; reusing a `rejected` idea with every quote field overwritten; a `selected` idea refused; the unmarked `approve_round` still refused on a round with a live order; `max_charge_cents` above `p_shown_max_cents` refused; the three drop branches (AC-20's `attention_reason`, AC-22's company case writing no `fail:` key yet sending nothing later because the failure is resolved); `replace_failed_order` inheriting the mark and refusing another idea; the take function at 20 and 200 and its pruning; AC-25's close with a `list_buy` order placed.
- [x] **Step 2: Run** `pnpm db:test`; they fail.
- [x] **Step 3: Write the migration.**
- [x] **Step 4: Run** the whole `pnpm db:test`, `pnpm test:db`, `pnpm db:types`, `pnpm db:map`, `pnpm round-page:check`.
- [x] **Step 5: Commit** `feat(db): buy a list gift in one transaction, as a second gift if need be (ALL-196)`.

### Task 2: The two rules in `packages/core` (AC-4, AC-21) [P]

**Files:**
- Create: `packages/core/src/list-buy.ts`, `packages/core/src/list-buy.test.ts`; export from `packages/core/src/index.ts`

**Interfaces:**
- Produces:
  - `listBuyCapCents(p: { totalCents: number; feeCents: number; marginPct: number; shownCapCents: number }): number`, in the units of the global constraint: `min(floor(totalCents × (1 + marginPct/100)) − feeCents, shownCapCents)`; throws `RangeError` at ≤ 0.
  - `listBuyOccasions(p: { occasions: (OccasionRule & { id: string })[]; existing: { occasionId: string; occasionYear: number; shipByDeadline: CalendarDate }[]; slowestDays: number; today: CalendarDate; s: ScheduleSettings }): { occasionId: string; occasionDate: CalendarDate; occasionYear: number; roundShipBy: CalendarDate; startDate: CalendarDate }[]`, nearest first, within 12 months, each passing both AC-4 tests (a new round's deadline and start from `planRoundStart`, including its fast-shipping fallback).
  - `capOrders<T extends { id: string; list_buy: boolean }>(order: T, all: T[]): T[]`: the other orders a cap may count. For a `list_buy` order: none. For a round order: the round orders other than itself, never a `list_buy` one.

- [x] **Step 1: Write the failing tests:** Jennifer's case (today 2026-11-29, birthday Dec 31, 3-day delivery, buffer 2, planning 7) offers Dec 31 with round ship-by Dec 22; a 10-day gift isn't offered for an occasion 11 days out; on Dec 17 Christmas is still offered for a 2-day gift (the fast deadline, Dec 22) and dropped on Dec 21; a March birthday is offered with its February start date; `listBuyCapCents` with a 1240¢ charge, 10% and shown 1364 is 1364, and a 1300¢ re-quote is 1364 (not 1430); `capOrders` for two `list_buy` orders and two round orders on one round.
- [x] **Step 2: Run** `pnpm --filter @gifts-af/core test`; they fail.
- [x] **Step 3: Implement** them on `planRoundStart`, `shipByDeadline` and `nextOccurrence`.
- [x] **Step 4: Run** the tests; they pass.
- [x] **Step 5: Commit** `feat(core): list purchase caps and eligible occasions (ALL-196)`.

### Task 3: Buy and Buy now (AC-3, AC-7 to AC-14d, AC-16, AC-18, AC-19, AC-21)

Depends on Tasks 1 and 2.

**Files:**
- Create: `apps/web/modules/concierge/purchase/list-buy.ts`
- Modify: `apps/web/modules/concierge/purchase/place.ts` (`recheckedCaps` counts only `capOrders`; a `list_buy` order keeps its own cap), `replace.ts` (committed spend through `capOrders`; a `list_buy` re-buy capped by `listBuyCapCents`), `apps/web/app/rounds/[id]/fix/[orderId]/page.tsx` (its `committedSpendCents` call at line ~84 through `capOrders`), `apps/web/modules/concierge/index.ts` (exports)
- Test: `apps/web/modules/concierge/__tests__/list-buy-db.test.ts` (added to `LOCAL_DB_TESTS`), `apps/web/modules/concierge/purchase/__tests__/list-buy.test.ts` (refusal mapping, Zinc mocked)

**Interfaces:**
- Consumes: Task 1's functions, Task 2's rules, `listGiftQuote`, `destinationFor`, `saveDestination`, `moneyFields`, `readPayer`, `withLease`, `placeRound`, `giftOutcomes`, cost tracking's lookup record.
- Produces:
  - `checkListGift(input: { userId: string; personId: string; listItemId: string; occasionId?: string }, deps: PurchaseDeps): Promise<ListBuyView | ListBuyRefusal>`, where `ListBuyView = { checkId; gift; quote; fee; neverMoreThanCents; occasions; occasionId; budget: { budgetCents; orderedCents } | null; overBudgetCents: number | null; shipTo }`; it saves M with `show_list_buy_check`. Choosing another occasion in the picker calls it again with no lookup: the figures don't change, only the budget line, so the quote is kept in the check row's M and the view, never re-fetched.
  - `buyFromList(input: { userId; personId; listItemId; occasionId; checkId; overBudgetConfirmed: boolean; shipTo; giftMessage }, deps): Promise<{ ok: true; roundId: string; outcome: GiftOutcome } | ListBuyRefusal>`.
  - `ListBuyRefusal = { ok: false; error: "off" | "not_allowed" | "check" | "limit_user" | "limit_total" | "unsupported" | "no_occasion" | "no_address" | "needs_confirmation" | "busy" | "generating" | "arrived" | "closed" | "wallet" | "past_ship_by" | "not_yours" | "claimed" | "not_shared" | "already_bought" | "price_changed" | "fees_changed" | CardRefusal; view?: ListBuyView }`; `lease not held` and `bad_dates` map to `busy`.

- [x] **Step 1: Write the failing local-db tests** (real database, Zinc and Stripe faked, E5): Jennifer's case end to end (a round with a placed card order; Buy then Buy now; two orders, the second `list_buy`, its cap ≤ M, the first's cap unchanged; one claim; the outcome is the new gift's, "ordered", even when the round's other gift has an unresolved failure; one `ordered:<id>` email for the new order only); a hand claim taken over (AC-12); the price rising inside M (bought, cap = shown) and above it (`price_changed`, nothing written, a new check id); a replayed check id with no Zinc call; the 21st check refused with no Zinc call; `list_buy_enabled` 0 refusing Buy now with nothing written (AC-18); the fix page and `replaceFailedOrder` re-buying the first gift without counting the `list_buy` order; one event per outcome with ids only (AC-19).
- [x] **Step 2: Run** `pnpm test:db`; they fail.
- [x] **Step 3: Implement** `list-buy.ts` (gating: `list_buy_enabled`, `has_paid_features`, `connect`, `connect_enabled`, `zinc_ordering_enabled`; Buy: take, look up, record the cost, show; Buy now: use the check, look up, record the cost, `buy_list_gift`, `saveDestination`, `placeRound` under the returned lease with `withLease`, then `giftOutcomes` for the returned order), and the three cap changes.
- [x] **Step 4: Run** `pnpm test:db`, `pnpm test`, `pnpm lint`, `pnpm typecheck`; the PR body carries the round-engine line (`place.ts` changes caps, not how a round moves).
- [x] **Step 5: Commit** `feat: buy a gift straight from a list (ALL-196)`.

### Task 4: Buy on the shared list, and the Buy view (AC-1 to AC-5, AC-13, AC-14a, AC-15, AC-17, AC-18)

Depends on Task 3.

**Files:**
- Create: `apps/web/app/share/[token]/buy-actions.ts` (server actions `checkListGiftAction(token, itemId, occasionId?)` and `buyFromListAction(form)`, zod-validated, the user from the session, the person from the list's link)
- Create: `apps/web/app/share/[token]/list-buy.tsx` (a client component: the in-place view from `card-ui.tsx`'s `FeeInfo`, `CostLine`, `SavedCard`, `CardMoneyNotice`; the For picker with `NativeSelect`; each refusal's copy)
- Modify: `apps/web/modules/lists/components/shared-list.tsx` (props `buyable?: string[]` and `buyAction?: (itemId: string) => Promise<…>`, shown beside Claim, the way `addToMine` is passed), `apps/web/app/share/[token]/page.tsx` (passes them when AC-1 holds), `apps/web/lib/safe-next.ts` (`/share/<token>`, the token's own character set only)
- Test: `apps/web/app/share/[token]/__tests__/list-buy.test.tsx`, `apps/web/lib/__tests__/safe-next.test.ts`, `apps/web/app/share/[token]/__tests__/buy-gating.test.ts` (AC-2: no Buy and no lookup for each failing condition), `apps/web/e2e/list-buy.spec.ts` (`@layout` for the Buy row and view)

- [x] **Step 1: Write the failing tests:** Buy shows only under AC-1, never for the owner; each AC-2 condition renders no Buy and calls no lookup; each refusal renders its AC copy; the For picker lists only offered occasions and re-renders the budget line without a lookup; the budget line and **Buy anyway**; `safe-next` accepts `/share/abc_D-1` and refuses `/share/../x`, `//evil` and `https://evil`; the journey buys Jennifer's cookie butter against the local stack with Zinc faked and sees "Claimed by you · Ordered".
- [x] **Step 2: Run** them; they fail.
- [x] **Step 3: Make them pass.** Run `pnpm gallery` and republish the screens and emails page.
- [x] **Step 4: Run** `pnpm lint && pnpm typecheck && pnpm test && pnpm e2e -- list-buy`.
- [x] **Step 5: Commit** `feat: Buy on a shared list (ALL-196)`.

### Task 5: Remove this gift on the fix page (AC-20, AC-22, AC-23)

Depends on Task 3. Runs alongside Task 4.

**Files:**
- Modify: `apps/web/modules/concierge/rounds/approval.ts` (`dropFailedOrder` returns which branch ran), `apps/web/app/rounds/ways-out.tsx` and `apps/web/app/rounds/[id]/fix/[orderId]/page.tsx` (Remove this gift with its helper line when another gift is in play, or when a list-made round has nothing else; a `list_buy` failure shows only same-gift fixes and **See Jennifer's list**)
- Test: `apps/web/app/rounds/__tests__/ways-out.test.tsx`, a local-db test for the two branches through `dropFailedOrder` (no later failure email after Remove, AC-22)

- [x] **Step 1: Write the failing tests:** a failed gift next to a placed one shows Remove with "Nothing will be bought in its place. Jennifer's other birthday gift isn't affected."; after Remove the round reads `ordered`, the claim is gone and the next tick sends no failure email; a `list_buy` failure shows no next-best idea; a list-made round's Remove leaves it `scheduled` with no live order.
- [x] **Step 2: Run** them; they fail.
- [x] **Step 3: Make them pass.**
- [x] **Step 4: Run** `pnpm lint && pnpm typecheck && pnpm test && pnpm test:db`; the PR body carries the round-engine line or Task 1's page change covers it.
- [x] **Step 5: Commit** `feat: remove a failed gift that has company (ALL-196)`.

### Task 6: Docs, switch on, Jennifer's buy (E9)

- [ ] Technical design §4.2 (per-gift caps), §5 (a round can gain a gift; the drop branches), §6.5 (buying from a list); `design/operations.md` > Buying from a list (settings, events, off switch); `design/ui.md` (Buy on the shared list; Remove this gift).
- [ ] Set `list_buy_enabled` = 1 on production.
- [ ] Live check: the owner buys the Lotus Biscoff cookie butter from Jennifer's list for her Dec 31 birthday; the round has two orders, one claim, the cookie butter's own "ordered" email, and a Stripe charge ≤ Most you'll pay. Post on ALL-196.

## Before coding: consistency check

- [x] Every acceptance criterion maps to a task and a test: AC-1, 2, 3, 4, 5, 13, 14a, 15, 17 → Task 4; AC-3, 7 to 14d, 16, 18, 19, 21 → Task 3; AC-6 to 11, 16, 20 to 25 → Task 1; AC-4, 21 → Task 2; AC-20, 22, 23 → Task 5. AC-14c and 14d are the existing per-order code, checked in Task 3's end-to-end test (the round's row, `late:<id>`) and Task 6's live check.
- [x] Every task traces back to a story or criterion.
- [x] No open questions are left: owner decisions A to F are written to the picks; a "no" changes Task 1's refusals and Task 5 only.
- [x] Adversarial reviews of the spec (twice) and the plan done; blockers fixed. A re-review of the fixed plan runs with Task 1's PR review.

## Done: evidence on the ticket (T44)

- [ ] Test evidence posted on the Linear ticket: tests added (and that they failed first), suite and CI results.
- [ ] Screenshots: the list with Buy, the Buy page and its refusals, Remove this gift, phone light and dark and desktop; the mock-ups.
- [ ] Live check: Jennifer's cookie butter (Task 6), or listed as **Still open**.
- [ ] Every acceptance-criteria box in the ticket description ticked, each with a pointer to its evidence.

## Adversarial review (T55)

### Spec review 1, 2026-11-29 (first draft)

Fixed: "Most you'll pay" as a ceiling (AC-7); the occasion test agreeing with `approve_round` (AC-4); the address path (AC-17); the lease (AC-9); lock order (AC-10); two check limits (AC-16); unlinked lists cut (AC-2). Its blocker on second gifts was reversed by the owner and redesigned (review 2).

### Spec review 2, 2026-11-29 (second gifts)

| Finding | Rank | Fix |
|---|---|---|
| A refused or abandoned buy left a round behind and could use up the occasion's year | Blocker | Price check before any write; one transaction that rolls back (AC-7, AC-8); Remove hands a list-made round back (AC-20) |
| Going back to `generating` couldn't save new ideas while the list idea was still on the round | Blocker | Mark it `rejected`, back to `scheduled` (AC-20) |
| The unique index on a round's list idea | Blocker | Reuse the round's idea, re-priced, `rejected` allowed (AC-9) |
| Uncounted Buy now lookups were free to script | Blocker | Every lookup counted; Buy now needs a single-use check id (AC-7, AC-16) |
| Engine changes not listed | Should-fix | Listed in AC-9 and Task 1's interfaces; `claim_round_now` unchanged |
| A held, placing or unconfirmed gift dragged or blocked the new one | Should-fix | Refused as busy (AC-6, owner decision A) |
| Re-buying a failed list gift unspecified | Should-fix | Same gift only, inherits `list_buy` (AC-23) |
| "One database call" impossible with the Zinc re-quote | Should-fix | The sequence: check, then one transaction, then placing |
| `?next=` for `/share/` revises T80 | Should-fix | Recorded in T104 and AC-17 |
| Mixed funding on one round | Should-fix | Refused (AC-6) |
| Late placing of a slow gift, T92, pruning, who sees "Ordered", Buy as an action | Nits | Known gaps; AC-16; AC-14a; AC-1 |

### Plan review, 2026-11-29

| Finding | Rank | Fix |
|---|---|---|
| `list_buy_checks` was writable by any signed-in user through default grants | Blocker | RLS on, grants revoked, functions for `service_role` only, pgTAP (Global constraints, Task 1) |
| The fix page's own committed-spend call was missed | Blocker | Task 3 changes it and tests it |
| A render-function prop can't cross from the server page to the client list | Blocker | `buyable` ids plus a server action prop (Task 4) |
| Buy now reported the round's state, not the new gift's | Blocker | `giftOutcomes` for the returned order (Task 3) |
| A transaction-local setting as hidden state | Should-fix | An ungranted inner function with `p_list_buy`, `approve_round` a same-signature wrapper |
| Cap units unclear; M trusted from the client | Should-fix | Units in Global constraints; M saved on the check row (AC-7) |
| Two `list_buy` orders could squeeze each other | Should-fix | `capOrders`: a `list_buy` cap counts no other order |
| The check id checked only after the lookup; UTC-day expiry | Should-fix | `use_list_buy_check` first; 30-minute expiry |
| A pruning job where an inline delete does | Should-fix | Pruned inside `take_list_buy_check` |
| `scheduled` unspecified; `generating` mid-run | Should-fix | `scheduled` allowed; `generating` refused (AC-6, AC-9; owner decision F) |
| Reusing an idea kept stale quote fields; `selected` slipped past T81 | Should-fix | Every field overwritten; `selected` refused (AC-9) |
| `buy_list_gift` trusted the person, occasion and dates | Should-fix | Checked in SQL (Task 1) |
| Refusal list incomplete | Should-fix | `fees_changed`, card refusals, `lease not held` (Task 3) |
| AC-4 test used the wrong deadline | Should-fix | The fast-shipping fallback in the test (Task 2) |
| ACs claimed covered with no test | Should-fix | Tests named for AC-2, 12, 14b, 18, 19, 22, 25 |
| Wave clashes; the round-page check | Should-fix | Waves reordered; the PR-body line (Global constraints) |
| Cost tracking, Consumes list, `attention_reason`, `round_candidates` for one person, `overBudgetConfirmed`, two refusal prefixes, the switch in SQL | Nits | Fixed in Global constraints, Task 1, Task 3, AC-13, AC-20 |

### Plan re-review, 2026-11-29 (the fixed plan, run with Task 1)

A fresh reviewer checked the fixed plan against the code. Fixes go into the task that owns them; where they change the text above, this table wins.

| Finding | Rank | Fix (task) |
|---|---|---|
| The list owner edits the gift's link between Buy and Buy now, so a reused idea buys the old product with new figures | Blocker | The check row saves `retailer` and `retailer_product_id`; Buy now refuses `changed` with a fresh view when they differ; reusing an idea overwrites every list and quote field, `product_url`, `title`, `image_url` and handling days included (Tasks 1, 3) |
| Placing's re-check would cap a lone list buy at the round budget, or squeeze a round gift's cap when both are held | Blocker | `recheckedCaps` splits held orders: a `list_buy` order gets `min(saved, listBuyCapCents(fresh, shown = saved))` with no budget ceiling; round orders go through `sequentialCaps` among themselves (Task 3) |
| `orders.list_buy` unreadable to the fix page's column grants | Should-fix | `grant select (list_buy)` to `authenticated` (Task 1) |
| Check rows pruned per user only (T42) | Should-fix | Prune everyone's rows older than 2 days, as `take_amazon_lookup` (Task 1) |
| Buy now's lookup not limit-checked; no source for the fresh check id | Should-fix | `use_list_buy_check` counts and limits Buy now's lookup; a reissue function gives the fresh id without counting again (Tasks 1, 3) |
| The For picker couldn't rebuild the budget line without trusting the client | Should-fix | The first view carries the budget line for every offered occasion; switching is client-side; `show_list_buy_check` is set-once (Tasks 1, 3, 4) |
| The picker could default to a skipped, closed or delivered round | Should-fix | `listBuyOccasions` takes each round's status and close, and drops those (Task 2) |
| The gift's delivery test ignored handling days | Should-fix | Same test as placing's `canArriveInTime` (Task 2) |
| A `selected` list idea gave an unmapped error | Should-fix | Refused as `replaced`, "Pick another occasion" (Tasks 1, 3) |
| "Busy, try again in a few minutes" is untrue for holds that wait on the buyer | Should-fix | Say why and link to the round: "Jennifer's other birthday gift needs you first" (Tasks 3, 4) |
| `bad_dates` mapped to busy; schedule math re-derived in SQL | Should-fix | SQL checks only cheap facts; `bad_dates` logs and says "Something changed. Reload." (Tasks 1, 3) |
| A new round's budget rule duplicated | Should-fix | Read it from `round_candidates` (Task 1) |
| "Claimed by you · Ordered" has no data path into the lists module | Should-fix | An `ordered` ids prop from the page (Task 4) |
| AC-10, AC-11 `not_shared`, AC-14c, AC-14d and AC-15's money path untested | Should-fix | Local-db tests: two concurrent `buyFromList`, `not_shared` rollback, the round's row and `late:<id>`, a check-only store's cap (Task 3) |
| `approved_at` clause unread; unique race needn't be busy; `late` on a reverted round; EXECUTE granted to `public`; lists joins; lock order | Nits | Dropped; `on conflict do nothing` then lock; `late` set; revoked from `public` and `anon`; through `lists` functions; checked (Task 1) |

### As built: Task 1's final SQL (PR #224) and the cap units

Task 1's interface text above is superseded by what merged:

- `show_list_buy_check(p_user_id, p_check_id, p_shown_max_cents, p_retailer, p_retailer_product_id)`: sets M and the product once.
- `use_list_buy_check(p_user_id, p_list_item_id, p_check_id)` returns M and counts Buy now's lookup (`user_limit`, `total_limit`).
- `reissue_list_buy_check(p_user_id, p_old_check_id)`: after `price_changed` or `changed`, a fresh check that counts no lookup, once per check.
- `buy_list_gift(p_user_id, p_person_id, p_occasion_id, p_list_item_id, p_check_id, p_round, p_idea, p_order, p_now)`: takes the used check, not M; reads M and the product from it; a check buys once. Extra refusals: `changed`, `replaced`, `already_bought` (the gift is on one of the buyer's live orders), `address_changed`.
- `occasion_budget_cents(p_occasion_id)` holds the budget rule for `round_candidates` and `buy_list_gift`.
- `approved_at` is set on every approval as before; nothing reads it.
- **Cap units:** `listBuyCapCents`' shown cap is in the units of its total. For a card order that is the charge (M, or the order's `max_charge_cents`), and the result goes through `goodsCapCents`. Placing's re-check never passes the saved goods `max_price` as the shown cap.

### As built: Tasks 3 to 5 (PRs #229, #232, #233, #235)

- **Every paid lookup counts** toward the daily limits, including `listGiftQuote`'s second call (the store check after a rejected product lookup). The check also saves the gift's link (`product_url`), so a link edited on a store Zinc can only check is refused as `changed`. Product ids are compared only when both quotes are live.
- **Nothing fails after the buy is saved.** Placing, saving the address and telling the buyer each run in their own try. Only a placing failure alerts (`list_buy.place_failed`); the gift stays held for the tick, and the buyer sees it held.
- **"Needs you first"** only for a hold the buyer can fix (funds, setup, address). Paused, retry, placing and unconfirmed read "busy", and "busy" is said only while a round really holds a lease.
- **Remove this gift:** one pure function (`app/rounds/failed-gift-choices.ts`) decides Pick, Skip, Remove and See their list on both the fix page and the round screen. A failed list buy never offers Pick or Skip, and the server refuses Skip for it (`list_gift`), so the occasion isn't closed for the year. "Another gift in play" counts as `drop_failed_order` does (a refunded gift counts). A list gift priced from the list loses only the re-quote after a price rise or sell-out; its address fix, card "Buy again" and "Try this gift again" stay.
- **The shared list's Buy** meets `SharedList` through a small context, `lib/list-buy-slot.tsx`, not plain props. Buy's state lives in the share page's client component, which can't render `SharedList` itself (the lists module's index exports server-only code, and deep imports are refused). Only data (`ordered`) is a plain prop.
- **Copy:** people have no pronoun, so the page says "their list"; AC-5's link reads "Add an occasion" (mock-up). Share tokens are UUIDs, so `safe-next` accepts `/share/<uuid>` only.
- **For Task 6's runbook (E8):** the alerting events `list_buy.place_failed`, `list_buy.bought_unreadable` and the `bad_dates` refusal need rows in `design/operations.md` > Alerts.

### Before switch-on (Task 6)

A fresh review of #235's last commit (phone at Buy, the not-paid route) found no blockers and two should-fixes on merged code. List buying is off, so they're fixed in Task 6 before `list_buy_enabled` goes to 1:

- Done in #236: `buyFromListAction` saved the phone outside its try, so a database error there said "Check Gifts in progress" though nothing was bought. It now catches it, logs `list_buy.phone_failed` and returns `unavailable`.
- Done in #236: a `no_phone` refusal on a page that opened with `needsPhone: false` (phone cleared in another tab) left no field to fill. The page now sets `needsPhone: true` on that refusal.
- Done: the `listBuyOpen`, `gate` and `ListBuyReads.open` comments no longer say "a card and a phone" (`gate` and `listBuyOpen` in #236, `ListBuyReads.open` in the Task 6 code PR). Still open, a follow-up: Add a card returns to the person's page, not the list (a `list` return target).
- The screens and emails page needs one fresh `pnpm gallery` from main (it has neither #233's `round-fix-remove` nor #235's `shared-list-buy` screens yet).
