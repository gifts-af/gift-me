# ALL-205 Capture reading finds more about the person: Spec and Plan

**Goal:** a capture of someone's social profile comes back with the things that make good gifts (their household, pets, trips, places, activities and causes), not just the one product it can see.

**Links:** [ALL-205](https://linear.app/allens-forever/issue/ALL-205), planning decision 70, PRD C-8 (revised for causes), D47, D51, T42, T48, design §3.1 and §6.2.

## Spec: what it does

### Who it's for and what they can do

1. **Read a profile grid:** as a buyer, I capture my wife's Instagram grid and get back "Life: husband, 3 kids, yellow Lab", "Into: Disney and Epcot trips", "Into: beach days", "Into: civic activism, protest-sign humor", not only "Already has: sunglasses".
2. **See Life facts:** as a buyer, I see Life facts in the popup ("Life: …") and in their own group on What we know, and can add, edit or remove them like any other fact.
3. **Better ideas:** the idea engine sees Life facts and can lean on them (a gift for the dog lover, a nod to a family trip).

### Acceptance criteria

The ticket's AC-1..AC-7 are the approved spec. How each is checked:

| # | Given | When | Then | Test |
|---|---|---|---|---|
| AC-1 | A capture of a person's own profile | it's read | the account owner is the person; family, pets, trips and events are facts about their life | prompt test (`extract.test.ts`), eval case `profile-grid-mock.png` |
| AC-2 | A screenshot with places, events, pets, activities and signs | it's read | those are read, not only products | prompt test, eval case |
| AC-3 | Someone seen at a place or doing an activity | it's read | that's `interest`; `owns` only for a specific product | prompt test, eval case |
| AC-4 | A `life` fact | saved, listed, read | the DB accepts it; the popup shows "Life: …"; What we know has a Life group; the idea engine's prompt says how to use it | pgTAP, `facts.test.ts`, `Learned.test.tsx`, `upload.test.ts`, route tests, `ideas.test.ts` |
| AC-5 | A cause or civic activity | it's read | it comes through worded neutrally; party, candidate and label words ("MAGA", "liberal", "conservative", "Trump"…) are still blocked by `isSensitive`; every other topic unchanged | `sensitive.test.ts` both ways, prompt test |
| AC-6 | The written grid stand-in | `pnpm ai:eval` | finds dog, kids or family, Disney/Epcot, beach, activism; not only `owns` | `expected.json` key, recorded run checked in `expected.test.ts` |
| AC-7 | giftsaf.com, QA account | a capture of a similar profile grid stand-in | the read returns Life and Into facts | `e2e-live/all-205-capture-reading.spec.ts` via `pnpm live-check` |

### Out of scope

- Reading other pages differently (product pages keep working as before; the eval's existing cases guard that).
- A Chrome Web Store submission. The popup change ships with the next store update; until then the store build gets every fact except Life (below).
- Changing the model.

### Open questions

None left: the owner settled the product calls in planning decision 70.

## What was decided, and why

| Question | Answer | Why |
|---|---|---|
| How does the live (store) extension cope with a new category? | Its parser refuses the whole read if any fact has a category it doesn't know, so the server leaves `life` facts out of its reply unless the request says `?facts=2`. The new popup sends `?facts=2`, keeps any fact it can show and skips the rest one by one, and shows it with core's `factLine` ("Life: …"). Both capture routes (first read, retry and the replay of an already-read capture) apply it. | E4: the extension is outside this deploy, so its reply shape is versioned. The facts are still saved and shown on What we know either way. The plan review cut a per-fact `line` field as unneeded (E2). **[Claude's call]** |
| Names of family members? | Never: the prompt describes others by role and count only ("spouse or partner", "3 kids"), no names, @handles, ages, schools or home towns. "Spouse or partner", not husband or wife, so the wording never reveals sexuality (C-8). Other people count only on the person's own profile or posts, so a friend's page doesn't give the person a household. The eval's stand-in has made-up names and checks none come back. | T42: collect the minimum. |
| Reasoning level | Stays `low`: the grid passed 3 of 3 runs at about 4 s and 1.5¢, and the full eval passed. | No cost or timeout change needed. |
| Deploy order | The migration shipped first in its own PR (#248) and migrated before the code merged. | A read saving `life` before prod accepted it would fail its whole insert and still be charged (E7). |
| Politics words in other places | `isSensitive` also guards typed facts, reactions, rejections and kept ideas; the new words are whole words with allowances for gift phrases ("conservative colors", "trump card", "Harris Tweed"; "Harris" and "progressive" alone aren't blocked). | C-8 applies everywhere a fact is saved. |
| Live check | Skips unless `LIVE_CHECK_PAID=1`, phone only, so the standing `pnpm live-check` stays free. | Production test account rules. |
| Where Life sits on What we know | Right after Interests. | It's context for ideas, read with interests. **[Claude's call]** |
| Politics filter | Keeps every existing word, adds party, candidate and label words; known gift facts that share a word stay allowed ("conservative, classic style", "trump card", "Harris Tweed", "progressive rock"). | C-8 as revised by decision 70. |

## Principles check

- **Simplest version?** One prompt change, one category, one widened check constraint, one reply flag for the extension. No new tables, settings or services.
- **Hard-coded values?** None. The timeout stays `capture_extract_timeout_ms`; `ai-eval.ts` keeps mirroring it.
- **Product boundaries?** Concierge only.
- **New personal data?** Life facts about the buyer's person, private to the buyer like every fact (D51). Others in the household are kept to roles, never names (T42).
- **Docs and decisions:** T110 in `design/decisions.md`; `design/technical-design.md` §3.1 (categories) and §6.2 (extraction); database map regenerated.

## Plan

**Architecture:** the extraction prompt gets new rules and a `life` category; `packages/core` adds `life` to the category list, its "Life" prefix and a What we know group; an expand-only migration widens `profile_facts_category_check`. The capture routes hold `life` back from extensions that don't ask with `?facts=2`. The idea prompt says how to use Life facts. The sensitive filter gains party, candidate and label words.

**Tech stack:** `apps/web/lib/ai`, `packages/core`, `supabase/migrations`, `apps/web/app/api/captures`, `apps/extension/src`, `apps/web/app/people/[id]`.

### Task 1: eval stand-in and baseline (AC-6)
- [x] Add a made-up profile grid mock to `spikes/ai/screens.mjs` → `apps/web/lib/ai/fixtures/screens/profile-grid-mock.png` (tiles with written descriptions, sign text, made-up names; no real person).
- [x] Manifest entry with page text and relationship `wife`; answer key in `expected.json`, including `mustNotFind` for the made-up names and party words; keywords may list alternatives with `|` (test first). An `interest` entry proves the reading isn't only `owns`.
- [x] Run `pnpm ai:eval` on the current prompt: the "before" facts.

### Task 2: category `life` (AC-4)
- [x] Failing tests: `facts.test.ts` (prefix, extracted list), pgTAP (`life` accepted), `profile.test.ts` group order.
- [x] `facts.ts`, `profile.ts` CATEGORY_GROUPS, add-fact example, migration `…_life_fact_category.sql`; `pnpm db:types`, `pnpm db:map`.

### Task 3: the extension reply (AC-4)
- [x] Failing route tests (both routes): without `?facts=2` no `life` fact; with it, every fact.
- [x] Failing extension tests: `upload.ts` keeps known facts and skips an unknown category one by one; sends `?facts=2`; `Learned.tsx` shows "Life: …".

### Task 4: the prompt (AC-1, AC-2, AC-3, AC-5)
- [x] Failing prompt tests for each rule, and that the old "only about the person… not other people" and "products, logos, brands, sizes" lines are gone.
- [x] New prompt; reasoning level per the eval.

### Task 5: politics filter (AC-5)
- [x] Failing tests: blocks Trump, Biden, Kamala Harris, liberal, conservative, progressives, left-wing, right-wing, GOP, No Kings, pro-life…; allows "civic activism, protest-sign humor", "civil liberties", "conservative, classic style", "trump card", "Harris Tweed", "progressive rock".

### Task 6: idea engine (AC-4)
- [x] Failing test that the brainstorm prompt explains Life facts; prompt line.

### Task 7: eval after, docs, live check (AC-6, AC-7)
- [x] `pnpm ai:eval` after; record the run in `fixtures/recorded/screens.json`; T110; technical design.
- [x] `e2e-live/all-205-capture-reading.spec.ts`: as the QA account, with paid features on, adds a made-up person, posts the stand-in capture to `/api/captures?facts=2`, checks Life and Into facts, then removes the person.

## Before coding: consistency check

- [x] Every acceptance criterion maps to a task and a test.
- [x] Every task traces back to a criterion.
- [x] No open questions are left.
- [x] Adversarial review of the plan done; blockers fixed (deploy order, other people's households, filter scope, paid live check, spouse wording, cut `line` and `mustNotOnlyOwns`).

## Review focus

- The store extension must keep working: `route.test.ts` without `?facts=2`.
- The filter must not loosen any other topic: the existing `sensitive.test.ts` cases stay as they are.
- No names of family members: the eval's `mustNotFind`.
