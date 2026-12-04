// Card payments must leave every wallet buyer's email exactly as it was (AC-16): every sample email
// but the card ones, rendered now, hashed and compared with the hash taken before card emails.
// A deliberate wallet wording change updates WALLET_HASH in the same commit.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { emailBody } from "@/lib/email-layout";
import { sampleEmails } from "../notify/samples";

// The shared footer every customer email now ends with (support address, Terms, Privacy) is left out,
// so this still proves each wallet email's own content is unchanged.
// Last changed when the address request email went and the heads-up's no-address sample came (T115):
// every other sample was checked to render exactly as before.
const WALLET_HASH = "a91a05086c659bc34feae17671076232d65aa2b5a5b13598b7fca5154e88a7db";

describe("wallet emails", () => {
  it("AC-16: a wallet buyer's emails are byte-for-byte what they were before card payments", () => {
    const all = sampleEmails("https://giftsaf.com/a/sample");
    // Card samples are named "card" and are new, and the owner's health emails aren't a buyer's.
    const body = JSON.stringify(all.filter((s) => !s.name.includes("card") && !s.name.startsWith("health")).map((s) => [s.name, { ...s.email, html: emailBody(s.email.html), text: emailBody(s.email.text) }]));
    const hash = createHash("sha256").update(body).digest("hex");
    expect(hash).toBe(WALLET_HASH);
  });
});
