# ALL-193 Open the concierge to everyone: Spec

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
5. **Safe to open (owner):** the limits on what costs money hold however many people sign up, and one setting stops letting new people in.

### Acceptance criteria

| # | Given | When | Then |
|---|---|---|---|
| AC-1 | `concierge_open` = 1; someone signs up fresh from the home page's or tour's **Get started free** | Sign-up finishes | They land on Give. Give shows the concierge with the **Add a card** card at the top; there's no request card or "invite only" anywhere. Sign-up from a shared list still returns to it, and **Start a list** still lands on My list (T96) |
| AC-2 | `concierge_open` = 1, an account with no `accounts` row or with `concierge_access` off | Any concierge check runs: `has_concierge_access` and `getAccessState` (which today reads the column directly, and is changed to call the function), so `readAccess`, `ConciergeGate`, Settings, Give and the person pages | It's yes. Gift ideas, the reminders, over-budget and paying settings, and Give's concierge parts all open |
| AC-3 | An account with access, no saved card, a person with an address and an occasion inside the lead time | Real ticks run | No round is created, no idea run starts, nothing calls Zinc or the AI, no cost event or notification is written (ALL-179 AC-20, with "no card" in place of "unpaid") |
| AC-4 | The AC-3 account, on the person page and the Gift ideas screen | They look | The person page shows "Add a card to start gift ideas for Jennifer" with **Add a card**; Gift ideas shows "Add a card to get gift ideas. Saving a card buys nothing." with **Add a card** in place of Suggest ideas |
| AC-5 | The AC-3 account, `funding_mode` `connect`, `connect_enabled` 1, on Give or a person page | They tap Add a card and save one on Stripe's page | No phone number is asked for (that waits for the first Buy, where `check_card_order` needs it). Stripe returns them to the page they started from (Give, the person page or Gift ideas; a fixed set of return targets, checked when the visit is saved). `has_paid_features` is true from that moment. Give shows "Card saved. We'll email you gift ideas ahead of your people's occasions. Nothing is bought until you say so." once. The next tick creates the rounds that are due, compressing late ones as §4.1 says |
| AC-6 | A card-saved account with rounds in every state, an approved gift held and a gift on its way | They remove their card in Settings | `has_paid_features` is false from that moment. No new round is created and no new idea run or on-demand Suggest starts; a run already under way finishes; the held card gift ends `card_needed` (T101), because `begin_placing` checks a card order's card before it checks paid features; the gift on its way settles as usual; ideas already shown stay viewable and their Buy page asks for a card |
| AC-7 | The AC-6 account | They save a card again | Paid features are back at once, and the next tick creates any round that is due and isn't there yet; a round that closed in the meantime stays closed |
| AC-8 | Remove is tapped in Settings | Before it's removed | A confirm says "Remove your card? Gift ideas and reminders stop until you add one. Gifts on their way still arrive." and, when there are any, "1 approved gift that hasn't been ordered yet will need a card again." [Remove card] [Keep it]. Remove is still refused while an order is being sent (T101) |
| AC-9 | A card order is declined and Zinc's code clears the saved card (`fail_order_row`) | The `card_needed` email goes | It says so: "Gift ideas and reminders are paused until you add a card." Paid features are off from that moment, as after a removal |
| AC-10 | Admin-set accounts (`paid_features` true: the owner's, QA, Jim's) | Anything checks paid features | Unchanged: still yes, with or without a card. `turn_off_concierge_access` checks `has_paid_features` instead of the column |
| AC-11 | A signed-in user, through their own Supabase client | They call `has_paid_features` or `has_concierge_access` for themselves, or for another user's id | Their own answer works (no permission error on the card column); another user's id returns false. The service role can ask about anyone. pgTAP, run as `authenticated` |
| AC-12 | A visitor or old email opens `/request-access`, or the home page's or tour's old request link | The page loads | Signed out: sign-up, returning to Give afterwards. Signed in: Give. Nothing is sent and nothing is stored |
| AC-13 | The home page and tour, signed out, `concierge_open` = 1 | They load | The concierge's button reads **Get started free** and leads to sign-up; the copy says "Free to set up. Add a card when you want gift ideas. Nothing is bought without your yes." No request form, dialog or "a few at a time" wording remains. With `concierge_open` = 0 the button reads **Start a list free** |
| AC-14 | Settings, an account with access, on card payments, without a card | It opens | Reminders, Gift ideas and Paying for gifts rows all show. Paying for gifts reads "No card · Add a card" (its card screens show whenever the account is on `connect` with access, not only once paid), and a line under the group says "Gift ideas and reminders start once you add a card." |
| AC-15 | One account with a saved card | It calls Suggest ideas more than `idea_ondemand_runs_per_day` (3) times in a UTC day | The extra run is refused before it spends ("You've asked for ideas 3 times today. Try again tomorrow.") and `ideas.ondemand_limit_reached` is logged. Admin-set accounts have the same cap |
| AC-16 | Six accounts with cards, each with a round due, `idea_round_runs_per_day` 5 | One tick | Five runs start; the sixth is refused `daily_limit` and logged, as today (T93's daily limit) |
| AC-17 | An account opens Stripe's card page | Over `card_sessions_per_day` (5) for the account, or `card_sessions_per_day_total` (50) for everyone, in a UTC day | Refused before any Stripe call (no customer, no Checkout session is made): "Try again tomorrow." `card.session_refused` is logged with which limit |
| AC-18 | Uploads of photos and captures | An account stores files | Accounts without paid features keep `storage_files_per_account` (100) files in each bucket; card holders keep `storage_files_per_paid_account` (500); admin-flag accounts have no cap. The cap no longer keys on access, since everyone has it (T95 (6)) |
| AC-19 | `concierge_open` set to 0 | Any check runs | Access is the per-account flag, or a saved card; paid features are unchanged (card holders carry on, including held gifts). Give shows people without access a closed card: "The concierge isn't taking new people right now. Your people and lists are free as always." No request form comes back. Nothing already ordered changes |
| AC-20 | Card saving and removal | They happen | `card.saved` and `card.removed` (both exist) carry the user id only, so committed buyers are counted from them (E6). No new events |

### Out of scope

- **Radar's US-only card rule:** off by the owner's call (planning 67 (4)).
- **A per-account cap on round idea runs:** the owner chose the app-wide `idea_round_runs_per_day` only (planning 67 (3)). Owner decision 2 asks again, because one account can now use the whole day's limit.
- **Buying straight from a list:** ALL-196.
- **Terms page and a support inbox that receives mail:** owner decision 3; not built here.
- **Removing the request code from the database** (`claim_access_request`, `release_access_request`, `access_requested_at`, `concierge_requests_per_day`): left in place for a later contract migration (E7), unused.

### Open questions

Each has my recommended answer, **[Claude's call]** until the owner confirms. The ones about money are also in **Owner decisions** below.

1. **Store access on each account, or work it out?** **[Claude's call]** Work it out. `has_concierge_access` = `concierge_open` is 1, or the account's own flag, or the account has a saved card. A new account has no `accounts` row until it saves something, so a stored default would need a sign-up trigger and a backfill; a check needs neither, and the off switch takes effect at once. "Or a saved card" means turning the switch off never strands someone with a card.
2. **How does `paid_features` follow the card?** **[Claude's call]** Also worked out, not copied: `has_paid_features` = the admin flag (as today), or (`funding_mode` = `connect` and `stripe_payment_method_id` is set). Copying it into `paid_features` from the `card.saved` handler would need a matching "off" on every path that clears a card (Remove, Replace, a decline, the erase steps) and could drift. Neither `concierge_open` nor `connect_enabled` is in it: pausing card payments already stops buying (`connect_enabled`), and `idea_engine_enabled` and `zinc_ordering_enabled` already stop the rest, so folding them in would only make held gifts read "not allowed" during a pause.
3. **Who can call the two functions?** **[Claude's call]** Both become security definer and answer only for `auth.uid()`, unless the caller is the service role, so a signed-in client can ask about itself (it can't read the card column directly) and can't learn whether another user has a card (AC-11). **[Verify]** in the plan that every caller that passes the user's own client (`people/store.ts`, `ideas/read.ts`, `rounds/hold-gate.ts`, `rounds/in-progress.ts`, `rounds/approval.ts`) asks only about itself.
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
14. **On-demand Suggest ideas.** **[Claude's call]** `idea_ondemand_runs_per_day` = 3 per account (AC-15). On-demand runs aren't counted in `idea_round_runs_per_day`, and saving a card costs nothing, so without this a throwaway card could run them all day at about 40¢ each and empty the Zinc wallet that every idea run needs (owner decision 1).
15. **Card testing.** **[Claude's call]** Free sign-up plus a card page is what card testers look for. Cap Stripe card sessions at 5 per account and 50 in all a day, checked before any Stripe call (AC-17). Radar stays off as the owner chose; this costs nothing.
16. **Storage.** **[Claude's call]** T95 (6) left accounts with access uncapped, because captures are never pruned. With everyone having access, and a card being free to save, the cap stays for everyone: 100 without a card, 500 with one, none for admin-flag accounts (AC-18, owner decision 5).
17. **The Zinc wallet.** **[Verify]** The app's Zinc wallet ($12.47, auto top-up off) pays every 1¢ lookup in idea runs and price checks (`operations.md` > Launch day). More buyers drain it faster, and at $0 idea runs fail. Owner decision 4 sets the balance to keep; the runbook gets a check before opening.

## What was decided, and why

Filled in once the owner answers.

## Owner decisions

1. Cap on-demand Suggest ideas at 3 a day per account? My pick: yes.
2. Also cap round idea runs per account (one account can use the whole day's 5)? My pick: no, not yet; raise the app-wide 5 if real buyers wait.
3. A short terms page before switching it on, since strangers will save cards? My pick: yes, before switching on.
4. Keep $25 in the Zinc wallet, with an alert at $5? My pick: yes.
5. File caps of 100 without a card and 500 with one? My pick: yes.
6. Card page visits capped at 5 per account and 50 in all a day? My pick: yes.
7. Email past requesters (today, Dylan) by hand? My pick: yes.

## Principles check

- **Simplest version?** Two SQL functions change; settings are added; the request UI is deleted. No sign-up trigger, no backfill, no sync with Stripe, no new events. Cut: an automatic "you're in" email, a per-account round cap, Radar, a request form behind the off switch.
- **Hard-coded values?** New settings: `concierge_open` (0 until launch, then 1), `idea_ondemand_runs_per_day` (3), `card_sessions_per_day` (5), `card_sessions_per_day_total` (50), `storage_files_per_paid_account` (500). Reused: `idea_round_runs_per_day`, `storage_files_per_account`, `connect_enabled`.
- **Product boundaries (T19)?** None crossed: access and paid checks live in the concierge; the home page and tour are shared components that link to sign-up.
- **New personal data (T42)?** None. A card visit's return target is one of a fixed set of our own pages and ids. The saved card's id already exists (T101). Events carry ids only (E6).
- **Money (E7)?** Every spend still goes through `has_paid_features`; the app-wide daily idea-run limit is unchanged; on-demand runs and card visits get caps; `concierge_open`, `connect_enabled`, `idea_engine_enabled` and `zinc_ordering_enabled` are the off switches.
- **Docs and decisions** to update once approved: a T# in `design/decisions.md` revising T95 (1), (2), (6) and T96 (2) (access and paid worked out from the setting and the card; the functions' caller rule; the storage caps; the request form gone; the on-demand and card-visit caps); planning 67 noted as built; `design/operations.md` > Concierge access (it's open; the off switch; the rollback backfill; telling past requesters; the wallet check); technical design §6.1 and §6.5a; `design/round-engine.html` (`begin_placing`'s order of checks); `design/ui.md` (Give's card, the person page row, Settings, home page); README if it says "invite only".

## Plan

Written after the owner approves this spec and the mock-ups. Sketch, for the reviewer: one migration (the two functions as security definer with the caller rule, the settings, the storage policy's caps, `card_sessions`' return target, `begin_placing`'s order of checks, `turn_off_concierge_access`, the on-demand counter); `getAccessState` calling the function; the Give card and person-page row (one shared `AddCardPrompt`); Settings' card screens shown by access and `connect`, with the remove confirm; the card-visit caps before Stripe; the `card_needed` email's line; the home page and tour copy; the `/request-access` redirect; deleting the request form, dialog, card, actions and emails; the runbook.

## Before coding: consistency check

- [ ] Every acceptance criterion maps to a task and a test.
- [ ] Every task traces back to a story or criterion (nothing extra).
- [ ] No open questions are left.
- [ ] Adversarial review of the spec done, and again of the plan; blockers fixed, owner decisions answered.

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
