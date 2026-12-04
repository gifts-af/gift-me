// Card payments must leave every wallet buyer's email exactly as it was (AC-16): every sample email
// but the card ones, rendered now, hashed and compared with the hash taken before card emails.
// A deliberate wallet wording change updates WALLET_HASH in the same commit.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { sampleEmails } from "../notify/samples";

// Changed once on purpose since: every email now ends with the support address and Terms and Privacy links.
const WALLET_HASH = "9f631b62b19550db954f812356a05451c0b993d5b53eca71c98a01f05a550f13";

describe("wallet emails", () => {
  it("AC-16: a wallet buyer's emails are byte-for-byte what they were before card payments", () => {
    const all = sampleEmails("https://giftsaf.com/a/sample");
    // Card samples are named "card" and are new, and the owner's health emails aren't a buyer's.
    const body = JSON.stringify(all.filter((s) => !s.name.includes("card") && !s.name.startsWith("health")).map((s) => [s.name, s.email]));
    const hash = createHash("sha256").update(body).digest("hex");
    expect(hash).toBe(WALLET_HASH);
  });
});
