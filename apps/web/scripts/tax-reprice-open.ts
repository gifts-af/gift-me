// `pnpm tax:reprice-open -- --prod [--dry-run]` (or `--local`): the one-off for when tax by address
// ships (ALL-214). Every open (`proposed`) idea was priced at the flat rate; this re-prices each
// person's at their address's rate by the same rule as an address save (repriceIdeas), so
// emails, the round screen and the buy screen agree. Idempotent: a second run changes nothing.
// `--dry-run` reads the rates and prints counts, writing nothing. Output is ids and counts only (E6).
//
// Production's keys come from the Supabase CLI login, as `pnpm live-check` reads them, and stay
// in this process (T25, T60).
import { execSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@gifts-af/core";
import { repriceOpenIdeas } from "../modules/concierge/ideas/reprice";

const PROD_REF = "pegtrucfuaaufqvsavpb";
const LOCAL_URL = "http://127.0.0.1:54321";

function fail(message: string): never {
  console.error(`tax:reprice-open: ${message}`);
  process.exit(1);
}

function serviceKey(ref: string | null): string {
  try {
    const cmd = ref ? `pnpm --silent --dir ../.. exec supabase projects api-keys --project-ref ${ref} -o json` : "pnpm --silent --dir ../.. exec supabase status -o json";
    const out = JSON.parse(execSync(cmd, { stdio: ["ignore", "pipe", "ignore"] }).toString());
    const key = ref ? out.find((k: { name: string; api_key: string }) => k.name === "service_role")?.api_key : out.SERVICE_ROLE_KEY;
    if (!key) throw new Error("no key");
    return key;
  } catch {
    return fail(
      ref
        ? "couldn't read the production keys. Check you're online, and that `pnpm supabase login` was run, as the admin account (T25)."
        : "couldn't read the local keys. Is `pnpm supabase start` running?",
    );
  }
}

const args = new Set(process.argv.slice(2));
const prod = args.has("--prod");
const local = args.has("--local");
if (prod === local) fail("say where: --prod or --local (and --dry-run to count only).");
const dryRun = args.has("--dry-run");

const url = prod ? `https://${PROD_REF}.supabase.co` : LOCAL_URL;
const db = createClient<Database>(url, serviceKey(prod ? PROD_REF : null), { auth: { persistSession: false } });

async function main() {
  // repriceIdeas logs one JSON event per person; the summary below is what to read.
  const result = await repriceOpenIdeas({ db, now: new Date() }, { dryRun });
  for (const l of result.lines) console.error(`${l.userId} ${l.personId} ${l.changed === null ? "FAILED" : `${l.changed} ${dryRun ? "would change" : "changed"}`}`);
  console.error(`${prod ? "production" : "local"}${dryRun ? " (dry run)" : ""}: ${result.people} people, ${result.changed} ideas ${dryRun ? "would be re-priced" : "re-priced"}, ${result.failed} failed`);
  process.exitCode = result.failed > 0 ? 1 : 0;
}

main().catch(() => fail("it stopped partway; run it again (it's safe to repeat)."));
