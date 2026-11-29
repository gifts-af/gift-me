# ALL-194: cap list gifts per round so AI ideas get room

**Spec:** Linear ALL-194 (owner, 2026-11-29, a scope-freeze exception). Its acceptance criteria are the spec. New setting `idea_list_keep_max`, default 3. Decision T105.

## The rule

- `listCap = min(idea_list_keep_max, idea_keep_max)`.
- The list pass keeps at most `listCap` list gifts, in list order.
- **When the AI runs.** Before: only when fewer than `idea_list_min` (3) list gifts qualify. Now: when the person has facts and either fewer than `idea_list_min` qualify, **or** `listCap < idea_keep_max`, so the cap leaves room for AI ideas. With the cap set to `idea_keep_max` this is exactly the old rule, which is the off switch (AC-3). **[Claude's call]** `idea_list_min` then only matters with the cap off.
- The brainstorm keeps up to `idea_keep_max` less the list gifts kept (unchanged).
- If the AI finds nothing, the round has only the capped list gifts (spec). The run already keeps list gifts when the brainstorm ends with nothing.

## No lookups past the cap (AC-4)

Before, gifts started one after another as soon as the one before took its first lookup. At 10 requests a second, all of a long list's lookups (up to `idea_list_lookups_max`, 10) went out before Zinc's first reply, so "stop once `idea_keep_max` qualify" rarely saved anything. To make the cap save lookups:

- With the cap on (`listCap < idea_keep_max`), gifts go in **batches** of `listCap − qualified`: start that many (one after another at the rate limit, as before), wait for all of them, repeat. With 9 qualifying gifts and a cap of 3 that's 3 offers lookups, not 10. Batches rather than an in-flight counter: nothing to race, nothing to hang (plan review).
- So the time limit stays honest (a round only starts when its worst case, `ideaRunWorstMs`, fits before `tick_deadline_ms`, 270 s), no batch starts after a start window `W = ceil(idea_list_lookups_max × 1000 / zinc_requests_per_second) + 2 × idea_zinc_timeout_ms` (two timeouts, not one, after the PR review: with ~8 s replies one would reach only about two batches down a list), at the **full** rate, not a run's share of it, so the window doesn't grow with the number of runs. The last gift started may take two Zinc timeouts after that. `ideaRunWorstMs`'s list term becomes `W + 2 × zinc timeout`: the worst case goes from 196 s to 226 s. Queuing behind other runs' share of the rate adds a few seconds, inside the 44 s left under 270 s. One helper in `packages/core` (`listPassStartWindowMs`) serves both.
- **With the cap off** (`idea_list_keep_max = idea_keep_max`) there are no batches and no window: one batch of every gift, exactly as before, so the setting really is the off switch (plan review).
- Photo calls are made only for kept gifts, so they drop from up to 5 to up to 3 as well.

## Tasks (test first; each test seen failing)

1. Migration `supabase/migrations/20261202120000_idea_list_keep_max.sql`: the setting row (`on conflict do nothing`). Add the key to `supabase/tests/app_settings.test.sql`. Data only, so no database map change.
2. `IdeaSettings.listKeepMax` and its key in `ideas/store.ts`; fixtures in `idea-run.test.ts` (default 5 = `keepMax`, the old behaviour, so existing tests stand) and `scripts/ai-eval-ideas.ts`.
3. Tests in `idea-run.test.ts`:
   - AC-1: 9 qualifying list gifts, cap 3: 3 list gifts (items 1 to 3, ranks 1 to 3) and 2 AI ideas; 3 offers lookups.
   - AC-2: 2 qualifying, cap 3: 2 list gifts and 3 AI ideas.
   - AC-3: cap 5, 3 qualifying: 3 list gifts and no brainstorm.
   - AC-3 with slow replies: the cap off still sends all 9 lookups at the rate limit.
   - AC-4: cap 3, Zinc replies held in real time so every gift the pass would start has started: 3 offers lookups, and the lookup cost recorded is 3 offers plus 3 photos. A rejected gift lets the next one start (gift 2 over budget: items 1, 3 and 4 kept, 4 offers lookups).
   - The start window: with replies slower than `W`, no batch starts after it.
   - The AI finds nothing: cap 3, 9 qualifying: 3 list gifts saved, run `saved`.
4. `ideas/run.ts` list pass: `listCap`, the batches, the start window; the brainstorm gate.
5. `packages/core/src/ideas.ts`: `listPassStartWindowMs`, used by `ideaRunWorstMs`; tests in `ideas.test.ts`.
6. Docs: T105 in `design/decisions.md` (revising T82's "stopping once `idea_keep_max` qualify" and "AI only below `idea_list_min`"); `design/technical-design.md` step 2a; `design/operations.md` settings table.

## Principles check

- **Simplest version?** One setting and one gate. No new table or event: `ideas.run` already reports `list_kept` and `kept`, and `ideas.list_gift` keeps its outcomes.
- **Hard-coded values?** None; one new settings row (T23).
- **Product boundaries?** None touched (T19).
- **New personal data?** None.
- **Off switch (E7):** set `idea_list_keep_max` to `idea_keep_max` (5).
- **Cost:** long-list rounds with facts now pay for a brainstorm and ranking they didn't before, inside `idea_run_max_cents`. Asking the AI for fewer candidates when only 2 slots are open is parked in `planning/ideas.md`.
- **Seeing it on production (E9):** `ideas.run` with `list_kept` at most 3 and `kept` above `list_kept` for people with long lists, and fewer `ideas.list_gift` events per run.

## Live check (AC-5)

After the merge: the next real round for someone with a long list and some facts. Its `ideas.run` event should show `list_kept` 3 and `kept` above 3, and the round both kinds of gift. Not forced on production; noted as Still open on the ticket until a real round runs.
