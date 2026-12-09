# ALL-228 One morning email per buyer: Spec and Plan

**Goal:** the morning tick's round reminders and skip notices reach a buyer as one email instead of one per round. Rounds that finish late in the day (busy idea runs, T93) may send a second email.

**Links:** [ALL-228](https://linear.app/allens-forever/issue/ALL-228); decisions T68 (no ideas too late), T76 (fan-out), T93 (busy rounds), T121 and T122 (one email per round's news); mock-up `design/mockups/morning-email.html`, layout **A** (owner, 2026-12-09).

## Spec: what it does

**Why (owner, 2026-12-09):** on Dec 9 the owner got five emails at 7:00 AM ET from one tick: four "No gift for X's Christmas this time" and one "Reminder: Jimmy's Christmas". Emails should be grouped into one whenever they can, to save on sending costs and to not annoy the buyer.

**Today:** the tick fans out one queue job per round (T76), and each job's round step sends its own email (`rounds/steps.ts` `trySend` → `rounds/emails.ts` `sendEmail`). T122 combines news within one round only.

### Who it's for and what they can do

1. **One email a morning:** as a buyer with several rounds due the same morning, I get one email listing them, the one that needs a pick first.
2. **Nothing changes with one item:** as a buyer with only one thing due, I get exactly the email I'd get today.
3. **Purchase news stays immediate:** as a buyer whose held or bought gift changes, I hear right away, as today.

### Acceptance criteria

| # | Given | When | Then |
|---|---|---|---|
| AC-1 | A buyer has 2+ held items from one tick | The send job runs, `morning_email_wait_minutes` (15) after the first item was held | One combined email (layout A) covers them all |
| AC-2 | A buyer has exactly 1 held item | Same | That item's normal standalone email, unchanged |
| AC-3 | Several rounds are plain-skipped (no gift chosen) the same morning | Combined | One "No gift this time" section lists the names, says once that nothing was charged, and links each person's page |
| AC-4 | The combined email has a pick to make (heads-up, reminder, final notice) and other items | Combined | Picks come first; the first pick's button is the email's one button; the rest link inline |
| AC-5 | A round step holds its email | The step finishes | The step counts as told (its `round_sends` key stays) |
| AC-6 | The combined email is sent | Sent | One `notifications` row per held item (its kind, round, person and links), all with the same provider message id, so `lateEmailSent`, the round page and Gifts in progress read them as today |
| AC-7 | The combined send is refused, or the send job can't be queued | It fails | Each held item is sent on its own straight away through today's path; one refused there forgets its `round_sends` key, so the next tick retries it, as today |
| AC-8 | The send throws after the email service may have accepted it | It throws | The items stay claimed: a lost email beats a duplicate (T121). The batch id goes to Resend as the idempotency key |
| AC-9 | A round step holds an item after that buyer's combined email went out | Held | A new send job for the leftovers runs after the wait; nothing is added to the email already sent |
| AC-10 | Any email not in the held list (purchase, hold, cancel, closing, tracking, shipped, delivered, reactions, replies, tests) | Sent | Immediately, as today |
| AC-11 | `morning_email_enabled` = 0, or fan-out is off | The tick runs | Every email is sent immediately, as today |

**Held kinds (v1):** sent by a round step in `engine.runStep`: `heads_up`, `reminder` (1 and 2), `final_notice`, `no_ideas` (normal and again), and `skipped` from the `skip` case only (no gift chosen, no `held`, no `partial`). Not held: anything from `closeAtDeadline` or `runHeld`, because the round isn't closed until the email that decides what the buyer hears has gone (`money-path.ts:100`), and `no_ideas_late` (T68: it stops the close's skipped email).

### Out of scope

- Money-path, hold and closing emails: they gate round state and are written for the state at that moment.
- Combining across days, or with event emails.
- **[Owner]** Shipped, tracking news, delivered and reaction emails: see Open questions.

### Open questions

- **[Owner]** Combine the tick's shipped, tracking, delivered and reaction emails into the same morning email too, or leave them separate for v1? **My pick: separate for v1.** Dec 9 was all reminders and skips; those four kinds already combine per round or per buyer (T91, T122), some carry refund news, and the combined email would have to show about 14 kinds instead of 6.

## What was decided, and why

| Question | Answer | Why |
|---|---|---|
| How to combine | Hold round emails, send one per buyer after a wait (option 1) | Owner, 2026-12-09. One job per buyer would run idea searches in series and break the 300 s limit (T76) |
| Layout | A: compact, picks first, plain skips grouped, one main button | Owner, 2026-12-09, from the mock-up |
| What a held item stores | Round id, step key, kind and link specs; **no names, titles or prices** | **[Claude's call]** The email is rendered at send time from the round's current data (T42, principle 10), which is also fresher |
| Wait | `morning_email_wait_minutes` = 15, from the first held item | **[Claude's call]** Most round jobs finish within minutes; later ones get their own send (AC-9) |
| If the combined send fails | Fall back to separate emails now, then today's retry | **[Claude's call]** Never leaves a final notice unsent (review blocker 2) |
| Send job key | `morning:<user>:<oldest unclaimed item id>`; the claim is one `UPDATE … WHERE claimed_at IS NULL RETURNING` | **[Claude's call]** A straggler gets a new key, so it's never deduped away |
| Held rows kept | Deleted 7 days after sent | **[Claude's call]** Long enough to debug a send |

## Principles check

- **Simplest version?** Cut: purchase, hold and closing emails; tracking, shipped, delivered and reactions (pending the owner); combining across days.
- **Hard-coded values?** New settings rows: `morning_email_enabled` (1), `morning_email_wait_minutes` (15).
- **New infrastructure (E1)?** None: a new job kind on the existing `round-jobs` topic, like T122's delayed `ordered` job. One new table, `concierge.morning_items`.
- **Product boundaries?** Concierge only.
- **New personal data?** None: ids and link specs only.
- **Explicit dependencies (E3)?** `trySend` gets a `hold` dependency from the job route; `notify()` itself is unchanged.
- **Docs and decisions:** new T129 (narrows T122's "one email per round" to the morning); round engine page (`round-page` check); `pnpm db:map` for the new table; `technical-design.md` notifications section.

## Plan

**Architecture:** `concierge.morning_items` is an outbox (user, round, step key, kind, link specs, created_at, claimed_at, batch_id, sent_at). In a round job with `morning_email_enabled`, `trySend` for a held kind claims the step key as today, inserts a held item, and enqueues `{kind:"morning", userId}` on `round-jobs` with `delaySeconds = wait` and key `morning:<user>:<oldest unclaimed id>`. The send job claims that buyer's unclaimed items in one statement, loads each round's context, renders one email (the standalone template for one item, the new `morning` template for more), sends it, and writes a `notifications` row per item. A refused combined send falls back to sending each item on its own.

**Tech stack:** Supabase migration, `rounds/steps.ts`, `rounds/emails.ts` (split building a send from sending it), `notify` (a combined send writing one row per item), `app/api/rounds/job`, templates and the email shell, `design/round-engine.html`.

Tasks are written by superpowers:writing-plans once this spec is approved.
