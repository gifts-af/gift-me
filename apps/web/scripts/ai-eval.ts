// `pnpm ai:eval` (ALL-25, AC-1): runs capture extraction against the real
// model on every W1-3 fixture and checks the answer key in
// lib/ai/fixtures/expected.json. Costs about 10¢. Not run in CI.
//
// Needs AI_GATEWAY_API_KEY in apps/web/.env.development.local (`vercel env pull`,
// design/operations.md > Environments). The two real-page screenshots aren't committed (the
// repo is public); `node spikes/ai/screens.mjs` recreates them, and missing
// ones are skipped with a note.
//
// `pnpm ai:eval --ideas [--ai-cents-max N]` (ALL-27, AC-22) runs the idea engine on the five
// people in lib/ai/fixtures/people.json with the REAL Gateway and Zinc, and checks AC-2, AC-5
// and AC-6 on every idea kept. IT SPENDS MONEY (about 20-25 cents of AI plus Zinc lookups per
// person): run it by hand, only with Jim's go-ahead, never in CI. It needs AI_GATEWAY_BASE,
// AI_GATEWAY_API_KEY, ZINC_API_BASE and ZINC_API_KEY, and refuses before any network call without them.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createExtractor, type CandidateFact, type Reading } from "../lib/ai/extract";
import { keptForEval, matchesExpected, type Expected } from "../lib/ai/eval";
import { AI_MODELS } from "../lib/ai/models";

const web = path.resolve(__dirname, "..");
const fixtures = path.join(web, "lib/ai/fixtures");
const envFile = path.join(web, ".env.development.local");
if (existsSync(envFile)) process.loadEnvFile(envFile);
if (!process.env.AI_GATEWAY_API_KEY) {
  console.error("AI_GATEWAY_API_KEY isn't set. Run `vercel env pull` in apps/web first (design/operations.md > Environments).");
  process.exit(1);
}

// The app's settings value (capture_fact_min_confidence_pct); the spike used the same.
const MIN_CONFIDENCE_PCT = 60;
// The app's capture_extract_timeout_ms.
const TIMEOUT_MS = 40000;
// The spike's people (lib/ai/fixtures/people.json), by relationship only.
const RELATIONSHIP: Record<string, string> = {
  dad: "father", maya: "sister", june: "grandmother", sam: "brother", priya: "friend", dana: "wife",
};
// `--only <id>` runs one case (each costs about 1-2 cents); `--facts` prints what each case kept.
const arg = (flag: string) => (process.argv.includes(flag) ? process.argv[process.argv.indexOf(flag) + 1] : undefined);
const ONLY = arg("--only");
const SHOW_FACTS = process.argv.includes("--facts");

type Capture = { id: string; person_id: string; source_url: string; page_title: string; text_excerpt: string };
/** A screen may carry the page's own title, address and text, read together with the image. */
type Screen = { file: string; person_id: string; source: string; title?: string; url?: string; text?: string };

const read = <T>(file: string): T => JSON.parse(readFileSync(path.join(fixtures, file), "utf8")) as T;
const expected = read<Record<string, Expected>>("expected.json");
const captures = read<Capture[]>("captures.json");
const screens = read<Screen[]>("screens/manifest.json");
// Calls the extractor directly, skipping processCapture's contact stripping (ALL-134): dev-only, on fixture pages.
const extract = createExtractor(AI_MODELS.extraction);

type Row = { id: string; found: number; missing: string; forbidden: string; cents: string; secs: string };
const rows: Row[] = [];
let failed = false;

const kept: Record<string, CandidateFact[]> = {};

async function check(id: string, run: () => Promise<Reading>) {
  if (ONLY && ONLY !== id) return;
  const started = Date.now();
  let facts: CandidateFact[];
  let cents: number | null;
  try {
    const reading = await run();
    facts = keptForEval(reading.facts, MIN_CONFIDENCE_PCT);
    cents = reading.costCents;
  } catch (err) {
    failed = true;
    rows.push({ id, found: 0, missing: `error: ${err instanceof Error ? err.message : err}`, forbidden: "", cents: "", secs: "" });
    return;
  }
  kept[id] = facts;
  const { missing, forbidden } = matchesExpected(facts, expected[id]);
  if (missing.length > 0 || forbidden.length > 0) failed = true;
  rows.push({
    id,
    found: facts.length,
    missing: missing.map((m) => `${m.category.join("/")}: ${m.keywords.join(" ")}`).join("; "),
    forbidden: forbidden.join("; "),
    cents: cents === null ? "?" : cents.toFixed(2),
    secs: ((Date.now() - started) / 1000).toFixed(1),
  });
}

async function main() {
  if (process.argv.includes("--ideas")) {
    const { runIdeasEval } = await import("./ai-eval-ideas");
    process.exit(await runIdeasEval(process.argv.slice(2), process.env));
  }
  for (const c of captures) {
    await check(c.id, () =>
      extract({
        relationship: RELATIONSHIP[c.person_id],
        url: c.source_url,
        title: c.page_title,
        text: c.text_excerpt,
        note: null,
        screenshot: null,
        known: [],
      }, { timeoutMs: TIMEOUT_MS }),
    );
  }

  for (const s of screens) {
    const file = [path.join(fixtures, "screens", s.file), path.resolve(web, "../../spikes/ai/fixtures/screens", s.file)].find(existsSync);
    if (!file) {
      console.log(`skipped ${s.file}: not on disk (node spikes/ai/screens.mjs makes it)`);
      continue;
    }
    if (!expected[s.file]) continue;
    await check(s.file, () =>
      extract({
        relationship: RELATIONSHIP[s.person_id],
        url: s.url ?? "",
        title: s.title ?? s.source,
        text: s.text ?? "",
        note: null,
        screenshot: { bytes: new Uint8Array(readFileSync(file)), type: file.endsWith(".png") ? "image/png" : "image/jpeg" },
        known: [],
      }, { timeoutMs: TIMEOUT_MS }),
    );
  }

  console.log(`Model: ${AI_MODELS.extraction}, cut ${MIN_CONFIDENCE_PCT}%`);
  console.table(rows);
  if (SHOW_FACTS) for (const [id, facts] of Object.entries(kept)) console.log(id, JSON.stringify(facts, null, 1));
  console.log(failed ? "FAIL: see missing or forbidden above." : "PASS: every expected fact found, nothing forbidden.");
  process.exit(failed ? 1 : 0);
}

void main();
