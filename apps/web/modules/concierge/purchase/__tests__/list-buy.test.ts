// What buy_list_gift's refusals mean to the buyer (T104): the code the app gets for each SQL
// refusal, and what the page says. The money path itself is tested on the real database in
// __tests__/list-buy-db.test.ts.
import { describe, expect, it } from "vitest";
import { listBuyRefusalText, refusalOfBuy } from "../list-buy";

describe("refusalOfBuy", () => {
  it.each([
    ["buy_list_gift: off", "off"],
    ["buy_list_gift: check", "check"],
    ["buy_list_gift: changed", "changed"],
    ["buy_list_gift: not_yours", "not_yours"],
    ["buy_list_gift: not_shared", "not_shared"],
    ["buy_list_gift: bad_dates", "bad_dates"],
    ["buy_list_gift: busy", "busy"],
    ["buy_list_gift: arrived", "arrived"],
    ["buy_list_gift: closed", "closed"],
    ["buy_list_gift: generating", "generating"],
    ["buy_list_gift: past_ship_by", "past_ship_by"],
    ["buy_list_gift: replaced", "replaced"],
    ["buy_list_gift: price_changed", "price_changed"],
    ["buy_list_gift: claimed", "claimed"],
    ["buy_list_gift: already_bought", "already_bought"],
    ["buy_list_gift: address_changed", "address_changed"],
    // A fee changed since the page: new figures, as a price change.
    ["buy_list_gift: fees_changed", "price_changed"],
    ["buy_list_gift: connect_off", "off"],
    ["buy_list_gift: no_card", "no_card"],
  ] as const)("%s is %s", (message, code) => {
    expect(refusalOfBuy(message)).toBe(code);
  });

  it("anything else is not a refusal (a bug, thrown by the caller)", () => {
    expect(refusalOfBuy("buy_list_gift: something_new")).toBeNull();
    // No round is paid another way since every buyer pays by card (planning 72).
    expect(refusalOfBuy("buy_list_gift: wallet")).toBeNull();
    expect(refusalOfBuy("approve_round: claimed")).toBeNull();
  });
});

describe("listBuyRefusalText", () => {
  const who = { name: "Jennifer", occasion: "birthday" as const };
  it.each([
    ["needs_you", "Jennifer's other birthday gift needs you first."],
    ["busy", "We're busy with Jennifer's birthday gift right now. Try again in a few minutes."],
    ["generating", "We're busy with Jennifer's birthday gift right now. Try again in a few minutes."],
    ["bad_dates", "Something changed. Reload the page."],
    ["replaced", "Pick another occasion."],
    ["already_bought", "You've already bought this."],
    ["changed", "This gift changed on Jennifer's list. Here's the new one."],
    ["arrived", "Jennifer's birthday gift has already arrived. Pick another occasion."],
    ["claimed", "Someone else just claimed this."],
    ["not_shared", "This gift is no longer shared."],
    ["limit_user", "You've checked a lot of prices today. Try again tomorrow."],
    ["limit_total", "Price checks are busy today. Try again tomorrow."],
    ["unsupported", "We can't buy from this store. Buy it on their site."],
    ["no_address", "Add Jennifer's address to buy this."],
    ["unavailable", "We couldn't check the price just now. Tap Buy again in a few minutes."],
    ["not_allowed", "Buying from a list isn't open to your account."],
  ] as const)("%s says %s", (error, text) => {
    expect(listBuyRefusalText({ ok: false, error }, who)).toBe(text);
  });

  it("a found gift with nothing new in stock names the store, not 'can't buy from this store'", () => {
    expect(listBuyRefusalText({ ok: false, error: "out_of_stock", store: "Amazon" }, who)).toBe(
      "Amazon doesn't have this in stock to send right now. Buy it on their site.",
    );
    // Claiming is the page's to offer: the Buy sheet adds it only where there's Claim.
    expect(listBuyRefusalText({ ok: false, error: "out_of_stock", store: "Walmart" }, who)).toBe(
      "Walmart doesn't have this in stock to send right now. Buy it on their site.",
    );
  });

  it("says why there's no occasion", () => {
    expect(listBuyRefusalText({ ok: false, error: "no_occasion", noOccasion: "none" }, who)).toBe("Jennifer has no occasions yet. Add one to buy from this list.");
    expect(listBuyRefusalText({ ok: false, error: "no_occasion", noOccasion: "too_late" }, who)).toBe("This can't arrive in time for any of Jennifer's occasions.");
  });

  it("a direct buy (an AI idea or a saved gift) never talks about a list", () => {
    const direct = { ...who, direct: true };
    expect(listBuyRefusalText({ ok: false, error: "off" }, direct)).toBe("Buying here is switched off right now.");
    expect(listBuyRefusalText({ ok: false, error: "not_allowed" }, direct)).toBe("Buying here isn't open to your account.");
    expect(listBuyRefusalText({ ok: false, error: "no_occasion", noOccasion: "none" }, direct)).toBe("Jennifer has no occasions yet. Add one to buy this.");
    expect(listBuyRefusalText({ ok: false, error: "changed" }, direct)).toBe("This gift changed. Here's the new one.");
  });

  it("names a holiday with its capitals", () => {
    expect(listBuyRefusalText({ ok: false, error: "needs_you" }, { name: "Jennifer", occasion: "christmas" })).toBe("Jennifer's other Christmas gift needs you first.");
  });
});
