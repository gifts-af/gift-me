# ALL-230 After an occasion, reveal and archive the gifts claimed from your list: Spec and Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a week after a list owner's occasion, the gifts claimed for it move into a permanent **Claimed** section at the bottom of their list, and the owner is told who gave what, by email and on My list, with a nudge to tidy the rest of the list.

**Links:** Linear ALL-230; planning decision 39 (owner never sees claims; **revised here**), 55, 69; T19 (products separable), T23 (settings), T42 (minimum data), T87 (the daily `/api/health` job; **revised here**), E1; `packages/core/src/occasions.ts` (`occasionDateInYear`); `apps/web/app/rounds/reactions-open.ts` (the concierge's "after the occasion" check, the nearest existing logic). Spec review (T55) done 2026-12-25; its fixes are folded in below.

## Spec: what it does

### Who it's for and what they can do

1. **Reveal:** as a list owner, a week after my birthday, Christmas or another occasion of mine, I see which gifts were claimed from my list and who each is from, so I know who to thank.
2. **Told proactively:** as a list owner, I get an email on reveal day and a pop-up on My list (where the app opens), so I don't have to remember to look.
3. **Tidy up:** as a list owner, the pop-up nudges me to "check my list twice" and remove gifts I no longer want.
4. **History:** as a list owner or anyone looking at the list, I see past claimed gifts in a **Claimed** section at the very bottom, grouped by occasion, with who gave each, and they can't be claimed again.

### Which dates count (Jim, 2026-12-25)

| Occasion | Kind | Counts when |
|---|---|---|
| Owner's birthday | Personal | Always, if set in Settings (`public.account_birthdays`) |
| Christmas (Dec 25) | Shared holiday | Always |
| Anniversary | Personal | A friend has it turned on for the owner: an enabled `concierge.occasions` row on that friend's person, linked to the owner's list through a current `lists.person_links` row (share token still matches) |
| Valentine's Day | Shared holiday | Same as anniversary, **and** that friend claimed a gift on the list since the last reveal |

Mother's Day and Father's Day are left out for now (scope freeze rule 2); parked in `planning/ideas.md`.

### When a reveal happens: the rule

Each list keeps `last_cutoff`, the last day already revealed (none at first).

1. **Find the next occasion** after `last_cutoff` that counts. Valentine's only counts if the friend has claimed a gift by then.
2. **Close dates are revealed together.** If another counting date falls within 60 days after it (`list_reveal_join_days`), the reveal waits for that date, and the same check runs again from there, so dates can chain. The one exception: a shared holiday never waits for another shared holiday, and Valentine's Day never holds anything back, because it only counts once a friend has claimed and we can't know that in advance (Jim, 2026-12-25). Without this, a gift claimed before Christmas for a birthday soon after would be revealed under the wrong occasion.
   - Dec 1 birthday: one reveal on Jan 1, for "your birthday and Christmas" (personal waits for shared).
   - Jan 14 birthday: one reveal on Jan 21, for "Christmas and your birthday" (shared waits for personal).
   - Anniversary Nov 20 and birthday Dec 10: they chain on into Christmas, so one reveal on Jan 1.
   - A friend with Valentine's on doesn't hold back Christmas: Christmas reveals Jan 1, and that friend's Valentine's gift reveals Feb 21.
3. **Cutoff:** the last occasion day of the group. A reveal holds the gifts claimed by the end of that day, in US Pacific time, so a claim made late on the day anywhere in the US still counts. A gift claimed after the cutoff stays hidden until the next reveal.
4. **When it runs:** a reveal is due on any run where *cutoff + 7 days* (`list_reveal_delay_days`) is today or earlier and the cutoff is after `last_cutoff`. It doesn't wait for an exact day, so a run missed because the birthday changed between runs, or the job was down, still catches up.
5. **A Valentine's reveal on its own holds only that friend's claims made after the last cutoff (usually Christmas) and by Feb 14.** That friend's earlier claims go in the earlier reveal as usual and never wait for Valentine's. Anyone else's claims wait for the owner's next normal reveal, so a sister's birthday gift never shows under a Valentine's greeting (Jim).
6. **Nothing claimed, no reveal:** no email and no pop-up, and `last_cutoff` still moves forward.

**Dates** come from the one rule in `packages/core` (`occasionDateInYear`), which already handles Feb 29. The job runs in TypeScript, and the database only stores the results (E2).

### What a reveal leaves out

- **Gifts bought through the concierge** (claims marked `for_order`) wait until the order is delivered, which the concierge confirms through a function it owns. Until then, the item and its claim stay live, so a failed gift can still be retried or released (ALL-185, ALL-197). A gift that hasn't arrived is never shown as given.

### What the archive keeps

A copy of each gift, in a new table `lists.archived_gifts`: name, price, photo, link, the claimer's shown name, the claimer's id (`on delete set null`), the claim date, and the reveal it belongs to. The live item and claim are removed.

- **The photo stays.** Archiving doesn't queue the photo for deletion (today `queue_deleted_photo` does that when an item is deleted). Deleting the archive row, or the list, does queue it.
- **A deleted account:** its archived claims show "Someone" and lose the id, the same as a live claim (the privacy page's promise).
- **The list goes, the archive goes:** `on delete cascade` from `lists.lists`.
- **An old tab can't bring a gift back:** the archive step locks the list and bumps `lists.updated_at` in the same transaction as the move. So a stale save gets the existing "list changed" conflict and drops the gift when it merges.

### Acceptance criteria

| # | Given | When | Then |
|---|---|---|---|
| AC-1 | A gift claimed Dec 10, and no personal date within 60 days after Christmas | The job runs on Jan 1 | A "Christmas 2026" reveal is made, and the gift moves to the archive and off the live list |
| AC-2 | Same | The job runs on Dec 31 | Nothing happens |
| AC-3 | Birthday Jan 14, gifts claimed Dec 10 and Jan 10 | Job runs Jan 1, then Jan 21 | No reveal Jan 1; one reveal Jan 21 for "Christmas and your birthday", with both gifts |
| AC-4 | Birthday Dec 1, gifts claimed Nov 20 and Dec 20 | Job runs Dec 8, then Jan 1 | No reveal Dec 8; one reveal Jan 1 for "your birthday and Christmas", with both gifts |
| AC-4b | Anniversary Nov 20 (turned on by a linked friend) and birthday Dec 10 | Job runs Nov 27, Dec 17, Jan 1 | One reveal, on Jan 1, for all three occasions |
| AC-5 | A gift claimed Dec 27 | The Jan 1 reveal | The gift stays on the live list, still hidden from the owner |
| AC-6 | A linked friend has Valentine's on and claimed a gift Jan 20; a sister claimed a gift Jan 25 | Job runs Feb 21 | A Valentine's reveal with the friend's gift only; the sister's gift stays live |
| AC-6b | The friend with Valentine's on claimed one gift Dec 20 and another Jan 20 | Job runs Jan 1, then Feb 21 | Jan 1: the Dec 20 gift is in the Christmas reveal; Feb 21: the Jan 20 gift is in the Valentine's reveal |
| AC-7 | A friend has Valentine's on but claimed nothing; or their link is stale | Job runs Feb 21 | No Valentine's reveal |
| AC-8 | The job runs twice the same day, or two runs overlap | — | One reveal (unique on list and cutoff), at most one email, no gift archived twice |
| AC-9 | A reveal was made | — | The owner gets one email: a greeting and a button to their list, with no gift names or claimer names in it |
| AC-10 | A reveal the owner hasn't seen | They open My list | A pop-up greets them by occasion, lists each gift with its photo and the claimer's name ("Someone" if there's none), says "N gifts are still on your list. Some may have been claimed since; remove any you don't want anymore", and has a **Review my list** button. Closing it marks every unseen reveal seen |
| AC-11 | An archived gift | The owner, a signed-in friend or a signed-out link visitor opens the list | It shows in **Claimed** at the bottom, under its occasion and year, with the claimer's name and no Claim button |
| AC-12 | An archived gift | The owner deletes or edits other gifts, or saves from an old tab still holding it | The archive is unchanged, and the gift doesn't come back onto the live list |
| AC-13 | An archived gift with a photo we host | A day of photo cleanup passes | The photo still shows |
| AC-14 | A claimer deletes their account | — | Their archived claims say "Someone" and hold no id |
| AC-15 | A concierge order claimed a list gift that hasn't been delivered | A reveal runs | That gift stays live and claimed; it's revealed in the first reveal after it's delivered |
| AC-16 | The reveal is more than `list_reveal_catch_up_days` (14) late | The job runs | Gifts are archived but there's no email or pop-up (no Christmas greeting in summer) |
| AC-17 | `list_reveal_enabled` = 0 | The job runs | Nothing is revealed; archived gifts still show |
| AC-18 | The reveal step throws, or the email fails | The health route runs | The health checks and email still run; the reveal failure is logged with ids only; a made reveal still stands and shows its pop-up |
| AC-19 | Any event the job logs | — | Ids and counts only, never names, gift names or emails (E6) |
| AC-20 | Gifts archived | The health email's launch numbers | Claim totals include archived claims, so they don't drop |

### Out of scope

- Thank-you notes to claimers.
- Hiding or deleting archived gifts; an email opt-out; Mother's Day and Father's Day; asking which occasion a claim is for (all parked in `planning/ideas.md`).

### Open questions

None. Planning decision 73 records the product rules.

## What was decided, and why

| Question | Answer | Why |
|---|---|---|
| How is a reveal triggered? | A daily job, not a visit (Jim, approach B) | Proactive: an email on the right day |
| Where does it run? | A step in the existing daily `/api/health` route, after the health checks and fenced so a failure can't stop them; new T# revises T87, which describes that route as read-only (review) | E1: no new scheduled job |
| Delay | 7 days (Jim) | — |
| Which dates | Birthday and Christmas always; anniversary when a friend has it on; Valentine's when that friend also claimed (Jim) | The greeting never hints at something the reveal doesn't show |
| What holds a reveal back | Any counting date within 60 days after, chaining; except a shared holiday never waits for another shared holiday, and Valentine's never holds anything back (Jim) | Gifts for close dates can't be told apart, so they're revealed together |
| Does Valentine's hold back Christmas? | No (Jim) | We can't know on Jan 1 whether someone will claim for Valentine's |
| Claims made before launch | Revealed in the first reveal (Jim: "We want Christmas to show") | — |
| Claims after the cutoff | Hidden until the next reveal (Jim) | — |
| Everyone with the link sees the archive | Yes, forever (Jim) | They already see claimer names on the live list. The privacy page says so |
| Wording | "Scarf, from Sam" (Jim, on Claude's pick) | A week after the date, a claim has almost always become a gift |
| Archived claims | Locked: can't be claimed or unclaimed (Jim, on Claude's pick) | The occasion is over |
| What the pop-up leads to | Check the list twice (Jim). It gives the count of gifts still on the list, not the count of unclaimed ones (review) | A count of unclaimed gifts would reveal how many were claimed after the cutoff |
| Email content | A greeting and a link only (Claude's call) | Names stay out of the email vendor (How we work 10, T42) |
| Where the pop-up shows | My list, where the app opens (Claude's call, review) | One read on one page, not on every page |
| Concierge orders | Revealed once delivered (review) | Keeps failed-gift retry working and never calls an undelivered gift given |

## Principles check

- **Simplest version?** No new cron, no opt-out, no thank-you flow, no Mother's or Father's Day, one email per reveal.
- **Hard-coded values?** New `app_settings` rows: `list_reveal_enabled`, `list_reveal_email_enabled`, `list_reveal_delay_days` (7), `list_reveal_join_days` (60), `list_reveal_catch_up_days` (14), `list_reveal_batch_max` (lists per run). Cutoff time zone `America/Los_Angeles` sits next to `lib/holiday.ts`'s zone as a true constant (the PRD is US only).
- **Product boundaries?** Lists asks the concierge two things through functions the concierge owns (T19): the dates of enabled anniversary or Valentine's occasions on people linked to a list, and whether a `for_order` item's order is delivered. Neither returns names or amounts.
- **New personal data?** The archive copies the claimer's shown name and keeps their id, so erasing an account can clear it (T42, privacy page). Gift details are copied from the item. Nothing new is collected.
- **Docs and decisions:** planning decision 39 revised; new T# for the reveal step and the archive (revising T87); CLAUDE.md scope-freeze exception (Jim, 2026-12-25); `design/technical-design.md` lists section; copy changes: the tour ("You never see who got what"), the My list banner, `components/home/list-preview.tsx`, the terms page, and the privacy page (who sees claims, how long the archive is kept); `concierge.launch_numbers` counts archived claims; database map regenerated.

## Plan

Written after the remaining owner questions are answered.
