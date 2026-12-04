# ALL-208 What we know: a summary row per kind, each opening its own page: Spec and Plan

**Goal:** What we know stays short as facts pile up: one summary row per kind, each opening that kind's own page.

**Links:** [ALL-208](https://linear.app/allens-forever/issue/ALL-208) (spec and acceptance criteria AC-1..AC-7, approved by the owner 2026-12-04), mock-up `design/mockups/know-summary.html`, ALL-186 (What we know on its own page), ALL-127 (facts open in place), T71.

## Spec: what it does

The acceptance criteria live in the ticket (AC-1..AC-7). In short:

- `/people/[id]/know` keeps the Add something box, the questions link and the unread-captures line. The fact list is replaced by one row for **every** kind in `CATEGORY_GROUPS` order (empty kinds say "Nothing yet" and 0), plus a Turned off row ("Hidden from ideas") only when something is turned off.
- `/people/[id]/know/[kind]` (`interest`, `life`, … or `off`) lists that kind's facts with today's rows unchanged, then a small add box for that kind ("Add an interest"). No add box on Turned off. An unknown kind is not found.

### Out of scope

Changing the person page's What we know row, the fact editor, or the questions page.

## What was decided, and why

| Question | Answer | Why |
|---|---|---|
| Empty kinds | Shown, "Nothing yet" · 0 | Owner, 2026-12-04 (ticket AC-1) |
| Turned off row | Only when something is off | Owner, 2026-12-04 (AC-2) |
| Loved add box | Shown | The Add something picker already offers Loved, so hand-adding it is allowed today |
| Turned off address | `/know/off` | Not a fact kind, so it can't clash with one |
| Preview length | All facts joined with ", ", cut to one line by CSS | No tunable needed (ticket notes) |
| Add box wording per kind | A `Record<FactCategory, string>` next to the existing `EXAMPLES` in `add-fact.tsx` | Typed, so a new kind fails typecheck until it gets wording |
| Refreshing a kind page after a save | No change: the actions' existing `revalidatePath(".../know")` | In Next 16 any `revalidatePath` in a server action re-renders the page you're on (plan review); the e2e add-on-a-kind-page journey proves it |
| Screen readers on a long row | The preview shows the first 5 facts (CSS cuts it to one line); the count reads "6 facts"; an empty row's 0 is hidden from screen readers | A 40-fact row shouldn't be read out whole; 5 is a display limit, not a business number |
| Empty Turned off page | Shows the empty message, not "not found" | Turning on the last one re-renders that page (plan review) |
| Empty "Nothing yet. … capture a page" hint | Kept on the summary while nothing at all is known | It's the only pointer to the extension there |

## Principles check

- **Simplest version?** The kind page reuses `FactRow`/`OffRow` and the pinning in `arrange()` as they are; the list component just gets a `kind` prop and loses the summary-only parts. Summary rows are plain links rendered on the server. No new data loading: both pages read the same `getProfile`.
- **Hard-coded values?** None. Kinds and labels come from `CATEGORY_GROUPS`.
- **Product boundaries?** None crossed.
- **New personal data?** None.
- **Docs and decisions:** none; screens page updated (gallery).

## Plan

**Architecture:** `know/page.tsx` renders `KnowSummary` (server, links) and `ReadCaptures` (client, the unread line moved out of the list). New `know/[kind]/page.tsx` validates the kind, renders the list (`KindFacts`, today's `WhatWeKnow` narrowed to one kind) and `AddFact` with a fixed `kind`.

**Tech stack:** Next.js app router pages, Vitest + Testing Library, Playwright.

### Task 1: summary page (AC-1, AC-2, AC-5)
- [ ] Failing tests in `know-page.test.tsx`: every kind row in order with preview, count and href; empty kind "Nothing yet" · 0; Turned off row only when something is off; unread line stays.
- [ ] Build `know-summary.tsx` and `read-captures.tsx`; wire into `know/page.tsx`.

### Task 2: kind page (AC-3, AC-4, AC-6)
- [ ] Failing tests: `what-we-know.test.tsx` narrowed to one kind (existing behavior tests kept), the off list, an empty kind message; `know-kind-page.test.tsx`: title, back link, not found, add box per kind and none on off; `add-fact.test.tsx`: fixed kind sends that kind, label "Add an interest", no picker.
- [ ] Build `know/[kind]/page.tsx`, the `kind` prop, the fixed-kind `AddFact`; `factsChanged` revalidates the layout.

### Task 3: browser journeys and gallery (AC-7)
- [ ] Update `e2e/what-we-know.spec.ts` (summary → kind page, add on a kind page; the `@layout` test covers a long preview row and a kind page with a fact open), `e2e-live/all-205-capture-reading.spec.ts` (expects Life on `/know`), and `guided-questions.spec.ts` if needed; add `person-know-kind` and `person-know-off` to `gallery.shots.ts`.

## Review focus

- An open fact that changes kind or is turned off stays put until Done on the kind page (existing pinning test, now on a kind page).
- A save on a kind page refreshes that page (layout revalidation; e2e add-on-kind-page journey).

## Adversarial review (plan)

Fresh-context review, 2026-12-04: no blockers. Fixed in the plan: dropped the needless layout revalidation, kept the full profile so an open fact stays put, an empty Turned off page isn't a 404, added the live test and layout coverage, screen-reader wording for rows, the kind page streams its params like `know/page.tsx`. Not taken: reusing `SettingsRow` (its single truncating value would cut the count off). Optional idea, not in the ACs: a "Moved to Loved" line when a fact leaves the kind page.
