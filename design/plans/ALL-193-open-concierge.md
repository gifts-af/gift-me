# ALL-193 Open the concierge to everyone: Spec and Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** anyone who signs up gets the concierge with nothing to request, and everything that costs us money (gift ideas, rounds, buying) starts only once they save a card, and stops when they remove it.

**Links:** [ALL-193](https://linear.app/allens-forever/issue/ALL-193) (owner, 2026-11-29, scope-freeze exception). Planning decision 67 (revises 53 and 63 (2), follows 66); T95 and T96 (what it undoes), T101 (cards); [ALL-179](https://linear.app/allens-forever/issue/ALL-179) ([spec](ALL-179-open-list-signup.md)), [ALL-98](https://linear.app/allens-forever/issue/ALL-98) ([plan](ALL-98-card-payments.md)), [ALL-196](ALL-196-buy-from-list.md). `design/operations.md` > Concierge access. Mock-ups: [`mockups/ALL-193-open-concierge.html`](../mockups/ALL-193-open-concierge.html).

**Blocked by:** ALL-98's first real card order passing, then its step 2 (`funding_mode` defaults to `connect`, everyone else moves to card). Until then a new account can't save a card, so nothing here can turn on.

## The answer in one paragraph

**Two checks change, and nothing is copied.** `has_concierge_access` says yes to everyone while a new setting, `concierge_open`, is 1 (and, as before, to accounts let in by hand, plus anyone with a saved card). `has_paid_features` says yes to an account on card payments with a saved card, as well as to the admin-set accounts it says yes to today. Both are worked out from what's already stored (the setting, `accounts.funding_mode`, the saved card's id), so there's no flag to keep in step with Stripe: saving a card turns paid features on at that moment, and removing it, or a decline that clears it, turns them off at that moment. The next daily tick starts or stops rounds to match. Both functions become security definer and answer only for the signed-in user, because they now read a column users can't see. The request form, its pages and its emails go; the screens that pitched "Request access" now say **Add a card to start getting gift ideas**. A new per-account cap on on-demand Suggest ideas closes the one spend that no app-wide limit covers.

| | Before (ALL-179) | After |
|---|---|---|
| Concierge (Give's concierge parts, Gift ideas, the concierge settings) | Per account, after a request an admin approves | Everyone while `concierge_open` = 1; always anyone with a card or let in by hand |
| Paid features (ideas, rounds, buying, price checks) | Per account, set by an admin | A saved card on card payments, or the admin flag as today |
| Request access | Form, page, two emails | Gone; old links go to sign-up or Give |
| Off switch | none needed | `concierge_open` = 0: no new people get the concierge; everyone with a card carries on |

## Spec: what it does

### Who it's for and what they can do

1. **Start without asking:** as someone new, I can sign up and use the concierge straight away (people, occasions, lists, settings), free, with nothing to request and no waiting.
2. **Commit with a card:** as a new buyer, I see one clear step, **Add a card to start getting gift ideas**, and once I've saved a card (which buys nothing) my people's upcoming occasions start getting gift rounds, with ideas by email.
3. **Stop by removing the card:** as a buyer, removing my card stops new spending (no new rounds or ideas), and gifts already on their way still arrive.
4. **Already waiting:** as someone who requested access before, I'm let in like everyone else and told so.
5. **Safe to open (owner):** every daily limit on what costs money is app-wide as well as per account, so the total is bounded however many people sign up, and one setting stops letting new people in.

### Acceptance criteria

| # | Given | When | Then |
|---|---|---|---|
| AC-1 | `concierge_open` = 1; someone signs up fresh from the home page's or tour's **Get started free** | Sign-up finishes | They land on Give. Give shows the concierge with the **Add a card** card at the top; there's no request card or "invite only" anywhere. Sign-up from a shared list still returns to it, and **Start a list** still lands on My list (T96) |
| AC-2 | `concierge_open` = 1, an account with no `accounts` row or with `concierge_access` off | Any concierge check runs: `has_concierge_access` and `getAccessState` (which today reads the column directly, and is changed to call the function), so `readAccess`, `ConciergeGate`, Settings, Give and the person pages | It's yes. Gift ideas, the reminders, over-budget and paying settings, and Give's concierge parts all open |
| AC-3 | An account with access, no saved card, a person with an address and an occasion inside the lead time | Real ticks run | No round is created, no idea run starts, nothing calls Zinc or the AI, no cost event or notification is written (ALL-179 AC-20, with "no card" in place of "unpaid") |
| AC-4 | The AC-3 account, on the person page and the Gift ideas screen | They look | The person page shows "Add a card to start gift ideas for Jennifer" with **Add a card**; Gift ideas shows "Add a card to get gift ideas. Saving a card buys nothing." with **Add a card** in place of Suggest ideas |
| AC-5 | The AC-3 account, `funding_mode` `connect`, `connect_enabled` 1, on Give or a person page | They tap Add a card and save one on Stripe's page | No phone number is asked for; the Buy page asks for it when there's a card and no phone, and Buy now saves it (`check_card_order` needs it). Stripe returns them to the page they started from (Give, the person page or Gift ideas; a return kind plus, for a person, that person's id, checked against the buyer's own people when the visit starts). `has_paid_features` is true from that moment. Give shows "Card saved. We'll email you gift ideas ahead of your people's occasions. Nothing is bought until you say so." once. The next tick creates the rounds that are due, compressing late ones as §4.1 says |
| AC-6 | A card-saved account with rounds in every state, an approved gift held and a gift on its way | They remove their card in Settings | `has_paid_features` is false from that moment. No new round is created and no new idea run or on-demand Suggest starts; a run already under way finishes; the held card gift ends `card_needed` (T101), because `begin_placing` checks a card order's card before it checks paid features; the gift on its way settles as usual; ideas already shown stay viewable and their Buy page asks for a card |
| AC-7 | The AC-6 account | They save a card again | Paid features are back at once, and the next tick creates any round that is due and isn't there yet; a round that closed in the meantime stays closed |
| AC-8 | Remove is tapped in Settings | Before it's removed | A confirm says "Remove your card? Gift ideas and reminders stop until you add one. Gifts on their way still arrive." and, when there are any, "1 approved gift that hasn't been ordered yet will need a card again." [Remove card] [Keep it]. Remove is still refused while an order is being sent (T101) |
| AC-9 | A card order is declined and Zinc's code clears the saved card (`fail_order_row`) | The `card_needed` email goes | It says so: "Gift ideas and reminders are paused until you add a card." Paid features are off from that moment, as after a removal |
| AC-10 | Admin-set accounts (`paid_features` true: the owner's, QA, Jim's) | Anything checks paid features | Unchanged: still yes, with or without a card. `turn_off_concierge_access` checks `has_paid_features` instead of the column |
| AC-11 | A signed-in user, through their own Supabase client | They call `has_paid_features` or `has_concierge_access` for themselves, or for another user's id | Their own answer works (no permission error on the card column); another user's id returns false. The service role can ask about anyone. pgTAP, run as `authenticated` |
| AC-12 | A visitor or old email opens `/request-access`, or the home page's or tour's old request link | The page loads | Signed out: sign-up, returning to Give afterwards. Signed in: Give. Nothing is sent and nothing is stored |
| AC-13 | The home page and tour, signed out, `concierge_open` = 1 | They load | The concierge's button reads **Get started free** and leads to sign-up; the copy says "Free to set up. Add a card when you want gift ideas. Nothing is bought without your yes." No request form, dialog or "a few at a time" wording remains. With `concierge_open` = 0 the button reads **Start a list free** |
| AC-14 | Settings, an account with access, on card payments, without a card | It opens | Reminders, Gift ideas and Paying for gifts rows all show. Paying for gifts reads "No card · Add a card" (its card screens show whenever the account is on `connect` with access, not only once paid), and a line under the group says "Gift ideas and reminders start once you add a card." |
| AC-15 | One account with a saved card | It calls Suggest ideas more than `idea_ondemand_runs_per_day` (3) times in a UTC day, for any of its people, or everyone together passes `idea_ondemand_runs_per_day_total` (50) | The extra run is refused before it spends, counted under a lock on the account (and one for the total) ("You've asked for ideas 3 times today. Try again tomorrow.") and `ideas.ondemand_limit_reached` is logged. Admin-set accounts have the same cap |
| AC-16 | Six accounts with cards, each with a round due, `idea_round_runs_per_day` 5 | One tick | Five runs start; the sixth is refused `daily_limit` and logged, as today (T93's daily limit) |
| AC-17 | An account opens Stripe's card page | Over `card_sessions_per_day` (5) for the account, or `card_sessions_per_day_total` (200) for everyone, in a UTC day | Refused before any Stripe call (no customer, no Checkout session is made): "Try again tomorrow." Each visit reserves its place under a lock before Stripe is called, so parallel taps can't all pass at 0. `card.session_refused` is logged with which limit |
| AC-18 | Uploads of photos and captures | An account stores files | Accounts without paid features keep `storage_files_per_account` (100) files in each bucket; card holders keep `storage_files_per_paid_account` (500); admin-flag accounts have no cap. The cap no longer keys on access, since everyone has it (T95 (6)) |
| AC-19 | `concierge_open` set to 0 | Any check runs | Access is the per-account flag, or a saved card; paid features are unchanged (card holders carry on, including held gifts). Give and every page behind `ConciergeGate` show people without access a closed card: "The concierge isn't taking new people right now. Your people and lists are free as always." No request form comes back. Nothing already ordered changes |
| AC-20 | Card saving and removal | They happen | `card.saved` and `card.removed` (both exist) carry the user id only, so committed buyers are counted from them (E6). No new events |
| AC-21 | The Buy page's GiftsAF fee (i) breakdown, any card buyer | It opens | The pill reads `fee_pricing_note`, now "At cost, shared by everyone", and under the table: "Every penny of this fee pays for what your gift costs to run: placing the order, the AI ideas, the site and email, and the card company. We add nothing on top." The old "We don't make money on the fee yet. It covers what each gift costs us." is gone. The Running GiftsAF line's note says it's an estimate: "website and email, our estimate shared across gifts" |
| AC-22 | A card buyer's "ordered" email | It's sent | A small grey line after the button (the email shell's `tip`, so the shell doesn't change): "At cost, shared by everyone. Every penny of this fee pays for what your gift costs to run: placing the order, the AI ideas, the site and email, and the card company. We add nothing on top." Rendered through `renderEmail`; wallet buyers' emails unchanged |
| AC-23 | The home page and the tour, signed out | They load | A pricing section with the longer wording (Q18), its heading "You pay the gift, plus what it costs us. That's it." Nothing anywhere calls the fee lines exact |
| AC-25 | One account | It sends more than `capture_reads_per_day` (30) captures to be read in a UTC day, or everyone together more than `capture_reads_per_day_total` (500) | The capture is saved but not read; the popup says "Saved. We'll read it tomorrow: tap Read them now on What we know." It waits with the other unread captures (What we know > Read them now), which works again the next day. `capture.read_limit` is logged |
| AC-24 | Anyone, signed in or not | They open `/terms` | A plain, standard terms page (Q19): what GiftsAF does, accounts, lists and claims, buying (you approve every gift; when and how much we charge; never more than "Most you'll pay"), the fee in the longer wording, store cancels and returns, deliveries, acceptable use, privacy (link), limits of liability, changes, and how to reach us. Linked from the footer, sign-up, the privacy page and Stripe's card page (Stripe dashboard's terms URL, an owner step) |

### Out of scope

- **Radar's US-only card rule:** off by the owner's call (planning 67 (4)).
- **A per-account cap on round idea runs:** the owner chose the app-wide `idea_round_runs_per_day` only (planning 67 (3)). The owner confirmed it (2026-11-29), knowing one account can use the whole day's limit.
- **Buying straight from a list:** ALL-196.
- **A support inbox at giftsaf.com:** Stripe's support email stays `allensforever711@gmail.com` (operations > Launch day) until giftsaf.com receives mail; the terms page names that address.
- **The Zinc wallet's balance:** already funded with auto top-up on by the owner (2026-11-29, `operations.md` > Launch day). Nothing to build; the runbook's check before opening only confirms it.
- **Removing the request code from the database** (`claim_access_request`, `release_access_request`, `access_requested_at`, `concierge_requests_per_day`): left in place for a later contract migration (E7), unused.

### Open questions

Each has my recommended answer. The owner answered them on 2026-11-29 (see **What was decided**); the remaining **[Claude's call]** items were accepted with the mock-ups.

1. **Store access on each account, or work it out?** **[Claude's call]** Work it out. `has_concierge_access` = `concierge_open` is 1, or the account's own flag, or the account has a saved card. A new account has no `accounts` row until it saves something, so a stored default would need a sign-up trigger and a backfill; a check needs neither, and the off switch takes effect at once. "Or a saved card" means turning the switch off never strands someone with a card.
2. **How does `paid_features` follow the card?** **[Claude's call]** Also worked out, not copied: `has_paid_features` = the admin flag (as today), or (`funding_mode` = `connect` and `stripe_payment_method_id` is set). Copying it into `paid_features` from the `card.saved` handler would need a matching "off" on every path that clears a card (Remove, Replace, a decline, the erase steps) and could drift. Neither `concierge_open` nor `connect_enabled` is in it: pausing card payments already stops buying (`connect_enabled`), and `idea_engine_enabled` and `zinc_ordering_enabled` already stop the rest, so folding them in would only make held gifts read "not allowed" during a pause.
3. **Who can call the two functions?** **[Claude's call]** Both become security definer. They refuse (answer false) only when the request's JWT role is `authenticated` or `anon` and its `sub` isn't `p_user_id`; every other caller (the service role, and database functions and tests running without a JWT) gets the answer. So a signed-in client can ask about itself (it can't read the card column directly) and can't learn whether another user has a card (AC-11). **[Verify]** in the plan that every caller that passes the user's own client (`people/store.ts`, `ideas/read.ts`, `rounds/hold-gate.ts`, `rounds/in-progress.ts`, `rounds/approval.ts`) asks only about itself.
4. **What happens to rounds when the card goes?** **[Claude's call]** A run already under way finishes and its ideas are saved and sent (it passed its check and the money is spent). No later run starts (`start_idea_run` checks paid). A round with ideas keeps its free reminders, and its Buy page asks for a card; a round with none waits and closes at its deadline as an unpaid round does today, with no "skipped" email unless the buyer was already told something (§5.1). Held card gifts end `card_needed`, which needs `begin_placing` to check a card order's card before paid features (today it's the other way round, so they'd sit as `not_allowed`); that's a round engine change, so `design/round-engine.html` changes with it. Gifts already sent settle.
5. **Where does a new account land?** **[Claude's call]** Give when they signed up from **Get started free**, My list from **Start a list**, and back to the shared list when they came from one (T96). The owner's ticket says Give; the list paths stay as ALL-179 built them, so family making Christmas lists aren't sent somewhere else.
6. **What changes on Give?** **[Claude's call]** One card at the top while there's no card: "Add a card to start getting gift ideas" / "Saving a card buys nothing. We'll find ideas for your people's upcoming occasions, and you approve every gift." / **Add a card**, which opens Stripe's page and comes back to Give. After saving, one line, once (AC-5). People, You and Gifts in progress are unchanged. With card payments paused (`connect_enabled` 0, when Add a card is hidden everywhere), the card reads "Gift ideas are paused right now" with no button.
7. **The person page?** **[Claude's call]** Where Gifts in progress would sit, one row while there's no card: "Add a card to start gift ideas for Jennifer" with **Add a card**, returning to that person. The Gift ideas screen swaps "Gift ideas aren't available on your account yet." for the same prompt.
8. **Where does Stripe send them back?** **[Claude's call]** To the page the prompt was on. Today a card visit stores only a round (none means Settings), so `card_sessions` gains a return target from a fixed set (`give`, a person, a person's Gift ideas, `settings`, a round), checked when the visit is saved; nothing typed by the user becomes a URL.
9. **Settings?** **[Claude's call]** The three concierge groups ALL-179 hid now show for everyone. Paying for gifts shows the card screens to anyone on `connect` with access, so "No card · Add a card" can show before paid features are on. Removing the card asks first (AC-8).
10. **The home page and tour?** **[Claude's call]** "Request concierge access" becomes **Get started free**, to sign-up then Give; the request dialog and its "We're letting people in a few at a time" go, and the hero drops "Where we're heading:". The tour's last step does the same. With the switch off, the button reads **Start a list free**.
11. **Old request-access links?** **[Claude's call]** `/request-access` redirects: signed in to Give, signed out to sign-up returning to Give (AC-12). The public form, the dialog, the signed-in request card, their actions and the three request emails (`+waitlist`, `+access`, "We got your GiftsAF request") are removed from the app.
12. **People who already asked?** **[Claude's call]** They're in as soon as `concierge_open` is 1, like everyone. The owner emails each by hand (a query in `operations.md` lists them; today, Dylan Sosbe): "You're in. Add a card when you want gift ideas." Public-form requesters with no account get a reply with the sign-up link. A handful of people doesn't need a new automatic email.
13. **The off switch?** **[Claude's call]** `concierge_open` = 0 stops letting new people in: access falls back to the per-account flag or a saved card, so anyone with a card carries on untouched and their held gifts still go. Give shows a closed card to people without access, with no form (AC-19). It's a setting, so no deploy (E7). Rolling the deploy back also works, but older code reads only the flag, so the runbook says to run a one-line backfill first (access on for every account made while open) so nobody loses Give, and notes that this backfill can't be undone: after it, the switch no longer closes those accounts.
14. **On-demand Suggest ideas.** **[Claude's call]** `idea_ondemand_runs_per_day` = 3 per account and `idea_ondemand_runs_per_day_total` = 50 for everyone (AC-15). On-demand runs aren't counted in `idea_round_runs_per_day`, and saving a card costs nothing, so without this a throwaway card could run them all day at about 40¢ each and empty the Zinc wallet that every idea run needs (owner: yes).
15. **Card testing.** **[Claude's call]** Free sign-up plus a card page is what card testers look for. Cap Stripe card sessions at 5 per account and 200 in all a day (the owner raised the total from 50, 2026-11-29), checked before any Stripe call (AC-17). Radar stays off as the owner chose; this costs nothing.
16. **Storage.** **[Claude's call]** T95 (6) left accounts with access uncapped, because captures are never pruned. With everyone having access, and a card being free to save, the cap stays for everyone: 100 without a card, 500 with one, none for admin-flag accounts (AC-18; owner: yes).
17. **The Zinc wallet.** Done by the owner: it pays every 1¢ lookup in idea runs and price checks, and it's funded with auto top-up on (2026-11-29). Only a note in the runbook remains.
18. **How the fee is explained** (owner, 2026-11-29: at cost, with no "yet" and no promise about the future). Two versions, the same words everywhere they appear:
    - **Short** (Buy page's (i) breakdown, the "ordered" email): "**At cost, shared by everyone.** Every penny of this fee pays for what your gift costs to run: placing the order, the AI ideas, the site and email, and the card company. We add nothing on top." `fee_pricing_note` becomes "At cost, shared by everyone".
    - **Long** (home page, tour, terms): "**You pay the gift, plus what it costs us. That's it.** GiftsAF has no markup or subscription, and we don't earn a commission on the gifts we buy for you. Each gift carries a small fee that passes our real costs straight through: the store order, the AI that finds ideas (including the ones nobody picks), keeping the site and emails running, and the card company's cut. Every gift's fee breakdown shows those lines. We all share the cost of keeping GiftsAF going, so it stays cheap for everyone."
    - **Kept honest:** the 35¢ running share is an estimate, so no copy calls the lines exact, and the breakdown's Running GiftsAF line says "our estimate shared across gifts". **Conflict flagged:** "we don't earn a commission on your gifts" is true today, but `planning/ideas.md` parks an Amazon affiliate link on list gifts' "Buy it yourself" (owner, 2026-11-29) and idea 10, affiliate income. If that ships, the sentence becomes false for those gifts. Owner decision 8.
19. **The terms page.** **[Claude's call]** One plain page at `/terms`, in the privacy page's style, covering the points in AC-24, written for a person rather than a lawyer. It names GiftsAF as the service and the support address above; the owner confirms the seller line, since the account is a sole proprietorship and Zinc and the stores sell the goods (owner decision 9). It isn't legal advice; the owner reads it before it goes live.

## What was decided, and why

Owner's answers, 2026-11-29 (the owner also approved the mock-ups). Recorded as T103.

| Question | Answer |
|---|---|
| 1. Cap on-demand Suggest ideas at 3 a day per account? | **Yes** |
| 2. Also cap round idea runs per account? | **No**: the app-wide `idea_round_runs_per_day` only, as planning 67 (3) says |
| 3. A terms page before switching on? | **Yes, a simple, standard one** (Q19, AC-24) |
| 4. The Zinc wallet's balance? | **Already done** by the owner: funded, auto top-up on. Dropped from the build |
| 5. File caps of 100 without a card and 500 with one? | **Yes** |
| 6. Card page visits capped at 5 per account and 50 in all a day? | **Yes**; the total later raised to **200**, with its alert kept (owner, 2026-11-29, below) |
| 7. Email past requesters by hand? | **Yes** |
| How the fee is explained | **At cost, shared by everyone**, the short and long wording in Q18 (owner) |
| Everything marked **[Claude's call]** in the open questions above | Accepted with the mock-ups |

### During the build (owner, 2026-11-29)

The build's adversarial reviews raised five more questions; the owner answered each:

| Question | Answer |
|---|---|
| The terms page's seller line: "GiftsAF charges your card and places the order with the store, which ships the gift. Your card statement shows GiftsAF." | **Yes, as written** |
| "You never pay more than Most you'll pay: if a charge ever comes out higher, we refund the difference" (the refund is by hand, T101 (7)) | **Yes** |
| `connect_enabled` 0 stops buying but card holders' idea runs carry on: the runbook pairs it with `idea_engine_enabled` 0 | **Yes** |
| App-wide card-page cap | **Raised from 50 to 200 a day**, the alert when it's hit kept; 5 per account unchanged |
| "Tomorrow" in the limit messages means after midnight UTC (7 p.m. Eastern) | **Accepted** |

Also from the build: a card visit starts only when `concierge_open` is 1 or the account already has paid features, so nothing turns on before switch-on and the off switch stops newcomers adding a card (Task 1 review); Settings' card screens and the Add a card prompts follow the same rule.

## Owner decisions

**All answered by the owner, 2026-11-29: yes to 8, 9, 10 and 11, each with Claude's pick.** The long wording says "we don't earn a commission on the gifts we buy for you"; the terms page names GiftsAF and the owner confirms the seller line; the app-wide caps are in; foreign cards are accepted and their card-fee costs watched.

8. "We don't earn a commission on your gifts" would stop being true if the parked Amazon affiliate link for list gifts ships. Say "on the gifts we buy for you" instead, so it stays true either way? My pick: yes.
9. The terms page: name GiftsAF only, and the owner confirms the seller line, rather than printing the owner's own name as the sole proprietor? My pick: yes.
10. App-wide caps of 50 on-demand idea runs a day and 500 capture reads a day, plus 30 capture reads per account? My pick: yes.
11. Foreign cards cost more than the 2.9% + 30¢ the fee charges, with Radar's US-only rule off. Accept the small loss and watch the card-fee costs? My pick: yes.

## Principles check

- **Simplest version?** Two SQL functions change; settings are added; the request UI is deleted. No sign-up trigger, no backfill, no sync with Stripe, no new events. Cut: an automatic "you're in" email, a per-account round cap, Radar, a request form behind the off switch.
- **Hard-coded values?** New settings: `concierge_open` (0 until launch, then 1), `idea_ondemand_runs_per_day` (3), `card_sessions_per_day` (5), `card_sessions_per_day_total` (200), `storage_files_per_paid_account` (500). Changed: `fee_pricing_note` to "At cost, shared by everyone". Reused: `idea_round_runs_per_day`, `storage_files_per_account`, `connect_enabled`.
- **Product boundaries (T19)?** None crossed: access and paid checks live in the concierge; the home page and tour are shared components that link to sign-up.
- **New personal data (T42)?** None. A card visit's return target is one of a fixed set of our own pages and ids. The saved card's id already exists (T101). Events carry ids only (E6).
- **Money (E7)?** Every spend still goes through `has_paid_features`; the app-wide daily idea-run limit is unchanged; on-demand runs and card visits get caps; `concierge_open`, `connect_enabled`, `idea_engine_enabled` and `zinc_ordering_enabled` are the off switches.
- **Docs and decisions** to update once approved: a T# in `design/decisions.md` revising T95 (1), (2), (6) and T96 (2) (access and paid worked out from the setting and the card; the functions' caller rule; the storage caps; the request form gone; the on-demand and card-visit caps); planning 67 noted as built; `design/operations.md` > Concierge access (it's open; the off switch; the rollback backfill; telling past requesters; the wallet check); technical design §6.1 and §6.5a; `design/round-engine.html` (`begin_placing`'s order of checks); `design/ui.md` (Give's card, the person page row, Settings, home page); README if it says "invite only".

## Plan

**Goal:** build the spec above in six PRs, then switch it on.

**Architecture:** two migrations change how access and paid features are worked out and add the spend guards; the app reads access through the function everywhere, shows **Add a card** where the pitch was, treats a new account as a card buyer, and loses the request form. Copy, the fee wording and the terms page are independent of the database.

**Tech stack:** Supabase migrations and pgTAP (`supabase/tests/`), local-db Vitest (`pnpm test:db`, `LOCAL_DB_TESTS` in `apps/web/vitest.config.ts`), Next.js pages and server actions in `apps/web`, Vitest component tests, one Playwright journey (`pnpm e2e`).

**Depends on:** ALL-98 step 2 (`funding_mode` defaults to `connect`, branch `aarontallen/all-98-launch-everyone`). Tasks 1, 2, 5 and 6 can be built before it merges; nothing is switched on (Task 7) until it's live. **[Verify]** when starting Task 1 whether step 2 already makes a missing `accounts` row read as `connect`; if it does, drop that step from Task 1.

### Global constraints

- Settings, with these exact defaults: `concierge_open` 0 (Task 7 sets 1), `idea_ondemand_runs_per_day` 3, `idea_ondemand_runs_per_day_total` 50, `capture_reads_per_day` 30, `capture_reads_per_day_total` 500, `card_sessions_per_day` 5, `card_sessions_per_day_total` 200 (50 at first; owner raised it, 2026-11-29), `storage_files_per_paid_account` 500; `fee_pricing_note` becomes "At cost, shared by everyone" (Task 6). No fallback constants in code (T23).
- Migrations are expand-only (E7): `create or replace` only with the same signature; a function whose arguments change gets a new name and the old one stays for a rollback.
- Every counted limit takes its advisory lock (the account's, then the total's) before it counts, and reserves its row in the same transaction, before any outside call.
- Events carry ids only (E6); new event names: `ideas.ondemand_limit_reached`, `card.session_refused`, `capture.read_limit`.
- Copy is exactly as written in the acceptance criteria and Q18.
- After each migration: `pnpm db:types`, `pnpm db:map`; the whole `pnpm db:test` suite, not only the new file.

### Review focus

- A signed-in client asking `has_paid_features` about someone else's id gets false; the same call inside `start_idea_run` run by the tick gets the real answer (Task 1, pgTAP as `authenticated` and with no JWT).
- A fresh sign-up with no `accounts` row reads as a card buyer everywhere: Settings, the prompts, the Buy page (Task 1 pgTAP, Task 3 component test).
- Removing the card while an approved gift is held: it ends `card_needed`, never `not_allowed`, through the app's placing code as well as the SQL (Task 2 local-db test).
- Fifty parallel card-page taps at 0, and two tabs suggesting ideas for two different people at run 3: the caps hold (Task 2 local-db tests with concurrent calls).
- `concierge_open` set to 0 mid-session: a card holder's Give, Settings and held gifts still work; Gift ideas behind `ConciergeGate` shows the closed card, not a dead request button (Task 1 pgTAP, Task 5 component test).

### Which tasks run in parallel

| Wave | Tasks | Why |
|---|---|---|
| 1 | **Task 1**, **Task 2**, **Task 5**, **Task 6** | Different functions and files. Task 5 owns `give/page.tsx`'s request card and `ConciergeGate`. Tasks 1 and 2 both regenerate `design/database-map.html` and the db types: the second to merge regenerates them again |
| 2 | **Task 3** (after 1) | Settings, Give's read of access, the `card_needed` line |
| 3 | **Task 4** (after 1, 2, 3 and 5) | Edits `stripe/card.ts` and `give/page.tsx` after the others |
| 4 | **Task 7** | Docs, the runbook and switching on, after ALL-98 step 2 is live |

### Task 1: Access and paid features worked out from the card (AC-2, AC-3, AC-7, AC-10, AC-11, AC-18, AC-19) [P]

**Files:**
- Create: `supabase/migrations/<timestamp>_open_concierge.sql`, `supabase/tests/open_concierge.test.sql`
- Modify: `apps/web/modules/concierge/__tests__/free-account-db.test.ts` (AC-3 "no card" instead of "unpaid"; AC-7 save again, the next tick, a closed round stays closed)
- Regenerate: `design/database-map.html`, `packages/core/src/database.types.ts`

**Interfaces:**
- Produces: `concierge.has_concierge_access(p_user_id uuid)` and `concierge.has_paid_features(p_user_id uuid)`, same signatures, security definer, with the caller rule from Q3: false only when `current_setting('request.jwt.claims', true)` has role `authenticated` or `anon` and a `sub` other than `p_user_id`. A missing `accounts` row reads as `funding_mode` `connect` in `has_paid_features`, `approve_round` and `check_card_order` (the `coalesce(..., 'zinc_wallet')` sites) unless step 2 already does it. Settings `concierge_open`, `storage_files_per_paid_account`.

- [ ] **Step 1: Before writing anything,** run on production (read-only) the "who stores the most" query in `operations.md` > Storage limits: list any account over 100 files without a card. Note it in the PR; they're grandfathered by the admin flag or asked to add a card.
- [ ] **Step 2: Write the failing pgTAP tests** in `open_concierge.test.sql`:
  - as `authenticated` A with no `accounts` row, `concierge_open` 1: `has_concierge_access(A)` true; `concierge_open` 0: false; with a saved card on `connect`: true;
  - as A: `has_paid_features(A)` false without a card, true with one on `connect`, false with a card on `zinc_wallet`, true with `paid_features` and no card, no "permission denied";
  - as A: both functions false for B while B has a card; with `tests.reset_role()` (no JWT) and as `service_role`: true for B;
  - a no-row account reads as `connect` in `check_card_order`'s path;
  - `turn_off_concierge_access(A)` refuses while A has a saved card;
  - storage: no card, the 101st `person-photos` object refused; card, the 501st refused; admin flag, the 501st allowed.
- [ ] **Step 3: Run** `pnpm db:test`; the new file fails, the rest pass.
- [ ] **Step 4: Write the migration:** the two functions; the `coalesce` default; the storage policy from `20261129110000_storage_limits.sql` re-created on `has_paid_features` and the admin flag; `turn_off_concierge_access` on `has_paid_features`; the settings rows.
- [ ] **Step 5: Run** the whole `pnpm db:test`, `pnpm test:db`, `pnpm db:types`, `pnpm db:map`.
- [ ] **Step 6: Commit** `feat(db): access and paid features follow the saved card (ALL-193)`.

### Task 2: The spend guards (AC-6, AC-15, AC-16, AC-17, AC-25) [P]

**Files:**
- Create: `supabase/migrations/<timestamp>_open_concierge_guards.sql`, `supabase/tests/open_concierge_guards.test.sql`
- Modify: `apps/web/modules/concierge/purchase/place.ts` (a `connect` order with no saved card ends `card_needed` before the paid gate at line ~223; the paid gate stays for wallet orders), `apps/web/modules/concierge/ideas/store.ts` (`IdeaRefusal` gains `ondemand_limit`; an unknown refusal word maps to the existing generic failure, so older code meeting it fails safe), `apps/web/modules/concierge/capture/` read path (refuses the read past `capture_reads_per_day`, keeping the capture unread)
- Modify: `design/round-engine.html` (placing: card before paid)
- Test: `apps/web/modules/concierge/__tests__/card-removed-hold-db.test.ts` and `limits-db.test.ts` (both added to `LOCAL_DB_TESTS`), `apps/web/modules/concierge/stripe/__tests__/card-db.test.ts` (the reservation)

**Interfaces:**
- Produces: `concierge.begin_placing` checks a `connect` order's card before `has_paid_features`; `concierge.start_idea_run` takes `pg_advisory_xact_lock` on the user id (then a fixed key for the total) and refuses an on-demand run (`p_round_id` null) past either cap with `'ondemand_limit'`; `concierge.card_session_starts (id uuid pk, user_id uuid, created_at timestamptz)` and `concierge.reserve_card_session(p_user_id uuid) returns text` (`'ok'`, `'user_limit'`, `'total_limit'`), which inserts the reservation row under the locks; `concierge.take_capture_read(p_user_id uuid) returns text` with the same shape, in `concierge.capture_reads`; the daily tick's housekeeping prunes both tables after 2 days.

- [ ] **Step 1: Write the failing tests:** pgTAP for the on-demand caps (3 per account across two people; 50 in all) and the two reserve functions at their limits; local-db Vitest (real database, Stripe and Zinc faked): a held approved card order, `removeCard`, the tick's placing runs, the order is `failed` / `card_needed`; 50 concurrent `reserve_card_session` calls from one account give 5 `ok`; two concurrent on-demand starts for two people at run 3 give one run.
- [ ] **Step 2: Run** `pnpm db:test` and `pnpm test:db`; they fail.
- [ ] **Step 3: Write the migration and the app changes.**
- [ ] **Step 4: Run** the whole `pnpm db:test`, `pnpm test:db`, `pnpm test`, `pnpm db:types`, `pnpm db:map`, `pnpm round-page:check` (`place.ts` isn't on its path list, so the PR changes `design/round-engine.html` on purpose).
- [ ] **Step 5: Commit** `feat(db): app-wide limits, card-visit reservations and card-first placing (ALL-193)`.

### Task 3: Access read through the function; Settings for everyone (AC-2, AC-8, AC-9, AC-14, AC-20)

Depends on Task 1.

**Files:**
- Modify: `apps/web/modules/concierge/access.ts` (`getAccessState` calls `has_concierge_access`)
- Modify: `apps/web/modules/concierge/purchase/payer.ts` and `stripe/card.ts`'s `cardBuyer` (no row reads as `connect`)
- Modify: `apps/web/app/settings/concierge-groups.tsx`, `paying-for-gifts-section.tsx`, `card-paying.tsx` (card screens when the account is `connect` with access; "No card · Add a card"; the line under the group; the remove confirm with the waiting-gift count)
- Modify: `apps/web/modules/concierge/notify/templates.ts` (`card_needed`'s paused line) and its sender in `rounds/money-path.ts` (passes `hasCard`)
- Test: `apps/web/app/settings/__tests__/paying-card.test.tsx`, `apps/web/modules/concierge/__tests__/access.test.ts`, the templates' snapshot test, a local-db test that `card.saved` and `card.removed` carry only the user id (AC-20)

**Interfaces:**
- Produces: `waitingCardGifts(db, userId): Promise<number>` in `stripe/card.ts` (approved card orders still `held`).

- [ ] **Step 1: Write the failing tests:** `getAccessState` is `{ access: true }` when only the function says yes; a no-row account's Settings shows "No card · Add a card" and "Gift ideas and reminders start once you add a card."; the remove dialog's two lines (AC-8); `card_needed` with no card has "Gift ideas and reminders are paused until you add a card."
- [ ] **Step 2: Run** them; they fail.
- [ ] **Step 3: Make them pass.**
- [ ] **Step 4: Run** `pnpm lint && pnpm typecheck && pnpm test && pnpm test:db`.
- [ ] **Step 5: Commit** `feat: the concierge for everyone, read through one check (ALL-193)`.

### Task 4: Add a card prompts, coming back, the phone at Buy (AC-1, AC-4, AC-5, AC-6, AC-17)

Depends on Tasks 1, 2, 3 and 5.

**Files:**
- Create: `apps/web/components/concierge/add-card-prompt.tsx` (`AddCardPrompt({ heading, text, from })`; the paused text when `connect_enabled` is 0)
- Create: `supabase/migrations/<timestamp>_card_visit_return.sql`: `card_sessions.return_kind text check (return_kind in ('give','settings','person','ideas'))`, `card_sessions.return_person_id uuid references public.people`, and `concierge.start_card_visit(...)`, a new function that also takes the return target and checks the person belongs to the buyer; `start_card_session` stays for a rollback
- Modify: `apps/web/modules/concierge/stripe/card.ts` (`CardFrom` gains `{ kind: "give" } | { kind: "person"; personId } | { kind: "ideas"; personId }`; `startCardSession` calls `reserve_card_session` before `customerFor`, uses `start_card_visit`, asks for no phone; `finishCardSession` redirects to the saved target)
- Modify: `apps/web/app/give/page.tsx`, `apps/web/app/people/[id]/page.tsx`, `apps/web/app/people/[id]/ideas/ideas-screen.tsx` and `messages.ts` (the prompts; Give's one-time "Card saved" line after `?card=saved`; "You've asked for ideas 3 times today. Try again tomorrow." on `ondemand_limit`)
- Modify: `apps/web/app/rounds/[id]/buy/confirm-screen.tsx` and `apps/web/app/rounds/actions.ts` (a card and no phone: the phone field above Buy now, saved by the buy action through `saveCardPhone`); `apps/web/modules/concierge/rounds/hold-gate.ts`, `purchase/approve.ts`, `purchase/replace.ts` (a `connect` account with no card gets the Add a card state, not "not allowed")
- Test: `apps/web/modules/concierge/stripe/__tests__/card-db.test.ts` (cap with a fake Stripe that fails if called; a person target that isn't the buyer's refused), component tests for the three prompts and the phone field, a local-db test buying with a card saved from Give and no phone, `apps/web/e2e/open-concierge.spec.ts` (iPhone; `@layout` for the Give card)

- [ ] **Step 1: Write the failing tests** listed above; the journey signs up fresh, lands on Give, sees "Add a card to start getting gift ideas", and no request card.
- [ ] **Step 2: Run** them; they fail.
- [ ] **Step 3: Make them pass.**
- [ ] **Step 4: Run** `pnpm lint && pnpm typecheck && pnpm test && pnpm test:db && pnpm db:test && pnpm e2e -- open-concierge`; `pnpm db:types`, `pnpm db:map`.
- [ ] **Step 5: Commit** `feat: add a card to start getting gift ideas (ALL-193)`.

### Task 5: Request access goes; home page, tour, closed card (AC-12, AC-13, AC-19, AC-23) [P]

**Files:**
- Delete: `apps/web/app/request-access/actions.ts`, `request-access-form.tsx`, `apps/web/app/give/request-access.tsx`, `apps/web/components/home/request-access-card.tsx`, `request-access-dialog.tsx`, `apps/web/lib/access-request.ts`, `access-request-copy.ts`, and in `modules/concierge/access.ts` `claimAccessRequest`, `releaseAccessRequest`, `requestConciergeAccess`, `buildAccessRequest`, `buildAccessConfirmation` (and their exports in `modules/concierge/index.ts`)
- Modify: `apps/web/app/give/actions.ts`, `apps/web/app/give/page.tsx` (the closed card in place of `RequestAccessCard` when access is off), `apps/web/components/concierge-gate.tsx` and `components/home/concierge-pitch.tsx` (the closed card, no request button), `apps/web/lib/form-email-samples.ts`, `apps/web/e2e/gallery.shots.ts`, `apps/web/e2e/home.spec.ts`
- Modify: `apps/web/app/request-access/page.tsx` (redirect: signed in to `/give`, signed out to `/auth/sign-up?next=/give`)
- Modify: `apps/web/components/home/hook.tsx` (**Get started free**; "Where we're heading:" removed; **Start a list free** when `concierge_open` is 0, read on the server), `apps/web/components/tour/tour.tsx` (**Get started free** always; the tour makes no network calls, T34)
- Create: `apps/web/components/home/pricing.tsx` (`Pricing()`, the long wording), under the concierge section and on the tour's last screen
- Delete or rewrite the tests that cover the removed code: `test/early-tap`, `human-check`, `public-paths`, `request-access-page`, `concierge-request`, `access-request` (find each with `rg -l "request-access|RequestAccess|requestConciergeAccess|access-request" apps/web`)
- Test: `components/home/__tests__/hook.test.tsx`, `pricing.test.tsx`, `app/request-access/__tests__/redirect.test.ts`, `components/__tests__/concierge-gate.test.tsx`

- [ ] **Step 1: Write the failing tests:** the home page's **Get started free** goes to sign-up with `next=/give`, no "Request" or "a few at a time"; `Pricing` renders the heading and body of Q18's long version; `/request-access` redirects both ways; `ConciergeGate` without access shows "The concierge isn't taking new people right now" and no button.
- [ ] **Step 2: Run** them; they fail.
- [ ] **Step 3: Delete and change the files above;** `rg` finds no import of the deleted modules.
- [ ] **Step 4: Run** `pnpm lint && pnpm typecheck && pnpm test`.
- [ ] **Step 5: Commit** `feat: no more request access; get started free (ALL-193)`.

### Task 6: The fee wording and the terms page (AC-21, AC-22, AC-24) [P]

**Files:**
- Create: `supabase/migrations/<timestamp>_fee_at_cost.sql` (`fee_pricing_note` → "At cost, shared by everyone"; data only, so the map doesn't change)
- Modify: `apps/web/app/rounds/card-ui.tsx` (`FeeInfo`: the short wording in place of "We don't make money on the fee yet…"; "AI suggestions" and "Running GiftsAF" notes say "our estimate per gift" and "our estimate shared across gifts")
- Modify: `apps/web/modules/concierge/notify/templates.ts` (card `ordered`: `tip` = the short wording)
- Create: `apps/web/app/terms/page.tsx` (AC-24's sections, the long wording under "The fee", the support address, a link to `/privacy`, the seller line as the owner confirms it)
- Modify: `apps/web/components/home/home-footer.tsx`, `apps/web/app/auth/sign-up`, `apps/web/app/privacy/page.tsx` (a Terms link); `apps/web/lib/supabase/proxy.ts` if public paths are listed
- Modify: `apps/web/app/rounds/__tests__/confirm-screen-card.test.tsx` (drop the old sentence's assertion)
- Test: the confirm-screen test, the templates' snapshot test (the wallet `ordered` email byte-for-byte unchanged), `apps/web/app/terms/__tests__/terms.test.tsx`

- [ ] **Step 1: Write the failing tests** above.
- [ ] **Step 2: Run** them; they fail.
- [ ] **Step 3: Make them pass.** Run `pnpm gallery` and republish the screens and emails page (CLAUDE.md).
- [ ] **Step 4: Run** `pnpm lint && pnpm typecheck && pnpm test && pnpm db:test`.
- [ ] **Step 5: Commit** `feat: the fee is at cost, shared by everyone; a terms page (ALL-193)`.

### Task 7: Docs, runbook and switching on (E9)

After Tasks 1 to 6 and ALL-98 step 2 are on production.

- [ ] Update `design/operations.md` > Concierge access (it's open; the settings table with every new limit; the off switch; the rollback backfill and that it can't be undone; the query for past requesters) and > Launch day (lines ~759 and ~770 still say an order sent without a card "fails" and to check the wallet is $0: the wallet is funded with auto top-up on now, planning 66 (3) as revised); technical design §6.1 and §6.5a; `design/ui.md` (Give's card, the person page row, Settings, home pricing, terms); README if it says "invite only".
- [ ] Owner steps: Stripe dashboard > Public details > terms URL `https://giftsaf.com/terms`; read the terms page.
- [ ] Set `concierge_open` = 1 on production; email past requesters by hand.
- [ ] Live check (Done section above) with a fresh production account; post evidence on ALL-193.

## Before coding: consistency check

- [x] Every acceptance criterion maps to a task and a test: AC-2, 3, 7, 10, 11, 18, 19 → Task 1; AC-6, 15, 16, 17, 25 → Task 2; AC-2, 8, 9, 14, 20 → Task 3; AC-1, 4, 5, 6, 17 → Task 4; AC-12, 13, 19, 23 → Task 5; AC-21, 22, 24 → Task 6. AC-16 (six accounts, the daily limit) is Task 2's `limits-db.test.ts`.
- [x] Every task traces back to a story or criterion (nothing extra).
- [x] No open questions are left: owner decisions 8 to 11 are written to the picks; a "no" changes only the wording (8, 9) or drops a cap (10, 11).
- [x] Adversarial review of the spec done, and of the plan (below); blockers fixed. A re-review of the fixed plan runs with the first task's PR review.

## Done: evidence on the ticket (T44)

- [ ] Test evidence posted on the Linear ticket: tests added (and that they failed first), suite and CI results.
- [ ] Screenshots: home, Give, the person page and Settings without and with a card, phone light and dark and desktop; the mock-ups.
- [ ] Live check: a fresh production account (not QA, whose admin flag would hide the change) signs up, reaches Give with no request step, saves a card and sees paid features on, removes it and sees them off; or listed as **Still open**.
- [ ] Every acceptance-criteria box in the ticket description ticked, each with a pointer to its evidence.

## Review focus

- AC-3 and AC-6 against the real database and the real tick: no card, no round, no spend; remove the card, nothing new starts and the held gift ends `card_needed`.
- AC-11: both functions as `authenticated`, own id and someone else's.
- AC-15 and AC-16: the on-demand cap and the daily round limit with several new accounts.
- AC-19: the off switch, and the rollback backfill in the runbook.

## Adversarial review (T55)

### Spec review, 2026-11-29

A fresh agent reviewed the first draft against CLAUDE.md and both decisions logs. Every finding is fixed above:

| Finding | Rank | Fix |
|---|---|---|
| `has_paid_features` runs as the caller, who can't read the card column: Give and Gift ideas would throw | Blocker | Security definer, answering only for the caller unless service role (Q3, AC-11) |
| `begin_placing` checks paid before the card, so a removed card left held gifts as `not_allowed` | Blocker | Card check first for card orders (Q4, AC-6) |
| On-demand Suggest had no limit, and any free card unlocked it | Blocker | `idea_ondemand_runs_per_day` (Q14, AC-15) |
| `getAccessState` reads the column, so changing the function opened nothing | Should-fix | It calls the function (AC-2) |
| Settings shows the card screens only once paid, so "Add a card" couldn't show | Should-fix | Shown by access and `connect` (AC-14, Q9) |
| `connect_enabled` and `concierge_open` inside paid stranded buyers during a pause or switch-off | Should-fix | Dropped from paid (Q2, AC-19) |
| The request card kept for the off switch would have no action | Should-fix | A closed card with no form (AC-19, Q11, Q13) |
| No way back to Give or a person page after Stripe | Should-fix | A checked return target (Q8, AC-5) |
| Phone asked when saving a card from Give | Should-fix | Not until the first Buy (AC-5) |
| A decline clears the card and stops ideas silently | Should-fix | The `card_needed` email says so (AC-9) |
| Remove's confirm said ordered gifts still arrive, but approved, unsent ones don't | Should-fix | Counted in the confirm (AC-8) |
| Card-session cap per account only; checked after Stripe calls | Should-fix | Plus an app-wide cap, before any call (AC-17) |
| Storage keyed on paid would uncap any free card | Should-fix | 100 and 500 caps (AC-18) |
| Events "once per change" couldn't be logged from SQL | Should-fix | Cut; count from `card.saved` and `card.removed` (AC-20) |
| QA's admin flag would hide the change in the live check | Should-fix | A fresh account (Done) |
| The "next morning" promise could be false | Should-fix | Wording that's always true (AC-5) |
| "Last card", missing owner list, `turn_off_concierge_access`, the backfill, home copy when off | Nits | Fixed (AC-8, Owner decisions, AC-10, Q13, AC-13) |

### Plan review, 2026-11-29

A fresh agent checked the plan against the code. Every finding is fixed above:

| Finding | Rank | Fix |
|---|---|---|
| "Only `auth.uid()` or the service role" would answer false inside the tick and ~12 pgTAP files | Blocker | Refuse only for an `authenticated`/`anon` JWT whose `sub` differs (Q3, Task 1); run the whole suite |
| A new account has no `accounts` row and read as a wallet buyer | Blocker | A missing row reads as `connect` in SQL and `payer.ts` (Tasks 1, 3) |
| The app gates on paid features before `begin_placing` | Blocker | `place.ts` checks the card first for card orders; the gates show Add a card (Tasks 2, 4) |
| A card saved from Give has no phone, so the first Buy fails | Blocker | The Buy page asks for it (AC-5, Task 4) |
| The card-visit cap counted rows written after Stripe | Blocker | A reservation row under the lock before Stripe (AC-17, Task 2) |
| The on-demand cap locked per person, not per account | Blocker | A lock on the account, then the total (AC-15, Task 2) |
| No app-wide cap on on-demand runs or capture reads | Should-fix | `idea_ondemand_runs_per_day_total`, `capture_reads_per_day` and its total (AC-15, AC-25; owner decision 10) |
| Request-access callers missing; `ConciergeGate` left a dead button | Should-fix | Listed in Task 5; closed card in the gate (AC-19) |
| Tasks 3, 4 and 5 edited the same files in parallel | Should-fix | Waves reordered; Task 5 owns the request card, Task 4 comes last |
| The return target had no ownership check and changed a signature | Should-fix | `return_kind` + `return_person_id`, a new `start_card_visit`, the old function kept (Task 4) |
| ACs with no test (AC-7, AC-16, AC-20, AC-9's sender) | Should-fix | Mapped (Tasks 1, 2, 3) |
| The card cap tested with a fake; `IdeaRefusal` a closed union | Should-fix | Real-database test; unknown words fail safe (Tasks 2, 4) |
| The tour can't read the switch | Should-fix | The tour always says Get started free; the home page reads it on the server (Task 5) |
| Only one fee line labelled an estimate; the note's update split from the copy | Should-fix | Both estimate lines labelled; the note moves to Task 6. The owner's sentences stay as written |
| Stale Launch day lines about a $0 wallet | Should-fix | Task 7 |
| Accounts over 100 files; `tip` sits after the button | Nits | Task 1 step 1; AC-22 |

