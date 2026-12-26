# Engineering and operations

How the team installs, runs and operates GiftsAF. The rules for working in this repo are in [CLAUDE.md](../CLAUDE.md). The product pitch is the [README](../README.md).

## Install

**On the team?** Open [Claude Code](https://claude.com/claude-code) and paste this. You don't need to read the rest of this section.

```
Install https://github.com/gifts-af/gift-me on this computer by following design/operations.md > Install in that repo.
```

**Claude:** follow these steps in order. Do everything you can yourself and keep the person's part small. Ask for one thing at a time, in plain words, and only for what they alone can do: a password or admin prompt, a restart, a sign-in, accepting terms. Don't explain the tools unless they ask. After any restart, they say "continue the install" and you pick up where you left off.

If a tool isn't found right after installing it, Claude Code's PATH is out of date, on any operating system. Use the tool's full path, or ask them to restart Claude Code.

1. **Check they're on the team.** Ask for their GitHub login and whether they can see themselves at https://github.com/orgs/gifts-af/people. If they can't, stop here, before installing anything, and ask them to get an invitation from the owner. This install is for team members only.
2. **Open the repo.** Git is needed first. On Mac, also install Homebrew if it's missing: its installer needs their password, so have them run it with the `!` prefix. If this session isn't inside a clone, clone the repo. Then ask them to reopen Claude Code in that folder and trust it, because the repo's hook and plugin settings load when a session starts.
3. **Turn on Superpowers.** If `superpowers:*` skills aren't available, have them run `/plugin install superpowers@claude-plugins-official` and restart Claude Code.
4. **Install the tools.** Run `pnpm dev:check`, or install Node and pnpm first if it can't run. Fix each `MISS` using the table under [Local development](#local-development), then run the check again until nothing is missing.
5. **Prove the local database works.** Run `pnpm supabase start`, then `pnpm db:test`.
6. **Connect their own accounts.** Contribution work uses their personal accounts (see `CLAUDE.md` > Accounts).
   - **Git:** ask which email their GitHub account uses for commits, and set `git config user.name` and `user.email` in this clone to match.
   - **GitHub CLI:** install it (`winget install -e --id GitHub.cli`, or `brew install gh`), then have them run `! gh auth login`.
   - **Linear:** if Linear's tools aren't available, run `claude mcp add --transport http linear https://mcp.linear.app/mcp`, then have them sign in through `/mcp` with their own account.
7. **Get the app's settings.** The Vercel sign-in uses the shared **admin account** (T25), and they sign in themselves: suggest `! npx vercel login`. If they don't have that account's login, ask them to get it from the owner. Never ask them to paste a password or key into the chat. Then, from `apps/web`:

   ```bash
   npx vercel link --yes --project gift-me --scope gift-me3
   npx vercel env pull .env.development.local
   ```

   `vercel link` also adds a line to `apps/web/.gitignore`, so discard that with `git checkout -- apps/web/.gitignore`. Add `EMAIL_OUTBOX=log` to `apps/web/.env.local`, so testing logs emails instead of sending them. **Never change which Vercel environments the Supabase integration is connected to:** it's Production-only on purpose, to keep prod's keys off laptops (see [Environments](#environments)).
8. **Confirm it works.** Run `pnpm dev` and check that http://localhost:3000/auth/login loads. Tell them in two lines what's running and how to start it again. With the pulled settings, the app uses the shared hosted `dev` database, not the local one. The local database is for tests and for trying new migrations.

Don't change hosted systems during install: no `pnpm db:push:*`, no Supabase CLI sign-in, and no changes to Vercel settings.

## Workspace layout

| Folder | Purpose | Status |
|---|---|---|
| `planning/` | Product discovery: [PRD](../planning/PRD.md) (approved 2026-10-17), [decisions log](../planning/decisions.md), [research](../planning/research/), [platform strategy](../planning/strategy.md) (roadmap and go-to-market), [longer-term ideas](../planning/ideas.md) | Complete |
| `design/` | This file, [technical design](technical-design.md) (approved 2026-10-17), [decisions log](decisions.md). Spike write-ups go in `design/spikes/`, look and feel in `design/ui.md` (mock-ups in `design/mockups/`), and ticket specs and build plans in `design/plans/` (start from [the template](plans/TEMPLATE.md)), such as [Zinc wallet connection and buying, ALL-32](plans/ALL-32-zinc-connection.md). The round engine page's source is `design/round-engine.html` and the database map's is `design/database-map.html` (CLAUDE.md). | Complete |
| `.claude/` | Shared Claude Code settings (turns on the Superpowers plugin; runs the local setup check at session start) | Done |
| `apps/web/` | The one web app (Next.js). Products live in `modules/lists` and `modules/concierge`; see its [README](../apps/web/README.md) | Lists live; concierge from Wave 2 |
| `apps/extension/` | Chrome capture extension: add gifts to your list or save what's on screen to a person. How to build and load it is in its [README](../apps/extension/README.md) | On the Chrome Web Store, unlisted (ALL-65) |
| `packages/core/` | Pure shared logic (dates, deadlines, budgets) and database types | W1-5 |
| `supabase/` | Database migrations and local Supabase settings (`config.toml`). The [database map](https://claude.ai/artifact/9uCRGGJL5Tu4X53VCYV3Rk) draws every table and how they connect | 33 tables in four schemas |
| `scripts/` | Repo tooling, such as `dev-check.mjs` (the local setup check) | Done |
| `spikes/` | Throwaway Wave 1 experiments (Zinc, AI, email) | Reference only |

Where new docs go, how to write them, and when to push straight to `main` versus open a PR are in [CLAUDE.md](../CLAUDE.md). Claude reads it automatically, and it's written for people too. Other AI tools read [AGENTS.md](../AGENTS.md), which points them to it. The standing rule for everyone: no work without a Linear ticket, except quick touch-ups, and no ticket done without its test evidence posted on it (T44, T64).

## Local development

**Check your machine any time with `pnpm dev:check`.** It lists what's missing and how to fix it on Windows, Mac or Linux. Claude Code runs the same check when a session starts (a `SessionStart` hook in `.claude/settings.json`) and offers to walk you through any gaps, so after pulling a change that adds a new requirement, your next session will tell you.

| You need | Why | How to get it |
|---|---|---|
| Node 22+ | Runs everything | Windows: `winget install -e --id OpenJS.NodeJS.LTS` · Mac: `brew install node@22 && brew link --overwrite node@22` |
| pnpm | Package manager for this repo | `npm install -g pnpm` |
| Dependencies | Includes the **Supabase CLI**, pinned in `package.json`, so there's nothing to install globally | `pnpm install` from the repo root |
| Docker | The Supabase CLI runs a full local Supabase (database, auth, storage) in Docker containers | **Windows:** `wsl --install --no-distribution` as admin, restart Windows, then `winget install -e --id Docker.DockerDesktop`, open Docker Desktop and accept its terms. **Mac:** in Terminal, `brew install --cask docker-desktop` (it asks for your Mac password), then open Docker Desktop and accept its terms. |
| Playwright's Chromium and WebKit | Run the browser tests (`apps/web/e2e/`) as an Android phone (Chromium) and an iPhone (WebKit, Safari's engine) | `pnpm e2e:browsers` (on Linux this also installs the system packages the browsers need) |

**Local database.** With Docker Desktop running:

```bash
pnpm supabase start    # first run downloads images (a few minutes); applies supabase/migrations/
pnpm supabase status   # local URLs and keys; Studio (the database UI) is at http://127.0.0.1:54323
pnpm supabase db reset # rebuild the local database from the migrations, e.g. after pulling new ones (not needed for leftover test data: see db:clean)
pnpm supabase stop     # stop the containers; your local data is kept
pnpm db:start:tests    # start only the services the tests need (storage included; no Studio or Mailpit); what CI runs
pnpm db:clean          # delete the test accounts and put app_settings back as seeded; waits for any test run in progress (see Sharing the local database)
pnpm db:test           # run the database tests in supabase/tests/ (privacy rules, keys, cascades); one run at a time, after db:clean
pnpm test:changed      # quick local loop: only the unit tests your changes since origin/main affect (a change to a Vitest config reruns everything). CI always runs the full `pnpm test`
pnpm test:db           # run the Vitest files that use the real local database and its API (order races, buying, Zinc connect and events; `pnpm test` leaves them out). Needs `pnpm supabase start`; skips when it isn't running, but fails in CI, whose db job starts it. One run at a time, after db:clean
pnpm check:bundle      # after pnpm build: fail if a Zinc key prefix or a Vault function name is in the browser code (CI runs it)
pnpm db:types          # regenerate packages/core/src/database.types.ts after changing the schema
pnpm db:types:check    # fail if that file doesn't match the local database (CI runs it)
pnpm db:map            # redraw the database map into design/database-map.html after a schema change, and commit it (CLAUDE.md > The database map page)
pnpm db:map:check      # fail if the committed map doesn't match the local database (CI runs it)
pnpm round-page:check  # fail if this branch changes how a gift round moves (round code, the tick and job routes, the code that moves an order's status, schedule math, the tick's schedule, a round migration, or technical-design §4.1/§5/§5.1) without changing design/round-engine.html or a "Round engine page: no change, <why>" line in the PR body. Compares with origin/main and reads the PR body through gh; CI passes BASE_SHA, HEAD_SHA and PR_BODY (CLAUDE.md > The round engine page)
pnpm e2e               # the browser tests: build the app against the local database, then test it (see Browser tests below). One run at a time, after db:clean
pnpm e2e:browsers      # install Playwright's Chromium and WebKit; e2e:browsers:deps installs only their Linux system packages (CI, when the browsers are cached)
pnpm db:push:dev       # apply new migrations to dev (CI does this on every merge to main; by hand only to recover)
pnpm db:push:prod      # apply new migrations to prod (same; add --dry-run to see what would run)
pnpm live-check        # signed-in checks on giftsaf.com with the shared test account (needs `pnpm supabase login`; costly specs only when named; see Production test account)
pnpm home:shots        # recapture the home page's real app screens from the owner's account on giftsaf.com, read-only (needs `pnpm supabase login`; see Refreshing the home page screens)
pnpm gallery          # screenshot the main screens (phone, phone dark, desktop) and every email into apps/web/gallery/index.html, for reviewing by eye. Needs `pnpm supabase start`; builds like the browser tests (E2E_PORT works too). One run at a time, after db:clean
pnpm extension:package # build the prod extension and zip it for the Chrome Web Store (apps/extension/README.md > Release a new version)
pnpm tax:reprice-open  # once, when tax by address ships: re-price every open idea at its person's address rate (--prod or --local; --dry-run first). See Tax estimate by address
pnpm ai:eval           # check capture extraction against the fixtures with the real model (~10¢, needs AI_GATEWAY_API_KEY; not in CI). --only <id> runs one case, --facts prints what each kept
pnpm ai:eval --ideas   # idea engine on the 5 fixture people, real AI and Zinc; checks AC-2/5/6, prints AI and Zinc cents per run; --ai-cents-max N (default 25). **SPENDS MONEY (about 20-25¢ AI per person plus Zinc lookups): run only with Jim's go-ahead, never in CI.** Needs AI_GATEWAY_BASE, AI_GATEWAY_API_KEY, ZINC_API_BASE, ZINC_API_KEY; refuses before any call without them
```

Write new migrations with `pnpm supabase migration new <name>` and test them locally before they go to `dev` or `prod`. Local settings live in `supabase/config.toml`. Every new user-owned table needs `user_id`, its privacy rule and a test in `supabase/tests/` (see `design/decisions.md` T26). CI runs `pnpm db:test`, and `pnpm db:types:check` fails it if the generated types are stale.

**Sharing the local database.** Every checkout and every Claude session on a machine uses the same local Supabase, so the commands that test against it take turns and start from a clean slate. `pnpm db:test`, `pnpm test:db`, `pnpm e2e`, `pnpm gallery` and `pnpm db:clean` all go through `scripts/db-clean.mjs`, which:

1. **Takes a lock for the whole run** (a Postgres advisory lock on its own connection). If another run holds it, it prints `waiting for another test run on the local database to finish...` and waits. The lock dies with the process, so a crashed or Ctrl-C'd run never blocks the next one.
2. **Cleans**, under that lock: deletes every account at `@example.com`, `@example.test` or `@example.com.<id>.test` (what the tests create; their people, rounds and orders go with them) and the tests' far-future tick heartbeats, and puts every `app_settings` value back to what a fresh `db reset` gives. It reads those values from `supabase/migrations/` and `supabase/seed.sql`, so there's no list to keep in step. It takes about a second. A setting from another checkout's newer migration is left alone.
3. **Runs the command**, still holding the lock.

So leftovers from a killed run, a switch a test left flipped, or another session's browser tests no longer break your run, and nobody needs `db reset` for test data (only for new migrations). Don't sign up locally with an `example.com` or `example.test` address you want to keep: the next test run deletes it. CI runs the same scripts; with one run per job, the lock is never contended.

**Before the first migration push to a hosted project (`dev` or `prod`):** `config.toml` only exposes the `concierge` and `lists` schemas locally. On each hosted project, add both under Project Settings > Data API > Exposed schemas (admin, as the admin account), or the app's queries fail with `PGRST106`. Do it **right after** pushing the migration that creates the schema, never before. Exposing a schema that doesn't exist yet takes the whole Data API down (every request gets a 503; tested locally on 2026-10-25). That project also needs Postgres 15 or later; the migrations use `on delete set null (column)`.

**Browser tests (Playwright):** with the local database running, `pnpm e2e`. They sign in as a throwaway local account (created for you, email and password, since local Supabase has no Google) at phone width (375 px). They build the app first (about 30 seconds, and type errors stop the run) and test that production build. CI's `e2e` job runs the same command, so its build is the same as yours. They need port 3100 free: the run waits for its own server to start, so if anything else holds the port, even one taken during the build, the run fails rather than testing someone else's code (ALL-108). Set `E2E_PORT` to use another port, so a worktree's run doesn't clash with another's dev server (runs themselves take turns; see Sharing the local database). To test a server that's already running, set `E2E_BASE_URL`. CI keeps the downloaded browsers in a cache until `pnpm-lock.yaml` changes, so most runs install only the system packages the browsers need; both install steps time out after 15 minutes (the system packages come from Ubuntu's mirror, which can take 7 minutes or more), so a stuck download fails well short of the hour-long hangs we used to see and can be re-run (ALL-100).

**Reviewing screens and emails by eye:**

- `pnpm gallery` signs in as a fresh local account with one person and a one-gift list, screenshots each screen on a phone (light and dark) and on desktop, screenshots every email on the phone, and writes `apps/web/gallery/index.html` (not committed). The [screens and emails page](https://claude.ai/artifact/9mrDvFAgoqxvxmzirJFCz6) it once fed is no longer kept up to date (owner, 2026-12-04).
- `/dev/emails` shows every email at phone and desktop widths in the running app: under `pnpm dev` and on any PR preview. Everywhere else, production included, returns 404. You need to be signed in.

**Writing a browser test** (T62, ALL-103):

- **Which browsers run it.** A test runs on the iPhone (WebKit) only, unless it's tagged `@layout`: `test("…", { tag: "@layout" }, async ({ page }) => …)`. Tagged tests run on the Android phone, the iPhone and desktop Chrome. Tag a test when it checks how something looks or fits: no sideways scrolling, positions, tap sizes, dark mode. Behavior (what happens when you press things, what's saved) is the same in every browser, so it runs once. Check layout with the helpers in `e2e/phone-layout.ts` (`phoneLayoutProblems`, `scrollsSideways`): they fail an untagged test with "tag this test @layout" (ALL-107). Don't write "@layout" in a test's title, because Playwright reads any `@word` in a title as a tag.
- **What belongs in a browser test** (T67, ALL-118, after [the test pyramid](https://martinfowler.com/articles/practical-test-pyramid.html)). Browser tests are the slowest and flakiest tests we have, so each feature gets **one journey through its main path**. Every other acceptance criterion goes to the lowest level that can catch it: a component test (Testing Library) for what a screen shows and does (it may stub one of our server actions, but only when a browser or local-db test covers that action for real, T67), a local-db Vitest test or pgTAP for what's saved and who can see it, and a plain unit test for rules. Before writing a browser test, check that a lower-level test doesn't already cover it. If a browser test finds a bug that no lower-level test caught, add the lower-level test too.
- **Keep journeys and layout apart.** Don't tag a long journey `@layout`, because that runs the whole journey on three browsers. Write a short `@layout` test instead: set up the state, open the page and check its layout. Set up state as the user, through the same functions the app calls, wherever the app can create it (`e2e/seed.ts`, `createFreshUser()`). Use the service role only for rows the app can't create itself, such as AI facts. A computer-width check skips the phones (`test.skip(isMobile, …)`, so it runs on desktop only), and every check uses its project's own screen size. A test that checks the test helpers themselves runs on one browser.
- **Signing in.** Call `signIn(page)` from `e2e/sign-in.ts` (or `signIn(page, user)` for `SECOND_USER` or an account from `createFreshUser()`), then open the page you're testing. It signs in through Supabase's API, without the login form, so it's fast. Only tests of the login form itself fill in the form: `pnpm lint` fails any other test that finds the password field (by label, placeholder or role), and those tests disable the rule on that line with a comment saying why (ALL-107).

**What CI skips (ALL-117):** a push to `main` that only changes `planning/`, `design/` or Markdown files runs no CI, including `migrate`. The PR title check is its own workflow (`.github/workflows/pr-title.yml`), so fixing a title re-runs only that. Changing a PR's base branch no longer re-runs `check`; push again to re-test against the new base.

**Unit tests in the web app** run in plain Node, except component tests (`.tsx`, `.jsx`), which get a fake browser (jsdom) and `test/setup.ts`. A `.ts` test that needs `window` or `localStorage` starts with `// @vitest-environment jsdom` (ALL-147).

**Running the web app:** follow [apps/web/README.md](../apps/web/README.md) to link Vercel and pull the environment variables, then `pnpm dev`. Before a PR, `pnpm lint && pnpm typecheck && pnpm test && pnpm build && pnpm check:bundle` (CI runs the same).

**Deploys:** Vercel project `gift-me` (team GiftsAF, slug `gift-me3`) builds `apps/web` from this repo. Every push to `main` deploys to production; every other branch gets a preview URL.

## Environments

| Environment | Database | Used by |
|---|---|---|
| Local | Supabase in Docker (`pnpm supabase start`) | Your machine, when you point `apps/web` at it |
| `dev` | Supabase project `gift-me-dev` (ref `bcemtqvdbrrgiipzggyw`) | `pnpm dev` with pulled Vercel variables, and every PR preview |
| `prod` | Supabase project `gift-me` (ref `pegtrucfuaaufqvsavpb`), GiftsAF's original project with real users | Production (`main`) only, at **https://giftsaf.com** (`www` redirects there; the old https://gift-me-beige.vercel.app still works) |

- **Docs-only pushes don't deploy (2026-11-20).** Each Vercel build stores a full copy of the app, and the free plan's 10 GB of Function Storage filled up, so Vercel began deleting old deployments. `apps/web/vercel.json`'s `ignoreCommand` runs `scripts/vercel-ignore-build.mjs`, which skips the build when every file changed since the last deployed commit never reaches the app: it's in `design/`, `planning/`, `.claude/`, `.superpowers/` or `.github/`, or is Markdown outside `apps/` and `packages/`. Anything else builds, including a file moved out of the app and a previous commit it can't find. It's deploy-time only, so it has no `pnpm` script (E10); its tests are in `apps/web/test/vercel-ignore-build.test.ts`. To turn it off, remove `ignoreCommand`. The skipped deploy shows as "Canceled" in Vercel, and production stays on the last build. To force a deploy, use Redeploy in the Vercel dashboard.
- **How Vercel picks the database:** the Supabase integration provides `NEXT_PUBLIC_GIFT_SUPABASE_*` (prod) to every environment. Development and Preview also have `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` set to `dev`, and `apps/web/lib/supabase/env.ts` reads those first. The integration store (Vercel → Storage → gift-me) is connected to Production only, so `vercel env pull` keeps prod's server-side keys off developer machines. `pnpm live-check` reads prod's admin key through the Supabase CLI, in memory only, for the length of a run (T60).
- **Migrations go local → `dev` → `prod`, automatically on merge (T50).** After every push to `main`, CI's `migrate` job runs `pnpm db:push:dev`, then `pnpm db:push:prod` only if `dev` succeeded. It uses the GitHub secret `SUPABASE_ACCESS_TOKEN` (a Supabase access token of the admin account), and no database password. Both scripts run `scripts/db-push.mjs`, which links a scratch copy of `supabase/` and pushes through Supabase's IPv4 pooler, because GitHub's runners can't reach a project's direct (IPv6) address (2026-11-16). Your own checkout's link is never touched. **A paused project fails the push:** Supabase's free plan pauses an idle project, and an admin unpauses it in the Supabase dashboard. Because Vercel deploys the same merge at the same time, **every migration must be expand-then-contract** (E7): add the new thing first, and remove the old thing in a later migration once no live code uses it.
  - **New schemas** still need adding under Exposed schemas in each project's dashboard *after* the migration lands, never before. The job doesn't do this.
  - **Don't push a branch's migrations to `dev` before it merges.** `dev` would then have migrations `main` doesn't, so every merge in between fails the `migrate` job with "Remote migration versions not found in local migrations directory" (ALL-32, 2026-11-06: two unrelated merges went red). To test a migration on hosted Supabase before merging, do it inside a transaction you roll back (Supabase MCP `execute_sql` or the SQL editor), or merge first. If it happens anyway, it clears itself once the branch merges; nothing needs repairing.
  - **Turning it off:** set the repo variable `MIGRATE_ON_MERGE` to `off` (GitHub → Settings → Secrets and variables → Actions → Variables). Delete the variable to turn it back on.
  - **By hand (recovery, or while it's off):** sign in once with `pnpm supabase login` (in a real terminal; it opens a browser, sign in as the admin account). Then `pnpm db:push:dev --dry-run` shows what would run and `pnpm db:push:dev` applies it; the same for `prod`. Check with `pnpm supabase migration list --project-ref <ref>`. No link and no database password are needed. Both `dev` and `prod` record the four lists migrations as applied (`prod`'s were pasted in by hand and marked applied with `migration repair` on 2026-10-25).
- **Google sign-in** is on in `dev` and `prod` (2026-10-25). Since ALL-14 (2026-11-01) the consent screen shows **GiftsAF** with `giftsaf.com` as an authorized domain, and `prod`'s Auth Site URL is `https://giftsaf.com` (redirect URLs: `https://giftsaf.com/**` plus the old `gift-me-beige.vercel.app`). One OAuth client, "Supabase (dev + prod)", in the Google Cloud project **gift-me** (the admin account), redirects to both projects' `/auth/v1/callback`. Since 2026-11-25 the app is **in production** (ALL-179), so any Google account can sign in, and the branding is verified. Contacts import's `contacts.readonly` was approved by Google on 2026-11-27, so importers no longer see the "unverified app" screen or count toward the 100-user cap (see Google verification below). The secret lives only in Google Cloud and the Supabase dashboards. Local Docker Supabase stays email-only, so nobody needs the secret; test Google sign-in on `dev` or a PR preview. `dev`'s redirect URLs allow `http://localhost:3000/**` and every preview (`https://*-gift-me3.vercel.app/**`).
- **Calling previews from the database:** previews sit behind Vercel's login. A Vercel "protection bypass for automation" secret is stored in `dev`'s Vault as `vercel_preview_bypass`. Send it as the `x-vercel-protection-bypass` header, e.g. from `pg_net`, which was tested on 2026-10-25. It never opens production.
- **Keys and secrets live in Vercel's environment variables, nowhere else.** Every app key (Resend, Zinc, cron secrets…) is a variable on the `gift-me` project, set per environment (Development, Preview, Production). Anyone signed in as the admin account (T25) gets them with `vercel env pull` (see [apps/web/README.md](../apps/web/README.md)), and each one is listed, without its value, in `apps/web/.env.example`. **Development values (dev or test keys) stay normal** so `vercel env pull` works for everyone; normal variables are still encrypted. **Production secrets are marked "Sensitive"**: nobody can read them back, only the running app uses them, and if one is needed it's reissued from the vendor. Today the pull gives you the dev Supabase URL and key, the AI Gateway token, `RESEND_API_KEY`, `HOLIDAY_LOGO_DATES` (when the logo wears its Christmas hat, T35), the Turnstile bot-check keys `NEXT_PUBLIC_TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` (Cloudflare's always-pass test keys outside production, T43), `NEXT_PUBLIC_GOOGLE_CLIENT_ID` (the Google client for the Contacts import, T45), and `ZINC_API_KEY` (Zinc's test-mode key in development, live key in production). `EMAIL_OUTBOX` is not on Vercel: set it to `log` in your local `.env.local` to log emails instead of sending them (Playwright sets it itself; ignored in production, ALL-28). `SUPABASE_SECRET_KEY` is the server-only Supabase key that lets server code write tables users can't (action links, notifications, later the round engine): the `dev` project's key in Development and Preview, while production uses the integration's `GIFT_SUPABASE_SECRET_KEY`. It is never sent to the browser (ALL-23, T38). GitHub secrets are only for CI, since nobody can read them back. **Set keys up once, properly:** when a ticket needs a new vendor, create its dev and prod keys and add them here first, then build against the pulled dev key. Spikes use the same keys; there are no throwaway spike keys (owner, 2026-11-01: we work in a full-trust team, so a key seen in a session isn't rotated). Never commit a key to git.
- **Round engine on/off:** `round_engine_enabled` in `concierge.app_settings` (0 = off, 1 = on). It ships off everywhere; ALL-29 turns it on in production (decision 53). Vercel Cron calls `GET /api/rounds/tick` daily at 12:00 UTC (T49); with the switch off the tick creates no rounds and sends no ideas or approval reminders, but the money path still runs, so a customer is always told what is happening with a purchase (owner): it settles orders left placing, retries "ordered" emails, and moves on rounds that need attention (holds, failures, the deadline), logging `round_tick {enabled:false}` with what it did. To stop a misbehaving engine, set the row to 0, no deploy needed. **Moved dates (T92):** `moved_dates_close_rounds` = 0 stops a changed birthday or anniversary from ending its open round. After a code rollback the database rule stays on, so set it to 0; until then old code logs `round_failed` for a round a move ended mid-step, can send the email in flight, and says "This gift round was stopped". `round_ended_by_move` is a normal log line: the engine stopped work on a round whose date changed. To stop buying, use `zinc_ordering_enabled` (**Stop all ordering** below). A round that keeps failing logs `round_stuck` at claim time on each retry, visible in the Vercel logs.
- **One email a morning (ALL-228, T129):** `morning_email_enabled` (1 = a round job holds its emails for `morning_email_wait_minutes` (15) and sends a buyer's held ones as one; 0 = each goes straight away, and ones already held still go). `morning_email_stuck_minutes` (60; 0 = off) is when held emails raise `morning.stuck`.
- **Round fan-out on/off (ALL-125, T76):** `round_fanout_enabled` (0 = the tick does the rounds itself, 1 = it sends each due round to a queue and one function call runs each). It ships 0 everywhere. See **Round fan-out** below for turning it on and what to do when it misbehaves.
- **Paid features on/off for a user (ALL-94, decision 53):** anything that spends money runs only for users with `concierge.accounts.paid_features` on. Until premium is scoped, that means test and admin users. Users can't set it themselves. An admin sets it in the Supabase SQL editor (signed in as the admin account), using the person's email from `auth.users`:

  ```sql
  insert into concierge.accounts (user_id, paid_features, concierge_access)
  select id, true, true from auth.users where email = 'PERSON_EMAIL' and email_confirmed_at is not null
  on conflict (user_id) do update set paid_features = excluded.paid_features, concierge_access = true
  returning user_id;
  ```

  No row back means the email is mistyped or not confirmed, and nothing changed.

  `concierge_access` is set too because a paid user without access would start rounds whose links show the request page. **Before turning it on, count their people and near occasions** (Concierge access, below), because it can start rounds for all of them. Check it with `select email, paid_features from concierge.accounts a join auth.users u on u.id = a.user_id where paid_features;`. Without the flag, captures still save but aren't read, and the person page and extension say why. To stop reading for everyone instead, set `capture_extraction_enabled` to 0.

  **Turning it off** needs no confirmed email. Set `paid_features` to false only, so `concierge_access` stays on:

  ```sql
  update concierge.accounts set paid_features = false
  where user_id = (select id from auth.users where email = 'PERSON_EMAIL')
  returning user_id;
  ```

  No row back means the email is mistyped or the person has no account row, and nothing changed. The person can sign in as before, and can come back on later by running the turn-on statement.
- `pg_cron` and `pg_net` are on in `dev` only and aren't used: Vercel Cron runs the round tick (T49).

## Backups

**Production is backed up every night** by the private repo [gifts-af/giftsaf-backups](https://github.com/gifts-af/giftsaf-backups) (since 2026-12-06), because Supabase's free plan keeps no backups. At 08:17 UTC a GitHub Action dumps `prod`'s database and copies its Storage files, encrypts both with a passphrase, and keeps them as run artifacts: the database for 35 days, the files for 8. Every Sunday a second job restores the latest backup into a throwaway Supabase and checks every table's row count and every file. It only reads `prod` and costs nothing.

- **To restore:** follow that repo's README. It covers putting back a few deleted rows (the usual case) and rebuilding in a new project. Never restore over the live project.
- **Passphrase:** the GitHub secret `BACKUP_PASSPHRASE` there, plus the **Allens Forever Bitwarden** vault (item "GiftsAF backup passphrase"). Without it the backups can't be opened.
- **Most you can lose:** a day of changes. Orders and payments after the backup's time are still in Stripe and Zinc.
- **Upgrading to Supabase Pro** ($25/month) would add Supabase's own daily backups; this repo can then stay as an off-site copy or be switched off.

## Concierge access (ALL-179, ALL-193)

**It's open (ALL-193, T103).** While `concierge_open` is 1, anyone who signs up has the concierge straight away: Give, their people, Gift ideas and the concierge settings, with nothing to request. That spends nothing by itself. What costs money (gift ideas, rounds, buying, price checks) also needs paid features, and **saving a card is what turns them on**: `concierge.has_paid_features` says yes to an account on card payments (`funding_mode` `connect`) with a saved card, or with the admin flag `paid_features` (the owner's, QA and Jim's). Removing the card, or a decline that clears it, turns them off at that moment; the next daily tick starts or stops rounds to match. Nothing is copied or kept in step with Stripe: both checks are worked out each time from the setting, the account's own `concierge_access` flag and its saved card.

**On production:** `concierge_open` stays 0 until launch day (**Launch day: opening the concierge (ALL-193)** under Card payments). Everything here is run in the prod Supabase SQL editor, signed in as the admin account.

### The settings

Rows in `concierge.app_settings`; change one with an `update`, no deploy. Every daily limit counts a UTC day (it resets at 7 p.m. Eastern) and refuses before anything is spent. What to do when a total is hit: **Daily spend limits** under **Round fan-out**.

| Setting | Live value | What it does |
|---|---|---|
| `concierge_open` | 0 until launch day, then 1 | 1: everyone has the concierge. 0: only accounts with their own flag or a saved card (the off switch, below) |
| `idea_ondemand_runs_per_day` | 3 | Suggest ideas runs one account may start a day, across all its people |
| `idea_ondemand_runs_per_day_total` | 50 | The same, everyone together |
| `idea_round_runs_per_day` | 5 | Idea runs for gift rounds, everyone together (unchanged, T93); there's no per-account cap (planning 67 (3)) |
| `capture_reads_per_day` | 30 | Captures and emailed notes one account may have read by AI a day; past it they're saved unread |
| `capture_reads_per_day_total` | 500 | The same, everyone together |
| `card_sessions_per_day` | 5 | Visits to Stripe's card page one account may start a day (against card testing) |
| `card_sessions_per_day_total` | 200 | The same, everyone together (50 at first; the owner raised it, 2026-11-29) |
| `storage_files_per_account` | 100 | Files an account without paid features may keep in each photo bucket |
| `storage_files_per_paid_account` | 500 | The same for an account with a saved card; admin-flag accounts have no cap |

### Turning the concierge off

```sql
update concierge.app_settings set value = '0' where key = 'concierge_open';
```

No new people get the concierge. Access falls back to the account's own flag or a saved card, so **everyone with a card carries on**: their rounds, ideas and held gifts are untouched. People without access see "The concierge isn't taking new people right now. Your people and lists are free as always." on Give and the concierge pages, with no form; the home page's button reads **Start a list free**; and Add a card is offered only to accounts that already have paid features, so newcomers can't add one. Lists and people stay free for everyone. Nothing already ordered changes. Set it back to 1 to reopen. To stop spending as well, see **Stop card payments** (`connect_enabled` 0 with `idea_engine_enabled` 0).

### Rolling back the ALL-193 deploy

Vercel's instant rollback works, but code from before ALL-193 reads only each account's own `concierge_access` flag, so everyone let in by the switch would lose Give. **First** turn their flag on, then roll back:

```sql
insert into concierge.accounts (user_id, concierge_access)
select id, true from auth.users where email_confirmed_at is not null
on conflict (user_id) do update set concierge_access = true;
```

**This can't be undone.** Nothing records who had the flag before, and afterwards `concierge_open` 0 no longer closes those accounts; each would have to be turned off one at a time (below). The database itself needs no change: the new checks and limits keep working under older code.

### People who asked before it opened

They're in once `concierge_open` is 1, like everyone, and the owner emails each by hand: "You're in. Add a card when you want gift ideas." Who asked from a signed-in account:

```sql
select u.email, u.email_confirmed_at is not null as confirmed, a.access_requested_at
from concierge.accounts a join auth.users u on u.id = a.user_id
where a.access_requested_at is not null and not a.concierge_access
order by a.access_requested_at;
```

People who asked through the old public form have no account and aren't in this query: their requests are the `+waitlist` emails in the owner's inbox. Reply with the sign-up link, `https://giftsaf.com/auth/sign-up?next=/give`.

### Letting someone in by hand

Only needed while `concierge_open` is 0. Turn their flag on, and check that one row came back. None means the email doesn't match an account, or they haven't confirmed it (someone could sign up with an address that isn't theirs). Ask them to confirm first:

```sql
insert into concierge.accounts (user_id, concierge_access)
select id, true from auth.users where email = 'PERSON_EMAIL' and email_confirmed_at is not null
on conflict (user_id) do update set concierge_access = true
returning user_id;
```

Nothing tells them; reply to them yourself.

**The admin flag for paid features** is for test and admin accounts only; everyone else gets paid features by saving a card. It can start gift rounds, with their emails, for everyone they've already added. Count first, and tell them if there are many:

```sql
select p.name, o.kind, o.month, o.day
from auth.users u
join public.people p on p.user_id = u.id and p.deleted_at is null
left join concierge.occasions o on o.person_id = p.id and o.enabled and o.deleted_at is null
where u.email = 'PERSON_EMAIL'
order by 1, 2;
```

Near means within about `round_lead_days` + `planning_delivery_days` + `safety_buffer_days` (28 + 7 + 2 days). Holidays have no month or day here: check the calendar. Then use the statement in Environments > Paid features.

### Turning access off

Only matters while `concierge_open` is 0: while it's 1, everyone has access whatever their flag says.

```sql
select concierge.turn_off_concierge_access(id) from auth.users where email = 'PERSON_EMAIL';
```

A mistyped email returns no rows and changes nothing. The right one returns one empty row. Check it's off:

```sql
select u.email, a.concierge_access from auth.users u join concierge.accounts a on a.user_id = u.id where u.email = 'PERSON_EMAIL';
```

It refuses when they have paid features (a saved card or the admin flag), a saved Zinc key or a gift round in progress, so nobody loses the pages they need to finish a purchase. It also clears their old request date. Their people and lists stay. No record is kept of it.

### Accounts the second backfill lets in

`20261129120000_concierge_access_backfill.sql` turns access on for every account made from just before the first backfill until it runs. Run this just before merging it, to see who:

```sql
select id, email, email_confirmed_at is not null as confirmed, created_at
from auth.users where created_at >= '2026-11-25 16:30:00+00' order by created_at;
```

### Off switches

None needs a deploy. Settings are rows in `concierge.app_settings`.

| Switch | Effect |
|---|---|
| Supabase > Authentication > Sign In / Providers > "Allow new users to sign up", off | No new accounts. Existing ones still sign in |
| `concierge_open` = 0 (1 once open) | No new people get the concierge; card holders carry on (**Turning the concierge off**, above) |
| `google_import_enabled` = 0 (as shipped; 1 since 2026-11-25, owner) | Google import isn't offered, and Import says to add people by hand. On only when exactly 1; if it can't be read, it counts as off (`google_import_check_failed` in the logs) |
| `amazon_paste_lookup_enabled` = 0 (1) | No Amazon lookups |
| `store_page_read_enabled` = 0 (1) | Pasted links' store pages aren't read |
| `storage_files_per_account` = 0 (100) | Accounts without paid features can't upload photos or captures |

**Storage limits.** The `person-photos` bucket takes JPEG, PNG and WebP up to 1 MB, and `captures` takes those and GIF up to 3 MB, whoever uploads. No signed upload link is given for either bucket, because using one skips every check. Keep `person_photo_stored_max_bytes` (1,000,000) and `capture_screenshot_max_bytes` (2,500,000) below those. An account without paid features may keep `storage_files_per_account` (100) files in each bucket, one with a saved card `storage_files_per_paid_account` (500), and an admin-flag account any number. At the cap its uploads fail with the usual message, replacing a photo included, until the account saves a card or the setting is raised. It's a soft cap: uploads at the same moment can go over it. Who stores the most:

```sql
select u.email, o.bucket_id, count(*) as files, pg_size_pretty(sum((o.metadata->>'size')::bigint)) as size
from storage.objects o join auth.users u on u.id::text = split_part(o.name, '/', 1)
where o.bucket_id in ('person-photos', 'captures')
group by 1, 2 order by count(*) desc limit 20;
```

**Turning Google import back on:** the owner set `google_import_enabled` to 1 on 2026-11-25, before Google's approval, accepting the unverified-app screen and the 100-user cap until Google approved the scope on 2026-11-27. The live check went back with it: `google-import-off.spec.ts` is gone and `apps/web/e2e-live/all-104-connect-button.spec.ts` is back. Turning it off again: set 0, and restore the off check from git history (`git log --diff-filter=D -- apps/web/e2e-live/google-import-off.spec.ts`).

**How we see it working:** `card.saved` and `card.removed` (user ids only) count who has committed with a card; the daily limits log `ideas.ondemand_limit_reached`, `capture.read_limit` and `card.session_refused` (**Daily spend limits**). `concierge_access.check_failed` means a concierge page couldn't read the check and asked the person to refresh.

### After a rollback past ALL-179's gate

Vercel's instant rollback past the gate shows Give and all its pages to every account again, and offers Google import whatever its setting says. Nobody can spend more: paid features and the lookup caps are still checked. In this order:

1. Turn off new sign-ups in Supabase (above).
2. Roll back.
3. Leave the database alone. The access fields, the storage limits and the file cap keep working under older code; an imported photo over 1 MB is skipped.
4. Accounts made while rolled back have no access. When the gate is back, let in anyone who should have it, then turn sign-ups on again.

## Erasing data

How to do what the privacy page promises (`apps/web/app/privacy/page.tsx`): erase an account, a person from an account, or what's kept about someone with no account. Deleting in the app only hides a person (T27). If a step here changes, change the page too.

**Tried on dev: not yet.** Until it has been, don't run this on production for an account that has orders, files or a shared address. Record here the date and anything that went wrong; row ids go on the ticket only, because this repo is public.

**Tried on production, 2026-12-04, on an empty account** (the launch live check's own test account: one person, no orders, rounds, lists, files or card; the owner waived the dev-first rule for it, ALL-193). Erase an account's steps 1 and 4 ran first in a transaction that was rolled back, then for real; step 6 gave `0, 0, 0, 0, 0, 1`. Nothing went wrong. **Not covered by the steps:** an account that ever opened Stripe's card page has a customer in Stripe (`concierge.accounts.stripe_customer_id`). Note that id before step 4 and delete the customer in the Stripe dashboard afterwards.

**Tried on a local stack, 2026-11-25,** on made-up rows. The search for someone with no account failed (an ambiguous column) and is fixed. Every SQL block below is now run as written, in a transaction that's rolled back, by `apps/web/test/erase-runbook-db.test.ts` (`pnpm test:db`); a new block fails that test until it's tested too.

Run SQL in the project's Supabase SQL editor and delete files in its dashboard, signed in as the admin account. **Nothing here can be undone.** Keep away from 12:00 UTC, when the tick runs.

### Before erasing anything

Requests come from `/feedback`, which proves nothing about who wrote them.

| They ask to erase | Check first |
|---|---|
| Their account, or a person in it | Email **the account's own address** (from `auth.users`), not the one on the form, and wait for a yes. An unconfirmed account needs the same yes |
| What's kept about them in someone else's account | They must be able to tell us at least two matching details beyond a name, such as the birthday and the street. The owner decides. Never tell them whose account it is, or what else is in it |

The account's id:

```sql
select id, email, email_confirmed_at from auth.users where email = lower('ACCOUNT_EMAIL');
```

### Erase an account

1. **Stop it buying.** Ask them to disconnect Zinc in Settings and revoke the key in Zinc, if they connected it (that clears our webhook there). Then run this. Hiding the people cancels held gifts and frees the list gifts they claimed; it buys nothing. Their shared sizes go now, so no link holder can read them while the rest waits.

   ```sql
   do $$
   declare v_user uuid := 'ACCOUNT_ID';
   begin
     update concierge.accounts set paid_features = false, concierge_access = false where user_id = v_user;
     update public.account_addresses set share_for_gifts = false where user_id = v_user;
     delete from public.account_sizes where user_id = v_user;
     update public.people set deleted_at = now() where user_id = v_user and deleted_at is null;
   end $$;
   ```

2. **Wait for gifts on their way**, theirs and other people's being sent to their shared address. This must come back empty. A held gift to a shared address ends at the next tick. For `placed` or `shipped`, look in Zinc's dashboard, because one whose news was lost stays here; don't skip this step.

   ```sql
   select o.id, o.status, o.user_id = 'ACCOUNT_ID' as theirs, o.updated_at
   from concierge.orders o
   where (o.user_id = 'ACCOUNT_ID' or o.address_owner_id = 'ACCOUNT_ID')
     and o.status in ('held', 'placing', 'unconfirmed', 'placed', 'shipped');
   ```

   **If Zinc's dashboard says it was delivered** (check the order there first), the owner may mark it arrived. This is the function behind Zinc's delivered event and the "Mark as arrived" tap; `zinc` means Zinc said so, and it also takes a gift whose shipped news was lost, which the tap doesn't. It must answer `applied = true`. The next tick sends the buyer the delivered email, unless their account has been erased by then.

   ```sql
   select * from concierge.mark_delivered(
     (select user_id from concierge.orders where id = 'ORDER_ID'), 'ORDER_ID', 'zinc');
   ```

   If Zinc says it was cancelled, or nothing at all, stop and ask the owner. `placing` and `unconfirmed` follow **Unconfirmed orders**.

3. **Save the list of files** (copy the result; it's needed in step 5, after the rows that name them are gone). Read only: never delete from `storage.objects`, which leaves the files behind.

   ```sql
   select bucket_id, name from storage.objects
   where (bucket_id in ('person-photos', 'captures') and name like 'ACCOUNT_ID/%')
      or (bucket_id = 'list-photos' and name in (
            select i.id::text || '.jpg'
            from lists.list_items i join lists.lists l on l.id = i.list_id
            where l.owner_id = 'ACCOUNT_ID'))
   order by 1, 2;
   ```

4. **Erase the rows.** It stops, changing nothing, if a gift is still live or a round is being worked on. The name on gifts they claimed becomes "Someone", so nobody buys that gift twice. Their address goes from other people's finished orders. The reason holds no names or emails, because the log is kept.

   ```sql
   do $$
   declare
     v_user uuid := 'ACCOUNT_ID';
     v_email text := lower('ACCOUNT_EMAIL');
   begin
     if not exists (select 1 from auth.users where id = v_user and lower(email) = v_email) then
       raise exception 'That id and email are not the same account.';
     end if;
     perform 1 from concierge.gift_rounds where user_id = v_user order by id for update;
     if exists (select 1 from concierge.gift_rounds where user_id = v_user and locked_until > now()) then
       raise exception 'A round is being worked on. Wait and run this again.';
     end if;
     if exists (select 1 from concierge.orders
                 where (user_id = v_user or address_owner_id = v_user)
                   and status in ('held', 'placing', 'unconfirmed', 'placed', 'shipped')) then
       raise exception 'A gift is still being ordered or on its way. See step 2.';
     end if;

     -- Other people's orders that shipped to this account's shared address. Orders from
     -- before address_owner_id existed are found by the address itself.
     create temp table erase_orders on commit drop as
       select o.id
         from concierge.orders o
         join concierge.order_addresses x on x.order_id = o.id
         left join public.account_addresses a on a.user_id = v_user
        where o.user_id <> v_user
          and o.status in ('delivered', 'failed', 'cancelled', 'refunded')
          and (o.address_owner_id = v_user
               or (o.address_source = 'shared'
                   and lower(x.address_line1) = lower(a.address_line1) and x.zip = a.zip
                   and lower(x.recipient_last_name) = lower(a.recipient_last_name)));
     delete from concierge.order_addresses where order_id in (select id from erase_orders);
     update concierge.orders set ship_city = '', ship_state = '' where id in (select id from erase_orders);

     update lists.gift_claims set claimer_name = 'Someone' where claimer_id = v_user;
     update lists.archived_gifts set claimer_name = 'Someone' where claimer_id = v_user;
     perform admin.hard_delete_account(v_user, 'account holder', 'erasure request');

     -- Supabase's own sign-in records, which don't go with the account: part-way sign-ins
     -- (these can hold a Google token) and the sign-in log, which holds the email. If the
     -- role may not, the erasure still stands, and step 6 shows what's left.
     begin
       delete from auth.flow_state where user_id = v_user or linking_target_id = v_user;
     exception when insufficient_privilege then raise notice 'auth.flow_state was not cleared';
     end;
     begin
       delete from auth.audit_log_entries
        where payload ->> 'actor_id' = v_user::text
           or payload -> 'traits' ->> 'user_id' = v_user::text
           or lower(payload ->> 'actor_username') = v_email
           or lower(payload -> 'traits' ->> 'user_email') = v_email;
     exception when insufficient_privilege then raise notice 'auth.audit_log_entries was not cleared';
     end;
   end $$;
   ```

5. **Delete the files:** Dashboard > Storage. Delete the folder named `ACCOUNT_ID` in **person-photos** and in **captures**, then each file saved in step 3 from **list-photos**. The dashboard goes through the Storage API, which is what removes the file itself. Erasing the rows also queued the list photos for the next tick, so any you miss go within a day.

6. **Check, then check again an hour later,** because a tab still signed in can upload until its token expires. No files may come back (put the list photos' names from step 3 in place of `SAVED_NAME.jpg`):

   ```sql
   select bucket_id, name from storage.objects
   where (bucket_id in ('person-photos', 'captures') and name like 'ACCOUNT_ID/%')
      or (bucket_id = 'list-photos' and name in ('SAVED_NAME.jpg'))
   order by 1, 2;
   ```

   This gives `0, 0, 0, 0, 0, 1`. If one of the sign-in counts isn't 0, the database role couldn't clear it: say so in the reply.

   ```sql
   select (select count(*) from auth.users where id = 'ACCOUNT_ID') as accounts,
          (select count(*) from public.people where user_id = 'ACCOUNT_ID') as people,
          (select count(*) from lists.lists where owner_id = 'ACCOUNT_ID') as lists,
          (select count(*) from auth.flow_state where user_id = 'ACCOUNT_ID' or linking_target_id = 'ACCOUNT_ID') as sign_in_flows,
          (select count(*) from auth.audit_log_entries
            where payload ->> 'actor_id' = 'ACCOUNT_ID'
               or payload -> 'traits' ->> 'user_id' = 'ACCOUNT_ID'
               or lower(payload ->> 'actor_username') = lower('ACCOUNT_EMAIL')
               or lower(payload -> 'traits' ->> 'user_email') = lower('ACCOUNT_EMAIL')) as sign_in_log,
          (select count(*) from admin.deletion_log where target_id = 'ACCOUNT_ID') as logged;
   ```

7. **Mail.** In the admin account's inbox, delete their requests and feedback (search their address). Reply that it's done, with the list of what we can't erase (below), then delete that thread too.

**What `admin.hard_delete_account` removes.** Deleting the `auth.users` row cascades to their sign-ins, profile, own address, lists (gifts, the claims on them, links to them), people (hidden ones too), and everything the concierge keeps: settings, budgets, occasions, captures, facts, questions, saved gifts, ideas, rounds, orders and their addresses, reactions, messages and emailed buttons. Their Zinc secrets leave Vault with their settings row. `admin.deletion_log` keeps ids, who asked and why. Step 4 clears what doesn't cascade: names on claims, shared addresses on other people's finished orders, and Supabase's sign-in records.

**What stays with other accounts:** what they typed or copied about this person. That's their entry for the person, facts, and ideas and saved gifts copied from the list. If the person asks for that too, follow **Erase what's kept about someone with no account**. Gift messages other people wrote are kept (owner, 2026-11-25).

### Erase a person from an account

Get the person's id, hidden ones included:

```sql
select id, name, deleted_at, created_at from public.people where user_id = 'ACCOUNT_ID' order by name;
```

1. **Hide them**, if they aren't yet, which cancels held gifts:

   ```sql
   update public.people set deleted_at = now() where id = 'PERSON_ID' and deleted_at is null;
   ```

2. **Wait for gifts on their way** (must be empty; a delivered gift whose news was lost is marked as in step 2 above):

   ```sql
   select o.id, o.status, o.updated_at
   from concierge.orders o join concierge.gift_rounds r on r.id = o.round_id
   where r.person_id = 'PERSON_ID' and o.status in ('held', 'placing', 'unconfirmed', 'placed', 'shipped');
   ```

3. **Save the list of files.** Captures are named after the capture, not the person, so afterwards nothing says which were theirs:

   ```sql
   select 'person-photos' as bucket, name from storage.objects
    where bucket_id = 'person-photos' and name like '%/PERSON_ID/%'
   union
   select 'person-photos', photo_path from public.people where id = 'PERSON_ID' and photo_path is not null
   union
   select 'captures', screenshot_path from concierge.captures where person_id = 'PERSON_ID' and screenshot_path is not null
   union
   select 'captures', m.image_path from concierge.inbound_messages m
    join concierge.captures c on c.id = m.capture_id
    where c.person_id = 'PERSON_ID' and m.image_path is not null;
   ```

4. **Erase the rows.** `requested_by` is `account holder`, or `the person` for a request from outside.

   ```sql
   do $$
   declare v_person uuid := 'PERSON_ID';
   begin
     perform 1 from concierge.gift_rounds where person_id = v_person order by id for update;
     if exists (select 1 from concierge.gift_rounds where person_id = v_person and locked_until > now()) then
       raise exception 'A round is being worked on. Wait and run this again.';
     end if;
     if exists (select 1 from concierge.orders o join concierge.gift_rounds r on r.id = o.round_id
                 where r.person_id = v_person
                   and o.status in ('held', 'placing', 'unconfirmed', 'placed', 'shipped')) then
       raise exception 'A gift is still being ordered or on its way.';
     end if;
     -- These only lose their link when the person goes, so they're deleted here.
     delete from concierge.inbound_messages m
      where m.matched_person_id = v_person
         or m.capture_id in (select id from concierge.captures where person_id = v_person);
     delete from concierge.notifications where person_id = v_person;
     perform admin.hard_delete_person(v_person, 'account holder', 'erasure request');
   end $$;
   ```

   The rest cascades: occasions, budgets, captures, facts, questions, saved gifts, ideas, rounds, orders, order addresses, reactions and the link to their list. `cost_events` keep the cost without its idea run or order.

5. **Delete the files** in Dashboard > Storage, as in step 5 above: in **person-photos** the folder `ACCOUNT_ID/PERSON_ID`, and in **captures** each saved name.

6. **Check:** the saved names no longer come back from `storage.objects`, and this gives `0, 1`:

   ```sql
   select (select count(*) from public.people where id = 'PERSON_ID') as people,
          (select count(*) from admin.deletion_log where target_id = 'PERSON_ID') as logged;
   ```

7. Delete the mail, as in step 7 above. An emailed note that hasn't been filed to anyone isn't linked to a person; it's cleared once its buttons expire (`inbound_link_hours`, three days) and the next tick runs, so within four days.

### Erase what's kept about someone with no account

People are saved under any name ("Mom"), so we can only look for what we're told, and we say so. Put what they gave us in place of `THEIR_NAME`, `THEIR_STREET` and `THEIR_PHONE`, leave the rest as `none-given` (never empty, which matches everyone), and set the birthday's month and day if given. A phone can be saved with or without punctuation: try both. Double any apostrophe (`O'Brien` becomes `O''Brien`). It reads every account, so run it only for a request.

```sql
with asked as (
  select '%' || 'THEIR_NAME' || '%' as who, '%' || 'THEIR_STREET' || '%' as street,
         '%' || 'THEIR_PHONE' || '%' as tel, 0 as birth_month, 0 as birth_day
), kept (found_in, id, user_id, words) as (
  select 'person', id, user_id, concat_ws(' ', name, recipient_first_name, recipient_last_name,
         address_line1, address_line2, city, zip, phone, notes) from public.people
  union all select 'account', u.id, u.id, concat_ws(' ', u.email, u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name',
         p.display_name, p.phone, c.buyer_phone)
    from auth.users u left join public.profiles p on p.id = u.id left join concierge.accounts c on c.user_id = u.id
  union all select 'account address', user_id, user_id, concat_ws(' ', recipient_first_name, recipient_last_name,
         address_line1, address_line2, city, zip, phone) from public.account_addresses
  union all select 'order address', order_id, user_id, concat_ws(' ', recipient_first_name, recipient_last_name,
         address_line1, address_line2, city, zip, phone) from concierge.order_addresses
  union all select 'gift message', id, user_id, gift_message from concierge.orders
  union all select 'capture', id, user_id, concat_ws(' ', source_url, page_title, text_excerpt, note) from concierge.captures
  union all select 'emailed note', id, user_id, concat_ws(' ', subject, body) from concierge.inbound_messages
  union all select 'fact', id, user_id, value from concierge.profile_facts
  union all select 'answer', id, user_id, concat_ws(' ', prompt, answer) from concierge.questions
  union all select 'saved gift', id, user_id, name from concierge.saved_gifts
  union all select 'gift idea', id, user_id, concat_ws(' ', title, reason) from concierge.gift_ideas
  union all select 'reaction', id, user_id, concat_ws(' ', note, fact_value) from concierge.reactions
  union all select 'rejection', id, user_id, reason_text from concierge.rejections
  union all select 'list title', id, owner_id, title from lists.lists
  union all select 'list gift', i.id, l.owner_id, i.name from lists.list_items i join lists.lists l on l.id = i.list_id
  union all select 'claim', item_id, claimer_id, claimer_name from lists.gift_claims
  union all select 'revealed gift', a.id, a.claimer_id, concat_ws(' ', a.name, a.claimer_name) from lists.archived_gifts a
)
select k.found_in, k.id, k.user_id, left(k.words, 200) as words
from kept k, asked
where k.words ilike asked.who or k.words ilike asked.street or k.words ilike asked.tel
   or (k.found_in = 'person' and exists (
         select 1 from concierge.occasions o
         where o.person_id = k.id and o.kind = 'birthday'
           and o.month = asked.birth_month and o.day = asked.birth_day))
order by 1, 2;
```

It can't look inside pictures (photos, screenshots), and doesn't look at product links, tracking details, or a birth year.

1. Show the owner the matches. A name alone is never enough. If it isn't clearly them, erase nothing and say we couldn't find them.
2. **A whole person:** follow **Erase a person from an account**, with `'the person'` as who asked. That account loses its gift history for them, and its owner is told (step 4; owner, 2026-11-25).
3. **Only mentioned:** a capture, fact, saved gift or emailed note is its own row, so delete that row (and a capture's or note's file, as above). Clear the text of an answer, rejection, or idea's reason; on a reaction, clear `fact_category` and `fact_value` together. A claim's name becomes `'Someone'`. A gift message stays (owner, 2026-11-25): it goes only with the person or account it belongs to. Ask the account's owner to change a list's title or gifts, or their own address. An order address goes only once its order is finished: delete the `order_addresses` row and set the order's `ship_city` and `ship_state` to `''`. `admin.deletion_log` has no kind for these, so note the date and row ids on the ticket.
4. Email the account holder that the person (or detail) was erased because that person asked, and that no more gifts will be bought for them.
5. Tell the person who asked that it's done, or that we found nothing, without saying whose account it was.
6. If they also have an account, that's **Erase an account**. Claims made signed out carry only the name they typed, with no account, so they're found here.

### What these steps can't reach

| Copy | What happens to it |
|---|---|
| Emails already delivered | In the recipient's inbox; nothing we can do |
| Resend | Sent mail and received notes stay in its logs: 30 days on the free plan (`design/spikes/email.md`). **[Verify]** that bodies go then too, and whether support deletes sooner |
| Vercel logs | Ids only (E6); expire on Vercel's schedule |
| Supabase's platform logs | Sign-in events can hold the email and internet address, and the SQL above is logged with the ids and search words in it. **[Verify]** how long they're kept |
| `auth.audit_log_entries` | Step 4 deletes this account's rows, as the local `postgres` role may. **[Verify]** on dev that the hosted role may too; nothing expires them otherwise |
| Backups | Supabase's free plan keeps none. Our own nightly backups ([gifts-af/giftsaf-backups](https://github.com/gifts-af/giftsaf-backups)) keep the database for 35 days and files for 8, then GitHub deletes them. Restoring one brings the data back: erase it again from `admin.deletion_log` |
| Zinc and the store | Keep orders they filled. The account holder asks them; a shared address may show in the buyer's own Zinc account (T61) |
| AI Gateway and Anthropic, Cloudflare | Keep what their own terms say |
| A list photo at its public address | Can stay in the network's cache for a while after the file is deleted. **[Verify]** for how long |
| Google | The contacts token is never stored. Signing in with Google can leave its token in `auth.flow_state`, which step 4 clears. Google keeps its own record of the sign-in; they can remove GiftsAF in their Google account |
| Browsers | The extension's session and any list draft, until they sign out or clear it |
| What other accounts typed or copied about them | Stays theirs: their entry for the person, facts, ideas and saved gifts. Erased only on a separate request, for what we're told to look for. Gift messages are kept |

## Google verification

**Why we ask for `https://www.googleapis.com/auth/contacts.readonly`** (**submitted for Google's review on 2026-11-25**, a trimmed version of this, with the demo video https://youtu.be/0SwsB4HAJnE, unlisted on the GiftsAF YouTube channel of the admin account; **approved on 2026-11-27**: Google's email came at 2:18 PM ET, and the owner confirmed the import ran without the warning that evening. Any new scope or consent-screen change needs a new review):

> GiftsAF reminds people of birthdays and helps them choose and ship gifts. "Import from Google Contacts" lets a signed-in user pick the people they buy for instead of typing them in. It needs the names, nicknames, birthdays, postal addresses and photos of the user's own saved contacts, to list them for the user to tick, set up birthday reminders, and have an address for a gift.
>
> Reading saved contacts uses the People API's `people.connections.list`, which accepts only `contacts` and `contacts.readonly`. We use the read-only one. `contacts.other.readonly` covers "other contacts" instead of saved ones, and the `user.*` and `profile.*` scopes cover the user's own profile. Without this scope the import can't work; people would type everyone in by hand.
>
> Contacts are read in the user's browser, only after they press the button and agree on Google's screen. The access token never reaches our server and is never stored, and the browser revokes it as soon as the read ends, whether or not it worked. The user ticks contacts; only those are sent to our server and saved, privately to their account. Unticked contacts never leave the browser. Our server then copies the ticked contacts' photos from Google's photo host, without the token. We don't sell the data or use it for ads.

Checked against `apps/web/app/people/import/google-contacts.ts` on 2026-11-25: it asks for `names,nicknames,birthdays,addresses,photos`, and revokes the token in a `finally`. Google's [People API reference](https://developers.google.com/people/api/rest/v1/people.connections/list) lists the two scopes. The Limited Use sentence on the privacy page is the example in Google's [verification FAQ](https://support.google.com/cloud/answer/13463817), with our name in it.

## Zinc ordering (ALL-32, ALL-30)

Approved gifts are bought through Zinc, and every buyer pays by card (**Card payments** below). Until 2026-12-05 a buyer could instead connect their own Zinc account and pay from its wallet; that path was removed (planning 72), and old wallet orders are kept only as history. The original spec: [design/plans/ALL-32-zinc-connection.md](plans/ALL-32-zinc-connection.md).

**Environment variables** (listed in `apps/web/.env.example`; set per environment in Vercel):

| Variable | What it does |
|---|---|
| `ZINC_ENV` | `test` (Zinc's sandbox: the key is issued without the Allow step) or `live` (the real sign-in and Allow). Anything else, or unset, turns buying off in that environment. |
| `ZINC_API_BASE` | Zinc's API address. No fallback. |

**Settings** (rows in `concierge.app_settings`; change them in the Supabase SQL editor as the admin account, no deploy needed):

| Key | Default | What it does |
|---|---|---|
| `zinc_ordering_enabled` | 0 | Kill switch for buying. 1 lets orders go to Zinc, 0 holds them as paused. See "Stop all ordering". |
| `order_price_margin_pct` | 10 | Percent above an idea's estimated total that an order's max price may reach. |
| `hold_reminder_days` | 7 | Days before the ship-by deadline that a held gift gets its reminder email. |
| `hold_final_days` | 2 | Days before the deadline that a held gift gets its final email. |
| `zinc_timeout_ms` | 15000 | How long one Zinc call may take before it counts as timed out. |
| `zinc_retry_attempts` | 3 | Quick retries of a Zinc call that failed with a network error or 5xx. |
| `zinc_retry_base_ms` | 1000 | First retry delay; it doubles each time, with jitter. |
| `zinc_place_budget_ms` | 45000 | Time one run (a daily tick, a webhook or an address save) may spend starting Zinc orders, shared by every round it places; later ones wait for the next run. Keep it well under the 300 s `maxDuration` of the routes and pages that place (a request in flight can add `zinc_timeout_ms` × `zinc_retry_attempts`). |
| `placing_stale_minutes` | 30 | Minutes an order may stay "placing" before the sweep looks it up at Zinc. |

### Zinc on each environment

- **Local, `dev` and previews:** set `ZINC_ENV=test` with Zinc sandbox keys (`zn_test_`); sandbox orders cost nothing. Local `supabase/seed.sql` turns ordering on; on `dev` switch it on by hand.
- **Production:** set `ZINC_ENV=live`, with the live keys under **Card payments**.
- **How we see it working:** the events `order.place_result` and `zinc.order_settled` in the Vercel logs, and the order in the owner's Zinc dashboard.

### Stop all ordering

**You see:** something is buying wrongly, or Zinc is having a bad day. **Do this** in the Supabase SQL editor (as the admin account):

```sql
update concierge.app_settings set value = '0' where key = 'zinc_ordering_enabled';
```

- Approved gifts are held as `paused`, and nobody is emailed.
- A held gift that reaches its deadline while ordering is off gets the "that's on us" email (`missed_on_us`), never "skipped".
- A run already in progress finishes the orders it has started; the switch is checked at the next order it begins.
- Set the value back to `'1'` and the held gifts are placed on the next daily tick, with no user step.

### Unconfirmed orders

**You see:** the event `order.unconfirmed`. We sent an order to Zinc and Zinc has no record of it, so we don't know if it was bought. The gift stays live (it can't be bought twice).

1. Open Zinc's dashboard for the owner's Zinc account (the one `ZINC_CONNECT_API_KEY` belongs to) and find the order by our `order_id` in its metadata (the id in the event).
2. If it exists, settle it as placed. If it doesn't, settle it as failed:

   ```sql
   select concierge.settle_order('USER_ID', 'ORDER_ID', 'placed', null, '{"provider_order_id": "ZINC_ORDER_ID"}');
   select concierge.settle_order('USER_ID', 'ORDER_ID', 'failed', 'failed', null);
   ```

3. The customer is emailed automatically on the next tick ("ordered", or "we couldn't buy it" when the round has already closed).

A card order settled as `failed` gets **Try this gift again** on its fix page (below), which buys the same gift once more with one tap. So settle it as failed only when Zinc has no order at all.

### Alerts (events with `alert: true`)

| Event | What it means | What to do |
|---|---|---|
| `order.shared_address_notice_failed` | The email asking a list owner to check their saved address, after a store couldn't use it, was refused, or finding the owner failed. The buyer has already been told. | Nothing, if it clears: the daily tick tries again. If it repeats, check Resend (status, key, a bounced address). |
| `order.shared_address_notice_abandoned` | That email kept being refused for `check_address_retry_days`, so we stopped and deleted the rejected address. The owner was never told. | Tell the owner yourself if you can. Check Resend for why their address is refused. |
| `order.sweep_skipped` | The sweep that looks up stuck "placing" orders couldn't run: `no_key` (the key is missing) or `env_mismatch` (`ZINC_ENV` differs from the environment the key was made in). | Fix `ZINC_ENV` for the environment, and set `ZINC_CONNECT_API_KEY` on it (**Card payments**). The orders stay "placing" until then. |
| `zinc.connect_unauthorized` | A card order couldn't be sent because of our side, not the buyer's card: the app Zinc key is missing or refused, or Zinc reports an account problem (`card_verification_required` on a new Zinc account, `stripe_error`). The round is held as paused; the buyer isn't asked to do anything. `reason` or `code` says which. | Check `ZINC_CONNECT_API_KEY` on that environment and the Zinc account's Connect page (Stripe still connected, account age). The held gifts place on a later tick once it's fixed. If it can't be fixed soon, follow **Stop card payments**. |
| `zinc.unknown_order` | Zinc sent an event to the app webhook for an order we don't have. Often a test-key order posting to production's webhook (assumption A6). | If `provider_order_id` is a test order, nothing; move dev to its own Zinc account if it repeats. Otherwise treat it like `zinc.webhook_unmatched` above, using the owner's Zinc dashboard. |
| `order.over_max_charge` | Zinc charged a card more than the "Most you'll pay" shown at approval (`final_charge_cents` above `max_charge_cents`). Likely an Amex or non-US card fee above `card_fee_bps`, or assumption A2 being wrong. | Refund the difference from the Stripe dashboard and tell the buyer. Then fix the fee settings or `chargeCents` before more card orders. The health email lists these orders every day for `over_max_charge_days` (7) after they're placed, so a missed email doesn't lose one. |
| `order.sweep_failed` | Looking up a stuck "placing" order at Zinc failed (Zinc down, an answer we couldn't read, or our database). `kind` and `code` say which. | Nothing if it clears on the next tick (the sweep runs every tick and never resends). If it repeats for the same `order_id`, check Zinc's status and the app key; if Zinc can't find the order, follow **Unconfirmed orders**. |
| `order.unconfirmed` | The sweep looked up an order stuck "placing" and Zinc has no record of it, so we don't know if it was bought. The buyer has been told "we're confirming your gift". | Open the owner's Zinc dashboard, find the order by our `order_id` in its metadata (the `order_id` in the event), and settle it with `concierge.settle_order` as placed or failed (**Unconfirmed orders** above). The buyer is emailed on the next tick. |
| `zinc.webhook_unmatched` | Zinc sent an order event we can't tie to any order of ours, and Zinc says it has no such order for the app key (or the order carries no reference). `zinc_event` isn't logged, so find the event in the owner's Zinc dashboard by `provider_order_id`. What it means depends on the event: **placed or failed**, the buyer's order may be stuck "placing" or "unconfirmed"; **cancelled**, the store cancelled a gift and Zinc refunded the buyer, who hasn't been told; **a tracking event** (tracking, shipped, estimate, delivered), only where a gift is was missed. | **Placed or failed:** settle ours with `concierge.settle_order` as placed or failed (**Unconfirmed orders** above). **Cancelled:** find our order (the buyer's rounds, by gift and date), then run `select * from concierge.store_cancel_order('<user_id>', '<order_id>', current_date, <refund in cents, or null>);`. Before the ship-by date the next look emails the buyer with the fix link; on or after it the next daily news run tells them. **A tracking event:** usually nothing. If it was a delivered event and the round's other gifts have arrived, run `select * from concierge.mark_delivered('<user_id>', '<order_id>', 'zinc');` and the tick sends the delivered email. |
| `tracking.news_failed` | The daily tracking summary (late, back-on-time or store-cancelled news) for one buyer couldn't be sent: the email was refused, or claiming or sending it threw. The keys are given back, so nothing is lost. (A failed gift lookup is `tracking.news_run_failed` instead.) | **Order tracking** below, "News isn't going out". |
| `tracking.news_release_failed` | The summary failed and then giving the claimed keys back failed too, so those gifts won't be told on the next run. | **Order tracking** below, "News isn't going out", step 4. |
| `tracking.news_run_failed` | The whole daily news step threw before it could look at buyers (a setting or the database). No news went out that day. | **Order tracking** below, "News isn't going out". |
| `tracking.delivered_email_failed` | The "your gifts arrived" email was refused or couldn't be built, from a Zinc `delivered` event, the buyer's "Mark as arrived" tap, or the daily retry. | **Order tracking** below, "Delivered email isn't going out". |
| `tracking.delivered_retry_failed` | The tick's retry of unsent delivered emails threw before it could try any. | **Order tracking** below, "Delivered email isn't going out". |
| `round_skip_email_failed` | A held gift's round closed at its deadline and the "skipped" email that followed was refused. It is sent once, best effort: the round is already closed, so nothing retries it. Since ALL-116 it goes only when no gift failed: a failure found at closing gets the "we couldn't buy it" email instead. | Check Resend. Then tell the buyer by hand that the gift wasn't bought and nothing was charged for it (`round_id` and `user_id` are in the event). |
| `round_deadline_email_held_open` | The same, and the deadline has already passed, so the round stays open to keep retrying. | Fix the email problem (Resend status, key). It closes itself once the email goes. |
| `round_store_cancelled_email_failed` | At a round's deadline, the email saying the store cancelled a gift (and the money is back) was refused or threw. The keys are given back and the round stays open, so the next look tries again; a refusal while the round was already closing leaves it to the daily news run instead. | Check Resend (status, key, a bounced address). Nothing else if it clears on the next look. If the deadline has passed and it repeats, it also raises `round_deadline_email_held_open`: follow that row. |
| `round_failure_email_failed` | The email telling the buyer that a gift (or several) couldn't be bought was refused (ALL-116). Nothing is lost: the failures go back to untold, the round's other work (placing a held gift) still runs, and the next look sends it. If the round closes first, the "we couldn't buy it" email tells them instead. | Nothing if it clears on the next look. If it repeats for the same `round_id`, check Resend (status, key, a bounced address). |
| `order.ordered_email_failed` | The "your gift is ordered" email failed, one line per gift it named (one email per round, T122). With `kept: true` and `order_ids`, the refused email's keys couldn't be given back, so those gifts won't be retried. | Check Resend. It is retried on the next tick. With `kept: true`, delete those `ordered:<order id>` rows in `round_sends` to retry. |
| `order.ordered_told` | One "ordered" email went out; `order_ids` are the gifts it named (T122). | Nothing. |
| `order.ordered_waiting` | A placed gift's "ordered" email is held for the round's gifts still being placed (T122); `queued` says whether the delayed job went on the queue (`delay_minutes`). Without it the tick sends it once the wait is over. | Nothing. |
| `order.ordered_wait_queue_failed` | (alert) The held email's delayed job couldn't be queued, so the confirmed gifts wait for their sibling or the next morning's tick. | Check the queue. To send now, run the tick's retry or wait for the sibling to settle. |
| `order.ordered_wait_unreadable` | `ordered_email_wait_minutes` couldn't be read, so the "ordered" email went at once without waiting for gifts still being placed. | Check the row exists. |
| `order.failed_late_email_failed` | The "we couldn't buy it" email failed. It tells every failure the buyer hasn't heard about once a round has closed, in one email: a gift still placing at the deadline that failed, an unconfirmed one settled as failed, or a failure untold when the round closed (the deadline, the cancel link, the person removed or the occasion turned off). | Check Resend. It is retried on the next tick until it goes. |
| `ideas.not_configured` | A round's idea run couldn't start because the AI Gateway or Zinc isn't set up on this environment. No run is counted and nothing is spent, so without this the round would wait silently until it skips at its deadline. The event carries `round_id`, `user_id` and `person_id`. | Ideas can't run on this environment: set `AI_GATEWAY_BASE`, `AI_GATEWAY_API_KEY`, `ZINC_API_KEY` and `ZINC_API_BASE` on it (Vercel environment variables, then redeploy), or turn `idea_engine_enabled` off (**Gift idea engine** below). |
| `ideas.zinc_unauthorized` | Zinc refused the app's own key on at least one product lookup in an idea run (Amazon's or a list gift's; the Walmart fallback's calls never raise it, T125). A run that kept nothing because of it ends `failed`. Buyers get fewer ideas, or none, until it's fixed. | Check `ZINC_API_KEY` on that environment (it must be the app's key, T17, not a user's) and the app account's balance in Zinc's dashboard. The round tries again on a later tick. |
| `round.ideas_restore_failed` | Bringing a round's rejected ideas back failed, so its buyer gets the no-ideas email instead. | Check that migration 20261127140000 is applied on that environment and that the database is up. The ideas aren't lost: until the no-ideas email goes, the next tick tries again. To stop the attempts, set `restore_rejected_ideas_enabled` to 0. |
| `round_fanout_send_failed` | The tick couldn't hand some due rounds to the queue (`count` of them), even after one retry. They stay due, so the next tick tries again. | **Round fan-out** below, "Sends are failing". |
| `round_job` with `alert: true` and `result: "failed"` | **This is the alert.** A job failed before it claimed any round: the wiring (Zinc or email setup, an environment variable) or a setting it reads first (`round_fanout_enabled`, `round_engine_enabled`, the schedule settings, `zinc_place_budget_ms`). It is redelivered, up to `maxDeliveries` (3); `delivery_count` says which try, and the error's `name`/`code` say what threw. A `round_job` with `result: "failed"` and no `alert` is a step failing after the claim: a log, not an alert (see the runbook). | **Round fan-out** below, "A job failed before it claimed". |
| `round_job` with `reason: "bad_signature"` | The job route got a message whose signature doesn't check. It ran nothing and acknowledged the message. | **Round fan-out** below, "Bad signature". |
| `ideas.daily_limit_reached` | A round's idea run was refused because today's `idea_round_runs_per_day` is used up. Nothing failed; the round waits for tomorrow's tick. | **Round fan-out** below, "Daily limit reached". |
| `ideas.ondemand_limit_reached` or `capture.read_limit` with `limit: "total"` and `alert: true` | Everyone together used up today's on-demand Suggest ideas (`idea_ondemand_runs_per_day_total`) or capture reads (`capture_reads_per_day_total`). Until midnight UTC nobody can suggest ideas, or captures are saved unread. With `limit: "user"` (no alert) one account reached its own cap, which is working as meant. | **Daily spend limits** under **Round fan-out** below. |
| `morning.send_uncertain` | The combined morning email (T129) may or may not have gone (a network error, a Resend 5xx or a 409, twice, with the same Idempotency-Key), so its `round_sends` rows stay held under `batch_id`. The buyer may be missing their reminders. | The rows have no provider id, since Resend never answered. In Resend's Emails list, look for an email to that buyer (find their address from `user_id` in the Supabase dashboard) around the event's time. If it didn't go: `select concierge.release_held_send(round_id, step, held_batch) from concierge.round_sends where held_batch = '<batch_id>';` and the next tick sends each one separately. If it went: `update concierge.round_sends set held_at = null where held_batch = '<batch_id>';`. |
| `morning.stuck` | Round emails have waited longer than `morning_email_stuck_minutes` (60) for the morning email: its job never ran or couldn't finish, so the buyer hasn't been told. | Check the `round-jobs` queue and the job's logs for that buyer (`round_job` with `kind: "morning"` and `user_id`). The tick checks once a day, so this fires at the next morning's tick. Then give the rows back to the next tick: `select concierge.release_held_send(round_id, step, held_batch) from concierge.round_sends where held_at < now() - interval '60 minutes';` (a null `held_batch`, a row no job claimed, works too). A plain skip's round never runs again, so for a `skipped` row clear `held_at` instead and tell the buyer by hand if it matters. Or set `morning_email_enabled` to 0 while you look. |
| `ideas.no_credit` | An idea run found the AI Gateway credit gone (a 402) before any AI reply was paid for. The run isn't counted and the buyer isn't emailed: the round waits. With fan-out off the tick starts no further idea run; with fan-out on each due round's job starts its own run, so expect one of these (or `ideas.daily_limit_reached`) per due round, up to `idea_round_runs_per_day` runs a day. The event carries `round_id` and `user_id`. The next 14:00 UTC health email says the same. | **AI credit** under **Health email** below: top up by hand, since auto top-up is off. |
| `reactions.run_failed` | The daily step that closes answered rounds and asks how gifts went over threw: a setting or the database, or the close itself (the asking still ran first). Nothing was lost; the next tick tries again. | **Gift reactions** below, "Reactions aren't going out". |
| `reactions.ask_failed` | One round's "how did it go?" email failed at `phase` `claim`, `read`, `send` or `forget`. The key is given back, so the next tick asks again until the round's close date. | **Gift reactions** below, "Reactions aren't going out". |
| `tick.heartbeat_failed` | Writing the tick's heartbeat row (or a job adding its failure to it) failed. The tick or job itself is unaffected. | Nothing if it's one-off. If it repeats, check the database; the health email's "tick didn't finish" line can then be wrong for that day. |
| `health.send_failed` | Resend refused the owner's health email. The route answers 500. | Check Resend (status, key, a bounced inbox). The next day's check sends again; read `concierge.health_snapshot` by hand meanwhile. |
| `cost.record_failed` | A cost wasn't recorded (the client, the timeout setting or the write failed). The user's action went through. | **Cost tracking** below. |
| `health.costs_failed` | The Monday costs read failed; the email says so. | **Cost tracking** below. |

Log-only alerts (rows above with no health-email line) need the Vercel logs, and Vercel Hobby keeps them about an hour (ALL-135, T130), so look within the hour one fires. The health email doesn't depend on logs: it reads the database and the vendor balances.

### Rolling back ALL-116 (failure emails)

Code and migration ship together. If the code is rolled back with Vercel's instant rollback, the older engine runs on the new schema and keeps working. Nothing needs undoing.

**What the buyer may see:** the older engine doesn't read the new `fail:<order id>` keys, so while it runs, a round whose failure was already told can get the older single failure email again. Rolling forward sends no repeats: `untold_failures` counts an older `fail:<n>:notice` key as telling every failure that happened before it. Rounds are off on production until ALL-29 (decision 53), so only test and admin buyers can see a repeat. **[Claude's call]**

### Rolling back ALL-120 (base budget)

Vercel's instant rollback brings back the old budget section, which can't show or clear a base budget, while `round_candidates` keeps using it. After the rollback, run `delete from concierge.budgets where occasion_kind = 'any';` on the database. This deletes base budgets people typed, for good, which is fine before launch. Occasion budgets are untouched (T73).

## Card payments (ALL-98)

Card buyers save a card on Stripe's page once, and each gift is one charge through Zinc Connect: the gift plus the GiftsAF fee. Spec and plan: [design/plans/ALL-98-card-payments.md](plans/ALL-98-card-payments.md); design T101; decisions planning 59, 61, 66. **On production since 2026-11-29** (`connect_enabled` = 1): the owner's account first (launch step 1), then everyone else and every new account (step 2), except accounts still on the wallet path (plan Task 10; **Launch day** below).

**Environment variables** (in `apps/web/.env.example`; set per environment in Vercel; never the same key on two environments):

| Variable | What it does |
|---|---|
| `STRIPE_SECRET_KEY` | Our Stripe account's secret key. `sk_test_` only with `ZINC_ENV=test`, `sk_live_` only with `live`; any other mix turns card saving off. |
| `ZINC_CONNECT_API_KEY` | The Zinc key that places every card order, on the owner's Zinc account. Its prefix must fit `ZINC_ENV` (`zn_test_` with `test`). It can only create an order that carries the card `payment`. |
| `ZINC_CONNECT_WEBHOOK_SECRET` | The secret Zinc signs card-order events with, at `/api/zinc/webhook/app`. |

**Settings:** `connect_enabled` (the switch), `zinc_fee_cents` 100, `card_fee_bps` 290, `card_fee_fixed_cents` 30, `fee_part_ai_cents` 65 and `fee_part_running_cents` 35 (the margin is their sum), `stripe_timeout_ms`, `card_session_minutes`, `fee_label`, `fee_pricing_note`, `over_max_charge_days` 7 and `card_hold_alert_days` 5 (the health email's card rows). Fees are saved on each order when it's approved, so a change only affects later approvals.

### Stop card payments

```sql
update concierge.app_settings set value = '0' where key = 'connect_enabled';
```

No card order is placed and Add a card is hidden; held card gifts read "paused" and nobody is asked for a card. Orders already sent settle as usual. `zinc_ordering_enabled` = 0 still stops all ordering.

**To stop all spending, not only buying** (fraud, an outage), also turn off the idea engine: card holders' paid features don't read `connect_enabled`, so their rounds and on-demand ideas would otherwise keep spending (T103, owner 2026-11-29).

```sql
update concierge.app_settings set value = '0' where key = 'idea_engine_enabled';
```

**Since step 2 (2026-11-29) every account pays by card, so this stops all buying on GiftsAF**, with no wallet to fall back on. It stays on; it's the escape hatch for real trouble (wrong charges, a Stripe or Zinc outage, fraud), and needs no deploy. The owner accepted that it's all or nothing (2026-11-29).

### Before the first real card order

1. The owner's wallet orders are delivered or closed; the owner disconnects Zinc in Settings.
2. Set the app webhook on that Zinc account to `https://giftsaf.com/api/zinc/webhook/app` and check it with `GET /webhooks/endpoint`.
3. The Zinc account's wallet stays funded with auto top-up on (planning 66 (3) as revised, owner 2026-11-29): every live Zinc lookup costs 1¢ from it, so idea runs need it. Card orders always carry the card payment, and the app key refuses any order without one.
4. In Stripe's dashboard (owner, as the account holder; these are account settings the API can't set for us):
   - **Radar:** a rule that blocks cards from outside the US (planning 66).
   - **Statement descriptor:** `GIFTSAF` (Settings > Public details).
   - **Business name:** `GiftsAF` (Settings > Business details). It shows in Stripe's terms text and receipts; the app also sets it on the card page itself.
   - **Public details:** a support email that receives mail, and links to the terms and privacy pages, so Checkout can show them.
   - **Branding** (Settings > Branding): icon and logo from the yellow gift-tag art (the same images the app passes: `https://giftsaf.com/apple-icon` and the email logo), brand colour `#0f766e`, accent colour `#0f766e`. These cover receipts and emails; the card page gets the app's own per-visit settings either way.
   - **Payment methods:** Link off, so it can't offer to save the card to Link even though the app asks for cards only.

**What the app sets on each visit to Stripe's card page** (Checkout `branding_settings` and session options, no dashboard step): business name `GiftsAF`, the gift-tag icon and logo by URL, button colour `#0f766e`, white background, rounded corners, the font closest to ours, our consent text, cards only, setup mode.

### Launch day: the first real card order

**Done (2026-12-03); kept as a record.** The wallet steps and functions it names (`switch_account_to_card`, disconnecting Zinc in Settings) were removed with the wallet path on 2026-12-05 (planning 72).

Step 1 of the launch (planning 66): the owner's account alone moves to card, the owner buys one real gift under $25, and nobody else changes until it passes. Do these in order; stop at the first one that fails. Times are whatever suits the owner: there's no tick window to avoid before real users.

**What gates it (and what doesn't).** Taking money needs us off **Vercel Hobby**, which is for non-commercial use only. **Done 2026-11-28:** the GiftsAF team moved to Vercel Pro. **Reversed 2026-12-20 (T130):** card payments are off (`connect_enabled` 0) and the team is back on Hobby; switching cards back on means moving to Pro first. **Making the repo private (ALL-75) does not gate it.** Nothing secret is in the repo; ALL-75 ties the two together only because a private org repo can't deploy on Hobby. The repo stays public as a showcase until the public launch (owner). Also needed first: the owner's live Stripe account (done, sole proprietorship in the owner's name) and a support inbox that receives mail (Public details, step 4).

**Owner's calls for step 1 (2026-11-29):**
- **Support email** on Stripe is `support@giftsaf.com` (2026-11-30). Mail to giftsaf.com addresses goes through ImprovMX (free plan, root MX); see Mail on giftsaf.com.
- **Terms link** on Stripe: none at first, because there was no terms page. `https://giftsaf.com/terms` exists since ALL-193; adding it is an owner step when the concierge opens (below). Privacy is linked.
- **The US-only Radar rule is off** (planning 67): it needs paid Radar (the account is on Radar Lite), and the owner wants it only once card fraud is a real problem.
- **The Zinc wallet stays funded, with auto top-up on** (owner, 2026-11-29, ALL-193 decision 4): below $50 it adds $100, at most $500 a day. Every live Zinc Data API lookup costs 1¢ from it, so idea runs need it. Trade-off accepted: an order sent without a card would spend wallet money instead of failing, up to that daily maximum. Card orders always carry the card payment.
- Done in the dashboard: statement descriptor `GIFTSAF`, public name `GiftsAF`, privacy URL, branding (icon, logo, `#0f766e`), Link off. Zinc's Stripe Connect shows Connected. (The Zinc wallet's auto top-up was off at first; it's on now, as above.)

1. **Wait for every one of the owner's wallet gifts to finish.** The loaf pan (order `48bd263a`) and any other wallet gift is delivered or closed: none held, placing, unconfirmed, placed or shipped (a gift on its way would send its tracking, cancel and refund events to the app webhook after step 3, which ignores wallet orders), and no failure unresolved. Also check that the owner's is the only account connected to Zinc (`select count(*) from concierge.accounts where zinc_connected_at is not null` is 1; on 2026-11-27 it was):
   ```sql
   select id, status, failure_type, resolved from concierge.orders
    where user_id = (select id from auth.users where email = 'aaron.aallen@gmail.com')
      and funding_mode = 'zinc_wallet'
      and (status in ('held', 'placing', 'unconfirmed', 'placed', 'shipped') or (status = 'failed' and not resolved));
   ```
   No rows means ready.
2. **The owner disconnects Zinc** in GiftsAF Settings > Paying for gifts. This removes the owner's wallet webhook from the Zinc account (a Zinc account has one webhook).
3. **Set the app webhook** on that Zinc account to `https://giftsaf.com/api/zinc/webhook/app`, signed with the secret in `ZINC_CONNECT_WEBHOOK_SECRET`. Check it with `GET /webhooks/endpoint` on the app key: the URL must be exactly that one. Production's env vars `ZINC_CONNECT_API_KEY` (live key, not `zn_test_`), `ZINC_CONNECT_WEBHOOK_SECRET` and `STRIPE_SECRET_KEY` (`sk_live_`) are set, and `ZINC_ENV=live`.
4. **The shared Zinc wallet** (Zinc dashboard): originally planned at $0 with auto top-up off; since 2026-11-29 it stays funded with auto top-up on (see the owner's calls above). Check auto top-up is on and the balance is above its $50 floor.
5. **Stripe dashboard checklist** (owner): everything under **Before the first real card order**, step 4 above: the US-only Radar rule, statement descriptor `GIFTSAF`, business name, public details with the support inbox, branding, Link off.
6. **Merge the step-1 PR** (the `20261201120000_card_launch_owner.sql` migration). Right before merging, repeat step 3's `GET /webhooks/endpoint` check. A green CI run doesn't mean the owner was switched (the migration only reports in its log), so after CI's `migrate` job on main, check it switched the owner and nobody else:
   ```sql
   select u.email, a.funding_mode from concierge.accounts a join auth.users u on u.id = a.user_id where a.funding_mode = 'connect';
   ```
   One row, the owner's. If it shows none, `select concierge.switch_account_to_card('aaron.aallen@gmail.com');` says why (`still_connected` or `wallet_order_open`) and switches once it's fixed. **If you disconnect Zinc again to fix `still_connected`, that deletes the account's one webhook, the app's included: redo step 3 and its check.** On dev the owner's dev account may switch too; turn `connect_enabled` on there or switch it back if dev approvals stop with `connect_off`.
7. **Turn ordering and card payments on.** Check `zinc_ordering_enabled` too: it's the kill switch for all buying, and on launch day (2026-11-29) it was still 0 from the wallet test, so the first card order was held as "Buying is paused". Before you set it to 1, check that no other account has a held order. Then the owner turns card payments on:
   ```sql
   update concierge.app_settings set value = '1' where key = 'connect_enabled';
   ```
8. **One real gift under $25 on the owner's card**, a gift the owner wants to give, agreed beforehand (the QA account never buys). Add a card on Stripe's page, come back, check the Buy page's "Most you'll pay", tap Buy now.
9. **Evidence checks** (post each on ALL-98):
   - The charge in Stripe is at most the "Most you'll pay" shown, and `orders.final_charge_cents` matches it (assumptions A2 and A7).
   - The Stripe payment settles, and its fees are as expected (who pays Stripe's fee: the open question in the plan).
   - Exactly one `card_fee` and one `zinc_order_fee` row in `concierge.cost_events` for the order.
   - The "ordered" email shows the gift, the GiftsAF fee and the charge, and no Zinc or balance.
   - Tracking events arrive on the app webhook (`zinc.order_settled`, then shipped and delivered), and no `zinc.unknown_order` or `zinc.card_event_on_buyer_webhook` alert fires.
   - For a shared address, no street shows to the buyer anywhere (T61).
   - The statement line reads `GIFTSAF` once it posts.
10. **If anything is wrong, turn it off** (**Stop card payments** above): `connect_enabled` 0. Orders already sent settle as usual; nobody else is on card yet. To put the owner back on the wallet once no card order is open: `update concierge.accounts set funding_mode = 'zinc_wallet' where user_id = …`, then reconnect Zinc in Settings, which replaces the app webhook (card orders then rely on the sweep until it's set again). Step 2, everyone else, waits for the owner's go-ahead (given 2026-11-29 before this passed, planning 66).

### Launch day, step 2: everyone else

**Done (2026-11-29); kept as a record.** `switch_everyone_to_card` and putting an account back on the wallet no longer exist (planning 72): the database now refuses any account or new order that isn't on card.

Step 2 of the launch (planning 66): every other account, Jim's included, moves to card, and new accounts start on card. **Owner, 2026-11-29 (planning 66, amended):** it may merge before the owner's first card order has finished. It's the `20261201120001_card_launch_everyone.sql` migration, which runs `concierge.switch_everyone_to_card()` once. That applies step 1's rule to each wallet account, so an account still on the wallet path keeps the wallet: connected to Zinc, or with a wallet order held, placing, unconfirmed, placed or shipped (a gift on its way still reports to its own webhook), or a wallet failure not yet dealt with.

1. **Before merging,** see who will stay on the wallet and why (read-only):
   ```sql
   select a.user_id, a.funding_mode,
          case when a.funding_mode = 'connect' then ''
               when a.zinc_connected_at is not null then 'still_connected'
               when exists (select 1 from concierge.orders o
                             where o.user_id = a.user_id and o.funding_mode = 'zinc_wallet'
                               and (o.status in ('held', 'placing', 'unconfirmed', 'placed', 'shipped') or (o.status = 'failed' and not o.resolved)))
                 then 'wallet_order_open'
               else 'ready' end as why
     from concierge.accounts a order by 2, 3;
   ```
   Before the merge, `ready` rows are the ones that will switch. On 2026-11-29 production had 9 accounts: the owner's on `connect` and 8 `ready`, none connected to Zinc.
2. **Merge the step-2 PR.** The migration only reports its counts in CI's log (`card launch step 2: {"switched": …}`).
3. **After CI's `migrate` job on main,** run the same query. Every `zinc_wallet` row must say `still_connected` or `wallet_order_open`. A `ready` row means it wasn't switched, or a wallet gift finished since; either way, run `select concierge.switch_everyone_to_card();`. The column default is now `connect`: `select column_default from information_schema.columns where table_schema = 'concierge' and table_name = 'accounts' and column_name = 'funding_mode';` gives `'connect'::text`.
4. **Later, the accounts that stayed behind:** once a skipped account's wallet gift is delivered, its failure is dealt with, or it disconnects Zinc in Settings, run `select concierge.switch_everyone_to_card();` again. It only touches wallet accounts that are now ready, and returns how many got each answer. **A `still_connected` account connected to the owner's Zinc account (the one the app's key is on) must not disconnect without redoing Launch day step 3 straight after:** disconnecting deletes that account's one webhook, the app's included, and card orders then get no tracking, cancel or refund events.

**Turning it off:** `connect_enabled` 0 (**Stop card payments**). Card accounts' held gifts then read "paused" and nobody is asked for a card. Putting an account back on the wallet means setting its `funding_mode` and the buyer connecting their own Zinc account, so the switch is the rollback; to have new accounts start on the wallet again, run `alter table concierge.accounts alter column funding_mode set default 'zinc_wallet';` and record it in a follow-up migration.

### Launch day: opening the concierge (ALL-193)

Passed so far: step 1's first real card order (2026-12-03, 7:24 PM ET) and step 2. This opens the concierge to everyone (**Concierge access** above). Do these in order; stop at the first one that fails.

1. **Before switching on,** check each of these:
   - ALL-207 (a Buy button everywhere GiftsAF can buy a gift) is merged and on production.
   - Card payments and ordering are on: `select key, value from concierge.app_settings where key in ('connect_enabled', 'zinc_ordering_enabled', 'idea_engine_enabled', 'concierge_open');` gives `connect_enabled` 1, `zinc_ordering_enabled` 1 and `idea_engine_enabled` 1, and `concierge_open` 0.
   - The Zinc wallet has auto top-up on (step 4 above).
   - The owner has read `https://giftsaf.com/terms` and added it as the terms URL in Stripe (Settings > Public details).
2. **Switch it on:**
   ```sql
   update concierge.app_settings set value = '1' where key = 'concierge_open';
   ```
3. **Live check with a fresh production account, not QA** (QA's admin flag would hide the change). Sign up from the home page's **Get started free**: it lands on Give with "Add a card to start getting gift ideas" and no request step. Save a card on Stripe's page (it buys nothing), come back, and see "Card saved" and Suggest ideas offered on a person's Gift ideas screen. Remove the card in Settings and see the Add a card prompts again. Post the result on ALL-193.
4. **Email the people who asked before** (query in **Concierge access > People who asked before it opened**): "You're in. Add a card when you want gift ideas." Reply to the old public-form requests with the sign-up link.
5. **If anything is wrong,** set `concierge_open` back to 0 (**Turning the concierge off**). Card holders carry on; nobody new gets in. For trouble with money, also **Stop card payments**.

### After a store cancel

Zinc should refund the whole card charge (assumption A5). Five days after a cancel, check the charge in Stripe. If it isn't refunded, refund it from the Stripe dashboard and note it on the order's ticket.

### A customer wants to return a gift

Returns are handled by hand for now (owner, 2026-12-05). The terms promise that a buyer who writes to us gets help with the store (giftsaf.com/terms > Cancellations and returns). Card orders are bought on Zinc's own store accounts, so neither the buyer nor the person who got the gift can start an Amazon or Walmart return themselves; it goes through us.

1. **The request** comes to support@giftsaf.com. Make sure it's from the buyer's sign-in address. If the person who got the gift writes in, ask them to go through the buyer.
2. **Find the order** (`concierge.orders`, by the buyer's rounds and the gift) and its `provider_order_id`.
3. **Start the return in the owner's Zinc dashboard** for that order, within the store's return window. Tell the buyer what happens next and roughly when.
4. **Check the refund.** About five days after the store gets the gift back, look at the charge in Stripe. Refund the item, shipping and tax. **The GiftsAF fee is kept on a return** (owner, 2026-12-05); it's refunded only when the store cancels. If Zinc didn't refund the card, refund it from the Stripe dashboard.
5. **Tell the buyer** the amount refunded, and note the return on the order's ticket. Nothing sets the order's `refunded` status yet, so it still shows as delivered in the app.

Not known yet (ask Zinc): whether a store refund on a return reaches the customer's card automatically, as a store cancel does; who pays return shipping or a restocking fee; whether the person who got the gift can start a return. Automating returns (Zinc's `return.*` events, a Return button) waits until returns actually come in.

### A card hold that's getting old

A card order that stays `placing` or `unconfirmed` for days may outlive the bank's hold (about 7 days). The health email lists one once it's been that way for more than `card_hold_alert_days` (5) since it was sent. Follow **Unconfirmed orders**, using the owner's Zinc dashboard (card orders are on the app's account), and ask Zinc what happens when the hold lapses.

## Gifts in progress (ALL-167)

**What it does:** Home and a person's page list every gift round that can still change or has a gift on its way ([ui.md](ui.md) > Gifts in progress). Read-only.

| Setting (`concierge.app_settings`) | Default | Meaning |
|---|---|---|
| `gift_progress_days` | 14 | Days a bought gift stays listed: after it was delivered, or after the later of the occasion and its due day when it was never marked delivered. With no row, the list isn't shown (`gifts_in_progress_failed`); the rest of both pages works, so deleting the row turns the list off |

| Event (ids only, E6) | Means |
|---|---|
| `gifts_in_progress_failed` | The list couldn't be read (or the setting is missing), so it wasn't shown |
| `gift_progress_read_failed` | One person's list or shared address (`what`), the paid check or what placing checks (`hold_gate`) couldn't be read; their lines say less, the rest are unchanged |
| `gift_progress_round_failed` | One round's line couldn't be worked out, so that row was left out |
| `round_hold_failed` | The round page couldn't read a held gift's address or what placing checks, so it says "Waiting to order" |

## Order tracking (ALL-33)

**What it does:** Zinc's tracking webhooks fill in where each bought gift is. When a gift ships, the buyer gets a "your gift shipped" email with its tracking links from the next morning tick, one per round listing every gift shipped since (T121, T122); the webhook only saves the status. The daily tick also sends one summary email per buyer for late, back-on-time and store-cancelled-after-ship-by news. The buyer can tap "Mark as arrived" on a shipped gift. Design: [technical design §6.6](technical-design.md), decision T89.

**Settings** (`concierge.app_settings`)

| Setting | Default | Meaning |
|---|---|---|
| `order_tracking_enabled` | 1 | Off switch for tracking, shipped, estimate and delivered events and the "Mark as arrived" button. Events are logged and ignored. Store cancels are always handled |
| `zinc_tracking_fetch_enabled` | 1 | Off stops the one `GET /orders/{id}` per tracking event (it fetches the carrier estimate). Packages are still saved; the late check then uses the store's own range |
| `late_check_enabled` | 1 | Off switch for the late check and its emails. Store cancels are still told |
| `shipped_email_enabled` | 1 | Off switch for the "your gift shipped" email (T121), each gift told once, in one email per round per morning tick (T122). The late, back-on-time and delivered emails go out as before |
| `ordered_email_wait_minutes` | 30 | How long a placed gift's "ordered" email waits for the round's other gifts still placing or unconfirmed, so they go in one email (T122). A delayed `ordered` job on the round-jobs queue sends the confirmed gifts after this, whatever the others are doing; the tick is the backstop. 0 sends at once |
| `tracking_prune_days` | 30 | Days after an order is delivered (or failed, or its occasion passed without a delivery) before the daily tick clears its tracking numbers; 0 turns the clear-out off. A missing row fails the step loudly (`housekeeping.tracking_prune_failed`) |

**Turn it off:** set the row to 0 with SQL on that environment's database, no deploy needed. Switching `shipped_email_enabled` back on sends every untold shipped order, whatever its occasion date, on the next tick, one email per round.

**Send untold shipped emails now** (without the day's rounds): `curl -H "Authorization: Bearer $CRON_SECRET" "https://giftsaf.com/api/rounds/tick?only=shipped_emails"`. It runs only the tick's shipped-email step, which claims each gift's key first, so nothing already told goes again. Don't use `vercel crons run`: it runs the whole tick.

**Events** (ids only, E6)

| Event | Means |
|---|---|
| `tracking.event_ignored` | A tracking event was dropped: switched off, an old event, or an order that can't take it |
| `tracking.news_run` | The daily news step finished (`sent` = emails sent) |
| `tracking.shipped_run` | The tick's shipped-email step finished (`sent` = emails sent). `tracking.shipped_run_failed` (alert): the step threw; the rest of the tick still ran |
| `tracking.shipped_sent` | A gift's shipped email went out, one line per gift; `gifts` is how many the email named (one email per round, T122) |
| `tracking.shipped_skipped` | One gift wasn't emailed and won't be: `reason` `delivered` (every package already delivered) or `no_email` (the buyer has no address) |
| `tracking.shipped_failed` | (alert) A shipped email failed. Refused: the key was given back and the next tick tries again. With `kept: true` it threw, so the key stays and it isn't retried (it may have gone); check the `notifications` row and Resend before resending by hand |
| `tracking.shipped_release_failed` | (alert) A refused email's keys couldn't be given back, so those gifts won't be retried; delete their `shipped:<order id>` rows in `round_sends` to retry |
| `tracking.shipped_setting_unreadable` | `shipped_email_enabled` couldn't be read, so nothing was sent; check the row exists |
| `housekeeping.tracking_pruned` | The daily clear-out finished (`cleared` = orders whose tracking numbers were cleared) |

### News isn't going out

For `tracking.news_failed`, `tracking.news_release_failed` or `tracking.news_run_failed`:

1. Look at the event's error fields (`name`, `code`) in the Vercel logs. Check Resend (status, key, a bounced address) for a refused email.
2. Nothing is lost for `news_failed`: the keys are given back and the next daily run tries again. Late news stops mattering after the occasion date, so look the same day.
3. For `news_run_failed`, check the database and that `late_check_enabled` and `order_tracking_enabled` exist in `app_settings`. To stop the noise while you fix it, set `late_check_enabled` to 0 (store cancels are still told).
4. For `news_release_failed`, the keys couldn't be given back, so those gifts stay marked as told although the email never went out. Don't delete every `late:`, `ontime:` or `cancel_late:` row for the buyer: that would also resend news they already got. Delete only the rows made in the failed run, using the event's `user_id` and the time it was logged (`created_at` is when the keys were claimed, a moment before the event):

   ```sql
   select round_id, step, created_at from concierge.round_sends
   where user_id = '<user_id from the event>'
     and (step like 'late:%' or step like 'ontime:%' or step like 'cancel_late:%')
     and created_at between '<event time minus 5 minutes>' and '<event time>';
   ```

   Check the list looks right, then delete exactly those `(round_id, step)` rows. The next daily run sends them; the newest key an order still has decides what it was last told, so a missing older one does no harm. If the occasion date has passed there is nothing to resend.

### Delivered email isn't going out

For `tracking.delivered_email_failed` or `tracking.delivered_retry_failed`: the round is already `delivered`, and the tick retries the email every day until it goes. Check Resend, then the event's error fields. If it keeps failing for one `round_id`, tell the buyer yourself; nothing else depends on it.

## Round fan-out (ALL-125)

Since T76 a busy morning is handled by many function calls instead of one. With `round_fanout_enabled` = 1, the daily tick does its housekeeping, then sends each due round (and each buyer's held gifts) to a Vercel Queues topic, `round-jobs`, and Vercel calls `/api/rounds/job` once per message. Design: `design/technical-design.md` §5.1.

**The switch.** `round_fanout_enabled` in `concierge.app_settings`: 0 = off, 1 = on. It ships 0 on every environment (the migration adds the row). To change it, set the row with SQL on that environment's database, no deploy needed. With it at 0 the tick works through rounds itself, as before, and any job that still arrives does nothing. If the tick can't read it, the tick runs as off; if a job can't read it, the job fails before its claim and is redelivered (the alert below).

**Turning it on, per environment.**
- **dev:** it is switched on briefly for the PR's preview check (the preview talks to dev; set it back to 0 afterwards), and again on dev per the after-merge steps. Either way, set it to 1 and call a preview's tick with the cron secret, the bypass header and `?now=` on a day with seeded due rounds. You should see `round_fanout` with `sent` equal to `due`, then one `round_job` per message, and the reminders in the outbox. `idea_engine_enabled` stays 0 and Zinc is the sandbox, so nothing is spent. Set it back to 0 afterwards.
- **production:** set it to 1 before ALL-29 switches rounds on. The next morning's logs should show `round_fanout`, then `round_job` lines.
- Queues is in Beta. Checking a deployment: its function list should show `/api/rounds/job` with a queue trigger and no public route.

**Settings it uses.** `idea_round_runs_per_day` (5: how many round idea runs may start a day, all rounds together), `tick_deadline_ms` (now one job's deadline for an idea run), `zinc_place_budget_ms` (per buyer's job), `zinc_requests_per_second` (shared by the jobs), and `idea_busy_retry_seconds` and `idea_busy_retries_max` (next paragraph). `maxConcurrency` (5) and `maxDeliveries` (3) are in `apps/web/vercel.json`, because Vercel reads them when it deploys; changing them is a code change.

**Two rounds for one person (T93).** A person has one idea run at a time, so a round refused `busy` is tried again the same day: its job sends one delayed follow-up message. `idea_busy_retry_seconds` (300) is the delay. Keep it to minutes: near a day, a follow-up meets the next tick and can share a key with that day's, and above 86400 (the queue keeps messages 24 hours) the send fails. `idea_busy_retries_max` (3) is the most follow-ups per round a day. Delay in seconds × 1000 × retries should stay above `idea_run_lease_ms`, which is in milliseconds. **To switch it off**, set `idea_busy_retry_seconds` (or `idea_busy_retries_max`) to 0: no new follow-ups, and refused rounds wait for the next tick. Ones already queued still run unless `round_fanout_enabled` is 0.

**Reading `round_job`.** `waiting` means no step finished and the round stays due. `ideas` says what its idea run came to (`saved`, `refused:busy`, `refused:daily_limit`, `no_credit`) or why none started (`no_time`); it is left out when there is neither. `busy` with `ideas` means a date change ended the round after that run came back. `failed` with `ideas` means the step after the run threw (`failed` / `saved`: the heads-up was refused), or the round's lease was lost (`refused:closed`). Working follow-ups look like `waiting` / `refused:busy`, then about 5 minutes later the same `round_id` with another outcome.

**A follow-up wasn't sent (`round_retry_not_sent`, a log, not an alert).** The round is still due, so the next tick runs it; nothing to do for one. If it repeats, look at `reason`: `settings` means one of the two settings above is missing or unreadable (check both rows and the database); `send_failed` means the queue refused or the send threw (check the delay is at most 86400, then "Sends are failing").

**Sends are failing (`round_fanout_send_failed`).** Rounds are a day late at worst.
1. Check Vercel's status page and the project's Queues logs for the `round-jobs` topic. `round_fanout_send_threw` in the logs means a whole batch's send call threw (the tick's, or a job's follow-up, which then logs `round_retry_not_sent` instead of this alert if the resend fails too); it carries the error's `name`, `code` and `status` (a log, not an alert). A thrown batch is sent once more with the same idempotency keys (`round:<round id>:<YYYY-MM-DD>`, `buyer:<user id>:<YYYY-MM-DD>:<first 12 hex of sha256 of the sorted round ids>`), so a batch the queue had already taken isn't delivered twice; if it throws again, its jobs are counted in the alert's `count`.
2. To get today's rounds moving, set `round_fanout_enabled` to 0 and call the tick again (or wait for tomorrow's): it runs the rounds itself.
3. Turn it back on once Queues is healthy, but at least `idea_busy_retry_seconds` after it was turned off: a queued follow-up that arrives while it's off does nothing and is used up (`round_job` `off`), but one still queued when it comes back on could start a second paid run for a round the inline tick already ran.

**A job failed before it claimed (the alert: `round_job` with `alert: true`, `result: "failed"`, `delivery_count`).** The job failed while setting up, before it claimed any round, so nothing ran and no lease is held. That covers the wiring and the settings it reads first (`round_fanout_enabled`, `round_engine_enabled`, the schedule settings, `zinc_place_budget_ms`): an unreadable setting usually means the database was briefly unreachable. The queue delivers it again, up to 3 times, so a held gift due today isn't put off a day. The event's `name`/`code` say what threw. Check the environment variables the job needs (Zinc, email, Supabase keys) on that deployment and the database's health, and read that deployment's function logs around the time for the thrown error. If every delivery fails, set `round_fanout_enabled` to 0 so the tick runs the rounds itself, then fix the wiring.

**A step failed after the claim (a log, not an alert: `round_job` with `result: "failed"` and `kind`, `round_id` or `user_id`, and the error's `name`, `code`).** The job is acknowledged and not redelivered; the round's lease runs out and the next tick sends it again, as on the inline tick. A repeat for the same round surfaces as `round_failed` logs and, once `attempts` pass `round_max_attempts`, the `round_stuck` alert: follow its runbook (**Round engine on/off** above). If many jobs fail for unclear reasons, set `round_fanout_enabled` to 0.

**Bad signature (`round_job` with `reason: "bad_signature"`).** The tick, or the job sending a follow-up, signs every message with `CRON_SECRET` and the job refuses any without a valid signature. Either someone is calling the route directly (it should be private, so check the deployment's function list shows no public URL), or `CRON_SECRET` changed between the deployment whose tick or job sent the message and the one that ran it (messages stay with the deployment that sent them). Check the secret in Vercel's environment variables. If it was just changed, the next day's tick sends correctly signed messages and nothing else is needed.

**Daily limit reached (`ideas.daily_limit_reached`).** Round idea runs cost real money, so `idea_round_runs_per_day` is a brake. The refused rounds wait for the next tick, uncounted. If real buyers are being held back, raise the setting (the limits are revisited in ALL-135); if it fires with no real buyers waiting, look for something starting runs it shouldn't.

**Daily spend limits (`ideas.ondemand_limit_reached`, `capture.read_limit`, `card.session_refused`).** With the concierge open to anyone who saves a card, the things that cost money have daily caps per account and for everyone, counted in UTC days: on-demand Suggest ideas (`idea_ondemand_runs_per_day` 3, `idea_ondemand_runs_per_day_total` 50), AI reads of captures and emailed notes (`capture_reads_per_day` 30, `capture_reads_per_day_total` 500) and visits to Stripe's card page (`card_sessions_per_day` 5, `card_sessions_per_day_total` 200). A refusal spends nothing: no AI or Zinc call and no Stripe call. A refused capture stays saved and unread, and **Read them now** on What we know reads it the next day. An account reaching its own cap is normal and doesn't alert. **A total being reached alerts (`limit: "total"`, `alert: true`)** because it stops that feature for everyone until midnight UTC. Check whether it's real use (many accounts in the day's rows of `concierge.idea_runs` with no round, `concierge.capture_reads` or `concierge.card_session_starts`) or one abuser making accounts. For real use, the fix is raising the `_total` setting (an `app_settings` row, no deploy). For abuse, leave it: the cap is doing its job. The counting rows are pruned after 2 days by the tick's housekeeping (`housekeeping.limit_rows_pruned`).

**Stopping a bad deployment.** Queued messages stay with the deployment that sent them, so switching off isn't enough. First set `round_fanout_enabled` to 0 (each job checks it before doing anything), then delete the bad deployment so its queued messages go with it. Vercel's instant rollback also works, but messages already sent stay pinned to the old deployment until they're handled or expire (24 hours, the SDK's default `retentionSeconds`), which is harmless because each job checks its round in the database. Delayed follow-ups (T93) are the same: after a rollback they stay with, and run on, the deployment that sent them; deleting that deployment drops them, and their rounds wait for the next tick.

**Invalid messages.** A message that doesn't parse logs `round_job {result: "invalid"}` and is acknowledged, since a retry can't fix it. It isn't an alert.

## Buy everywhere: the list buy and the direct buy (ALL-196, ALL-207)

**What it is.** A card buyer gets **Buy** on any gift they could claim or open at the store: a shared list's rows and its "Going to buy it?" box, the round screen's "From their list", and Gift ideas' list gifts (the **list buy**, T104), plus AI ideas on Gift ideas and saved gifts with a link (the **direct buy**, T111). Every Buy opens the same Buy page and orders one gift with its own cap, outside the round's budget. How it works, and every refusal: [technical-design.md §6.5b](technical-design.md). Spec and plan: [plans/ALL-196-buy-from-list.md](plans/ALL-196-buy-from-list.md), [plans/ALL-207-buy-everywhere.md](plans/ALL-207-buy-everywhere.md). No new commands or environment variables.

**Settings** (`concierge.app_settings`; production values as of 2026-12-04):

| Setting | Production | What it does |
|---|---|---|
| `list_buy_enabled` | 1 | The main switch. 0 hides every Buy on lists, the round screen and Gift ideas, **and the direct buy too**, and refuses Buy now with nothing written. Gifts already bought carry on |
| `direct_buy_enabled` | 1 | The direct buy's own switch. 0 hides Buy on AI ideas and saved gifts and refuses Buy now (`off`). Needs `list_buy_enabled` 1 as well. Switched on 2026-12-04 after the owner saw the Buy page working on production; the first real direct buy is a check on ALL-174 |
| `list_buy_checks_per_day` | 20 | Price checks (Zinc lookups, 1¢ each) one buyer can make in 24 hours, Buy's and Buy now's together, list and direct buys together |
| `list_buy_checks_per_day_total` | 200 | The same, for everyone together |
| `list_buy_check_minutes` | 30 | How long a price check stays usable for Buy now |
| `list_buy_reshow_max_increase_pct` | 15 | How far, in percent, a Buy sheet quote for another ship-to may raise a check's "never more than" above the first one shown (ALL-215). A quote past it is treated as a server error ("try again", `list_buy.reshow_failed` alert), not a price change. **Keep it above the highest state rate in `sales_tax_rates` plus `tax_estimate_buffer_bps`** (today 10.13% + 1% = 11.13%): a sheet first priced at 0% (Oregon) and re-quoted for the dearest state raises the cap by about that much, so a lower bound turns real quotes into `too_high`. Raise it in the same change as any rate or buffer that would cross it (it was added by `20261206100000_list_buy_check_price.sql`, which is applied and isn't edited) |

The buyer must also pass the paid-features gate: a saved card, `funding_mode` `connect`, `connect_enabled` and `zinc_ordering_enabled` both 1.

**Turning the direct buy on** (owner only): `update concierge.app_settings set value = '1' where key = 'direct_buy_enabled';` on production (done 2026-12-04). Watch the first real buy of an AI idea or saved gift through to "ordered" (ALL-174). **Off again:** set it back to `'0'`. Buy disappears on the next page load; any Buy page left open is refused at Buy now. Orders already placed carry on.

**How we see it working** (Vercel logs, ids only, E6). Every event carries `user_id`, `person_id`, the gift's ids (`list_item_id`, or `source` `idea`/`saved` and `source_id`) and, from a page, `entry` (`share`, `box`, `round`, `ideas` or `saved`):

| Event | Means |
|---|---|
| `buy.check` | Buy was tapped: `source` and `result` (`opened`, or the refusal code) |
| `list_buy.checked` | A price check was taken and the Buy page shown (`check_id`, `cents` = the cap shown) |
| `list_buy.check_refused` | Buy was refused before or after the lookup (`reason`) |
| `list_buy.lookup` | A price lookup that didn't price: `reason` and how many lookups it made |
| `buy.buy_now` | Buy now was tapped: `result` |
| `list_buy.refused` | Buy now was refused (`reason`; `round_id` when there is one) |
| `list_buy.bought` | Bought: `round_id`, `order_id`, `idea_id`, `cents` |
| `list_buy.address_save_failed`, `list_buy.tell_failed`, `list_buy.phone_failed`, `list_buy.check_failed`, `list_buy.buy_failed` | Bookkeeping or an unexpected error; the gift is unaffected or the buyer sees "try again". Look if they repeat |

**Alerts** (`alert: true`):

| Event | What it means | What to do |
|---|---|---|
| `list_buy.place_failed` | Covers the list buy and the direct buy. The purchase was saved but placing it with Zinc threw. The order is held, and the tick places it. | Nothing if `order.placed` follows on the next tick for that `order_id`. If not, treat it as **Order stuck placing** under **Health email**. |
| `list_buy.bought_unreadable` | The purchase committed but its answer couldn't be read. The buyer saw "we're confirming your gift". | Find the order by `user_id` and the time; check it was placed on the next tick. |
| `list_buy.refused` with `reason` `bad_dates` | The Buy page's dates no longer matched the occasion. Never expected. | Look at the occasion's dates and the round for that `person_id`; nothing was bought. |

**Runbook: "they say they can't buy something they bought before."** That's `already_bought`, working as meant: the same store and product for this person is on one of their orders still in progress, or was given for this same occasion this year. Stores are matched by `concierge.store_key` (case-blind, `www.` and `.com` dropped, none means Amazon) and product ids case-blind. To see which order blocks it: `select o.id, o.status, o.delivered_at from concierge.orders o join concierge.gift_ideas i on i.id = o.idea_id where o.user_id = '<user_id>' and i.person_id = '<person_id>' and concierge.store_key(i.retailer) = concierge.store_key('<store>') and lower(i.retailer_product_id) = lower('<product id>');`. Once it's delivered (or cancelled, or failed and resolved), Buy works again for another occasion.

**Rolling back:** set `direct_buy_enabled` to 0 (the direct buy) or `list_buy_enabled` to 0 (everything), or roll back in Vercel. The migrations only add things (a wider source check, two columns, new functions, a setting), so older code runs on them (E7).

## Approving and fixing gifts (ALL-29)

Spec and plan: [design/plans/ALL-29-approval.md](plans/ALL-29-approval.md). Decisions T80 to T85. Pages: `/rounds/<id>`, `/rounds/<id>/buy`, `/rounds/<id>/fix/<orderId>`; changes are server actions in `app/rounds/actions.ts`. No new commands, settings beyond the two in the idea engine table, or environment variables.

**How we see it working** (Vercel logs, ids only, E6):

| Event | Means |
|---|---|
| `order.approved` | A buyer approved and orders were placed (`orders` count) |
| `order.replaced` | A failed gift was replaced through `replace_failed_order` (new order id, idea id, cap in cents) |
| `order.requote` | A price re-check on the fix page or at buy time: outcome and lookups made (`link_mismatch` and `other_marketplace` as below, with no lookup) |
| `round.ideas_rejected` | "None of these" with a new search to come: reason code, ideas rejected |
| `round.rejection_noted` | "None of these" with no search left: only the reason was saved, the ideas stay buyable |
| `round.ideas_restored` | A search after "None of these" brought nothing and none is left, so the rejected ideas came back: `count`, and how the search ended in `outcome` (`none`, `failed`, `cost_cap` or `deadline`). Nothing to do, unless `outcome` is often `failed`: then look at `ideas.run` for that round to see which vendor failed |
| `round_restored_unreadable` | The round screen couldn't read whether its ideas came back, so it left out the line above them. Nothing else changes. Check the database if it repeats |
| `round.budget_set` | A budget typed on an open round with none (cents) |
| `ideas.walmart_fallback` | An AI idea Amazon had no hit naming the brand for was searched at Walmart (T124), one per candidate: `outcome` (`found`; `not_found` when no Walmart hit named the brand either; or how the Walmart find was judged: `unavailable`, `late`, `over_limit`, `given_or_rejected`; `error` with Zinc's `kind` and HTTP `status` when Walmart's search or offers failed, which drops the candidate as `not_found` and never fails the run or raises `ideas.zinc_unauthorized` (T125; so a Walmart path that's down shows only here: many `error` lines with the same `status`, and `walmart_finds` at 0 on `ideas.run`, mean check Walmart at Zinc); `stopped` when the cost cap, the run's end or a top-up's window stopped it) and `hits`, how many Walmart gave (null when it never answered). `ideas.setting_missing` (`key: idea_walmart_fallback_enabled`): the row is missing, so the fallback is off until it's put back |
| `ideas.page_photo` | An idea run read a product's store page for its photo before paying Zinc for one (T125), one per read: `store` (`amazon` or `walmart`) and `outcome`: `found`; `not_product` (a captcha or other non-product page; Amazon often answers this way), `off_store` (redirected off the store or to another product), `no_photo`, `timeout`, `stopped` (the run's end), or the reader's fetch failure (`http_status`, `blocked_address`, `too_big`, `network`, …). Many failures for one store mean it's blocking us; the photo then comes from Zinc as before. To stop the reads, set `idea_page_photo_timeout_ms` (or `store_page_read_enabled`) to 0 |
| `ideas.list_quote_reuse` | With `list_quote_reuse_hours` on, one a run: `hits`, list gifts priced from a kept quote with no Zinc call (charges saved), and `looked_up`, list gifts priced on Zinc (T123). `ideas.list_quote_read_failed` / `ideas.list_quote_save_failed`: the table couldn't be read or written, so the gift was looked up as before. `ideas.setting_missing` (`key: list_quote_reuse_hours`): the row is missing or negative, so reuse is off until it's put back |
| `ideas.list_gift` | One list gift looked up in an idea run: store route and outcome (qualified, unsupported, over budget, stopped, `link_mismatch` for an Amazon link whose ASIN is unreadable or isn't the saved one, `other_marketplace` for an Amazon link outside amazon.com, ...) |

None of these is an alert. Rejected-then-regenerated rounds show up as `ideas.run_started` on the next tick.

**Turning it off:** `zinc_ordering_enabled` = 0 stops all buying (the pages still open and say so); `round_engine_enabled` = 0 stops new rounds and emails; `idea_engine_enabled` = 0 stops idea runs, list lookups included; `restore_rejected_ideas_enabled` = 0 stops rejected ideas coming back (the no-ideas email goes instead; ideas already back stay on offer); or roll back in Vercel. The fix page's **Check today's price** (a paid lookup on the app's key) is off wherever buying is off: `zinc_ordering_enabled` = 0 stops it, and so does Zinc not being set up in that environment (`ZINC_ENV`, `ZINC_API_BASE` or `ZINC_WALLET_URL` missing). Either way it looks nothing up and says "Buying is switched off right now, so we didn't check the price." (`zinc_off`). It also refuses, with no lookup, once the round no longer needs attention, is closed, or reaches its ship-by day (`not_open`). The migration only adds things and tightens guards, so the old code runs on it (E7).

**Trying a failed card gift again (ALL-197).** When the store couldn't take a card order (`failure_type` `failed`, which is also what an unknown Zinc code becomes), its fix page offers **Try this gift again**: the same gift through `replace_failed_order`, with today's price checked on a tap and "Most you'll pay" sent back, as for a card that couldn't be charged. It works as a new order with its own idempotency key and shows up as `order.replaced` with the same `idea_id`. Each gift may be tried again `store_failure_retries_per_gift` times (1); after that only another gift or Skip remain, and a forced attempt is refused as `retried`. Set it to 0 to turn trying again off; `connect_enabled` = 0 stops it with every other card buy. A Zinc problem on our own account (a card or payment-method code on the app's Zinc account) also ends as `failed`, so the buyer may spend their one retry on it while the owner is alerted. The round screen and fix page tell a card buyer that nothing was charged, and never mention a Zinc wallet.

**Card failure codes.** When Zinc fails an order after taking it (the `order.failed` webhook, or the sweep finding it failed), its reason is saved in `concierge.orders.failure_code`: `job_result.error_details.code` from Zinc's order JSON, else `job_result.error_type`, else the webhook event's own `error_type`. The app webhook reads Zinc's order (Get Order, app key) for it, because the failure event often carries no reason; the sweep reads it from the order it looks up. Only a plain lowercase code is kept, never Zinc's message text. It is for showing and diagnosing: what the failure becomes (a card to replace, an account alert, a plain failure) is still decided by `error_type` alone. `failureTypeFor` (`apps/web/modules/concierge/zinc/card-codes.ts`) turns these error types into a failure type with its own words and next step: `out_of_stock`, `product_out_of_stock`, `product_variant_unavailable`, `product_quantity_unavailable`, `product_not_found` and `product_unavailable` all become `out_of_stock`, which the buyer reads as "It isn't available any more" (email: "Sorry, Mary's gift isn't available any more"; Payments: "No longer available") with **Choose another gift**, because a sell-out and a product the store removed have the same fix (T127), and like any `out_of_stock` they get no same-gift store retry; `invalid_shipping_address` and `shipping_address_invalid` become an address fix; `max_price_exceeded` becomes `price_up`. Anything else, including `shipping_unavailable`, is a plain failure, read through the table below. **A list gift the store removed (T128):** when a list gift's order fails with `product_not_found` or `product_unavailable` (by `error_type`, from the webhook, the sweep or a refusal when sent), the gift is marked on its list (`lists.list_items.unavailable_at`, through `lists.mark_item_unavailable`, only while the gift still has the link that failed), so it shows "isn't selling this any more" and can't be bought until its owner gives it a new link. A sell-out (`product_out_of_stock` and the rest) doesn't mark it. Each mark logs `lists.item_unavailable` with `item_id`, `order_id`, `code` and `result` (`marked`, `already`, `changed` for a gift that has another link now, `not_found`, `off`); `lists.item_unavailable_failed` means the mark couldn't be written and the gift stays buyable: marking is best effort, with no retry until another order of the gift fails. Stop new marks with `update concierge.app_settings set value = '0' where key = 'list_gift_unavailable_enabled';`. Clear a wrong mark with `update lists.list_items set unavailable_at = null where id = '<item id>';`. A refusal when the order is sent saves no code, except a refused phone (`invalid_phone_number`, below). It's logged as `code` on `zinc.order_settled` (webhook) and `order.swept` (sweep); `zinc.failure_code_unread` means Zinc's order couldn't be read, and the event's own reason was used. Find a buyer's failures with `select id, failure_type, failure_code, failed_at from concierge.orders where status = 'failed' and funding_mode = 'connect' order by failed_at desc limit 20;`.

| Code | What the buyer sees | What it means | What to do |
|---|---|---|---|
| `retailer_unavailable` | "The store isn't taking orders through us right now · nothing was charged" | Zinc isn't placing orders at that store for now, and never tried this one. Seen on the first card orders (2026-11-29): Zinc's order JSON had `attempts` 0, `buying_account` null and `connect.state` released, so the card hold was let go and nothing was charged. | Read Zinc's order JSON (the order in Zinc's dashboard, or `GET /orders/<provider_order_id>` with the app's key) and check `attempts` is 0 or `buying_account` is null. If so, ask Zinc support why the store is unavailable to our account and when it's back. The buyer can try the gift again once, or pick another. |
| `invalid_phone_number` | "Check your phone number in Settings · nothing was charged", with a link to Settings > Paying for gifts, and the same in the email | Ours, not Zinc's (ALL-177). Zinc refused the order when it was sent with a 422 `validation_error` whose message says "Invalid phone number": it checks the area code is one in use. Nothing was created at Zinc. `placeRound` saves the code and logs `order.phone_rejected` (`alert: true`); `order.phone_code_unsaved` means saving the code failed and the buyer got the plain words. It's recognised by the message's words ("Invalid phone number"), since the field Zinc names is the whole address: if Zinc rewords it, phone refusals quietly fall back to the plain row below. Settings already refuses a number shaped wrong (`normalizePhone`), so this means a well-shaped number with an area code not in use. | Read the buyer's `concierge.accounts.buyer_phone` (don't copy it anywhere). If it's mistyped, the buyer fixes it in Settings and taps Try this gift again on the fix page (one store retry per gift). If it's a real number, tell Zinc support. |
| Anything else | "The store couldn't take the order · nothing was charged" | A code we don't have words for yet. | Look it up in Zinc's error docs. If it repeats, add a line for it in `CARD_CODE_TITLE` (`apps/web/app/rounds/gift-status.ts`) and a row here. |

**Unused until a later contract migration:** the database function `reapprove_order` (replaced by `replace_failed_order`, T81) and the `excluded_products` helper (replaced by `concierge.order_is_given` and `excluded_offers`). Both stay so a Vercel rollback still works.

**Known gap (ALL-151):** adding gifts to a person's list doesn't wake a round waiting after `no_ideas`; only a new fact does (T82).

## Gift idea engine (ALL-27)

The engine finds gift ideas for a round and on demand (a person's Gift ideas screen). Spec and plan: [design/plans/ALL-27-idea-engine.md](plans/ALL-27-idea-engine.md). **It ships off on every environment** (`idea_engine_enabled` = 0) until Jim allows spending, because every run costs real money.

**Turning it off:** set `idea_engine_enabled` to `0` in `concierge.app_settings` (Supabase SQL editor as the admin account, no deploy), or roll back in Vercel. Off means no AI or Zinc call, no run counted, and no email; a round waits and tries again on the next tick, and the Gift ideas screen shows no button, just "Suggestions are switched off right now." (a buyer without paid features sees "Gift ideas aren't available on your account yet." instead). Rounds themselves are off in production anyway (`round_engine_enabled` = 0).

**Environment variables** (listed in `apps/web/.env.example`):

| Variable | What it does |
|---|---|
| `AI_GATEWAY_BASE`, `AI_GATEWAY_API_KEY` | The AI Gateway address and key for the brainstorm and ranking. **Still open:** not yet set on Vercel preview or production, so set them (and turn the engine on) only with Jim's go-ahead **[Verify]** |
| `ZINC_API_BASE`, `ZINC_API_KEY` | Product lookups use the **app-owned Zinc key** (T17), never a buyer's account. `ZINC_API_KEY` is the app's key on each environment; buying uses `ZINC_CONNECT_API_KEY` (**Card payments**) |

**Settings** (rows in `concierge.app_settings`; change them in the SQL editor, no deploy):

| Key | Default | What it does |
|---|---|---|
| `idea_engine_enabled` | 0 | 1 lets runs happen. Tests set it to 1 with fake vendors |
| `idea_candidates` | 8 | The most candidates a brainstorm asks for: the ceiling for `idea_candidates_per_open_slot` (T112) |
| `idea_candidates_per_open_slot` | 3 | Candidates asked for per slot list gifts leave open (`idea_keep_max` less list gifts kept), so a long-list round with 2 slots open asks for 6, not 8 (ALL-211, T112). Set it to `idea_candidates` (8) to always ask for the ceiling |
| `idea_candidates_min` | 3 | The fewest candidates a brainstorm asks for, however few slots are open (T112). With both this and the per-slot rate at 0, the brainstorm is skipped |
| `idea_max_searches` | 3 | Web searches per brainstorm |
| `idea_keep_min` / `idea_keep_max` | 3 / 5 | Fewer ideas than the first after the brainstorm brings a top-up, and fewer after that is logged as a shortfall (T119); the second is the most ideas kept within budget (plus one over budget) |
| `idea_topup_rounds_max` | 1 | Extra brainstorms a run short of `idea_keep_min` may make, telling the AI what it already tried; one rank then covers them all (T119). **0 turns the top-up off** |
| `idea_topup_min_ms` | 105000 | A top-up starts only with at least this long left before the run must rank and fetch photos (its end, `ideaRunWorstMs`, less one AI and one Zinc timeout): room for a brainstorm and its three lookups in a row (Amazon's search, Walmart's, offers; was 90000 before the Walmart fallback, T124) at today's timeouts. Raise it to top up only early runs |
| `idea_zinc_429_retries` | 2 | Times an idea lookup Zinc refused with 429 (too many requests) is tried again, each rate-limited and charged like any lookup (T119). **0 turns the retry off.** Placing orders has its own `zinc_retry_attempts` |
| `idea_zinc_429_wait_ms` | 1000 | Wait before the first such retry; it doubles each retry after |
| `idea_ai_timeout_ms` | 60000 | Per AI call |
| `idea_zinc_timeout_ms` | 15000 | Per Zinc call |
| `idea_ai_max_tokens` | 6000 | Output limit per AI call, which bounds the cost of the call in flight |
| `idea_tax_estimate_pct` | 8 | Flat tax estimate: the fallback when there's no shippable address or the state isn't in the table (T116). The Buy sheet used it for everything until ALL-215; now it prices at the ship-to like the buy screen |
| `tax_by_address_enabled` | 1 | 1 = estimate tax from the address (learned, then state, then flat; T116, ALL-214). 0 = the flat `idea_tax_estimate_pct` everywhere, and saving an address re-prices nothing. See [Tax estimate by address](#tax-estimate-by-address-all-214) |
| `tax_learned_tolerance_bps` | 300 | A learned rate (from a past order to the same ZIP) is used only within this many basis points (3 points) of the state's table rate, measured before the buffer |
| `tax_estimate_buffer_bps` | 100 | Added to the state's table rate only (never a learned or flat rate, nor a state whose rate is 0), so a ZIP above its state's average still fits the cap. 0 = the plain table rate. Missing or negative raises (T23) |
| `amazon_free_shipping_from_cents` | 3500 | Below this price, an Amazon lookup's free shipping isn't believed (ALL-29). `0` switches the estimate off |
| `amazon_shipping_estimate_cents` | 699 | What's counted instead; shows as `gift_ideas.est_shipping_cents` on new ideas |
| `walmart_free_shipping_from_cents` | 3500 | The same for Walmart (T125): below this price a Walmart offer's free shipping isn't believed. Walmart.com ships free from $35. Used by idea runs, the list Buy price and the re-quote. `0` switches the estimate off (a missing row reads as 0) |
| `walmart_shipping_estimate_cents` | 699 | What's counted instead for Walmart: its fee on orders under $35 **[Verify]** (Walmart's help pages refuse scripted reads; $6.99 is the last known fee) |
| `idea_page_photo_timeout_ms` | 5000 | An idea with no photo yet reads its store page for one, free, before paying Zinc's details for it (T125). The most one page read may take; it shares the photos' one `idea_zinc_timeout_ms` window, so Zinc's call gets what's left and the run's worst case doesn't grow. The page is the link built from the store and id Zinc priced, and it lends a photo only while still on that store and naming that id. Pages larger than `store_page_read_max_bytes` are skipped, and `store_page_read_enabled` 0 stops these reads too. **0 turns the page read off** (a missing row reads as 0) |
| `idea_run_estimate_cents` | 50 | The usual cost shown in the money notice, a short run's top-up included (T120) |
| `idea_list_lookups_max` | 10 | The most Zinc lookups of a person's list gifts in one run (ALL-29, T82). The list pass also stops once `idea_list_keep_max` qualify |
| `list_quote_reuse_hours` | 24 | Hours an idea run reuses a list gift's Zinc quote and photo instead of paying for a new lookup (T123). Reuse is free and doesn't count toward `idea_list_lookups_max`. Buying always checks the price live. 0 turns reuse off |
| `idea_walmart_fallback_enabled` | 1 | 1 = an AI idea Amazon has no search hit naming the brand for is searched once at Walmart, and a Walmart hit naming the brand is priced through Walmart's offers and judged like an Amazon find (T124). Two more lookups (`zinc_lookup_cents` each, inside `idea_run_max_cents`), plus a photo lookup for a find when Walmart's hit has no photo, only for ideas that would otherwise be dropped. **0 turns it off** (a missing row reads as 0) |
| `idea_list_keep_max` | 3 | The most list gifts one run keeps; AI ideas fill the rest of `idea_keep_max`, and no list lookup is made past it (ALL-194, T105). Set it to `idea_keep_max` (5) to turn the cap off, which brings back T82's rule (the brainstorm still asks only for the slots left open, T112). Below 1 keeps no list gifts |
| `idea_list_min` | 3 | With the cap off only: with this many list gifts qualifying the AI brainstorm doesn't run; fewer and it adds ideas up to `idea_keep_max` (ALL-29, T82) |
| `idea_run_max_cents` | 100 | The most one run may spend (AI plus Zinc), shown in the notice. A run stops resolving at this figure and skips ranking if its worst case wouldn't fit (`stopped: cost_cap`) |
| `idea_round_runs_max` | 2 | Runs a round may use before it stops and emails the buyer. A new fact allows one more. A run that found nothing (`none`) is never repeated without a newer fact, even with runs left |
| `restore_rejected_ideas_enabled` | 1 | 1 = when "None of these" brings nothing new and no search is left, the rejected ideas come back. 0 = the no-ideas email goes instead. Set it with SQL on that environment's database, no deploy needed |
| `idea_rounds_per_tick` | 1 | Most rounds that make ideas in one tick. Raise it only with timings from `ideas.run` events (AC-28) |
| `idea_run_lease_ms` | 600000 | How long an unfinished on-demand run blocks another for the same person. Also how long the Gift ideas screen says "Finding ideas" for a run whose function died before it finished |
| `idea_run_poll_ms` | 5000 | While an on-demand run goes on in the background, how often the Gift ideas screen checks whether it has ended (ALL-212) |
| `tick_deadline_ms` | 270000 | The idea pass starts no run after this, and runs are cut off at it, leaving 30 s of Vercel's 300 s. It never holds up placing orders or any other step |
| `zinc_lookup_cents` | 1 | Cost of one Zinc lookup, for the cost figure and cap |
| `zinc_requests_per_second` | 10 | Zinc's limit per key; a run never calls faster |

**Keep the brainstorm's worst case under `idea_run_max_cents`.** There is no check before the brainstorm call. Its output and searches are capped by settings (`idea_ai_max_tokens`, `idea_max_searches`), but the search results come back to the AI as input tokens, and no setting caps those, so we don't yet know its real worst case. The AC-28 runs on dev will give the real figure **[Verify]**. Raise any of these settings only after checking that figure against the cap.

**The tick and ideas.** Each tick does the money pass first (placing orders, the stale-order sweep, rejection notices). Then the idea pass runs, bounded by `tick_deadline_ms` and `idea_rounds_per_tick`. The deadline bounds only the idea pass: held (`needs_attention`) rounds and every other step run first with no deadline, as before. Rounds that don't get an idea turn before the deadline are released for the next tick. If `tick_deadline_ms` can't be read, the idea pass is skipped.

**Emails.** When a round gets no ideas, the buyer gets one "We don't have gift ideas for {name} yet" email (`no_ideas`), then a second after a new fact brings one more run, and the second promises neither a retry nor a skip. With every run spent, either says we'll skip. On the last tick before ship-by the email instead says no gift can arrive in time, suggests something local and asks for nothing (`no_ideas_late`); the close the next day then sends no email. If that email is refused, or the process dies before it goes, `round_too_late_email_failed` (a refusal only) is logged, nothing more is tried that day, and the close sends the "skipped" email instead. After "None of these", earlier ideas that can come back go out in a heads-up ("your earlier ideas are still here") in place of these. Nothing is sent while the engine is off or the buyer isn't paid; the round skips silently at its deadline.

**Deploying and rolling back ALL-167.** The database ships first: the new code reads `rejections.owned` (`readRestored`, on the round screen and in the heads-up) and records `no_ideas_late`, which the old step check refuses. The old code runs on the new database. After a rollback of the code, rows with `no_ideas_late` stay valid and the old code ignores them: a round told too late that day may run once more and be told "no ideas" again, and a round told only by `no_ideas_late` closes without the "skipped" email, since the old code doesn't count that key. Ideas already back stay on offer. Never put the old step check back while `no_ideas_late` rows exist.

**Once, after the code is live:** rounds that were told there were no ideas before it are not due until their ship-by day, so wake them for the next tick, which brings their earlier ideas back where it can and otherwise sends nothing. First list them (read-only), and stop if the list isn't what you expect:

```sql
select r.id, r.user_id, r.ship_by_deadline, r.next_action_at
  from concierge.gift_rounds r
 where r.status = 'generating' and r.closed_at is null
   and r.ship_by_deadline > (now() at time zone 'utc')::date
   and exists (select 1 from concierge.gift_ideas i where i.round_id = r.id and i.status = 'rejected')
 order by r.ship_by_deadline;
```

Then, once, the same rounds:

```sql
update concierge.gift_rounds r set next_action_at = now()
 where r.status = 'generating' and r.closed_at is null
   and r.ship_by_deadline > (now() at time zone 'utc')::date
   and exists (select 1 from concierge.gift_ideas i where i.round_id = r.id and i.status = 'rejected');
```

**Zinc offers are judged on the worst case:** orders don't choose a shipping method, so each offer is judged on its slowest delivery and its highest shipping price.

**How we see it working:** the events `ideas.run_started` and `ideas.run` in the Vercel logs, with ids, counts, stage, outcome and cents (AI plus Zinc), never names or gift text. `costUnknown: true` on `ideas.run` means an AI call was cut off by its timeout or the tick's deadline, its connection dropped, or its reply couldn't be read or priced, so its cost never came back and `cost_cents` is too low; check the Gateway's own spend for that time. Each run is also a row in `concierge.idea_runs`. On `ideas.run`, `top_ups` counts the extra brainstorms of a short run, `top_up_skipped` says why a short run didn't top up (`time` or `cost`), and `zinc_429_retries` counts lookups tried again after a 429 (T119); `unranked: true` means a top-up cost more than expected and left no room for the rank, so the ideas were saved in the order found with the brainstorm's reasons. Each `ideas.candidate_dropped` with `reason: not_found` carries `hits` (how many Zinc gave), `brand_mismatch` (true when it gave some but none was kept for the brand) and `look_alikes` (how many named the brand only as an accessory or dupe, like "Lid for YETI" or "Stanley Cup Dupe", which are never bought); many `brand_mismatch: true` with `look_alikes: 0` means the brand match is too strict, many `look_alikes` means the AI's searches find accessories, and many `hits: 0` means the AI's searches are too narrow. With the Walmart fallback on (T124), such a drop also carries `walmart_hits`, and `ideas.run` counts `walmart_searches` (candidates sent to Walmart) and `walmart_finds` (Walmart products priced and kept by the judge, before duplicates and the rank); each search also logs `ideas.walmart_fallback`. `ideas.run` also counts where photos came from (T125): `photos_from_page` (read free from the store's page) and `photos_from_zinc` (Zinc's paid details); a photo from the search hit, the list or a kept quote counts in neither. Many `photos_from_zinc` and few `photos_from_page` means the stores are blocking the page reads (Amazon often does). A saved Walmart idea has `retailer = 'walmart'` and a `walmart.com/ip/<id>` link, and is approved, re-priced and bought like a Walmart list gift.

**Tests and money.** Browser tests use the fake Gateway (`apps/web/e2e/fake-gateway.ts`) and the fake Zinc (`e2e/fake-zinc.ts`), so they spend nothing. `pnpm ai:eval --ideas` is the only command that calls the real AI and Zinc for ideas; it spends money, so run it only with Jim's go-ahead, never in CI.

## Tax estimate by address (ALL-214)

Every gift's estimated tax uses the best rate we have for its address: the rate the store charged on our last order to that ZIP, else the state's rate from `concierge.sales_tax_rates` plus a 1-point buffer, else the flat `idea_tax_estimate_pct`. How it works: [technical-design.md §4.2](technical-design.md#42-budget) and T116. The settings are in the [idea engine's table](#gift-idea-engine-all-27) (`tax_by_address_enabled`, `tax_learned_tolerance_bps`, `tax_estimate_buffer_bps`).

**How we see it working:** `ideas.run`, `order.quoted` (a card buyer's buy screen pricing a ship-to) and `order.approved` carry `tax_source` (`learned`, `state` or `flat`); `ideas.repriced` follows an address save, and `ideas.reprice_failed` means a re-price failed (the address was still saved). Events carry ids and the source only, never a state, ZIP or street.

### Turning it off

As the admin account, in the Supabase SQL editor, no deploy:

```sql
update concierge.app_settings set value = '0' where key = 'tax_by_address_enabled';
```

Every estimate, buy-screen quote, approval and fix-page re-quote then prices at the flat `idea_tax_estimate_pct`, and saving an address re-prices nothing. A card buyer's approval still re-prices each pick, at the flat rate, so the card hold matches the flat figure the buy screen shows. The switch works whatever the tolerance and buffer settings hold. Ideas already re-priced keep their figures until their next re-price or run. Set it back to `1` to turn it on. Or use Vercel's instant rollback: the code before ALL-214 runs unchanged on the new tables.

### Re-pricing the open ideas once, when it ships

Ideas saved before tax by address were all priced at the flat 8%. Once, right after the deploy that turns it on (PR 2), re-price every open (`proposed`) idea at its person's address rate, by the same rule as an address save, so emails, the round screen and the buy screen agree:

```
pnpm tax:reprice-open --prod --dry-run   # counts only: people, and ideas that would move
pnpm tax:reprice-open --prod             # re-prices them
```

Run the dry run first. It needs the Supabase CLI login as the admin account, like `pnpm live-check`; the keys stay in the process. It prints ids and counts only. Running it again is safe and changes nothing (an idea already at its rate isn't touched); a run that stops partway can simply be run again. A person with no address stays at the flat rate. `--local` runs it against the local database.

### Refreshing the sales tax table

**Source:** the Tax Foundation's "State and Local Sales Tax Rates" (published each January and July; the seed is midyear 2026, rates as of 2026-07-01). Each row is the state's published **combined** rate (state plus average local) in basis points: 8.20% is 820. The repo's copy is the seed in `supabase/migrations/20261205100000_sales_tax_rates.sql`, listed in `design/plans/ALL-214-tax-estimate-by-address.md` > Appendix. Don't add the buffer to the table; `tax_rate_bps` adds it.

**Twice a year (January and July):** compare the new table with ours, then add a data-only migration that updates the rows that changed, with the new `source` and `effective_on`:

```sql
update concierge.sales_tax_rates
   set combined_rate_bps = 850, source = 'Tax Foundation, 2027', effective_on = '2027-01-01'
 where state_code = 'TX';
```

CI's `migrate` job applies it to dev, then prod, on merge. It changes no table shape, so the database map doesn't change. If a row that `supabase/tests/sales_tax_rates.test.sql` checks moves, update the test too.

**An urgent fix to one row, without a deploy:** run the same `update` as the admin account in the Supabase SQL editor on each environment. It takes effect on the next estimate. Then commit the same change as a migration, so the repo stays the source and a fresh database matches. Raising a rate makes a card buyer's open buy screen refuse Buy now once with the new figure (`price_changed`); lowering it goes through at the lower cap. Ideas already saved keep their tax until the person's address is saved again or a new run.

## Health email (ALL-35)

Once a day Vercel Cron calls `GET /api/health` at 14:00 UTC, two hours after the tick (T87). On Hobby (again since 2026-12-20, T130) each cron starts anywhere in its hour, so the tick starts 12:00–12:59 and the check 14:00–14:59, at least an hour apart. (On Pro they started on the minute.) The route checks `CRON_SECRET` as the tick does. Its first query pings the database, which also keeps the free Supabase project from pausing (it replaced `/api/keepalive`, T22). Then it reads `concierge.health_snapshot`, the AI Gateway credit and the app's Zinc balance, and emails the owner inbox when something needs the owner. On `health_all_clear_weekday` (Monday) it always emails: the week's counts, plus "All clear" or the problems. Each line in the email carries ids only (round, order, user) and a **What to do** link to its heading below.

- **Launch numbers (ALL-58):** while `health_launch_numbers` is 1, the email goes every day and ends with six counts, each for the last 24 hours and all time: new signups, lists started (a list counts once it has a gift), gifts added, friends' lists saved, gifts claimed and people added. They come from `concierge.launch_numbers`, counts only. Accounts marked `metrics_excluded` (the team's own and test accounts) are left out; mark a new one with `insert into concierge.accounts (user_id, metrics_excluded) values ('<user id>', true) on conflict (user_id) do update set metrics_excluded = true;`. If the numbers can't be read the email says so in one line and logs `health.launch_numbers_failed`; the rest of the email is unchanged. Visitors and where they came from are in Vercel Web Analytics, not here.
- **Turning it off:** set `health_email_enabled` to `0` in `concierge.app_settings`, no deploy needed. The ping still runs, so the database stays awake, and it logs `health.checked {result: "off"}`. Two emails still go with it at 0, because the setting can't be read first: "The database can't be reached" (the ping runs before any setting) and "The health check couldn't run" when the setting itself can't be read or the route's wiring fails.
- **How we see it working:** one `health.checked` event a day, with `result` (`sent`, `quiet`, `off`, `db_down`, `send_failed` or `failed`), `problems`, `sent` and `weekly`; a `failed` one also has `stage`. The route answers 500 for `db_down`, `send_failed` and `failed`, so Vercel's cron list shows the failure too. `health.send_failed` (an alert) means Resend refused the email. `health.vendor_check_failed {vendor}` means a balance couldn't be read in two tries; while something uses that vendor, the email says so too.
- **A check that can't run says so.** If a setting, the snapshot or the route's own wiring fails, the owner still gets a short fixed email, "The health check couldn't run", naming the stage it stopped at (see its heading below), so a broken checker never looks like a quiet day.
- **Rolling back:** an instant rollback also restores the older deployment's cron list ([Vercel: rollbacks and cron jobs](https://vercel.com/docs/cron-jobs/manage-cron-jobs#rollbacks-and-promotions-with-cron-jobs)). Rolled back past this change, Vercel calls the old `/api/keepalive` again, which that deployment still has, so the database stays awake; only the health email stops. A run due in the minutes of the switch can be missed or reach the other deployment.
- **Off production,** `?now=` sets the check's clock, as on the tick.
- **The links** point at this file on the public GitHub repo (`main`), set in `healthWiring` (`apps/web/lib/wiring.ts`). If the engineering docs are hidden before launch, move the runbooks and change that link, or the email's links break.

**Settings** (rows in `concierge.app_settings`):

| Key | Default | What it does |
|---|---|---|
| `health_email_enabled` | 1 | 0 stops the email; the ping still runs |
| `health_all_clear_weekday` | 1 | The day the email always goes, in `Date.getUTCDay()` numbers (0 is Sunday) |
| `health_launch_numbers` | 1 | 1 adds the launch numbers and sends the email every day, even when all is well; 0 drops them and the email goes only when something needs you or on the weekly day |
| `ai_credit_low_cents` | 500 | Warn when the AI Gateway credit drops below this |
| `zinc_app_balance_low_cents` | 500 | Warn when the app's Zinc balance drops below this |
| `health_vendor_timeout_ms` | 10000 | How long each vendor balance check may take, its two tries together. Both vendors run together, so keep it well under the route's 60 s |

It also reads `round_max_attempts`, `placing_stale_minutes`, `hold_final_days`, `idea_engine_enabled`, `capture_extraction_enabled` and `amazon_paste_lookup_enabled`. The AI credit is only checked while ideas or capture extraction are on, and the app's Zinc balance only while ideas or Amazon paste lookups are on, so switching those off doesn't bring a daily warning. A setting it can't read fails the check (`health.checked {result: "failed", stage: "settings", alert: true}`) and sends "The health check couldn't run"; there's no fallback value.

### The database can't be reached

The ping failed twice. Nothing else was read, so this is the only line.

1. Open the Supabase dashboard for the environment (as the admin account). A paused project shows a **Restore** button: restore it. If Supabase shows an incident, wait for it to clear.
2. If the project is up, check the deployment's Supabase env vars in Vercel (`SUPABASE_SECRET_KEY`, or `GIFT_SUPABASE_SECRET_KEY` on production).
3. Call the route again with the cron secret, or wait for tomorrow's check, to confirm.

### The tick didn't finish

There's no heartbeat row for today in `concierge.tick_heartbeats`, or today's row started and never finished (Vercel stopped the tick at its 300 s limit). The line gives the last successful finish.

1. In Vercel, check the project's Cron Jobs list and the latest production deployment: crons only run on production.
2. Check `CRON_SECRET` on production. A tick refused for the secret writes no row.
3. Read the tick's function logs for `round_tick_failed` and `tick.heartbeat_failed`. A row that never finished means the run hit its time limit; see **Round fan-out** and `tick_deadline_ms` under **Gift idea engine**.
4. Once it's fixed, call the tick by hand with the secret: the rounds catch up. Running the tick again the same UTC day starts that day's heartbeat row afresh, so failures the morning's jobs already added drop out of that day's count (and the weekly email's).

### The tick reported failures

Today's tick finished with `result = 'failed'`, or some rounds couldn't be handed to the queue (fan-out sends). The line gives both counts.

- **Fan-out sends failed:** **Round fan-out**, "Sends are failing".
- **The tick failed:** read its function logs around 12:00 UTC for `round_tick_failed`, and see **Round engine on/off** under **Environments**. A round step that fails alone retries and isn't listed here: it's counted in the weekly email, and repeats show up as **Stuck rounds**.

### Stuck rounds

An open round has used `round_max_attempts` claims without finishing a step. The engine logs `round_stuck` on each retry.

1. Search the Vercel logs for the `round_id` (kept about an hour on Hobby, so look right away) and read the failing step's error `name` and `code`.
2. Fix the cause (a setting, Zinc, Resend), then reset the round's attempts: `update concierge.gift_rounds set attempts = 0 where id = 'ROUND_ID';`. The next tick tries again.
3. To stop the engine while you look: **Round engine on/off**.

### Order unconfirmed

We sent an order to Zinc and Zinc has no record of it. Follow **Unconfirmed orders** under **Zinc ordering**, with the `order_id` and `user_id` in the line.

### Order stuck placing

An order has been `placing` since before today's tick, and for longer than `placing_stale_minutes`, so the tick's sweep already looked and couldn't settle it.

1. Search the logs for `order.sweep_skipped` or `order.sweep_failed` with that `order_id` (see **Alerts**).
2. Find the order in the buyer's Zinc dashboard by our `order_id`, then settle it as placed or failed, as in **Unconfirmed orders**.

### Held for a Zinc problem

An order is `held` with `hold_reason` `retry` (Zinc failed in a way worth trying again) or `not_allowed` (Zinc refused the buyer's account). Funds, setup, address and paused holds are the buyer's to fix, or the owner's own switch, and aren't listed.

- **`retry`:** check Zinc's status. The next tick tries again; if it keeps failing, read the logs for the `order_id`.
- **`not_allowed`:** check the buyer's Zinc account (verification, limits). The buyer has been told; reach out if they're stuck.

### Ideas can't run here

`idea_engine_enabled` or `capture_extraction_enabled` is 1, but the AI Gateway (`AI_GATEWAY_BASE`, `AI_GATEWAY_API_KEY`), or for ideas Zinc (`ZINC_API_BASE`, `ZINC_API_KEY`), isn't set on this environment. The line says which. Set the missing env vars in Vercel and redeploy, or set the switch to 0. See **Gift idea engine**.

### Gift ideas failed

At least one idea run ended `failed` in the last day; the line has the count. The tick itself still reports ok. A failed run counts toward `idea_round_runs_max`, so fix it before the next tick or the round may end with no ideas.

1. If **A vendor check failed** is in the same email, start there.
2. Find the runs: `select id, round_id, started_at, stage from concierge.idea_runs where outcome = 'failed' and finished_at > now() - interval '25 hours' order by finished_at desc;`.
3. Read `ideas.run` in the function logs (Hobby keeps them about an hour) for `error`, `error_kind` and `error_status`. A 401 or 403 is the key; a 404 is a wrong address or model; a 5xx is the vendor's trouble. A status of 0 or none means no reply, or a reply we couldn't use: `error_kind` says which (`malformed` was an unreadable reply; `unavailable` with no status can also be a model with no price).

### A vendor check failed

The AI Gateway credit or the app's Zinc balance couldn't be read in two tries. Shown only while something uses that vendor. Ideas probably can't run either.

1. Read `health.vendor_check_failed` for the `status`. A 401 or 403 is the key; a 5xx is the vendor's trouble; 0 or none means no reply, or one we couldn't read.
2. **AI Gateway:** if the key is refused, or you can't tell, create a new one, check it against `/v1/credits`, store it as the production `AI_GATEWAY_API_KEY` (Secret) and redeploy.
3. **Zinc:** check `ZINC_API_KEY` and `ZINC_API_BASE` on production, and Zinc's status.
4. Confirm with `vercel crons run /api/health`. `vercel env run` on a laptop may use a different key, so it proves nothing about production's.

### AI credit

Two lines lead here:

- **Out of AI credit: ideas are paused.** An idea run ended `no_credit` in the last day, or the AI Gateway credit is at or below 0 (an overrun shows negative). A run that hits it isn't counted against the round and the buyer gets no email: the round waits and tries again on a later tick. With fan-out off, the tick starts no other idea run after the first `no_credit`; with fan-out on, each due round's job tries its own run, and `idea_round_runs_per_day` bounds both. The line lists open rounds still waiting on ideas within `hold_final_days` of their ship-by deadline; those are the ones to watch. A round still waiting on credit at its ship-by deadline is skipped and the buyer gets the "skipped" email, never a silent skip.
- **AI credit is low.** The credit is below `ai_credit_low_cents` ($5).

Both balance lines only appear while `idea_engine_enabled` or `capture_extraction_enabled` is 1, since nothing else spends the credit. A run's `no_credit` line appears regardless. The Gateway answers both an empty balance (`insufficient_funds`) and a used-up budget (`quota_for_entity_exceeded`, [Vercel: budgets](https://vercel.com/docs/ai-gateway/observability-and-spend/budgets)) with HTTP 402, and the app treats any 402 as out of credit.

Auto top-up is off for now, so the owner tops up by hand:

1. Vercel dashboard (as the admin account) > AI Gateway > Credits: add credit.
2. If the Gateway refuses because the $100 monthly team budget is used up, raise the budget there or wait for the new month.
3. The next tick runs the waiting rounds. To stop spending instead, set `idea_engine_enabled` to 0.

### Zinc app balance low

The app's own Zinc account (the `ZINC_API_KEY` used for product lookups, T17) is below `zinc_app_balance_low_cents` ($5). Checked only while `idea_engine_enabled` or `amazon_paste_lookup_enabled` is 1, the two things that use that key. When it runs out, idea runs and Amazon paste lookups can't look products up. Add funds in that account's Zinc dashboard. Buyers' own wallets aren't checked here; they're told about their own funds holds.

### Waiting on the buyer

An open round is waiting on the buyer (an address, funds or setup) within `hold_final_days` of its ship-by deadline. The buyer has already been emailed, and the round skips at its deadline with the "skipped" email if nothing changes. The owner may contact the buyer to help them finish in time (find them by `user_id` in Supabase). These rounds are also counted in the weekly email.

### The health check couldn't run

The check itself failed, so today's other lines are unknown. The line names the stage it stopped at, never the error:

- **`settings`:** a setting it reads (listed above under **Settings**) is missing or can't be read. Check `concierge.app_settings` for the row, and whether a migration renamed or removed it.
- **`snapshot`:** `concierge.health_snapshot` failed, or its answer didn't match the shape the code expects. Usually a migration changed a table it reads, or the function and the code are out of step after a deploy or rollback. Run `select concierge.health_snapshot(now());` in the SQL editor to see the error.
- **`wiring`:** the route couldn't build its clients, usually an environment variable missing on that deployment (`SUPABASE_SECRET_KEY`, or `GIFT_SUPABASE_SECRET_KEY` on production). Check them in Vercel and redeploy.

Read `health.checked {result: "failed"}` in the function logs soon (Hobby keeps them about an hour) for the error's `name` and `code`. Once fixed, call `/api/health` with the cron secret to confirm.

## My list saving (ALL-127)

My list saves each change as it's made, through `lists.save_list_checked`, which refuses a save made from an out-of-date version and returns the gifts it wrote with the new version (T74; behaviour in `design/ui.md` > Editing and saving > My list).

**Ship order:** the migration (`20261116150000_save_list_checked.sql`, with its pgTAP tests, the regenerated types and the e2e seed) ships as its own PR first, and its CI `migrate` job must finish green on dev and prod before the code PR merges. On its own it changes nothing: no deployed code calls the new function.

**The close route, `POST /api/lists/save-on-close`.** When a tab is hidden or closes with a remove not yet saved, the page posts `{ listId, version, removeIds }` here with `fetch(…, { keepalive: true })`. The proxy lets the path through signed out (`lib/supabase/proxy.ts`), so the route checks everything itself: a signed-in user (401), a same-origin `Origin` header (403), a JSON content type (415), a body under 64 KiB by its `Content-Length` and its text (413), and exactly those three fields, with uuid ids, at most 500 (400). It reads the list, drops those gifts and saves the rest through the checked path. It answers 200 with `{ version, behind }` when saved, so a tab that was only hidden carries on from that version; 404 when the list isn't the caller's; 409 when two saves in a row were refused; 500 otherwise. It isn't `/api/keepalive`, which is the daily Supabase ping.

**Seeing it work on production (E9):** events, ids only.

| Event | Means |
|---|---|
| `list_save_stale` | A save was refused because the list changed in another tab or device; the tab got the latest and saved again. A few are normal. |
| `list_close_sent` | A hidden or closing tab sent its removes. `outcome` is `saved`, `stale`, `not_found` or `error`; `behind` says the tab's version was already out of date. Anything but `saved`, repeating, means removes made just before leaving a tab are coming back. |
| `list_save_failed`, `list_read_failed` | A save or a read of a list failed in the database (`code` is the Postgres or PostgREST code). The person sees "Couldn't save" or a load error. Repeating means My list is down. |

**Rolling back:** Vercel's instant rollback goes back as far as save-as-you-go (ALL-127). The old `lists.save_list` that the Save button before it used was dropped in ALL-130, so a rollback past ALL-127 would leave My list unable to save. Code from before ALL-142 also stores `http://` photo links as they come, which the database now refuses, so on that code a save with a newly added http photo fails as a whole.

**Rules the database enforces (ALL-142):** however a gift is written (My list, the extension, or straight through Supabase's API), a list holds at most `list_max_items` (500) gifts, and a gift's photo address starts with `https://` (or `http://` on localhost, for local Supabase storage). A save past the limit fails with `23514`; My list and the extension check the same setting first and say so plainly. An https photo on someone else's server can still see who opens a shared list; ALL-143 serves them through our server.

## Favorites and sorting a list (ALL-190)

An owner stars up to `list_max_favorites` (3) gifts on My list; friends see them first on the shared list, can sort by price, and see claimed gifts last (planning decision 69, T107). Display only: no money moves and nothing else reads `list_items.favorite`.

**Seeing it work on production (E9):** how many lists use favorites, in the Supabase SQL editor:

```sql
select count(distinct list_id) as lists_with_favorites,
       count(*) as favorite_gifts
  from lists.list_items
 where favorite;
```

A failed read of the setting logs `lists.favorites_setting_failed` and hides the stars; My list still works.

**Turning it off:** Vercel's instant rollback. Older code doesn't send `favorite`, and a save without it keeps each gift's star (T107), so rolling back and forward again loses nothing. There's no settings switch: the feature can't charge anyone or leak anything.

## Adding a list's owner from their link (ALL-123)

A signed-in buyer who opens someone's share link sees whose list it is and a card to add the owner to their people or link someone they already have; a person with no list gets a prompt at the top of their page to paste one (T78). Spec: [design/plans/ALL-123-add-from-list-link.md](plans/ALL-123-add-from-list-link.md).

| Setting (`concierge.app_settings`) | Default | What it does |
|---|---|---|
| `list_link_card_enabled` | 1 | Off switch. On only when the value is exactly 1; any other value is off. |
| `list_birthday_enabled` | 1 | Off switch for shared birthdays (T97). On only at exactly 1, with the card on too. Set to 0: the Add form starts empty, and Settings only offers Remove. Events: `account_birthday.saved`, `.removed`, `.failed`. |
| `list_sizes_enabled` | 1 | Off switch for shared sizes (T99). On only at exactly 1, with the card on too. Set to 0: the sizes read returns nothing, so no panel shows, and Settings only offers Remove all. Events: `account_sizes.saved`, `.removed`, `lists.owner_sizes_failed` (an error code only). |
| `share_season_name`, `share_season_start`, `share_season_end` | `"Christmas"`, `"2026-11-01"`, `"2026-12-26"` | The season signed-out visitors are asked to make a list for (ALL-191): the card leads with "Make your Christmas list. Free." and the after-claim box asks "Want your own Christmas list?". On from the start date up to the day before the end date, in the visitor's time zone. Outside it, or if a row is missing (event `share_season.unreadable`), the card reads "Keep …'s list, and make your own. Free." and the box says "wish list". Turn it off now: set `share_season_end` to a past date, e.g. `update concierge.app_settings set value = '"2026-01-01"' where key = 'share_season_end';`. Next year: change the three values. |

**What off looks like:** no add/link card on a shared list, no "Does … have a GiftsAF list?" prompt or "See their list" card on a person's page, and no owner name anywhere: the shared list's heading reads "Their list" (even for a buyer whose own person is linked to it; the owner still sees their own title), and link previews show the generic card. A person's **Their list** row opens the old screen instead of the share page, for linked and unlinked people alike: paste a link when there isn't one, **Unlink** when there is.

**Turn it off:** `update concierge.app_settings set value = '0' where key = 'list_link_card_enabled';` (Supabase SQL editor as the admin account, no deploy). Links already made stay.

**Turn it back on:** `update concierge.app_settings set value = '1' where key = 'list_link_card_enabled';` Pages pick it up on the next load.

**Seeing it work on production (E9):** events, ids only: `lists.linked_from_share` (a person linked from the card or the prompt), `lists.unlinked_from_share` (Remove on the card) and `people.added_from_share` (a person added and linked in one save). Failures log `person_link_failed`, `person_unlink_failed`, `person_share_token_failed`, `person_list_photos_failed`, `person.add_failed` and `share_preview_failed` with the Postgres code.

**Rolling back:** Vercel's instant rollback. The migration replaces `add_person` with one that takes an optional 18th argument, so the old code's 17-argument calls still work, and otherwise only adds; nothing in the database needs undoing.

## Extension: Add to my list (ALL-78, T77)

The extension adds the product on the open tab to My list through `POST /api/lists/items`, which calls `lists.add_item`. Spec and plan: [design/plans/ALL-78-add-to-my-list.md](plans/ALL-78-add-to-my-list.md).

**Release order (E9):** before the migration runs, check that prod's longest gift link is under about 2,000 characters: `select max(char_length(product_url)) from lists.list_items`. The migration adds `match_key` as an indexed generated column, and a key too long for the index fails the migration. Ask the owner before running anything on prod. Then merge the web code and the migration (`20261121100000_extension_add.sql`) and wait for the `migrate` job to finish green on dev and prod. Check the route answers on production. Only then submit the extension package to the store. The new build calls a route that must already exist.

**Off switch (E7):** set `extension_add_enabled` to `0` in `concierge.app_settings`. The route answers 503 and the popup says "Adding from the extension is paused". No deploy needed. Set it back to `1` to turn it on.

**Photos:** they live in the public `list-photos` bucket as `<gift id>.jpg`, written only by the route. When a gift, its list or its account is removed, the photo goes into `lists.photo_deletions`, and the daily tick (`/api/rounds/tick`) deletes it once it has waited `list_photo_cleanup_min_age_minutes` (60), up to `list_photo_cleanup_batch` (500) a day; the rest wait for the next day. If photos linger, check the tick ran and look for `list.photo_cleanup_skipped` (a cleanup setting couldn't be read, so that day was skipped) or `list.photos_left` (the Storage API refused the delete; tomorrow retries). Other tunables are the `app_settings` rows `list_photo_width_px`, `list_photo_jpeg_quality` and `list_photo_max_bytes`. Keep `list_photo_max_bytes` below the bucket's 1 MB limit, or uploads fail.

**Photo repair (daily tick):** after the photo clear-out, the tick tries again for up to `photo_repair_per_run` (20) gifts with a link but no photo, or only the guessed Amazon `/images/P/` one, added in the last `photo_repair_max_age_days` (60), starting no new gift after `photo_repair_budget_ms` (60000), since it shares the tick's 300 s with the rounds. Real people's gifts go first (`accounts.metrics_excluded` last), most active owner first. Every gift gets one free page read first (T125: a paid lookup is the last resort). An Amazon gift's page is read at `amazon.com/dp/<ASIN>` within `idea_page_photo_timeout_ms` (5 s) and must still be that product; only when it gives no usable photo (none, or one that fails the download or size check) does the gift get one Zinc lookup (counted in `amazon_paste_lookups_per_day_total`, logged as `list.amazon_lookup` at `zinc_lookup_cents`). Zinc's limit or switch stops only the paid lookup; the free reads go on. Other stores get one plain page read of the gift's link. `lists.photo_repaired` carries `source` (`page` or `zinc`). When both the page and Zinc fail, `last_outcome` keeps Zinc's reason. A photo found is stored as `<gift id>.jpg` like an extension photo; under `photo_repair_min_px` (100) on a side is refused. Failures wait `photo_repair_backoff_days` (1), doubled each time, and stop after `photo_repair_max_attempts` (4); the state is in `lists.photo_repairs`. Events: `lists.photo_repaired`, `lists.photo_repair_failed` (`outcome`, `store`, `attempt`). A run claims the gifts it picks for `photo_repair_claim_minutes` (15), so two overlapping runs never try the same gift. Repair lookups share the daily Zinc total with people's pastes: each one takes a lookup from `amazon_paste_lookups_per_day_total` (not from anyone's own allowance), so a run can use at most `photo_repair_per_run` of it a day. Downloads follow `store_page_read_enabled` too. **To switch it off**, set `photo_repair_enabled` to 0. **To run only the repair** (no rounds, no heartbeat), call the tick with curl: `curl -H "Authorization: Bearer $CRON_SECRET" "https://giftsaf.com/api/rounds/tick?only=photo_repair"`. Any other `only` value answers 400 and runs nothing. `vercel crons run` may drop the query string and run the whole tick, so don't use it for this.

**Claimed gifts reveal (daily tick, T131):** a week after a list owner's occasion, the tick moves the gifts claimed by then into the list's Claimed section and emails the owner once (planning decision 73). It looks at up to `list_reveal_batch_max` (500) lists with a live claim. Each list is done on its own, so one failure (`list.reveal_failed`, with the list id) never stops the rest; a run logs `list.reveals_run` with counts. A missing setting skips the day (`list.reveals_skipped`). An email that fails is logged as `list.reveal_email` with `sent: false` and isn't sent again: the reveal stands and the pop-up on My list still greets the owner. **To switch it off**, set `list_reveal_enabled` to 0 (nothing is revealed; claims stay hidden); `list_reveal_email_enabled` = 0 stops only the emails. **To run only the reveal**: `curl -H "Authorization: Bearer $CRON_SECRET" "https://giftsaf.com/api/rounds/tick?only=list_reveals"`. Outside production, `&now=<ISO time>` runs it as of that time (the browser test does). **Before switching it on**, count what the first run would reveal, read-only, in the SQL editor: `select count(distinct i.list_id) as lists, count(*) as gifts from lists.gift_claims c join lists.list_items i on i.id = c.item_id where c.claimed_at < '2026-12-26T00:00:00-10:00';` That's an upper bound: gifts with a live concierge order and lists whose birthday falls in the next 60 days wait.

**Seeing it work on production:** event `list.extension_add`, with `outcome` (`added`, `duplicate`, `likely`, `full` or `failed`) and ids only.

## iPhone Save to GiftsAF Shortcut (ALL-220)

iPhones don't let a website join the Share menu, so iPhone people get there with a Shortcut: tap Share in Safari, the Amazon app or any store app, tap **Save to GiftsAF**, and My list opens with the product already in the add box, looking itself up (`https://giftsaf.com/lists?add=<shared text>`). Someone with an iPhone, iPad or Mac builds the Shortcut once and shares its iCloud link. My list then shows "Add gifts from any app's Share menu. **Install the iPhone shortcut**" under the add box, to iPhone and iPad visitors only. The link opens a how-to page on GiftsAF, `/iphone-shortcut` (ALL-223), whose **Get the shortcut** opens the iCloud link and which shows where the Shortcut appears in the Share menu. The Shortcut is live since 2026-12-06: `iphone_shortcut_url` is `https://www.icloud.com/shortcuts/787053dc599b4059b1ef2de633a9ae83`. With the setting empty, nothing shows.

**Building it** (Shortcuts app, iOS 17 or later, or macOS Sonoma or later):

1. Open **Shortcuts**, tap **+** for a new Shortcut, and name it **Save to GiftsAF**.
2. Open its details (the **ⓘ** button, or the settings at the top on a Mac) and turn on **Show in Share Sheet**. Under what it receives, keep only **URLs**, **Safari web pages** and **Text**. When there's no input, choose **Stop and Respond** (or leave the default).
3. Add the action **Combine Text**, set its input to **Shortcut Input** and the separator to **Space**. Some apps share a link and some words together; this makes them one piece of text, and GiftsAF finds the link inside it.
4. Add the action **URL Encode**, and set its input to **Combined Text**.
5. Add the action **Open URLs**. In its box, type `https://giftsaf.com/lists?add=` and then, straight after the `=` with no space, insert the **URL Encoded Text** variable (from the variable bar or a long press).
6. Set the icon (tap the icon at the top): a gift in a teal or yellow colour.
7. Try it: in Safari, open any Amazon product, tap Share, then **Save to GiftsAF**. My list should open with the product being looked up. Try the Amazon app too, which shares "Check out this deal: … https://a.co/d/…". If Safari sends only the page title, turn off **Safari web pages** in step 2 so it sends the link. The Shortcut always opens Safari, even for someone who added GiftsAF to their Home Screen, and the two keep separate sign-ins: sign in to giftsaf.com in Safari once, or the gift lands on a guest list.
8. Share it: open the Shortcut's menu, **Share**, **Copy iCloud Link**. The link looks like `https://www.icloud.com/shortcuts/…`.

**Why URL Encode is required:** the shared text goes after `?add=` in one web address. Store links are full of characters that mean something in a web address: Amazon's has `?` and `&` (`…/dp/B0XYZ?th=1&psc=1`), and some have `#`. Without encoding, `&psc=1` would be read as a separate parameter, everything after a `#` would become the page's fragment instead of part of `add`, and a `+` would turn into a space, so GiftsAF would get a cut-off or changed link. URL Encode turns them into `%3F`, `%26`, `%23` and `%2B`, and the page gets the whole text back.

**Putting the link in the app:** `/lists?add=` fills the add box from the shared text (#307, live since 2026-12-06), so the link can go in as soon as the Shortcut is tested. In the Supabase SQL editor for production, signed in as the admin account, with the link from step 8:

```sql
update concierge.app_settings
set value = to_jsonb('https://www.icloud.com/shortcuts/<the id>'::text)
where key = 'iphone_shortcut_url';
```

The next load of My list on an iPhone shows the link; no deploy. Only an `https://www.icloud.com/shortcuts/…` link is shown; anything else reads as empty and logs `iphone_shortcut.not_a_link`.

**Off switch (E7):** `update concierge.app_settings set value = '""' where key = 'iphone_shortcut_url';` hides the link again, and `/iphone-shortcut` answers 404 (the proxy checks the setting before the page streams, `shortcutPageGone` in `lib/supabase/proxy.ts`). The Shortcut keeps working for anyone who already has it, because it only opens the page.

**Hiding the link once it's used (ALL-223):** opening My list through a share on an iPhone or iPad (the Shortcut's `?add=`) means the Shortcut is installed, so the link goes for good, as it does when its ✕ is tapped. Signed in, that's `public.profiles.iphone_shortcut_hidden_at` (logged as `iphone_shortcut.hidden`, or `iphone_shortcut.hide_failed`); a guest's is the device's `giftsaf.iphone-shortcut-hidden` localStorage key, carried to the account at the next sign-in. The Shortcut opens Safari, whose storage is separate from the Home Screen app's, so a guest's arrival hides it in Safari only. To show it to someone again: `update public.profiles set iphone_shortcut_hidden_at = null where id = '<user id>';`.

**Changing the Shortcut:** edit it, share it again, and put the new iCloud link in the setting. People who already have the old one keep it until they get it again.

**Seeing it work on production (E9):** the link shows on My list in Safari on an iPhone, and a share through it opens My list with the product looking itself up. If the setting can't be read, the link stays hidden and `iphone_shortcut.unreadable` is logged. Live check that the link shows on an iPhone, on one line, opens the how-to page, and stays hidden on Android and computers: `pnpm live-check e2e-live/all-220-iphone-shortcut.spec.ts`. The how-to page, signed in and out, with Get the shortcut opening that link: `pnpm live-check e2e-live/all-223-iphone-shortcut-page.spec.ts`.

## Amazon paste lookups (ALL-141)

When a signed-in person pastes an Amazon link on My list, the server asks Zinc for that product's real name, price and photo (`GET /products/{asin}`), because Amazon answers our own page reads with a bot check. It runs on the **app's Zinc key** (`ZINC_API_BASE`, `ZINC_API_KEY`, as for the idea engine), so every lookup costs `zinc_lookup_cents`. It's open to everyone signed in, not just paid accounts (owner decision 2026-11-21), but only for pasting a link: nothing else calls it. Guests, and every other store, are unchanged (other stores still read the page, ALL-10).

**Turning it off (E7):** set `amazon_paste_lookup_enabled` to `0` in `concierge.app_settings` (Supabase SQL editor as the admin account, no deploy). Pasted Amazon links then give only what the link itself has: the name from its path and a guessed photo, and the person types the price. Set it back to `1` to turn it on.

**Settings** (rows in `concierge.app_settings`; change them in the SQL editor, no deploy):

| Key | Default | What it does |
|---|---|---|
| `amazon_paste_lookup_enabled` | 1 | 1 on, 0 off (above) |
| `amazon_paste_lookups_per_user_per_day` | 10 | Most lookups one person can make in any 24 hours. `lists.take_amazon_lookup()` counts them in `lists.amazon_lookups` and reads the limit itself. Past it, the paste works as when switched off |
| `amazon_paste_lookups_per_day_total` | 200 | Most lookups across everyone in any 24 hours, a ceiling on the day's spend (200 × `zinc_lookup_cents`, $2 at most). Past it, every paste works as when switched off and logs `over_limit` (owner decision 2026-11-21) |
| `amazon_paste_lookup_timeout_ms` | 10000 | How long a lookup waits for Zinc before the paste goes on without it |

**Seeing it work on production (E9):** event `list.amazon_lookup`, one per paste, ids only (no ASIN, no product name):

| Field | Means |
|---|---|
| `outcome` | `ok`; `off` (switched off); `not_configured` (no Zinc key on this environment); `over_limit` (the person's daily limit, or the ceiling across everyone); `not_found` (Zinc had no finished product); `unavailable` (Zinc or the quota failed, with `name`, `kind`, `code`, `status` when known); `bad_asin` |
| `cents` | What the lookup cost: `zinc_lookup_cents` when Zinc was called, else 0. Add these up for the spend |
| `user_id`, `ms` | Who, and how long it took |

Many `over_limit` from one `user_id` means someone is pasting a lot; `over_limit` from many people at once means the ceiling across everyone was reached; lots of `unavailable` means Zinc is down or the key is wrong.

**Shares the idea engine's Zinc key and rate limit.** Paste lookups use the same app key but aren't paced by `zinc_requests_per_second` (that pacing lives inside an idea run). A burst of pastes can push the key over Zinc's limit, so Zinc answers 429: those pastes log `unavailable` with `status: 429`, and an idea run at the same moment can hit 429s too. If that shows up, lower `amazon_paste_lookups_per_user_per_day` or switch paste lookups off.

## Amazon short links (ALL-199)

Spec and plan: [design/plans/ALL-199-amazon-short-links.md](plans/ALL-199-amazon-short-links.md). Design T108.

When a signed-in person pastes a US Amazon short link (`a.co/…` or `amzn.to/…`, what the Amazon app's Share button gives) on My list, the server action `expandShortLink` asks that host once, without following the redirect, and reads only the `Location` header (T108). If that is an `amazon.com`, `www.amazon.com` or `smile.amazon.com` address (upgraded to `https`), Paste a link carries on as if the full address had been pasted, including the Zinc lookup above. Anything else (another host, `amzn.eu`, `amzn.asia`, a timeout, no redirect) leaves the person with the same "Short links like a.co and amzn.to can't be followed…" message as before. Guests always get that message.

**Turning it off (E7):** set `amazon_short_link_enabled` to `0` (SQL editor as the admin account, no deploy). Short links then get the message, with no request made.

| Key | Default | What it does |
|---|---|---|
| `amazon_short_link_enabled` | 1 | 1 on, 0 off |
| `amazon_short_link_timeout_ms` | 3000 | How long the server waits for Amazon's redirect before giving up |

**Seeing it work on production (E9):** event `lists.short_link_expanded`, with `user_id`, `host` (`a.co`, `amzn.to` or `other`), `outcome` (`ok`, `off`, `bad_url`, `not_redirect`, `not_amazon`, `timeout`, `network`, `settings_missing` for a missing setting row, `settings_error` for a failed settings read) and `ms`. It never carries the link. A run of `not_redirect` or `not_amazon` for one `host` means that host changed how its short links answer. No automated test sees Amazon's real answer (we fake what we don't own, E5), so that event and the live check are how we'd notice.

## Inbound notes (ALL-31)

Users email a note to `notes@in.giftsaf.com` and it is filed on the right person (T70). Spec: [design/plans/ALL-31-email-capture.md](plans/ALL-31-email-capture.md).

**Ship order:** the migration PR merges first and its CI `migrate` job must finish green on dev and prod before the code PR merges.

**Setup**
1. Resend dashboard > Webhooks > add endpoint `https://giftsaf.com/api/inbound/resend`, event `email.received`. The free plan has one webhook endpoint.
2. Copy the endpoint's signing secret into Vercel as `RESEND_WEBHOOK_SECRET` (Production).
3. Set `INBOUND_NOTES_ADDRESS=notes@giftsaf.com` in all environments. ImprovMX forwards `notes@giftsaf.com` to `notes@in.giftsaf.com`, where Resend receives it; DMARC still passes (tested 2026-11-30). Mail sent straight to `notes@in.giftsaf.com` works too.
4. `RESEND_API_KEY` must be full access (reading received mail needs it).

**Settings** (`concierge.app_settings`)

| Setting | Default | Meaning |
|---|---|---|
| `inbound_email_enabled` | 1 | Off switch |
| `inbound_match_max_choices` | 5 | People offered as buttons in "Who is this about?" |
| `inbound_max_per_user_per_day` | 20 | Messages in plus emails out, per user |
| `inbound_link_hours` | 72 | How long the buttons work |
| `inbound_thread_lookup_max` | 10 | Sent emails checked when matching a reply |
| `inbound_thread_lookup_days` | 60 | How far back those are checked |
| `inbound_prune_days` | 7 | Days before `inbound_seen` and `inbound_events` rows are pruned |
| `action_link_prune_days` | 30 | Days after an emailed button expires before the daily tick deletes its `action_links` row; 0 or unset turns the prune off |

**Turn it off:** set `inbound_email_enabled` to 0. Mail is then ignored; no deploy needed.

**Events** (ids and a reason only, E6)

| Event | Means |
|---|---|
| `inbound.filed` | A note was filed to a person (`matched_by`: reply, name or choice) |
| `inbound.asking` | A note was saved and "Who is this about?" sent |
| `inbound.ask_capped` | "Who is this about?" was over the daily cap, so the waiting note and its image were deleted (with error fields if that delete failed; the daily clear-out then catches it) |
| `inbound.ignored` | A message was dropped, with a `reason` (disabled, auto_reply, unverified, unknown_sender, capped, unpaid) |
| `inbound.reply_capped` | An email back wasn't sent because of the daily cap |
| `inbound.reply_failed` | An email back failed to send |
| `inbound.read_failed` | A note was filed but reading it failed; "Try again" on the person's page reads it |
| `inbound.image_failed` | A note's image couldn't be downloaded or stored; the note was kept without it |
| `inbound.tip_failed` | The "Did you know?" tip failed to send |
| `inbound.failed` | Accepting or filing a message failed |
| `inbound.misconfigured` | `RESEND_WEBHOOK_SECRET` or `INBOUND_NOTES_ADDRESS` is missing |
| `inbound.notes_cleared` | The daily tick cleared unfiled notes (counts) |
| `inbound.notes_clear_failed` | The daily clear-out failed; it retries on the next tick |
| `inbound.note_images_left` | Deleting cleared notes' images failed (count); the next tick retries |
| `inbound.note_images_left_paths` | The storage paths still waiting, a few per line |
| `housekeeping.action_links_pruned` | The daily tick deleted expired emailed buttons (`deleted` count, 0 included) |
| `housekeeping.action_links_prune_failed` | That prune failed; it retries on the next tick |

**A note can be lost:** the webhook claims the email (an `inbound_seen` row) before fetching it from Resend. If that fetch fails after the claim, Resend has already had its 200 and any repeat delivery is skipped as seen, so the note is gone; it's logged as `inbound.failed` with the `email_id`, and the user can send it again.

**Testing in dev:** run a tunnel to the local app and point the Resend endpoint at `https://<tunnel>/api/inbound/resend`, with the secret in `.env.local`. With one endpoint on the free plan, switch it back to production afterwards.

## Cost tracking (ALL-144)

The Monday health email shows what a completed gift costs: AI, product lookups, and running the service. It also shows, on their own line, what Amazon lookups for lists cost (pasted links and the daily photo repair). The numbers come from `concierge.cost_events` (one row per costed call, recorded by the app) and `concierge.monthly_bills` (what you enter by hand). Both tables are server only, so use the SQL editor.

**Settings** (rows in `concierge.app_settings`):

| Key | Default | What it does |
|---|---|---|
| `cost_tracking_enabled` | 1 | 0 records nothing and drops the email section |
| `cost_window_days` | 90 | How many days back the averages look |
| `cost_record_timeout_ms` | 3000 | How long one cost write may run before it is given up on. Recording never fails the user's action, but can add up to this long plus one settings read |
| `cost_tracking_since` | the day it shipped | Nothing before this is counted: orders, costs or bill months |

**Turning it off and on.** Set `cost_tracking_enabled` to `0`. While it is 0, no costs are recorded, so the gifts placed then have none. Before turning it back on, reset the start so those gifts aren't counted:

```sql
update concierge.app_settings
   set value = to_jsonb(to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
 where key = 'cost_tracking_since';
update concierge.app_settings set value = '1' where key = 'cost_tracking_enabled';
```

**Marking the QA account.** Its costs are recorded but kept out of the averages (shown as "QA account"), and its orders aren't counted as gifts. Find its id in the Supabase dashboard (Authentication > Users, the QA account's address (`TEST_ACCOUNT` in `apps/web/scripts/live-check.mjs`)), then:

```sql
insert into concierge.accounts (user_id, costs_excluded) values ('<user id>', true)
on conflict (user_id) do update set costs_excluded = true;
```

Only `user_id` is required; the account row may not exist yet. The mark applies to costs recorded after it, so **mark the account before any live check** (`pnpm live-check` or by hand).

If a check ran first, repair the idea-run and order costs it left (run as postgres in the SQL editor):

```sql
update concierge.cost_events set excluded = true
 where idea_run_id in (select id from concierge.idea_runs where user_id = '<qa user id>');
```

Costs linked to an order can be repaired the same way with `order_id in (select id from concierge.orders where user_id = '<qa user id>')`. Capture-read costs (`ai_capture`) have no link to a user, so they can't be repaired; they stay in the averages.

**Entering bills.** One row per month and vendor, in cents, with `month` the first of the month. Entering the same month and vendor again replaces the first:

```sql
insert into concierge.monthly_bills (month, vendor, cents) values
  ('2026-12-01', 'Vercel', 2000),
  ('2026-12-01', 'Supabase', 2500)
on conflict (month, vendor) do update set cents = excluded.cents;
```

- **The first countable month is the first full month after `cost_tracking_since`.** A month that starts before the start date is never counted, even if you enter it.
- **Yearly bills go in as one-twelfth each month** (a $12 domain is 100 cents a month).
- **Never enter AI Gateway credit or Zinc wallet top-ups.** The ledger already counts that spend per call, so a bill would count it twice. Zinc's order fee is added by the app from `zinc_order_fee_cents`.
- **A bill counts only once its whole month has ended**, and only for months that start on or after `cost_tracking_since`. So the first bills show up in the first Monday email after a full month has passed. Until then the email says "No full month of bills yet" and gives the fixed part without running costs.

**Don't set the fee from the first weeks.** The numbers read low until every counted gift's round started after `cost_tracking_since`, because older rounds' spend wasn't recorded. Wait until the oldest gift in the window is newer than the start date.

**How we see it working.** After an idea run or a capture read there is a new `cost_events` row (`select kind, cents, estimated, excluded, created_at from concierge.cost_events order by id desc limit 10;`). The Monday email has the "Cost per completed gift" section.

**When it fails (events):**

| Event | What it means | What to do |
|---|---|---|
| `cost.record_failed` | One cost wasn't recorded: the write failed or took longer than `cost_record_timeout_ms`. The user's action was not affected. The event has `kind`, ids and a `reason`: `client` (the database client couldn't be made, so a key is missing), `setting` (`cost_record_timeout_ms` couldn't be read), or `write` (the write failed or timed out). It may also carry the error's `code` or `status`, never its message. | Nothing if it's one-off. A failed log doesn't guarantee a missing row, because a timeout can land after the write went through, so check `cost_events` for that idea run or order before adding anything. If it repeats, check the database. |
| `health.costs_failed` | The Monday costs read failed or ran past `health_vendor_timeout_ms`. The email went out with "Costs couldn't be read"; its problems are unaffected. | Run `select concierge.cost_per_gift(now());` in the SQL editor to see the error. A missing or bad setting is the usual cause. |

`health_vendor_timeout_ms` also bounds the costs read. It runs after the vendor balance calls, so with both near the limit the route needs about twice that time; keep it well under half of the route's 60 s.

## Gift reactions (ALL-34)

**What it does:** The day after a delivered round's occasion (or after its last gift arrived, if later), the daily tick emails the buyer one message per day listing each gift that has no answer, with four links each: Loved it, Liked it, Meh, Returned it. A link opens `/rounds/{id}/reaction` with that answer chosen; Save keeps it. When every gift has an answer, or `reaction_close_days` after the asked-on date, the round becomes `complete`. Answers become profile facts. Design: [technical design §6.6](technical-design.md), decision T91.

**Settings** (`concierge.app_settings`)

| Setting | Default | Meaning |
|---|---|---|
| `reactions_enabled` | 1 | Off switch. At 0 nothing is asked or closed, saving is refused ("Not available right now"), and the links to answer are hidden. Past gifts still shows. Any of these four settings missing raises an error, even when this is 0: the daily step alerts (`reactions.run_failed`) if one of the first three is gone, and saving fails without this one or the note limit |
| `reaction_prompt_after_days` | 1 | Days after the latest of the occasion date, the last gift arriving and the round becoming delivered |
| `reaction_close_days` | 7 | Days after that when a delivered round closes, answered or not |
| `reaction_note_max_chars` | 500 | Longest note, in characters |

**Turn it off:** set `reactions_enabled` to 0 with SQL on that environment's database, no deploy needed.

**Turning it back on:** set it to 1. The next tick closes every delivered round already past its close date, without asking, and closes any whose gifts were all answered. Rounds still inside their window are asked as normal, so a short switch-off loses nothing, and a long one leaves the old rounds closed unasked.

**Events** (ids only, E6)

| Event | Means |
|---|---|
| `reactions.run` | The daily step finished (`closed` rounds closed, `asked` rounds asked about) |
| `reaction.saved` | An answer was saved (`complete`: the round closed with it) |
| `reaction.refused` | An answer was turned away, with a `reason` (`off`, `too_early`, `not_delivered`, `sensitive`, `note_too_long`, `not_found`) |
| `reaction.save_failed` | Saving threw. The buyer saw "try again" |
| `reaction.switch_unread` | A page couldn't read `reactions_enabled`, so it hid the links to answer. It refuses nothing: a save reads the switch itself |
| `reaction.history_check_failed` | The "Past gifts" row couldn't check for history, so it was left out |

### Reactions aren't going out

For `reactions.run_failed` or `reactions.ask_failed`:

1. Look at the event's error fields (`name`, `code`) in the Vercel logs. For `ask_failed`, `phase` says where it failed and `round_id` which round. Check Resend (status, key, a bounced address) for a refused email.
2. Nothing is lost: each key is given back, and the next tick asks again until the round's close date. After that the round closes unasked, so look within `reaction_close_days`.
3. For `run_failed`, check the database and that the four settings above exist in `app_settings`. To stop the noise while you fix it, set `reactions_enabled` to 0 and read **Turning it back on**.
4. If `ask_failed` has `phase` `forget`, the key couldn't be given back, so that round won't be asked again. To ask it, delete its row (`delete from concierge.round_sends where round_id = '<round_id>' and step = 'reaction_prompt';`), then wait for the next tick.

### A round never closes

A round that stays `ordered` or `needs_attention` is not asked and not closed: the gift's delivered event was lost and the buyer never tapped "Mark as arrived" (known gap, ALL-33). Check the order in Zinc's dashboard. If it never confirmed, follow **Unconfirmed orders**; if it shipped, the buyer can tap "Mark as arrived" on the round screen, and the round is then asked about as normal.

Two things look like bugs and aren't: an answer is refused before the occasion date, and an unanswered round closes silently on its close date.

## Refreshing the home page screens

The signed-out home page shows seven real screens from the owner's account (`components/home/app-screens.tsx`, owner, 2026-12-04, ALL-209): first the Get chapter (the owner's own gift list), then six for Give (the gift concierge), owner 2026-12-06. They are WebP files in `apps/web/public/home/screens/`, a light and a dark one per screen, captured at phone size (390 × 844, twice the pixels).

**To refresh them** after the app's look changes:

1. `pnpm supabase login` as the admin account, if you haven't (T25).
2. `pnpm home:shots`. It signs in as the account in `apps/web/scripts/home-shots.json` the same way `pnpm live-check` does (keys in memory only, the session ended after), opens each page there, and overwrites the fourteen pictures. It only opens pages. A screen may name one explainer's (i) button to open (`open`, a name starting "What's in the"); the script refuses any other button, so nothing is ever saved or bought. Signing in to the owner's own account is an exception to T60 (T113).
3. **Look at every picture before committing.** The script cuts each person's full name to their first name, but nothing else. No street address, phone number, card digits or order number may show. Each screen's `why` in `home-shots.json` says why it's safe; if a page changed and that's no longer true, pick a different page or scroll position.
4. Commit the pictures in a normal PR.

**To change which screens show:** edit `home-shots.json` (the page each picture comes from) and `SCREENS` in `app-screens.tsx` (the captions), together. A picture that's missing or fails to load shows a plain card with the screen's title instead of a broken image.

**The launch video** above the screens is `apps/web/public/home/demo.mp4` with its poster `demo-poster.webp` (owner, 2026-12-04). Since 2026-12-06 it's the holiday cut with "Jingle Bells" (`giftsaf-demo-instagram-final.mp4`), and it keeps its AAC sound track. It's kept small enough for `public/` (about 1.7 MB): 720 × 900, H.264 with 96 kbps AAC sound, ready to stream. To swap in a new cut, re-encode it the same way and keep it around 3 MB or less (raise the `-crf` if it's much bigger):

```
ffmpeg -i new.mp4 -vf scale=720:900 -c:v libx264 -preset slow -crf 27 -pix_fmt yuv420p -c:a aac -b:a 96k -movflags +faststart apps/web/public/home/demo.mp4
ffmpeg -i new-poster.jpg -vf scale=720:900 -c:v libwebp -quality 80 apps/web/public/home/demo-poster.webp
```

The page loads nothing from it until someone taps play. The music is licensed CC BY 3.0, so the credit line under the video (`🎵 "Jingle Bells" by Kevin MacLeod (incompetech.com), CC BY 3.0`, in `app-screens.tsx`) must stay while that music plays; a cut with different music needs its own credit.

## Production test account

To check a change on giftsaf.com while signed in, use **the QA account's address (`TEST_ACCOUNT` in `apps/web/scripts/live-check.mjs`)** (T60). Don't create another account for this, and don't use a real person's.

**To run a check**, from the repo root:

```
pnpm live-check                                 # the standing read-only check
pnpm live-check e2e-live/my-ticket.spec.ts      # one spec
pnpm live-check --headed                        # watch it in a browser
pnpm live-check --list                          # what would run, without running it
pnpm live-check e2e-live/all-141-amazon-paste.spec.ts   # a costly spec runs only when named
```

**Costly specs run only when named.** A spec that spends money on every run (a Zinc lookup, an AI read, an idea run, a round, a Stripe charge or a Zinc order) has a `// @costly: what it spends` line near the top. Plain `pnpm live-check` leaves those out and lists them at the end, with what each spends; naming one by its whole file name (folder and `.spec.ts` optional, e.g. `all-141-amazon-paste`) runs it. A partial name like `all-141` doesn't count, so no short argument can start several paid specs. **When you add a spec that spends money, add that line**, so the next person's standing check stays free. Keep a costly spec to the phone only where one run proves it. Today: `all-141-amazon-paste`, `all-205-capture-reading`, `all-212-background-ideas`, `all-213-215-address-tax`.

It signs in, runs the Playwright specs in `apps/web/e2e-live/` against giftsaf.com, then ends the session and deletes its file. Run one at a time, because everyone shares the account. For a ticket's own check, add a spec to that folder, with a line saying what it checks. CI doesn't run these.

You need the Supabase CLI signed in as the admin account (`pnpm supabase login`, T25) and Playwright's Chromium (`pnpm --filter @gifts-af/web exec playwright install chromium`). The account has no known password, and the sign-in form won't work for a script, because the Turnstile bot check keeps its button disabled. The command gets a one-time login through the admin API instead, so don't try to get around Turnstile.

**Rules:**

- **Leave it as you found it.** A spec that adds anything removes it in `test.afterEach`, so a failed check still cleans up. Specs that only read are best. A PR adding a spec here gets checked for this in review.
- **No people, and nothing that buys or emails.** Adding a person can schedule real gift rounds on production, so test those paths locally. If a ticket truly needs them on production, ask the owner first. **Until launch (owner, 2026-11-25; revises T60):** a test that needs rounds may turn on the account's paid features and add one made-up person, and its round emails may go to the `+qa` inbox. Never buy. Afterwards turn paid features off and remove the person. Force the run with `npx --no-install vercel crons run /api/rounds/tick` instead of waiting a day; check first which rounds are due and how much of `idea_round_runs_per_day` is left, because it runs everyone's due rounds.
- **Post the result on the ticket**, as a live check (T44).

## Shared material

- [Roadmap](https://claude.ai/artifact/6D9ycNqhN2yGwvHwsWAaiW): all three products (Gift Concierge, gift lists, scan-to-gift) by now, next and later. Live status is in [Linear projects](https://linear.app/allens-forever/projects).
- [Go-to-market plan](https://claude.ai/artifact/XXghrwZVuTndZNBvnyhkxg): how scan-to-gift brings people in, gift lists keep them, and Gift Concierge earns. Use cases, handoffs between products, and launch phases.
- [Linear project: Gift Concierge MVP](https://linear.app/allens-forever/project/gift-concierge-mvp-d065ee52b117) (tickets labeled Wave 1–6)
- [Pitch deck](https://claude.ai/artifact/9aUauzPty1VKRSKgrZhmHT) (Claude artifact; ask the owner for access)

## Mail on giftsaf.com

Set up 2026-11-30. Separate from the app's own mail: Resend sends from giftsaf.com (bounces via `send.giftsaf.com`) and receives notes on `in.giftsaf.com`.

- **Receiving:** ImprovMX (free plan, owner's account) is the root MX (`mx1`/`mx2.improvmx.com`; SPF `v=spf1 include:spf.improvmx.com ~all` on the root). Aliases: `hello@` and `support@` forward to the owner's Gmail, `notes@` forwards to `notes@in.giftsaf.com`, and a catch-all `*` forwards to the owner's Gmail. Delivery log: ImprovMX > giftsaf.com > Logs.
- **Sending:** Gmail "Send mail as" through `smtp.resend.com:465`, user `resend`, with a Resend sending-only key for giftsaf.com (held in Gmail only). This counts against the same Resend quota as the app's mail.
- **Keep the domain's reputation clean:** personal one-to-one mail only. Any bulk or marketing mail goes from its own subdomain, so complaints can't push round and order emails into spam.
- **Stripe support email:** `support@giftsaf.com`.
- **Sender pictures:** `hello@` and `support@` each have a Google account (created 2026-11-30, owner holds the passwords) whose profile photo is the GiftsAF logo (holiday version for now), so Gmail shows it next to our mail, including the app's emails from `hello@`. BIMI is the paid alternative for other mail apps; not worth it yet.
