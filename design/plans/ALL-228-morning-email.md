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
- Shipped, tracking news, delivered and reaction emails (owner, 2026-12-09: separate for v1; they already combine per round or per buyer, T91, T122).

### Open questions

None open.

## What was decided, and why

| Question | Answer | Why |
|---|---|---|
| How to combine | Hold round emails, send one per buyer after a wait (option 1) | Owner, 2026-12-09. One job per buyer would run idea searches in series and break the 300 s limit (T76) |
| v1 scope | Round reminders and plain skips only; shipped, tracking, delivered and reactions stay separate | Owner, 2026-12-09 |
| Layout | A: compact, picks first, plain skips grouped, one main button | Owner, 2026-12-09, from the mock-up |
| What a held item stores | Round id, step key, kind and link specs; **no names, titles or prices** | **[Claude's call]** The email is rendered at send time from the round's current data (T42, principle 10), which is also fresher |
| Wait | `morning_email_wait_minutes` = 15, from the first held item | **[Claude's call]** Most round jobs finish within minutes; later ones get their own send (AC-9) |
| If the combined send fails | Fall back to separate emails now, then today's retry | **[Claude's call]** Never leaves a final notice unsent (review blocker 2) |
| Send job key | `morning:<user>:<oldest unclaimed item id>`; the claim is one `UPDATE … WHERE claimed_at IS NULL RETURNING` | **[Claude's call]** A straggler gets a new key, so it's never deduped away |
| Held rows kept | Deleted 7 days after sent | **[Claude's call]** Long enough to debug a send |

## Principles check

- **Simplest version?** Cut: purchase, hold and closing emails; tracking, shipped, delivered and reactions; combining across days.
- **Hard-coded values?** New settings rows: `morning_email_enabled` (1), `morning_email_wait_minutes` (15).
- **New infrastructure (E1)?** None: a new job kind on the existing `round-jobs` topic, like T122's delayed `ordered` job. One new table, `concierge.morning_items`.
- **Product boundaries?** Concierge only.
- **New personal data?** None: ids and link specs only.
- **Explicit dependencies (E3)?** `trySend` gets a `hold` dependency from the job route; `notify()` itself is unchanged.
- **Docs and decisions:** new T129 (narrows T122's "one email per round" to the morning); round engine page (`round-page` check); `pnpm db:map` for the new table; `technical-design.md` notifications section.

## Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development (chosen). Steps use checkbox (`- [ ]`) syntax. Every task is test-first: write the test, see it fail for the stated reason, make it pass, commit. Tasks marked **[P]** can run alongside the others in the same wave.

**Goal:** a buyer's round reminders and plain skips from one morning arrive as one email (layout A), with every round still reading its own `notifications` row as today.

**Architecture:** `concierge.morning_items` is an outbox of ids only (user, round, step key). In a round job, `trySend` records the step key as today, then calls an explicit `hold` dependency, which inserts the item and queues a delayed `{ kind: "morning", userId }` job on `round-jobs` keyed `morning:<user>:<oldest unclaimed item id>`. The morning job claims the buyer's unclaimed items in one `UPDATE … RETURNING`, re-reads each round, rebuilds each item's email with the same code as today (`buildEmail`, split out of `sendEmail`), and sends one email: the standalone one for one item, the new layout A for more. `notifyCombined` writes one `notifications` row per item with the shared provider message id. A refused combined send falls back to today's per-item sends.

**Tech stack:** one Supabase migration; `lib/resend.ts`, `lib/email-layout.ts`; `notify/notify.ts`, `notify/channels.ts`, `notify/templates.ts`, `notify/samples.ts`; `rounds/emails.ts`, `rounds/steps.ts`, `rounds/engine.ts`, `rounds/fanout.ts`, `rounds/store.ts`, new `rounds/morning.ts` and `rounds/morning-store.ts`; `app/api/rounds/job/{job.ts,route.ts}`; `lib/wiring.ts`; docs.

**Spec:** this file's Spec and "What was decided" sections above; T129 in `design/decisions.md` summarizes them.

### Global constraints

- Settings, inserted with `on conflict (key) do nothing` like `20261212100000_ordered_email_wait.sql`: `morning_email_enabled` = `1`, `morning_email_wait_minutes` = `15`, `morning_items_keep_days` = `7` (T23: the spec's "deleted 7 days after sent" is a timing, so it's a setting too).
- Held steps only: `heads_up`, `reminder_1`, `reminder_2`, `final_notice`, `no_ideas`, `no_ideas_again`, and `skipped` when `extra.partial` is unset and the round isn't `needs_attention`. Never `no_ideas_late`, never anything from `closeAtDeadline`, `runHeld`, `tellOrdered`, tracking, reactions, replies or tests.
- Only a round job holds: `hold` is passed only by the job route for `kind: "round"` messages. The inline tick (fan-out off), `advanceRound` and buyer jobs never get it (AC-11).
- `morning_items` stores ids and the step key only: no names, titles, prices, tokens or link URLs (T42). Links are minted at send time.
- Events: ids only (E6). Comments without ticket ids (T86). No silent default for a missing setting: unreadable means "don't hold" (send now, as today).
- New table: RLS on, `revoke all … from public, anon, authenticated; grant all … to service_role` like `round_sends`; then `pnpm db:types`, `pnpm db:map`, and a lane plus one-line note in `apps/web/scripts/db-map/layout.json` next to `concierge.round_sends`.
- Before the PR: `pnpm lint && pnpm typecheck && pnpm test && pnpm build`, plus `pnpm test:db`, `pnpm db:test`, `pnpm db:map:check`, `pnpm round-page:check`.

### Review focus

The inputs the spec implies but no acceptance criterion names, each pinned by a test in the task that owns it:

1. **The buyer acts during the 15-minute wait** (approves, or ideas arrive for a `no_ideas` round): a reminder saying "you haven't chosen" must not go after they chose. The job drops a pick item whose round is no longer `generating` or `awaiting_approval`, and a `no_ideas` item whose round left `generating` or now has `no_ideas_late`; the step key stays (nothing more to say). Task 7.
2. **A held `no_ideas` sent after a later `no_ideas_late` key** would make `lateEmailSent` (notification `created_at` ≥ key `created_at`) wrongly true and silence the close's email. Covered by the same drop rule. Task 7.
3. **A network error from Resend is ambiguous**, but `lib/resend.ts` returns it as `ok: false` today, which the fallback would treat as a refusal and send duplicates. `SendResult` gains `maybeSent: true` for a thrown fetch, and the job keeps those items claimed (AC-8). Task 2, Task 7.
4. **A failure before the combined email is handed to Resend** (saving links or rows throws) must not lose a final notice: `notifyCombined` reports any pre-send failure as a plain refusal, so the fallback runs; only failures after the send keep the items claimed. Task 5.
5. **The round was deleted (person removed) before the job runs**: `emailRound` returns null and the item is dropped, never a throw that strands the batch. Task 7.

---

### Task 1: The `morning_items` table, settings and prune (AC-5, AC-9, AC-11)

**Files:**
- Create: `supabase/migrations/20261220100000_morning_email.sql`
- Create: `supabase/tests/morning_items.test.sql`
- Modify: `packages/core/src/database.types.ts` (generated), `design/database-map.html` (generated), `apps/web/scripts/db-map/layout.json`

**Interfaces:**
- Produces: table `concierge.morning_items(id uuid pk default gen_random_uuid(), user_id uuid not null, round_id uuid not null, step text not null, created_at timestamptz not null default now(), claimed_at timestamptz, batch_id uuid, sent_at timestamptz)`; `foreign key (round_id, user_id) references concierge.gift_rounds (id, user_id) on delete cascade`; `unique (round_id, step)`; `check (step in ('heads_up','reminder_1','reminder_2','final_notice','no_ideas','no_ideas_again','skipped'))`; partial index on `(user_id, created_at) where claimed_at is null`.
- Produces: `concierge.prune_morning_items() returns integer`: deletes rows with `claimed_at < now() - make_interval(days => setting_int('morning_items_keep_days'))`; returns 0 when the setting is null or ≤ 0 (copy `prune_expired_action_links`). Revoked from public, anon, authenticated; execute to service_role.
- Produces: the three settings rows above, each with a description that says what 0 does.

- [ ] **Step 1: Write the failing pgTAP test** `supabase/tests/morning_items.test.sql` (style of the existing `*.test.sql`, `_helpers.psql`):
  - `authenticated` can't select, insert or update `morning_items` (RLS, `throws_ok` / zero rows).
  - inserting the same `(round_id, step)` twice raises a unique violation; `step = 'no_ideas_late'` raises the check.
  - `prune_morning_items()` deletes a row claimed 8 days ago, keeps one claimed 6 days ago and an unclaimed one, returns 1; with `morning_items_keep_days` = 0 returns 0.
  - `setting_int('morning_email_enabled') = 1`, `setting_int('morning_email_wait_minutes') = 15`, `setting_int('morning_items_keep_days') = 7`.
- [ ] **Step 2:** `pnpm db:test`: fails (no table).
- [ ] **Step 3:** Write the migration (header comment says why: T129, ids only, service role only).
- [ ] **Step 4:** `supabase db reset` (local), `pnpm db:test` passes; `pnpm db:types`; `pnpm db:map`, add `concierge.morning_items` to the lane holding `concierge.round_sends` with a one-line note, plus a `side` edge to `concierge.gift_rounds`; `pnpm db:map:check` passes.
- [ ] **Step 5:** Commit `feat: morning_items outbox and settings (ALL-228)`.

### Task 2: Resend idempotency key and "maybe sent" **[P]** (AC-8)

**Files:**
- Modify: `apps/web/lib/resend.ts`, `apps/web/modules/concierge/notify/channels.ts`
- Test: `apps/web/lib/__tests__/resend.test.ts` (new), `apps/web/modules/concierge/__tests__/channels.test.ts`

**Interfaces:**
- Produces: `OutgoingEmail.idempotencyKey?: string`, sent as the `Idempotency-Key` header only when set.
- Produces: `SendResult = { ok: true; id: string } | { ok: false; error: string; maybeSent?: true }`; `maybeSent: true` only when `fetch` threw (no response). A non-2xx response stays a plain refusal.
- Produces: `ChannelResult` gains the same `maybeSent?: true`; `Channel.send(email: RenderedEmail & { to: string; replyTo?: string; idempotencyKey?: string })`. The outbox channel ignores the key.

- [ ] **Step 1: Failing tests:** `"sends Idempotency-Key when given, and no such header otherwise"` (assert on the fake fetch's `init.headers`); `"a thrown fetch is a failure that may have been sent"` → `{ ok: false, maybeSent: true }`; `"a 500 is a plain refusal"` → no `maybeSent`; in `channels.test.ts`, `"emailChannel passes the idempotency key through"`.
- [ ] **Step 2:** Run `pnpm --filter @gifts-af/web test resend channels`: fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Tests pass; `notify.test.ts` still passes unchanged.
- [ ] **Step 5:** Commit.

### Task 3: Email shell sections and the `morning` template **[P]** (AC-1, AC-3, AC-4)

**Files:**
- Modify: `apps/web/lib/email-layout.ts`, `apps/web/modules/concierge/notify/templates.ts`, `apps/web/modules/concierge/notify/samples.ts`
- Test: `apps/web/modules/concierge/__tests__/templates.test.ts`, `samples.test.ts` (snapshot)

**Interfaces:**
- Produces: `EmailParts.sections?: { title: string; parts: Omit<EmailParts, "heading" | "sections" | "internal"> }[]`, rendered after `paragraphs` and before the main `footer`: each an `h2` with the mock-up's top rule (none on the first), then its rows, link(s), button and footer through the shell's existing code; the text version gets the title as its own line. At most one `button` in the whole email (throw if a section and the top level both set one: the shell's one-button rule).
- Produces, in `templates.ts` (not in `TEMPLATES`: no row is ever stored with this kind, so `notifications_kind_check` and `code-columns-db.test.ts` stay unchanged):
  ```ts
  export type MorningKind = "heads_up" | "reminder" | "final_notice" | "no_ideas" | "skipped";
  export type MorningPart = { [K in MorningKind]: { kind: K; data: TemplateData[K]; links: TemplateLinks[K] } }[MorningKind];
  export function renderMorning(parts: MorningPart[]): RenderedEmail; // parts already in order: picks, no-ideas, skips
  ```
- Copy, from layout A (`design/mockups/morning-email.html`):
  - Intro paragraph: `Here's everything for today in one email.`
  - Heading: counts joined with commas: `1 gift to pick` / `2 gifts to pick`, `1 with no ideas yet` / `n with no ideas yet`, `1 with no gift` / `4 with no gift`. Mock-up example: `1 gift to pick, 4 with no gift`.
  - Subject: first pick's person leads. One pick: `Pick Jimmy's Christmas gift`; several: `Pick gifts for Jimmy and 1 other` / `and 2 others`; then `, and no gift for 4 others` (or `for Katie` when one) and/or `, and no ideas yet for …` likewise. No picks: `No gift this time for Katie, Callie and 2 others`-style, using the same name list helper. Mock-up example: `Pick Jimmy's Christmas gift, and no gift for 4 others`.
  - Pick section title: `${possessive(name)} ${occasion}, ${dateText}: pick a gift` (final notice: `…: last chance to pick`). Body: that kind's standalone paragraphs, idea rows with "Buy this ›" links, and footer. The **first** pick keeps its `PICK_BUTTON` button; later picks get an inline link `Pick a gift for ${name} ›` to their `choose` URL instead (AC-4).
  - No-ideas section: title `No gift ideas yet: ${names}`; paragraph `We're sorry. We don't have gift ideas for these people yet. You haven't been charged.`; one row per person with link `Tell us more about ${name} ›` (its `questions` URL).
  - Skipped section: title `No gift this time: ${names}`; paragraph `No gift was chosen for these people's ${occasion} on ${dateText}, so we didn't buy anything and you haven't been charged.` when every skip shares occasion and date, else `No gift was chosen for these occasions, so we didn't buy anything and you haven't been charged.` with each row's detail `${occasion}, ${dateText}`; one row per person with link `Open ${possessive(name)} page ›`; footer `What happens next: you can still pick something up yourself. We'll be in touch before each person's next occasion.`
- `samples.ts`: add `morning` (Jimmy reminder + Katie, Callie, Mom, Eric skipped, the mock-up's data) and `morning-two-picks` so `pnpm gallery` and the phone checks show it.

- [ ] **Step 1: Failing tests** in `templates.test.ts`, `describe("renderMorning")`:
  - `"layout A: one reminder and four skips (AC-1, AC-3)"`: subject `Pick Jimmy's Christmas gift, and no gift for 4 others`; heading text `1 gift to pick, 4 with no gift`; html contains each skipped name's `Open …'s page ›` link and the "haven't been charged" sentence exactly once.
  - `"picks first; only the first pick has the button (AC-4)"`: parts [final_notice Ann, reminder Bob, skipped Cy] → one `<a` styled as the button, pointing at Ann's `choose`; Bob's `choose` URL appears as `Pick a gift for Bob ›`; Ann's section precedes Bob's, Bob's precedes Cy's.
  - `"skips on different days list each occasion"`: the generic sentence and per-row details.
  - `"no-ideas items link their questions"`.
  - `"throws when a section and the top level both have a button"` (in the email-layout part).
  - Snapshot of `morning` in `samples.test.ts`.
- [ ] **Step 2:** Run: fails (no `renderMorning`, no `sections`).
- [ ] **Step 3:** Implement; reuse `rowsOf`, `PICK_BUTTON`, `PRICES_NOTE`, `possessive`.
- [ ] **Step 4:** Tests pass; render `morning` with `pnpm gallery` and compare to the mock-up by eye; update the snapshot.
- [ ] **Step 5:** Commit.

### Task 4: Split building a round email from sending it **[P]** (AC-2, AC-7)

**Files:**
- Modify: `apps/web/modules/concierge/rounds/emails.ts`, `apps/web/modules/concierge/rounds/store.ts`, `apps/web/modules/concierge/__tests__/fake-round-store.ts`
- Test: `apps/web/modules/concierge/__tests__/round-emails.test.ts` (new), `supabase-store.test.ts` or the nearest `*-db.test.ts` for `emailRound`

**Interfaces:**
- Produces: `export type EmailRound = Pick<ClaimedRound, "id" | "userId" | "personId" | "status" | "shipByDeadline" | "late" | "attentionReason">;`
- Produces: `export function buildEmail(step: StepKey, round: EmailRound, ctx: RoundContext, extra: Extra): NotifyInput<NotificationKind>` (throws exactly where `sendEmail` throws today); `sendEmail(step, round: EmailRound, ctx, deps: { notify: NotifyDeps }, extra)` becomes `notify(buildEmail(...), deps.notify)` (the hold emails' `sendHold` moves into `buildEmail` unchanged).
- Produces: `RoundStore.emailRound(roundId: string): Promise<EmailRound | null>`: the round's row without a lease; null when gone.

- [ ] **Step 1: Failing tests:** `"buildEmail(reminder_1) is the reminder with the round's ideas and buy links"` (kind `reminder`, `links.choose.path === "/rounds/<id>"`, `buy0`); `"buildEmail(skipped) for a plain skip has no held flag and an open_person link"`; `"buildEmail(no_ideas_again) sets again"`; `"emailRound reads a round without claiming it, and null for a missing id"` (real local DB).
- [ ] **Step 2:** Run: fails.
- [ ] **Step 3:** Implement. Pure refactor otherwise: every existing round-engine test passes untouched.
- [ ] **Step 4:** `pnpm --filter @gifts-af/web test round-engine round-emails` passes.
- [ ] **Step 5:** Commit `refactor: build a round email apart from sending it (ALL-228)`.

### Task 5: `notifyCombined` (AC-6, AC-7, AC-8)

**Files:**
- Modify: `apps/web/modules/concierge/notify/notify.ts`
- Test: `apps/web/modules/concierge/__tests__/notify.test.ts`

**Interfaces:**
- Consumes: Task 2's `idempotencyKey` and `maybeSent`.
- Produces: `NotifyResult = { ok: true } | { ok: false; error: string; maybeSent?: true }` (single `notify()` behaves as today, passing `maybeSent` through).
- Produces:
  ```ts
  export async function notifyCombined(
    input: {
      userId: string;
      items: NotifyInput<NotificationKind>[];
      render: (parts: { kind: NotificationKind; data: unknown; links: Record<string, string> }[]) => RenderedEmail;
      idempotencyKey: string;
    },
    deps: NotifyDeps,
  ): Promise<NotifyResult>;
  ```
  Mints each item's links as `notify()` does; inserts one `notifications` row per item (`kind`, `roundId`, `personId`, channel `email`) and attaches that item's link hashes to its row; renders once; sends once through `deps.channels[0]` with the key; finishes every row with the same `sentAt` and `providerMessageId`, or every row with the error. Everything before `channel.send` sits in one try that returns `{ ok: false, error }` (nothing went out); a throw after the send propagates.

- [ ] **Step 1: Failing tests** (in-memory store, fake channel, as the file does):
  - `"one email, one row per item with its own kind, round and person, all with the provider id (AC-6)"`.
  - `"each item's action links attach to that item's row"`.
  - `"passes the idempotency key to the channel"`.
  - `"a refusal marks every row with the error and is not maybeSent"`.
  - `"a thrown send is maybeSent (AC-8)"`.
  - `"a failure saving links before the send is a plain refusal"` (store `insertLinks` throws → `{ ok: false }`, no `maybeSent`, channel not called).
  - `"no email address: NO_EMAIL, nothing written"`.
- [ ] **Step 2:** Run: fails.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Pass.
- [ ] **Step 5:** Commit.

### Task 6: Holding a round step's email (AC-5, AC-9, AC-10, AC-11)

**Files:**
- Create: `apps/web/modules/concierge/rounds/morning-store.ts`, `apps/web/modules/concierge/rounds/morning.ts`, `apps/web/modules/concierge/__tests__/fake-morning-store.ts`
- Modify: `apps/web/modules/concierge/rounds/steps.ts` (`trySend`), `rounds/engine.ts` (`StepDeps.hold`), `rounds/fanout.ts`
- Test: `apps/web/modules/concierge/__tests__/morning-hold.test.ts`, `fanout.test.ts`

**Interfaces:**
- Consumes: Task 1's table.
- Produces (`morning-store.ts`, Supabase version on the admin client, thin like `notify/store.ts`):
  ```ts
  export type MorningItem = { id: string; userId: string; roundId: string; step: HeldStep; createdAt: string };
  export interface MorningStore {
    /** Inserts (on conflict (round_id, step) returns the existing row) and returns it with the buyer's oldest unclaimed id, read after the insert. */
    hold(userId: string, roundId: string, step: HeldStep): Promise<{ id: string; oldestId: string }>;
    /** Deletes the item if still unclaimed; false when a job already claimed it. */
    unhold(id: string): Promise<boolean>;
    /** One UPDATE … SET claimed_at = now(), batch_id WHERE user_id AND claimed_at IS NULL RETURNING, oldest first. */
    claim(userId: string, batchId: string): Promise<MorningItem[]>;
    markSent(batchId: string, ids: string[]): Promise<void>;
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
  `holdItem`: reads `morning_email_enabled` (not 1, or unreadable → false) and `morning_email_wait_minutes`; `hold()`; queues `morningJob(...)`; on a queue failure or throw, `unhold(id)`: deleted → log `morning.queue_failed` and return false; already claimed → true (it's in that email). `hold()` throwing → log `morning.hold_failed`, false. Logs `morning.held` (`round_id`, `user_id`, `step`, `item_id`).
- Produces (`fanout.ts`): `JobMessage` gains `| { kind: "morning"; userId: string; now?: string }`, `MorningMessage`; `export function morningJob(userId: string, oldestId: string, delaySeconds: number, now?: string): QueuedJob` with key `morning:${userId}:${oldestId}`.
- Produces: `StepDeps.hold?: HoldEmail`. In `trySend`, after a fresh `recordSend`: `if (deps.hold && heldStep(step, round, extra) && (await deps.hold({ userId: round.userId, roundId: round.id, step }))) return true;` then today's send. The key stays recorded (AC-5).

- [ ] **Step 1: Failing tests** (`morning-hold.test.ts`, fake store + `harness()` from `round-engine-fakes.ts`):
  - `heldStep`: true for the six step keys and a plain `skipped`; false for `skipped` with `extra.partial`, for `skipped` on a `needs_attention` round, for `no_ideas_late`, `held_cancelled`, `hold:*`, `ordered:*`.
  - `"a round job's reminder is held: no email, key kept, one item, one morning job keyed by the oldest item (AC-5)"`: `sendJobs` called with `{ message: { kind: "morning", userId }, idempotencyKey: "morning:user-1:<id>", delaySeconds: 900 }`.
  - `"a second round's item for the same buyer queues the same key (one job)"`.
  - `"an item held after the claim gets a new key (AC-9)"`.
  - `"queue refused: the item is removed and the email goes now (AC-7)"`.
  - `"queue refused after a job claimed it: held, no second email"`.
  - `"morning_email_enabled = 0 sends now (AC-11)"`; `"unreadable setting sends now"`.
  - `"without hold (inline tick, advanceRound) every email goes now (AC-11)"`.
  - `"no_ideas_late and the deadline close's emails are never held (AC-10)"`.
  - `fanout.test.ts`: `"morningJob key and delay"`.
- [ ] **Step 2:** Run: fails.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Pass, and the existing round-engine suites pass.
- [ ] **Step 5:** Commit.

### Task 7: The morning job (AC-1 to AC-4, AC-6 to AC-8)

**Files:**
- Modify: `apps/web/modules/concierge/rounds/morning.ts`, `apps/web/modules/concierge/index.ts`
- Test: `apps/web/modules/concierge/__tests__/morning-send.test.ts`

**Interfaces:**
- Consumes: Task 3 `renderMorning`, Task 4 `buildEmail` / `sendEmail` / `emailRound`, Task 5 `notifyCombined`, Task 6 `MorningStore`.
- Produces:
  ```ts
  export type MorningJobDeps = { store: RoundStore; morning: MorningStore; notify: NotifyDeps; now: Date; newId?: () => string };
  export async function runMorningMessage(message: MorningMessage, deps: MorningJobDeps): Promise<JobResult>;
  ```
  Order of work: `batchId = (deps.newId ?? randomUUID)()`; `claim(userId, batchId)` (none → `"busy"`); per item read `emailRound`, `roundContext`, `sentSteps`; **drop** (log `morning.item_dropped` with `reason`) when the round is gone, a pick step's round isn't `generating` or `awaiting_approval`, or a `no_ideas*` round isn't `generating` or has `no_ideas_late`; keys of dropped items stay. Order the rest: `final_notice`, `reminder_2`, `reminder_1`, `heads_up`, then `no_ideas*`, then `skipped`, ties by `createdAt`. One left: `sendEmail` (the unchanged standalone email, AC-2). Two or more: `notifyCombined` with `render: renderMorning`, key `batchId`, `personId` from `EmailRound`. Then:
  - ok → `markSent`; log `morning.sent` (`user_id`, `batch_id`, `items`, `steps`); `"advanced"`.
  - refused, not `maybeSent` → each item through `sendEmail`; a refused one → `store.forgetSend(roundId, step)` (next tick retries, as today); log `morning.fallback`; `"advanced"` (or `"failed"` if any was refused).
  - `maybeSent`, or a throw after the send → items stay claimed; log `morning.send_uncertain` with `alert: true`; `"failed"`.
  The job ignores `round_fanout_enabled` and `morning_email_enabled`: items already held always go.
- Export `runMorningMessage` and `MorningMessage` from `modules/concierge/index.ts`.

- [ ] **Step 1: Failing tests** (fake stores, fake channel):
  - `"two held items make one layout-A email and two rows with the same provider id (AC-1, AC-6)"`.
  - `"one held item sends exactly today's standalone email (AC-2)"`: subject and html equal `sendEmail`'s for the same round.
  - `"four plain skips and a reminder: reminder first, one skipped section (AC-3, AC-4)"`.
  - `"refused combined send falls back to one email per item; a refused fallback forgets its key (AC-7)"`.
  - `"maybeSent keeps the items claimed and sends nothing else (AC-8)"`, asserting the `alert` event.
  - `"the combined send uses the batch id as the idempotency key (AC-8)"`.
  - `"a second delivery of the same message finds nothing to claim and sends nothing"`.
  - Review focus 1, 2, 5: `"a reminder whose round was approved meanwhile is dropped, key kept"`; `"a no_ideas item is dropped once no_ideas_late is recorded"`; `"a deleted round's item is dropped and the rest still go"`.
  - `"lateEmailSent and the round's no-ideas readers see the per-item row"`: after a combined send including `no_ideas`, the fake store's notifications have kind `no_ideas`, the round id and `sent_at`.
- [ ] **Step 2:** Run: fails.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Pass.
- [ ] **Step 5:** Commit.

### Task 8: Wiring: job route, message schema, tick prune (AC-9, AC-11)

**Files:**
- Modify: `apps/web/app/api/rounds/job/job.ts`, `apps/web/app/api/rounds/job/route.ts`, `apps/web/lib/wiring.ts`, `apps/web/modules/concierge/rounds/engine.ts` (`EngineDeps.pruneMorningItems`, housekeeping call)
- Test: `apps/web/app/api/rounds/job/__tests__/job.test.ts`, `apps/web/lib/__tests__/wiring.test.ts`, `round-engine-tick.test.ts`

**Interfaces:**
- Consumes: Task 6 `holdItem`, `createSupabaseMorningStore`; Task 7 `runMorningMessage`.
- Produces: `messageSchema` gains `z.object({ kind: z.literal("morning"), userId: id, now: now.optional(), sig })`; `handleJob`'s log ids use `user_id` for `buyer` and `morning`.
- Produces: in `route.ts`, a `morning` message runs `runMorningMessage(m, { ...(await roundWiring(now, process.env, zincShare)), morning })`; a `round` message's deps add `hold: (item) => holdItem(item, { morning, setting: base.store.setting, sendJobs, now, testClock: isTestClock(process.env.VERCEL_ENV) })`, where `morning = createSupabaseMorningStore()`. With a test clock, `morningJob`'s `now` is `now + wait` (as `queueOrdered` stamps).
- Produces: `EngineDeps.pruneMorningItems?: () => Promise<number>`, wired in `buyingWiring` to `rpc("prune_morning_items")`; called in `runTick`'s housekeeping on its own try, logging `housekeeping.morning_items_pruned` / `…_prune_failed`.

- [ ] **Step 1: Failing tests:** `job.test.ts`: `"a signed morning message runs"`, `"a morning message without userId is invalid"`, `"logs user_id for a morning message"`; `round-engine-tick.test.ts`: `"prunes morning items, and a failed prune doesn't stop the tick"`.
- [ ] **Step 2:** Run: fails.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Pass; `pnpm typecheck`.
- [ ] **Step 5:** Commit.

### Task 9: Real-database test of the claim (E5)

**Files:**
- Create: `apps/web/modules/concierge/__tests__/morning-db.test.ts` (style of `fanout-db.test.ts`: `localStack`, settings saved and restored, separate clients per job, fake email channel and fake `sendJobs` that records jobs)

- [ ] **Step 1: Tests** (they exercise Tasks 1, 6, 7 and 8 together, so they should pass once those are in; run first against a stubbed `claim` to see one fail):
  - `"two morning jobs for one buyer at once: one email, every item claimed once"` (`Promise.all` of two `runMorningMessage` calls with separate clients; exactly one channel send; each item's `batch_id` the same).
  - `"three round jobs for one buyer hold three items under one job key, and the round_sends keys stay (AC-5)"`.
  - `"an item held while a job is claiming lands in that batch or gets its own key, never neither (AC-9)"`: interleave `hold` and `claim` in a loop of 20; every item ends claimed by a batch or has a queued key naming it.
  - `"after a combined send, lateEmailSent, readWaiting and the Gifts in progress reader see each round's row (AC-6)"`: call the real store's `lateEmailSent`, and query `notifications` the way `approval.ts readWaiting` and `rounds/in-progress.ts` do (`kind = 'no_ideas'`, `channel = 'email'`, `sent_at` set, `error` null).
  - `"unhold after a claim returns false and leaves the row"`.
- [ ] **Step 2:** `pnpm test:db`: pass.
- [ ] **Step 3:** Commit.

### Task 10: Docs and the round engine page

**Files:**
- Modify: `design/technical-design.md` §6.4 (and §5.1 where round steps send emails), `design/round-engine.html`, `design/operations.md`, `design/decisions.md` (only if the plan changed something T129 says: the drop rule and `morning_items_keep_days`)

- [ ] **Step 1:** `technical-design.md` §6.4: a "One email a morning (T129)" bullet: what's held, the outbox, the delayed job and its key, one row per item, fallback, `maybeSent`, the drop rule, the settings.
- [ ] **Step 2:** `round-engine.html`: in "What runs every morning", step 3's branches say reminders and plain skips are held; a new box after step 4, "5 Morning email (15 min later)", with the claim, one email per buyer, and fallback; the side "Off switch" box adds `morning_email_enabled` = 0. A rule box "One email a morning" next to "Recorded before sent". `pnpm round-page:check` passes.
- [ ] **Step 3:** `operations.md`: Alerts table row for `morning.send_uncertain` (what it means: the combined email may or may not have gone, items kept claimed; what to do: look the batch's `provider_message_id` up in Resend; if it didn't go, delete those steps' `round_sends` keys (`round_id`, `step` from the batch's rows) so the next tick sends them separately, or tell the buyer by hand). An off-switch line for `morning_email_enabled` = 0 (1). The settings appear where the round settings are listed.
- [ ] **Step 4:** Commit with the PR, which says `Closes ALL-228` only if the live check (below) can be done right after the deploy.

## Before coding: consistency check

- [x] Every acceptance criterion maps to a task and a test: AC-1 T3/T7; AC-2 T4/T7; AC-3 T3/T7; AC-4 T3/T7; AC-5 T6/T9; AC-6 T5/T7/T9; AC-7 T5/T6/T7; AC-8 T2/T5/T7; AC-9 T6/T9; AC-10 T6; AC-11 T6/T8.
- [x] Every task traces back to a story or criterion.
- [x] No open questions left. Two **[Claude's call]** refinements beyond the spec, recorded here: the drop rule (Review focus 1, 2) and the `morning_items_keep_days` setting; the table drops the spec's "link specs" column, as links are rebuilt from the round at send time.
- [ ] Adversarial review of the plan (TEMPLATE brief); blockers fixed.

## Done: evidence on the ticket (T44)

- [ ] Tests added (failed first), suite, `test:db`, `db:test` and CI results on ALL-228.
- [ ] The `morning` sample rendered (phone and desktop, light and dark) next to the mock-up.
- [ ] Live check: on production, with `vercel crons run` for the tick, the QA account's rounds due the same morning arrive as one email, and each round page shows its own notification; `morning.sent` in the logs.
- [ ] Every acceptance box ticked with a pointer.

**How we see it working:** `morning.held` and `morning.sent` events (items per batch). **How we turn it off:** `morning_email_enabled` = 0; items already held still go.
