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
| AC-6 | The combined email is sent | Sent | One `notifications` row per held item (its kind, round and links; no person, as today's round emails), all with the same provider message id, so `lateEmailSent`, the round page and Gifts in progress read them as today |
| AC-7 | The combined send is refused, or the send job can't be queued | It fails | Each held item is sent on its own straight away through today's path; one refused there forgets its `round_sends` key and makes the round due now, so the next tick retries it |
| AC-8 | The send throws after the email service may have accepted it | It throws | It is retried once with the same Resend idempotency key (the batch id); if still unclear, the items stay claimed and an alert fires: a lost email beats a duplicate (T121) |
| AC-9 | A round step holds an item after that buyer's combined email went out | Held | A new send job for the leftovers runs after the wait; nothing is added to the email already sent |
| AC-10 | Any email not in the held list (purchase, hold, cancel, closing, tracking, shipped, delivered, reactions, replies, tests) | Sent | Immediately, as today |
| AC-11 | `morning_email_enabled` = 0, or fan-out is off | The tick runs | Every email is sent immediately, as today |

**Held kinds (v1):** sent by a round step in `engine.runStep`: `heads_up`, `reminder` (1 and 2), `final_notice`, `no_ideas` (normal and again), and `skipped` from the `skip` case only (no gift chosen, no `held`, no `partial`). Not held: anything from `closeAtDeadline` or `runHeld`, because the round isn't closed until the email that decides what the buyer hears has gone (`money-path.ts:100`), and `no_ideas_late` (T68: it stops the close's skipped email).

### Out of scope

- Money-path, hold and closing emails: they gate round state and are written for the state at that moment.
- Combining across days, or with event emails.
- Shipped, tracking news, delivered and reaction emails (owner, 2026-12-09: separate for v1; they already combine per round or per buyer, T91, T122).

### Open questions

None open.

## What was decided, and why

| Question | Answer | Why |
|---|---|---|
| How to combine | Hold round emails, send one per buyer after a wait (option 1) | Owner, 2026-12-09. One job per buyer would run idea searches in series and break the 300 s limit (T76) |
| v1 scope | Round reminders and plain skips only; shipped, tracking, delivered and reactions stay separate | Owner, 2026-12-09 |
| Layout | A: compact, picks first, plain skips grouped, one main button | Owner, 2026-12-09, from the mock-up |
| What a held item stores | Nothing new: its own `round_sends` row is marked held (`held_at`, `held_batch`, `claimed_at`); **no names, titles, prices or links** | **[Claude's call]** The email is rendered at send time from the round's current data (T42, principle 10), which is also fresher |
| Wait | `morning_email_wait_minutes` = 15, from the first held item | **[Claude's call]** Most round jobs finish within minutes; later ones get their own send (AC-9) |
| If the combined send fails | Fall back to separate emails now, then today's retry | **[Claude's call]** Never leaves a final notice unsent (review blocker 2) |
| Send job key | One job per held row, `morning:<user>:<round>:<step>:<held_at>`; the first to run claims all the buyer's held rows in one `UPDATE … RETURNING`, later ones find nothing | Plan review: a straggler or a re-held step always has its own job |
| Where held state lives | Columns on `concierge.round_sends`, no new table | Plan review: renames (`heads_up@1`) and `forgetSend` then stay correct by themselves; nothing to prune |

## Principles check

- **Simplest version?** Cut: purchase, hold and closing emails; tracking, shipped, delivered and reactions; combining across days.
- **Hard-coded values?** New settings rows: `morning_email_enabled` (1), `morning_email_wait_minutes` (15), `morning_email_stuck_minutes` (60).
- **New infrastructure (E1)?** None: a new job kind on the existing `round-jobs` topic, like T122's delayed `ordered` job. No new table: three hold columns on `concierge.round_sends`.
- **Product boundaries?** Concierge only.
- **New personal data?** None: three columns of timestamps and a batch id.
- **Explicit dependencies (E3)?** `trySend` gets a `hold` dependency from the job route; `notify()` itself is unchanged.
- **Docs and decisions:** new T129 (narrows T122's "one email per round" to the morning); round engine page (`round-page` check); `pnpm db:map` for the new columns; `technical-design.md` notifications section.

## Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development (chosen). Steps use checkbox (`- [ ]`) syntax. Every task is test-first: write the test, see it fail for the stated reason, make it pass, commit. Tasks marked **[P]** can run alongside the others in the same wave.

**Goal:** a buyer's round reminders and plain skips from one morning arrive as one email (layout A), with every round still reading its own `notifications` row as today.

**Architecture:** no new table. A held email is its own `concierge.round_sends` row, marked with `held_at`. In a round job, `trySend` records the step key as today, then calls an explicit `hold` dependency. That marks the row held and queues a delayed `{ kind: "morning", userId }` job on `round-jobs`, keyed by that row. The first job to run claims all of the buyer's held rows in one `UPDATE … RETURNING`; later jobs find nothing. The job re-reads each round, rebuilds each email with today's code (`buildEmail`, split out of `sendEmail`) and sends one email: the standalone one for one item, layout A for more. `notifyCombined` writes one `notifications` row per item with the shared provider message id. A refused send falls back to today's separate sends. Renames (`heads_up@1`) and `forgetSend` act on the same row, so they stay correct by themselves.

**Tech stack:** one Supabase migration; `lib/resend.ts`, `lib/email-layout.ts`; `notify/notify.ts`, `notify/channels.ts`, `notify/templates.ts`, `notify/samples.ts`; `inbound/handle.ts`; `rounds/emails.ts`, `rounds/steps.ts`, `rounds/engine.ts`, `rounds/fanout.ts`, `rounds/store.ts`, new `rounds/morning.ts` and `rounds/morning-store.ts`; `app/api/rounds/job/{job.ts,route.ts}`; `lib/wiring.ts`; docs.

**Spec:** this file's Spec and "What was decided" sections above; T129 in `design/decisions.md` summarizes them.

### Global constraints

- Settings, inserted with `on conflict (key) do nothing` like `20261212100000_ordered_email_wait.sql`: `morning_email_enabled` = `1`, `morning_email_wait_minutes` = `15`, `morning_email_stuck_minutes` = `60` (the alert below; a timing, so a setting under T23).
- `round_sends` hold columns: `held_at timestamptz` (set while the email waits or is being sent; null = sent, or never held), `held_batch uuid` (the job that claimed it; null = not claimed), `claimed_at timestamptz`. Nothing else is stored: no names, titles, prices, tokens or URLs (T42). Links are minted at send time.
- Held steps only: `heads_up`, `reminder_1`, `reminder_2`, `final_notice`, `no_ideas`, `no_ideas_again`, and `skipped` when `extra.partial` is unset and the round isn't `needs_attention`. Never `no_ideas_late`, never anything from `closeAtDeadline`, `runHeld`, `tellOrdered`, tracking, reactions, replies or tests.
- Only a round job holds: `hold` is passed only by the job route for `kind: "round"` messages. The inline tick (fan-out off), `advanceRound` and buyer jobs never get it (AC-11).
- Combined rows carry no `personId`, like today's round emails, so a reply can never be filed under the wrong person.
- Events: ids only (E6). Comments without ticket ids (T86). An unreadable setting means "don't hold": the email is sent now, as today.
- `round_sends` stays service-role only (its RLS is unchanged). `pnpm db:types` and `pnpm db:map` regenerate for the new columns.
- Before the PR: `pnpm lint && pnpm typecheck && pnpm test && pnpm build`, plus `pnpm test:db`, `pnpm db:test`, `pnpm db:map:check`, `pnpm round-page:check`.

### Review focus

The inputs the spec implies but no acceptance criterion names, each pinned by a test in the task that owns it:

1. **The buyer acts during the 15-minute wait** (approves, rejects the ideas, or ideas arrive for a `no_ideas` round). A pick item goes only if its round is `awaiting_approval` **and** its exact step key is still in `sentSteps`. A `no_ideas*` item goes only if its round is still `generating` with no `no_ideas_late`. Otherwise it's dropped and its hold cleared, with the key kept. A rejection renames the row (`heads_up@1`), which isn't a held step, so it's dropped too. Task 9 (real DB).
2. **A step re-held after a rename or `forgetSend`** (same `round_id`, `step`) is a fresh row with a fresh `held_at`, so it holds again and gets its own job key. It never reports "held" on an old claimed row. Task 9 (real DB).
3. **A network error from Resend is ambiguous**, but today it comes back as a plain refusal. `SendResult` gains `maybeSent: true` for a thrown fetch. The combined send retries once with the same `Idempotency-Key`. Only if it's still unclear do the items stay claimed, with an alert (AC-8). Task 2, Task 5.
4. **A failure before the combined email is handed to Resend** (reading a round, saving links or rows) must not lose a final notice. An item that fails to build goes back to the next tick. A failure in the shared send path unclaims the batch and throws, so the queue redelivers. Held rows older than `morning_email_stuck_minutes` raise an alert. Tasks 5, 7, 8.
5. **A refused key must be retried by the next tick**, but a round that is waiting isn't due. The fallback's refusal forgets the key **and** sets the round's `next_action_at = now()`. A fallback whose result is `maybeSent` keeps its key. Task 7, Task 9.

---

### Task 1: Hold columns on `round_sends`, settings, release function (AC-5, AC-7, AC-9, AC-11)

**Files:**
- Create: `supabase/migrations/20261220100000_morning_email.sql`
- Create: `supabase/tests/morning_email.test.sql`
- Modify: `packages/core/src/database.types.ts` (generated), `design/database-map.html` (generated)

**Interfaces:**
- Produces: `alter table concierge.round_sends add column held_at timestamptz, add column held_batch uuid, add column claimed_at timestamptz;` plus a partial index `on concierge.round_sends (user_id) where held_at is not null`.
- Produces: `concierge.release_held_send(p_round_id uuid, p_step text, p_batch uuid) returns boolean`. It deletes the row `where round_id = p_round_id and step = p_step and held_batch = p_batch`, and when one was deleted it sets that round's `next_action_at = now()` in the same transaction. Returns whether a row went. Security definer, `set search_path = ''`, revoked from public, anon, authenticated; execute to service_role.
- Produces: the three settings rows, each with a description that says what 0 does (`morning_email_stuck_minutes` 0 turns the alert off).

- [ ] **Step 1: Write the failing pgTAP test** `supabase/tests/morning_email.test.sql` (style of the existing `*.test.sql`, `_helpers.psql`):
  - the three columns exist and are nullable; `authenticated` still can't read `round_sends`.
  - `release_held_send` on a row claimed by batch B: row gone, the round's `next_action_at` ≤ `now()`, returns true; with another batch id: row kept, `next_action_at` unchanged, false.
  - the reject rename (`reject_round_ideas`) keeps `held_at` on the renamed `heads_up@1` row (documents the case Task 7 drops).
  - `setting_int` of the three settings is `1`, `15`, `60`.
- [ ] **Step 2:** `pnpm db:test`: fails.
- [ ] **Step 3:** Write the migration (header comment: T129, ids only, why no new table).
- [ ] **Step 4:** `supabase db reset` (local); `pnpm db:test` passes; `pnpm db:types`; `pnpm db:map`; `pnpm db:map:check` passes.
- [ ] **Step 5:** Commit `feat: hold columns on round_sends for the morning email (ALL-228)`.

### Task 2: Resend idempotency key and "maybe sent" **[P]** (AC-8)

**Files:**
- Modify: `apps/web/lib/resend.ts`, `apps/web/modules/concierge/notify/channels.ts`
- Test: `apps/web/lib/__tests__/resend.test.ts` (new), `apps/web/modules/concierge/__tests__/channels.test.ts`

**Interfaces:**
- Produces: `OutgoingEmail.idempotencyKey?: string`, sent as the `Idempotency-Key` header only when set.
- Produces: `SendResult = { ok: true; id: string } | { ok: false; error: string; maybeSent?: true }`. `maybeSent: true` only when `fetch` threw (no response); a non-2xx response stays a plain refusal.
- Produces: `ChannelResult` gains the same `maybeSent?: true`, and `Channel.send(email: RenderedEmail & { to: string; replyTo?: string; idempotencyKey?: string })`. The outbox channel ignores the key.

- [ ] **Step 1: Failing tests:** `"sends Idempotency-Key when given, and no such header otherwise"` (assert on the fake fetch's `init.headers`); `"a thrown fetch is a failure that may have been sent"` → `{ ok: false, maybeSent: true }`; `"a 500 is a plain refusal"` → no `maybeSent`; in `channels.test.ts`, `"emailChannel passes the idempotency key through"`.
- [ ] **Step 2:** Run `pnpm --filter @gifts-af/web test resend channels`: fails.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Passes; `notify.test.ts` still passes unchanged.
- [ ] **Step 5:** Commit.

### Task 3: Email shell sections and the `morning` template **[P]** (AC-1, AC-3, AC-4)

**Files:**
- Modify: `apps/web/lib/email-layout.ts`, `apps/web/modules/concierge/notify/templates.ts`, `apps/web/modules/concierge/notify/samples.ts`
- Test: `apps/web/modules/concierge/__tests__/templates.test.ts`, `samples.test.ts` (snapshot)

**Interfaces:**
- Produces: `EmailParts.sections?: { title: string; parts: Omit<EmailParts, "heading" | "sections" | "internal"> }[]`, rendered after `paragraphs` and before the main `footer`. Each is an `h2` with the mock-up's top rule (none on the first), then its rows, link(s), button and footer through the shell's existing code. The text version gets the title as its own line. At most one `button` in the whole email: throw if more than one is set (the shell's one-button rule).
- Produces, in `templates.ts`, not in `TEMPLATES`. No row is ever stored with this kind, so `notifications_kind_check` and `code-columns-db.test.ts` stay as they are:
  ```ts
  export type MorningKind = "heads_up" | "reminder" | "final_notice" | "no_ideas" | "skipped";
  export type MorningPart = { [K in MorningKind]: { kind: K; data: TemplateData[K]; links: TemplateLinks[K] } }[MorningKind];
  export function renderMorning(parts: MorningPart[]): RenderedEmail; // parts already in order: picks, no-ideas, skips
  ```
- Copy, from layout A (`design/mockups/morning-email.html`):
  - Intro paragraph: `Here's everything for today in one email.`
  - Heading: the counts joined with commas: `1 gift to pick` / `2 gifts to pick`, `1 with no ideas yet` / `n with no ideas yet`, `1 with no gift` / `4 with no gift`. Mock-up example: `1 gift to pick, 4 with no gift`.
  - Subject: the first pick's person leads. One pick: `Pick Jimmy's Christmas gift`. Several: `Pick gifts for Jimmy and 1 other` / `and 2 others`. Then `, and no gift for 4 others` (or `for Katie` when there's one), and/or `, and no ideas yet for …` the same way. With no picks: `No gift this time for Katie, Callie and 2 others`, using the same name-list helper. Mock-up example: `Pick Jimmy's Christmas gift, and no gift for 4 others`.
  - Pick section title: `${possessive(name)} ${occasion}, ${dateText}: pick a gift` (final notice: `…: last chance to pick`). Body: that kind's standalone paragraphs, idea rows with "Buy this ›" links, and its footer. The **first** pick keeps its `PICK_BUTTON` button. Later picks get an inline link `Pick a gift for ${name} ›` to their `choose` URL instead (AC-4).
  - No-ideas section: title `No gift ideas yet: ${names}`; paragraph `We're sorry. We don't have gift ideas for these people yet. You haven't been charged.`; one row per person with the link `Tell us more about ${name} ›` (its `questions` URL).
  - Skipped section: title `No gift this time: ${names}`. Paragraph, when every skip shares the occasion and date: `No gift was chosen for these people's ${occasion} on ${dateText}, so we didn't buy anything and you haven't been charged.` Otherwise: `No gift was chosen for these occasions, so we didn't buy anything and you haven't been charged.`, with each row's detail `${occasion}, ${dateText}`. One row per person with the link `Open ${possessive(name)} page ›`. Footer: `What happens next: you can still pick something up yourself. We'll be in touch before each person's next occasion.`
- `samples.ts`: add `morning` (the mock-up's data: a reminder for Jimmy, plus Katie, Callie, Mom and Eric skipped) and `morning-two-picks`, so `pnpm gallery` and the phone checks show them.

- [ ] **Step 1: Failing tests** in `templates.test.ts`, `describe("renderMorning")`:
  - `"layout A: one reminder and four skips (AC-1, AC-3)"`: subject `Pick Jimmy's Christmas gift, and no gift for 4 others`; heading `1 gift to pick, 4 with no gift`; each skipped name's `Open …'s page ›` link is there; the "haven't been charged" sentence appears exactly once.
  - `"picks first; only the first pick has the button (AC-4)"`: parts [final_notice Ann, reminder Bob, skipped Cy] → one button-styled `<a`, pointing at Ann's `choose`. Bob's `choose` URL appears as `Pick a gift for Bob ›`. Ann's section comes before Bob's, and Bob's before Cy's.
  - `"skips on different days list each occasion"`: the general sentence, plus each row's occasion and date.
  - `"no-ideas items link their questions"`.
  - `"throws when more than one button is set"` (the email-layout part).
  - A snapshot of `morning` in `samples.test.ts`.
- [ ] **Step 2:** Run: fails.
- [ ] **Step 3:** Implement; reuse `rowsOf`, `PICK_BUTTON`, `PRICES_NOTE` and `possessive`.
- [ ] **Step 4:** Passes. Render `morning` with `pnpm gallery`, compare it to the mock-up by eye, and update the snapshot.
- [ ] **Step 5:** Commit.

### Task 4: Split building a round email from sending it **[P]** (AC-2, AC-7)

**Files:**
- Modify: `apps/web/modules/concierge/rounds/emails.ts`, `apps/web/modules/concierge/rounds/store.ts`, `apps/web/modules/concierge/__tests__/fake-round-store.ts`
- Test: `apps/web/modules/concierge/__tests__/round-emails.test.ts` (new), plus the nearest `*-db.test.ts` for `emailRound`

**Interfaces:**
- Produces: `export type EmailRound = Pick<ClaimedRound, "id" | "userId" | "status" | "shipByDeadline" | "late" | "attentionReason">;`
- Produces: `export function buildEmail(step: StepKey, round: EmailRound, ctx: RoundContext, extra: Extra): NotifyInput<NotificationKind>`. It throws exactly where `sendEmail` throws today. `sendEmail(step, round: EmailRound, ctx, deps: { notify: NotifyDeps }, extra)` becomes `notify(buildEmail(...), deps.notify)`; `sendHold` moves into `buildEmail` unchanged.
- Produces: `RoundStore.emailRound(roundId: string): Promise<EmailRound | null>`: the round's row, read without a lease; null when it's gone.

- [ ] **Step 1: Failing tests:**
  - `"buildEmail(reminder_1) is the reminder with the round's ideas and buy links"` (kind `reminder`, `links.choose.path === "/rounds/<id>"`, `buy0`).
  - `"buildEmail(skipped) for a plain skip has no held flag and an open_person link"`.
  - `"buildEmail(no_ideas_again) sets again"`.
  - `"emailRound reads a round without claiming it, and null for a missing id"` (real local DB).
- [ ] **Step 2:** Run: fails.
- [ ] **Step 3:** Implement. Otherwise a pure refactor: every existing round-engine test passes untouched.
- [ ] **Step 4:** `pnpm --filter @gifts-af/web test round-engine round-emails` passes.
- [ ] **Step 5:** Commit `refactor: build a round email apart from sending it (ALL-228)`.

### Task 5: `notifyCombined`, and the reply backfill (AC-6, AC-8)

**Files:**
- Modify: `apps/web/modules/concierge/notify/notify.ts`, `apps/web/modules/concierge/inbound/handle.ts`
- Test: `apps/web/modules/concierge/__tests__/notify.test.ts`, `inbound-handle.test.ts`

**Interfaces:**
- Consumes: Task 2's `idempotencyKey` and `maybeSent`.
- Produces: `NotifyResult = { ok: true } | { ok: false; error: string; maybeSent?: true }`. The single `notify()` behaves as today and passes `maybeSent` through.
- Produces:
  ```ts
  export type CombinedResult = { ok: true } | { ok: false; error: string; outcome: "refused" | "maybe_sent" | "not_sent" };
  export async function notifyCombined(
    input: {
      userId: string;
      items: NotifyInput<NotificationKind>[]; // no personId
      render: (parts: { kind: NotificationKind; data: unknown; links: Record<string, string> }[]) => RenderedEmail;
      idempotencyKey: string;
    },
    deps: NotifyDeps,
  ): Promise<CombinedResult>;
  ```
  - Before the send: mints each item's links as `notify()` does, inserts one `notifications` row per item (its `kind`, `roundId`, channel `email`, no `personId`), attaches that item's link hashes to its row, and renders once.
  - The send: once, through `deps.channels[0]` with the key. If the result is `maybeSent`, it sends once more with the **same** key (Resend returns the first send's id if that one went).
  - After the send: every row is finished with the same `sentAt` and `providerMessageId`, or every row with the error.
  - Outcomes: `refused` for a clean refusal; `maybe_sent` if still unclear after the retry. A throw anywhere before the send is caught: rows already inserted are finished with the error, and the result is `not_sent`. A throw after the send propagates.
- `inbound/handle.ts`'s Message-ID backfill groups unthreaded rows by `providerMessageId` and calls `fetchMessageId` once per id, then `setMessageId` for each row.

- [ ] **Step 1: Failing tests** (in-memory store and a fake channel, as the file does):
  - `"one email, one row per item with its own kind and round, no person, all with the provider id (AC-6)"`.
  - `"each item's action links attach to that item's row"`.
  - `"passes the idempotency key to the channel"`.
  - `"a refusal marks every row with the error: refused"`.
  - `"maybeSent retries once with the same key; a success there is ok (AC-8)"`.
  - `"maybeSent twice is maybe_sent"`.
  - `"a failure saving links before the send is not_sent, the rows carry the error, and the channel isn't called"`.
  - `"no email address: refused with NO_EMAIL, nothing written"`.
  - `inbound-handle.test.ts`: `"two rows with one provider id look the Message-ID up once"`.
- [ ] **Step 2:** Run: fails.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Passes.
- [ ] **Step 5:** Commit.

### Task 6: Holding a round step's email (AC-5, AC-9, AC-10, AC-11)

**Files:**
- Create: `apps/web/modules/concierge/rounds/morning-store.ts`, `apps/web/modules/concierge/rounds/morning.ts`, `apps/web/modules/concierge/__tests__/fake-morning-store.ts`
- Modify: `apps/web/modules/concierge/rounds/steps.ts` (`trySend`), `rounds/engine.ts` (`StepDeps.hold`), `rounds/fanout.ts`
- Test: `apps/web/modules/concierge/__tests__/morning-hold.test.ts`, `fanout.test.ts`

**Interfaces:**
- Consumes: Task 1's columns and `release_held_send`.
- Produces (`morning-store.ts`: the Supabase version on the admin client, thin like `notify/store.ts`; every write is one statement on `round_sends`):
  ```ts
  export type HeldSend = { roundId: string; userId: string; step: StepKey; heldAt: string };
  export interface MorningStore {
    /** set held_at = now() where round_id, step, held_at is null, held_batch is null; returns held_at, or null if the row is gone. */
    hold(roundId: string, step: HeldStep): Promise<string | null>;
    /** set held_at = null where round_id, step, held_at = heldAt, held_batch is null; false when a job already claimed it. */
    unhold(roundId: string, step: HeldStep, heldAt: string): Promise<boolean>;
    /** set held_batch, claimed_at = now() where user_id and held_at is not null and held_batch is null, returning the rows, oldest held first. */
    claim(userId: string, batchId: string): Promise<HeldSend[]>;
    /** set held_batch = null, claimed_at = null where held_batch = batchId and held_at is not null. */
    unclaim(batchId: string): Promise<void>;
    /** set held_at = null for these rows of the batch: sent, or dropped with the key kept. */
    finish(batchId: string, keys: { roundId: string; step: StepKey }[]): Promise<void>;
    /** release_held_send: forget the key and make the round due now. */
    release(roundId: string, step: StepKey, batchId: string): Promise<boolean>;
    /** Rows held longer than `minutes`, for the tick's alert. */
    heldLongerThan(minutes: number): Promise<number>;
  }
  export function createSupabaseMorningStore(db?: SupabaseClient<Database>): MorningStore;
  ```
- Produces (`morning.ts`):
  ```ts
  export type HeldStep = "heads_up" | "reminder_1" | "reminder_2" | "final_notice" | "no_ideas" | "no_ideas_again" | "skipped";
  export function heldStep(step: StepKey, round: Pick<ClaimedRound, "status">, extra: Extra): step is HeldStep;
  export type HoldEmail = (item: { userId: string; roundId: string; step: HeldStep }) => Promise<boolean>;
  export type HoldDeps = { morning: MorningStore; setting: (key: string) => Promise<number>; sendJobs: SendJobs; now: Date; testClock: boolean };
  /** True when the email is held for the morning job; false means send it now, as today. Never throws. */
  export async function holdItem(item: Parameters<HoldEmail>[0], deps: HoldDeps): Promise<boolean>;
  ```
  `holdItem` reads `morning_email_enabled` (not 1, or unreadable → false) and `morning_email_wait_minutes`, then calls `hold()` (null → false). It queues `morningJob(userId, roundId, step, heldAt, wait * 60)`. If the queue refuses or throws, it calls `unhold()`: true → log `morning.queue_failed` and return false (send now); false → return true (a job already has it). If `hold()` throws: log `morning.hold_failed` and return false. Logs `morning.held` (`round_id`, `user_id`, `step`).
- Produces (`fanout.ts`): `JobMessage` gains `| { kind: "morning"; userId: string; now?: string }` and `MorningMessage`; `export function morningJob(userId: string, roundId: string, step: StepKey, heldAt: string, delaySeconds: number, now?: string): QueuedJob` with key `morning:${userId}:${roundId}:${step}:${Date.parse(heldAt)}`. Each held row has its own key, so a re-held step is never deduped away.
- Produces: `StepDeps.hold?: HoldEmail`. In `trySend`, after a fresh `recordSend`: `if (deps.hold && heldStep(step, round, extra) && (await deps.hold({ userId: round.userId, roundId: round.id, step }))) return true;`, then today's send. The key stays recorded (AC-5).

- [ ] **Step 1: Failing tests** (`morning-hold.test.ts`, fake store plus `harness()` from `round-engine-fakes.ts`):
  - `heldStep` is true for the six step keys and a plain `skipped`. It's false for `skipped` with `extra.partial`, for `skipped` on a `needs_attention` round, and for `no_ideas_late`, `held_cancelled`, `hold:*` and `ordered:*`.
  - `"a round job's reminder is held: no email, key kept, one morning job keyed by its row (AC-5)"`: `sendJobs` is called with `{ message: { kind: "morning", userId }, idempotencyKey: "morning:user-1:<round>:reminder_1:<ms>", delaySeconds: 900 }`.
  - `"two rounds' items for one buyer queue two jobs"`.
  - `"queue refused: unheld, and the email goes now (AC-7)"`.
  - `"queue refused after a job claimed it: held, no second email"`.
  - `"morning_email_enabled = 0 sends now (AC-11)"` and `"an unreadable setting sends now"`.
  - `"without hold (inline tick, advanceRound) every email goes now (AC-11)"`.
  - `"no_ideas_late and the deadline close's emails are never held (AC-10)"`.
  - `fanout.test.ts`: `"morningJob key and delay"`.
- [ ] **Step 2:** Run: fails.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Passes, and the existing round-engine suites pass.
- [ ] **Step 5:** Commit.

### Task 7: The morning job (AC-1 to AC-4, AC-6 to AC-8)

**Files:**
- Modify: `apps/web/modules/concierge/rounds/morning.ts`, `apps/web/modules/concierge/index.ts`
- Test: `apps/web/modules/concierge/__tests__/morning-send.test.ts`

**Interfaces:**
- Consumes: Task 3 `renderMorning`; Task 4 `buildEmail`, `sendEmail`, `emailRound`; Task 5 `notifyCombined`; Task 6 `MorningStore`.
- Produces:
  ```ts
  export type MorningJobDeps = { store: RoundStore; morning: MorningStore; notify: NotifyDeps; now: Date; newId?: () => string };
  export async function runMorningMessage(message: MorningMessage, deps: MorningJobDeps): Promise<JobResult>;
  ```
  Order of work:
  1. `batchId = (deps.newId ?? randomUUID)()`; `claim(userId, batchId)`. Nothing claimed → `"busy"` (a later job, or a second delivery).
  2. **Each item in its own try:** read `emailRound`, `roundContext` and `sentSteps`, decide whether to send, and `buildEmail`.
     - **Drop**, with the key kept and the hold cleared (`finish`), when: the round is gone; the step isn't a `HeldStep` (renamed); a pick step's round isn't `awaiting_approval` or doesn't have that exact key in `sentSteps`; or a `no_ideas*` round isn't `generating` or has `no_ideas_late`. Log `morning.item_dropped` with `reason`.
     - A throw → `release(roundId, step, batchId)`, so the next tick sends it through today's path. Log `morning.item_failed`.
  3. Order the rest: `final_notice`, `reminder_2`, `reminder_1`, `heads_up`, then `no_ideas*`, then `skipped`; ties by `heldAt`.
  4. Send. One item: `sendEmail` (today's standalone email, AC-2), with the same outcome rules as the fallback below. Two or more: `notifyCombined` with `render: renderMorning` and key `batchId`.
     - `ok` → `finish(batchId, items)`; log `morning.sent` (`user_id`, `batch_id`, `items`, `steps`); `"advanced"`.
     - `refused` → **fallback:** each item through `sendEmail`. Sent → `finish`. Refused → `release` (key forgotten, round due now, AC-7). `maybeSent` → keep the key (`finish`) and log `morning.send_uncertain`. Log `morning.fallback`; `"advanced"`, or `"failed"` if any item was refused.
     - `maybe_sent` → the items stay claimed; log `morning.send_uncertain` with `alert: true`; `"failed"`.
     - `not_sent` → `unclaim(batchId)` and throw, so the queue redelivers the message.
  The job ignores `round_fanout_enabled` and `morning_email_enabled`: emails already held always go.
- Export `runMorningMessage` and `MorningMessage` from `modules/concierge/index.ts`.

- [ ] **Step 1: Failing tests** (fake stores, fake channel):
  - `"two held items make one layout-A email and two rows with the same provider id (AC-1, AC-6)"`.
  - `"one held item sends exactly today's standalone email (AC-2)"`: subject and html equal `sendEmail`'s for the same round.
  - `"four plain skips and a reminder: reminder first, one skipped section (AC-3, AC-4)"`.
  - `"refused combined send falls back to one email per item; a refused fallback releases its key (AC-7)"`.
  - `"a fallback send that may have gone keeps its key"`.
  - `"maybe_sent keeps the items claimed, sends nothing else and alerts (AC-8)"`.
  - `"the combined send uses the batch id as the idempotency key"`.
  - `"not_sent unclaims the batch and throws"`.
  - `"one item that fails to build is released; the others still go"`.
  - `"a deleted round's item is dropped and the rest still go"`.
  - `"a no_ideas item is dropped once no_ideas_late is recorded"`.
  - `"a second delivery finds nothing to claim and sends nothing"`.
- [ ] **Step 2:** Run: fails.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Passes.
- [ ] **Step 5:** Commit.

### Task 8: Wiring: job route, message schema, stuck alert (AC-9, AC-11)

**Files:**
- Modify: `apps/web/app/api/rounds/job/job.ts`, `apps/web/app/api/rounds/job/route.ts`, `apps/web/lib/wiring.ts`, `apps/web/modules/concierge/rounds/engine.ts` (`EngineDeps.morningStuck`, housekeeping)
- Test: `apps/web/app/api/rounds/job/__tests__/job.test.ts`, `apps/web/lib/__tests__/wiring.test.ts`, `round-engine-tick.test.ts`

**Interfaces:**
- Consumes: Task 6 `holdItem` and `createSupabaseMorningStore`; Task 7 `runMorningMessage`.
- Produces: `messageSchema` gains `z.object({ kind: z.literal("morning"), userId: id, now: now.optional(), sig })`; `handleJob` logs `user_id` for `buyer` and `morning` messages.
- Produces, in `route.ts`:
  - A `morning` message runs `runMorningMessage(m, { ...(await roundWiring(now, process.env, zincShare)), morning })`.
  - A `round` message's deps add `hold: (item) => holdItem(item, { morning, setting: (key) => base.store.setting(key), sendJobs, now, testClock: isTestClock(process.env.VERCEL_ENV) })`, where `morning = createSupabaseMorningStore()`.
  - With a test clock, `morningJob`'s `now` is `now + wait`, as `queueOrdered` stamps it.
- Produces: `EngineDeps.morningStuck?: () => Promise<number>`, wired in `buyingWiring`: it reads `morning_email_stuck_minutes` (0 → 0) and calls `heldLongerThan`. `runTick`'s housekeeping calls it in its own try and logs `morning.stuck` with `count` and `alert: true` when it's above 0, or `…_check_failed` if it throws.

- [ ] **Step 1: Failing tests:**
  - `job.test.ts`: `"a signed morning message runs"`, `"a morning message without userId is invalid"`, `"logs user_id for a morning message"`.
  - `round-engine-tick.test.ts`: `"alerts on held emails older than morning_email_stuck_minutes"`, and `"a failed stuck check doesn't stop the tick"`.
- [ ] **Step 2:** Run: fails.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Passes; `pnpm typecheck`.
- [ ] **Step 5:** Commit.

### Task 9: Real-database tests (E5)

**Files:**
- Create: `apps/web/modules/concierge/__tests__/morning-db.test.ts`, in the style of `fanout-db.test.ts`: `localStack`, settings saved and put back, separate clients per job, a fake email channel, and a fake `sendJobs` that records jobs and can run them.

- [ ] **Step 1: Tests.** They exercise Tasks 1 and 6 to 8 together. Run them first against a stubbed `claim` and see one fail.
  - `"two morning jobs for one buyer at once: one email, every row claimed once"`: `Promise.all` of two `runMorningMessage` calls with separate clients; exactly one channel send; every row carries the same `held_batch`.
  - `"three round jobs for one buyer hold three rows; the first job sends all three, the others find nothing; the round_sends keys stay (AC-5)"`.
  - `"a step held while a job is claiming lands in that batch or stays held for its own job, never neither (AC-9)"`: interleave `hold` and `claim` 20 times. Every row ends sent by a batch, or held with a recorded job naming it.
  - `"the buyer rejects the ideas during the wait: the renamed heads_up@1 row is dropped, its hold cleared, nothing sent"` (Review focus 1).
  - `"the buyer approves during the wait: the reminder is dropped"`.
  - `"a step forgotten and recorded again holds again with a new key and is sent once"` (Review focus 2).
  - `"a refused fallback forgets the key and the next tick sends it"`: after the release, run `runTick` with fan-out off and see the reminder sent through today's path (Review focus 5).
  - `"after a combined send, lateEmailSent, readWaiting and the Gifts in progress reader see each round's row (AC-6)"`: call the real store's `lateEmailSent`, and query `notifications` the way `approval.ts readWaiting` and `rounds/in-progress.ts` do (`kind = 'no_ideas'`, `channel = 'email'`, `sent_at` set, `error` null).
  - `"heldLongerThan counts rows held past the threshold only"`.
- [ ] **Step 2:** `pnpm test:db`: passes.
- [ ] **Step 3:** Commit.

### Task 10: Docs and the round engine page

**Files:**
- Modify: `design/technical-design.md` §6.4 (and §5.1 where round steps send emails), `design/round-engine.html`, `design/operations.md`

- [ ] **Step 1:** `technical-design.md` §6.4: a "One email a morning (T129)" bullet covering the held steps, the `round_sends` hold columns, the delayed job and its key, one row per item, the fallback and release, `maybeSent` and the retry, the drop rule, the stuck alert, and the settings.
- [ ] **Step 2:** `round-engine.html`, in "What runs every morning":
  - Step 3's branches say reminders and plain skips are held.
  - A new box after step 4, "5 Morning email (15 min later)": the claim, one email per buyer, the fallback.
  - The side "Off switch" box adds `morning_email_enabled` = 0.
  - A rule box "One email a morning" next to "Recorded before sent".
  - `pnpm round-page:check` passes.
- [ ] **Step 3:** `operations.md`, rows in the Alerts table:
  - `morning.send_uncertain`: the combined email may or may not have gone, and its rows stay held. What to do: look the batch's `provider_message_id` up in Resend. If it didn't go, run `select concierge.release_held_send(round_id, step, held_batch) from concierge.round_sends where held_batch = '<batch_id>';` and the next tick sends each one separately. If it went, clear `held_at` for that batch.
  - `morning.stuck`: rows held longer than `morning_email_stuck_minutes`. What to do: check the round-jobs queue and the job's logs for that `user_id`, then release the rows the same way.
  - Add an off-switch line for `morning_email_enabled` = 0 (1), and list the settings where the round settings are.
- [ ] **Step 4:** Commit with the PR. It says `Closes ALL-228` only if the live check (below) can be done right after the deploy.

## Before coding: consistency check

- [x] Every acceptance criterion maps to a task and a test: AC-1 T3/T7; AC-2 T4/T7; AC-3 T3/T7; AC-4 T3/T7; AC-5 T6/T9; AC-6 T5/T7/T9; AC-7 T6/T7/T9; AC-8 T2/T5/T7; AC-9 T6/T9; AC-10 T6; AC-11 T6/T8.
- [x] Every task traces back to a story or criterion.
- [x] No open questions left. The adversarial review of the first plan is applied: hold state on `round_sends` instead of a table, per-row job keys, the stricter drop rule, release with `next_action_at = now()`, per-item build tries, the stuck alert, the `maybeSent` retry, and no `personId` on combined rows.
- [ ] Adversarial review of the revised plan, if the coordinator asks for another pass.

## Done: evidence on the ticket (T44)

- [ ] Tests added (and that they failed first), plus the suite, `test:db`, `db:test` and CI results, on ALL-228.
- [ ] The `morning` sample rendered (phone and desktop, light and dark) next to the mock-up.
- [ ] Live check: on production, with `vercel crons run` for the tick, the QA account's rounds due the same morning arrive as one email, and each round page shows its own notification; `morning.sent` appears in the logs.
- [ ] Every acceptance box ticked, with a pointer to its evidence.

**How we see it working:** the `morning.held` and `morning.sent` events (items per batch). **How we turn it off:** `morning_email_enabled` = 0; emails already held still go.
