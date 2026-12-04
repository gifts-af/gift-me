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
| AC-2 | AC-1's row | The buyer taps Buy | The Buy page opens in place with ALL-196's figures and copy (T104 AC-3 to AC-5, AC-13, AC-15, AC-17). **For** is this round's occasion. If that occasion can't take it now (busy, needs you first, generating, wallet, or past its ship-by), the page names the occasion and gives its reason (T104 AC-6's words), and the picker offers the others, each by name and date. It never silently switches occasion. When the round's occasion isn't offered at all (past its ship-by), the page says "Too late for Katie's Christmas." above the picker. After a buy the round screen refreshes: a gift bought for this round shows under "Your gifts"; one bought for another occasion reads "Already on one of your orders" |
| AC-3 | A card buyer and any list gift meeting the rule whose route is `refused`, or a check-only store with no list price | They tap Buy | The Buy page opens and says "We can't buy from this store. Buy it on their site." with the store link and no Buy now (T104 AC-15). No Zinc lookup is made, and the tap doesn't use up a daily price check (a small change to `checkListGift`, which today takes the check before it reads the route) |
| AC-4 | A shared list where a gift's row shows Buy | The buyer taps its photo or name ("Going to buy it?") | The box shows **Buy** first, which closes the box and runs the row's Buy; the store link stays below |
| AC-5 | (Owner decision B) A signed-in card buyer on a shared list not linked to any of their people | They tap Buy on a gift with a link | The Buy page says "Add Jennifer to your people to buy this." with the same add or link card as above the list (T78), and no lookup. Once linked, the list shows Buy as in #1 |
| AC-6 | A card buyer on Gift ideas with a list-sourced idea whose list gift meets the rule | The screen loads, then they tap Buy | Buy shows and runs the list buy for the idea's `list_item_id`. A list gift that's gone or no longer shared shows no Buy |
| AC-7 | A card buyer on Gift ideas with an AI idea, or on Saved gifts with a gift that has a link, `direct_buy_enabled` 1 | They tap Buy | One counted price check against the list buy's daily limits (T104 AC-16), then the same Buy page: photo, store, Arrives by, Total, the cap line (T109), For (the person's reachable occasions, T104 AC-4), the budget line, Ships to, gift note, card, Buy now. Nothing but the check is saved. A saved gift on a check-only store is refused as in AC-3 whatever price was typed (owner decision A) |
| AC-8 | AC-7's Buy page | Buy now | The same SQL function as a list buy, with source `idea` or `saved`: the check id used once, a second price check, the cap read from the check row and never above what was shown (T104 AC-7), one transaction that finds or creates the occasion's round, adds the gift as a `source = 'direct'` idea, and orders it with its own cap like a `list_buy` order (T104 AC-21). The round budget is shown, never enforced; over it needs "Buy anyway" (T104 AC-13, owner decision C). Refusals as T104 AC-6, AC-10, AC-11 |
| AC-9 | A direct buy, two tabs or a second Buy now on the same saved gift or AI idea (or the same product from both screens) while the first is live | The second Buy now | Refused "You've already bought this" (`already_bought`): the transaction checks the buyer's orders for this person for the same store (case-blind) and product id, whichever way they were bought (round, list or direct), counting one only while it's in progress (not yet delivered, cancelled or failed) or when it was given for the same occasion in the same year. Once delivered, the product can be bought again for another occasion or a later year (owner, 2026-12-04); AI ideas still never suggest it. A list buy and the round approval gain the same product check. A direct buy of a product that is on the person's linked list becomes that list gift's list buy, so it's claimed |
| AC-10 | Any buy from a new entry point | Afterwards | An ordinary gift: its own "ordered" email, tracking, Gifts in progress (T104 AC-14a to 14d). The screen shows it bought: "Claimed by you · Ordered" on a list, "Ordered" on an idea or saved gift (its store and product id on a live order for this person). A saved gift stays saved |
| AC-11 | Address missing on a Buy page from the round screen, Gift ideas or Saved gifts | The buyer taps "Add Katie's address" | The address screen comes back to that page: `addressReturnPath` also accepts `/people/<uuid>/ideas` and `/people/<uuid>/saved-gifts` (revises T80 again, after T104) |
| AC-12 | A failed direct buy | Its fix page opens | Only same-gift fixes: "Check today's price" then **Buy at $new** (a live-priced store only), the address or card fix, and **Remove this gift**. No next-best idea, no "See their list". Remove resolves the failure as T104 AC-20 and AC-22 do. Removing the only gift of a round the direct buy made marks its idea rejected, as for a list buy, so that AI product isn't suggested to this person again (rare; accepted, scope freeze rule 2) |
| AC-13 | `list_buy_enabled` 0 (every entry point, the direct buy included), or `direct_buy_enabled` 0 (the direct buy) | Any entry point it covers | No Buy shows; a Buy page already open is refused at Buy now with nothing written. The round screen keeps "Buy it yourself" |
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
- **Settled:** `list_buy_enabled` is 1 on production (2026-12-04), so each list entry point is live when its PR merges. The direct buy stays behind `direct_buy_enabled` 0 until its own live check.
- **[Claude's call]** A saved gift with an Amazon link and no saved ASIN takes the ASIN from its link (as `photo-repair.ts` reads one), so it's priced live rather than refused as check-only.

## Owner decisions

**All answered by the owner, 2026-12-04** (recorded as T111):

- **A. Yes.** A saved gift on a store Zinc can only check is refused ("We can't buy from this store"); the price the buyer typed never sets a cap.
- **B. Yes.** On a shared list not linked to one of the buyer's people, Buy shows and its page says "Add Jennifer to your people to buy this."
- **C. Yes.** An AI idea or saved gift bought this way has its own cap; the occasion's budget is shown, and over it needs "Buy anyway", as a list buy.
- **D. No Buy** for a list gift with no store link. Owner: "asking for more info out of process isn't a good user experience." 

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
- **New personal data (T42)?** None. A saved gift's typed title is copied into the bought idea, which stays in the buyer's own rows and never goes to the AI (Task 6 keeps `direct` titles out of the avoid list). Events carry ids and codes only.
- **Money (E7)?** List entry points add no money code. The direct buy reuses every `buy_list_gift` guard (single-use check, cap from the check row, one transaction, lock order) plus its own `already_bought` key, and has its own off switch.
- **Docs and decisions:** a T# for the direct buy and its source key (revising T104's list-only shape and T80's return paths); `design/ui.md` (Buy entry points); `design/technical-design.md` §6.5; the round engine page if the round can gain a direct-bought gift; the screens and emails page.

## Plan

**Goal:** the spec, in seven PRs over four waves. The list entry points (Tasks 1 to 4) reuse the list buy and add no money code. The direct buy (Tasks 5 to 7) is the one new money path, behind `direct_buy_enabled` 0.

**Progress (2026-12-04, Task 8):** all seven code PRs merged and deployed: #254 (one Buy sheet), #259 (the shared list's box and unlinked lists), #261 (the round's "From their list"), #260 (Gift ideas' list gifts), #255 and #277 (the direct buy's SQL, and one store key with case-blind product ids), #273 (the direct buy in TypeScript), #274 (Buy on AI ideas and saved gifts, and "Ordered"). Every migration through `20261204220000` is on production. On production `list_buy_enabled` is 1 and `direct_buy_enabled` is 0. Docs: `technical-design.md` §6.5b, `operations.md` > Buy everywhere, `ui.md`. The screens and emails page is republished. **Still open:** a live check of Buy itself (the list entry points, then the direct buy with `direct_buy_enabled` 1) by a card buyer, which the owner's account does; the QA account has no card, so it sees no Buy anywhere.

**Architecture:** the Buy page leaves `app/share/[token]/` for `app/_buy/` (a private folder, no route): `sheet.tsx` (the client controller and views) and `actions.ts` (server actions keyed by a *target*: `{ kind: "list", personId, itemId }`, plus `idea` and `saved` in Task 6). Every entry point renders the sheet in place. The direct buy is the list buy with a source: `list_buy_checks` gains `source` and `source_id`; `buy_list_gift`'s round step moves into one inner function that `buy_list_gift` and the new `buy_direct_gift` both call; a direct-bought gift is a `gift_ideas.source = 'direct'` idea (never `generated`, which every reader takes for an AI idea); `purchase/list-buy.ts` reads its gift from one of three sources and otherwise runs as today.

**Tech stack:** Supabase migration and pgTAP, local-db Vitest (`pnpm test:db`, real database for every money test, E5), component tests, Playwright (`pnpm e2e`), Next.js server actions with zod.

### Global constraints

- Settings: `direct_buy_enabled` 0 (new). Reused: `list_buy_enabled` (1 on prod), the check limits, `list_buy_check_minutes`. No fallback constants (T23).
- The migration is expand-only (E7); every existing function keeps its signature, and `buy_list_gift`'s pgTAP must pass unchanged.
- Every new SQL function is `security definer`, revoked from `public, anon, authenticated`, granted to `service_role` only (copy `take_list_buy_check`); `list_buy_round` is granted to nobody, as `approve_round_orders`.
- Stores are compared case-blind (`lower(retailer)`): round AI ideas save `amazon`, list and direct buys `Amazon`.
- Events carry ids and codes only, plus `entry` (`share`, `box`, `round`, `ideas`, `saved`) and `source`; never a link, title or Shopify handle (E6).
- Copy exactly as in the acceptance criteria.
- PRs touching `modules/concierge/rounds/` or a rounds migration carry `Round engine page: no change, <why>` in the body, or change `design/round-engine.html`.
- Branches `aarontallen/all-207-<name>`; PR titles end `(ALL-207)`; bodies say `Part of ALL-207`. UI-only PRs reusing the list buy (Tasks 1 to 4) merge when CI is green and review comments are handled. Money-path PRs (Tasks 5, 6, and 7, the direct buy's way in) get their own adversarial review and wait for the owner's merge call.

### Which tasks run in parallel

| Wave | Tasks | Why they don't clash (`app/_buy/sheet.tsx` is edited only in Task 1) |
|---|---|---|
| 1 | **Task 1** (Buy sheet and actions), **Task 5** (SQL) | `app/_buy/`, `app/share/`, `lib/safe-next.ts` against `supabase/` and the generated types |
| 2 | **Task 2** (shared list: box, unlinked), **Task 3** (round screen), **Task 4** (Gift ideas list gifts), **Task 6** (direct buy in TS, after 5) | `modules/lists/` + `app/share/` / `app/rounds/[id]/` + `rounds/approval.ts` / `app/people/[id]/ideas/` + `ideas/read.ts` / `purchase/list-buy.ts` + `app/_buy/actions.ts` + `app/rounds/failed-gift-choices.ts` |
| 3 | **Task 7** (AI ideas and saved gifts, after 4 and 6) | `ideas-screen.tsx` after Task 4; `saved-gifts*` |
| 4 | **Task 8** (docs, gallery, evidence) | After everything merges |

### Task 1: One Buy sheet and one action pair (AC-3's page, AC-11, AC-15) [P]

**Files:**
- Create: `apps/web/app/_buy/sheet.tsx` (moved from `app/share/[token]/list-buy.tsx`; the controller takes a `target` and optional `occasionId` instead of a token, and a `backLabel`), `apps/web/app/_buy/actions.ts` (moved from `app/share/[token]/buy-actions.ts`: `checkGiftAction(target, occasionId?, entry)`, `buyGiftAction(form)`; the target zod-validated; the user from the session; the person checked as the buyer's by `readContext` and the gift as shared with them by `item_shared`)
- The sheet also gets the two views later tasks need, so no other task edits it: an **explain** view (a refusal with a caller-given body and no server call, for Task 2's unlinked list) and an **asked-for occasion** label ("Too late for <Katie's Christmas>." above the picker when the occasion asked for isn't in `view.occasions`, for Task 3). Every action call carries `entry`, which the events log.
- Modify: `app/share/[token]/page.tsx` (uses the sheet with `{ kind: "list", personId: linkedPerson.id, itemId }`, `entry: "share"`), `lib/safe-next.ts` (`addressReturnPath` accepts `/people/<uuid>/ideas` and `/people/<uuid>/saved-gifts`)
- Delete: the two moved files
- Test: move `app/share/[token]/__tests__/list-buy.test.tsx` and `buy-actions.test.ts` to `app/_buy/__tests__/` (same cases, target for token) plus a forged person id (another user's person, an unlinked person) refused as `not_yours` / `not_shared`, `entry` validated and logged, the explain view and the asked-for occasion label; `lib/__tests__/safe-next.test.ts` for the new paths (and refusing `/people/x/ideas`, `/people/<uuid>/know`, `//evil`); the shared-list e2e `list-buy.spec.ts` unchanged

- [x] Step 1: Write the new failing tests (forged person, the return paths).
- [x] Step 2: Move the files and make every test pass; `pnpm lint && pnpm typecheck && pnpm test && pnpm e2e -- list-buy`.
- [x] Step 3: Commit `refactor: one Buy sheet for every page that buys from a list (ALL-207)`; UI-only, merge when green.

### Task 2: The shared list's box, and Buy on an unlinked list (AC-4, AC-5)

Depends on Task 1.

**Files:**
- Modify: `lib/list-buy-slot.tsx` (the slot gains `explain?: (giftId) => void` for an unlinked list), `modules/lists/components/view-dialog.tsx` and `shared-list.tsx` (the box shows **Buy** first when the slot lists the gift, running the row's Buy), `app/share/[token]/list-buy-gate.ts` (an open buyer on an unlinked list: `buy: { personId: null, ids }` by the same rule, nothing looked up), `app/share/[token]/page.tsx` (with `personId` null, Buy opens Task 1's explain view: "Add Jennifer to your people to buy this." with the existing add-or-link card, `list-card.tsx`; no server call; the name is the list owner's display name, as the card uses; the box passes `entry: "box"`)
- Test: `modules/lists/components/__tests__/shared-list.test.tsx` (the box with and without Buy), `app/share/[token]/__tests__/buy-gating.test.ts` (unlinked buyer's ids; never for the owner, a guest or a no-card buyer; no lookup), a component test for the explain view, e2e: the box's Buy opens the Buy page (`@layout`)

- [x] Step 1: Write the failing tests. Step 2: Make them pass; lint, typecheck, test, the e2e. Step 3: Commit `feat: Buy in the store box and on an unlinked list (ALL-207)`; UI-only.

### Task 3: Buy on the round screen's "From their list" (AC-1, AC-2)

Depends on Task 1.

**Files:**
- Modify: `modules/concierge/rounds/approval.ts` (`BuyYourself` gains `onMyOrder`, from `orderedListItems`, beside `claimedByMe`; `RoundPageView` gains `listBuy: { open: boolean }` from `listBuyOpen`), `app/rounds/[id]/round-screen.tsx` (`BuyYourselfRow`: **Buy** beside "Buy it yourself" for a gift meeting the rule; a hand claim reads "You claimed this" with Buy; only `onMyOrder` reads "Already on one of your orders"; the section line "Buy here, or at the store." when any row has Buy; the sheet with `occasionId: round.occasionId`, the too-late words and `entry: "round"`), `app/rounds/[id]/page.tsx`
- Test: `app/rounds/__tests__/round-screen.test.tsx` (Buy under the rule; not for a wallet buyer, a switch off, someone else's claim, an ordered gift; the labels; Buy runs the check with the round's occasion; the too-late line), `modules/concierge/__tests__/` local-db for `buyYourself`'s `onMyOrder`, e2e `round-buy.spec.ts` (buy a "From their list" gift on a seeded round, Zinc faked; it shows under Your gifts)
- PR body: `Round engine page: no change, the round screen reads one more flag; how a round moves is unchanged`.

- [x] Step 1: Write the failing tests. Step 2: Make them pass; lint, typecheck, test, `test:db`, the e2e. Step 3: Commit `feat: Buy on the round screen's list gifts (ALL-207)`; UI-only.

### Task 4: Buy on Gift ideas' list gifts (AC-6)

Depends on Task 1.

**Files:**
- Modify: `modules/concierge/ideas/read.ts` (`ShownIdea` gains `source` and `listItemId`), `app/people/[id]/ideas/page.tsx` (reads `listBuyOpen`, the list's claims and orders through `orderedListItems` and `lists` `person_list`, and passes the buyable list gift ids; a gone or unshared list gift isn't buyable), `app/people/[id]/ideas/ideas-screen.tsx` (**Buy** beside Save for those, the sheet with `{ kind: "list", personId, itemId }`, `entry: "ideas"`)
- Test: `app/people/[id]/__tests__/ideas-screen.test.tsx` (Buy on a list idea only under the rule; none on an AI idea yet), the page's gating test

- [x] Step 1: Write the failing tests. Step 2: Make them pass; lint, typecheck, test. Step 3: Commit `feat: Buy on list gifts among gift ideas (ALL-207)`; UI-only.

### Task 5: The direct buy in SQL (AC-8, AC-9, AC-12, AC-13) [P]

**Files:**
- Create: `supabase/migrations/<timestamp>_direct_buy.sql`, `supabase/tests/direct_buy.test.sql`
- Regenerate: `packages/core/src/database.types.ts` (`pnpm db:types`), `design/database-map.html` (`pnpm db:map`)

**Interfaces:**
- `gift_ideas.source` check gains `'direct'` (expand-only; `list_item_id` stays null for it, so `gift_ideas_list_item_matches_source` holds).
- `list_buy_checks`: `source text not null default 'list' check (source in ('list', 'idea', 'saved'))`, `source_id uuid`; `list_item_id` nullable; check `(source = 'list') = (list_item_id is not null)` and `(source = 'list') = (source_id is null)`.
- `take_direct_buy_check(p_user_id, p_source, p_source_id) returns jsonb` and `use_direct_buy_check(p_user_id, p_source, p_source_id, p_check_id) returns integer`: as the list ones, through `list_buy_lookup_refusal`, so both kinds share the daily limits. `show_` and `count_list_buy_check` are by check id and reused unchanged. `reissue_list_buy_check` is re-created (same signature) to copy `source` and `source_id` onto the new row, or a direct check's reissue breaks the constraint (every price change and "Buy anyway" reissues).
- `list_buy_round(p_user_id, p_person_id, p_occasion_id, p_round jsonb, p_now) returns table (round_id uuid, lock timestamptz)`: ungranted, called only from the two buy functions. from the date checks on: find or create the round, lock the round then the account, the `arrived`, `closed`, `generating`, `busy`, `wallet`, `past_ship_by` refusals, the lease. The person, occasion and (for a list) `item_shared` checks stay in each caller, before it, so the refusal order is unchanged. It raises `list_buy_round: <code>`; each caller catches P0001 and re-raises the code with its own prefix. `buy_list_gift` is re-created with the same signature and behaviour, calling it; its existing pgTAP is the proof, plus a refusal-order test (an unshared gift on a busy round is `not_shared`). `buy_list_gift`'s `already_bought` also refuses the same store and product id on a live order for this person.
- `buy_direct_gift(p_user_id, p_person_id, p_occasion_id, p_source, p_source_id, p_check_id, p_idea jsonb, p_order jsonb, p_round jsonb, p_now) returns jsonb` (`{round_id, lock, order_id}`): `direct_buy_enabled` is 1; the check is this user's and source's, used, fresh, not bought or reissued, and the product matches it (as `buy_list_gift`); the person and occasion are the buyer's (`not_yours`); the source still exists for this user and person (an on-demand idea: `gift_ideas` with `round_id` null; a saved gift: `saved_gifts`), else `gone` (an idea run replaced the ideas, or the saved gift was removed); then `list_buy_round` (lock order round, account); `already_bought` when one of the buyer's live orders (`order_is_given`) for this person has an idea with the same `lower(retailer)` and `retailer_product_id`; insert a `source = 'direct'` idea from `p_idea` (`list_item_id` null, `reason` null); `approve_round_orders(..., true)`; `max_charge_cents` ≤ the check's M (`price_changed`); mark the check bought. Raises `buy_direct_gift: <code>` with `buy_list_gift`'s codes plus `gone`.
- `approve_round_orders`: with `p_list_buy` true it accepts a `direct` idea too (still exactly one order). Only the two ungranted buy functions call it with true.
- `drop_failed_order`, `replace_failed_order`: unchanged in SQL; they key on `orders.list_buy`, so a direct buy is fixed as a list buy is (same-gift re-buy, the hand-back branch). The app side of the re-price is Task 6.
- Setting: `('direct_buy_enabled', '0', '…')`.

- [x] **Step 1: Write the failing pgTAP:** grants (as `authenticated`, nothing on the table, no execute on the new functions); the constraint refusing a `list` row with a `source_id`; `take_`/`use_direct_buy_check` (the shared daily limit: 19 list + 1 direct, then refused; a foreign, used, stale or other-source id refused); `buy_direct_gift`: off; another user's saved gift or idea (`not_yours`); creates a round and orders a `direct` idea with `list_buy` true and no claim; `reissue_list_buy_check` on a direct check keeps its source; `gone` after the on-demand idea is deleted; a second gift on an `ordered` round; `already_bought` for the same product from the other source, and from a round order of `amazon` (lower case), while the first is live, and allowed again once it failed and was resolved; `buy_list_gift` refusing a list gift whose product is on a live direct order; every `list_buy_round` refusal through the direct path; `price_changed` above M; `changed` on another product id; a check buys once; `buy_list_gift`'s whole existing suite unchanged; `drop_failed_order` on a direct-bought round hands it back and marks the idea rejected; `replace_failed_order` keeps the mark.
- [x] **Step 2: Run** `pnpm db:test`; the new tests fail.
- [x] **Step 3: Write the migration.**
- [x] **Step 4: Run** the whole `pnpm db:test`, `pnpm test:db`, `pnpm db:types`, `pnpm db:map`, `pnpm round-page:check`.
- [x] **Step 5: Commit** `feat(db): buy an AI idea or a saved gift straight, as a list buy without a list (ALL-207)`. Money path: adversarial review, then the owner's merge call. PR body carries the round-engine line (a round gains a direct-bought gift exactly as a list-bought one).

### Task 6: The direct buy in TypeScript, and no check for a gift we can't buy (AC-3, AC-7 to AC-10, AC-12, AC-15)

Depends on Tasks 1 and 5.

**Files:**
- Modify: `apps/web/modules/concierge/purchase/list-buy.ts`: `checkListGift` and `buyFromList` take `source: { kind: "list"; listItemId } | { kind: "idea"; ideaId } | { kind: "saved"; savedGiftId }` (list fields keep their names for the list kind); `readContext` reads the gift by kind (the list as today; an on-demand idea through the buyer's `gift_ideas`, `round_id` null, this person: `{ url: product_url, asin: retailer_product_id, listPriceCents: null }`; a saved gift through `saved_gifts`: `{ url: product_url, asin: retailer_product_id ?? the ASIN in an amazon.com link, listPriceCents: null }`; no link: `unsupported`); the idea and saved kinds also need `direct_buy_enabled` 1 (`off`) and call `take_`/`use_direct_buy_check` and `buy_direct_gift`; `already_bought` for them by the same store (case-blind) and product id on the buyer's live orders for this person; a direct source whose product is a gift on the person's linked list (same ASIN, or the same link) is turned into that list gift's list buy before any check is taken, so it's claimed (the view carries the list target back to Buy now); `ideaFields` writes `source 'direct'` and no reason for direct kinds; `refusalOfBuy` accepts both prefixes, and `gone` reads "This gift isn't there any more. Look again."; **AC-3:** before taking any check, a `refused` route or a check-only route with no list price returns `unsupported` with no check taken; events with `source` and `entry`
- Modify: `apps/web/app/_buy/actions.ts` (the target gains `idea` and `saved`; `entry` validated), `apps/web/app/rounds/failed-gift-choices.ts` (`listHref` only when the failed order's idea has `source = 'list'`, so a direct buy's fix page has no "See their list"), `apps/web/modules/concierge/purchase/replace.ts` (`routeOf` routes a `direct` idea by its link, as a list gift, so "Check today's price" works), and every reader of `gift_ideas.source` checked for `direct` (`round-screen.tsx`'s list/AI split, `rounds/approval.ts`, `rounds/store.ts`, `reactions`, `ideas/store.ts`' avoid-titles: a direct idea is neither a list gift nor an AI idea, and its title never goes to the AI), `apps/web/modules/concierge/index.ts` (exports), `listBuyRefusalText` (no new words: the refusals are T104's)
- Test: `modules/concierge/__tests__/direct-buy-db.test.ts` (local-db, Zinc and Stripe faked, added to `LOCAL_DB_TESTS`): a saved Amazon gift with no saved ASIN bought end to end (one order, `list_buy`, no claim, cap ≤ M, its own "ordered" email); an AI idea bought, then the same product as a saved gift refused `already_bought`; `direct_buy_enabled` 0 refusing Buy and Buy now with nothing written; a check-only saved gift refused with no check taken and no Zinc call; a `refused` list route taking no check (AC-3); a price rise and an over-budget "Buy anyway" on a direct buy (reissue keeps the source); a failed direct buy, `price_up`, then "Check today's price" and **Buy at $new** (AC-12); a saved gift matching a list gift bought as a list buy and claimed; `gone` after an idea run; events ids only. `app/rounds/__tests__/failed-gift-choices.test.ts` (no `listHref` for a direct buy). `app/_buy/__tests__/buy-actions.test.ts` (the new targets; another user's saved gift refused)

- [x] Step 1: Write the failing tests. Step 2: Run `pnpm test:db` and `pnpm test`; they fail. Step 3: Implement. Step 4: `pnpm test:db`, `pnpm test`, `pnpm lint`, `pnpm typecheck`. Step 5: Commit `feat: buy an AI idea or a saved gift straight (ALL-207)`. Money path: adversarial review, then the owner's merge call.

### Task 7: Buy on AI ideas and saved gifts, and "Ordered" (AC-7, AC-10)

Depends on Tasks 4 and 6.

**Files:**
- Modify: `app/people/[id]/ideas/page.tsx` and `ideas-screen.tsx` (**Buy** on AI ideas when the buyer is open and `direct_buy_enabled` is 1; an idea whose store and product id is on one of the buyer's live orders for this person reads "Ordered", no Buy), `app/people/[id]/saved-gifts/page.tsx` and `saved-gifts.tsx` (the same for saved gifts with a link: Buy beside the store link, "Ordered" when bought; no link, no Buy), `modules/concierge/purchase/list-buy.ts` (export `directBuyOpen(deps, userId)` and `orderedProducts(deps, userId, personId)` returning `{ retailer, productId }` pairs)
- Test: component tests for both screens (Buy, none when switched off, "Ordered"), the pages' gating, e2e `direct-buy.spec.ts` with the switch on locally (buy a saved gift; "Ordered"; `@layout`)

- [x] Step 1: Write the failing tests. Step 2: Make them pass; lint, typecheck, test, `test:db`, the e2e. Step 3: Commit `feat: Buy on gift ideas and saved gifts (ALL-207)`. The direct buy's way in: reviewed with Task 6, owner's merge call.

### Task 8: Docs, screens page, evidence (E9)

- [x] `design/technical-design.md` §6.5 (entry points, the direct buy); `design/operations.md` (`direct_buy_enabled`, the new events, alerts: `list_buy.place_failed` covers both); `design/ui.md` (Buy entry points).
- [x] `pnpm gallery`, then republish the screens and emails page.
- [x] Screenshots of each new entry point, phone light and dark, on ALL-207 with the test evidence.
- [ ] Live check on prod for the list entry points (`pnpm live-check`): Buy shows on the round screen, the box and Gift ideas, and opens the Buy page. The direct buy stays off until the owner switches it on after its own live buy. **Partly done (2026-12-04):** as the QA account, Gift ideas and Saved gifts load on production with no Buy (switch off) and no errors from the new code. Buy itself needs a card buyer: **Still open**, with the owner's account.

## Review focus

- The extracted round step changes nothing for list buys (Task 5: `buy_list_gift`'s pgTAP unchanged).
- A direct buy can't be bought twice: two tabs; a saved gift and an AI idea of the same product (Task 5 pgTAP, Task 6 local-db).
- No check is taken for a gift we can't buy (Task 6 local-db).
- A forged target can't buy for another person or another user's saved gift (Task 1 and 6 action tests; Task 5 pgTAP `not_yours`).
- The round screen's Buy never buys for another occasion without saying so (Task 3 component test).

## Before coding: consistency check

- [ ] Every acceptance criterion maps to a task and a test.
- [ ] Every task traces back to a story or criterion (nothing extra).
- [ ] No open questions are left.
- [ ] Adversarial review of the spec done, and again of the plan (below); blockers fixed, owner decisions answered.

## Done: evidence on the ticket (T44)

- [x] Test evidence posted on the Linear ticket: tests added (and that they failed first), suite and CI results.
- [x] Screenshots of each new Buy entry point, phone light and dark.
- [x] Live check after deploy, or listed as **Still open**.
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

### Plan review, 2026-12-04

| Finding | Rank | Fix |
|---|---|---|
| `reissue_list_buy_check` made a direct check's reissue break the constraint, so every price change and "Buy anyway" errored | Blocker | Re-created to copy `source` and `source_id` (Task 5); tests in Tasks 5 and 6 |
| A failed direct buy couldn't be re-priced: `routeOf` needs `amazon`/`walmart` for non-list ideas, direct ideas save the display name | Blocker | Ideas of their own source, `direct`, routed by link (Task 6); AC-12 re-price test |
| `generated` misled every reader (AI list, avoid-titles to the AI, reactions) | Should-fix | `gift_ideas.source = 'direct'`; every reader checked (Tasks 5, 6) |
| Store names differ in case, so the double-buy check missed round orders | Should-fix | `lower(retailer)` everywhere (Global constraints) |
| A direct buy of a gift on their list left it unclaimed | Should-fix | Turned into the list buy; `buy_list_gift` also checks product id (Tasks 5, 6) |
| The round step couldn't move "as it is" (prefixes, refusal order, grant) | Should-fix | Callers keep their own checks and prefixes; no grant (Task 5) |
| An idea run mid-purchase read as "not yours" | Should-fix | `gone`, with true words (Tasks 5, 6) |
| Two wave-2 tasks edited the sheet; AC-12 and AC-15 untested | Should-fix | Sheet changes all in Task 1; `entry` passed and tested per entry point; re-price test |
| ACs still named a source key; the list switch covers the direct buy | Nits | AC-9, AC-10, AC-13 |
