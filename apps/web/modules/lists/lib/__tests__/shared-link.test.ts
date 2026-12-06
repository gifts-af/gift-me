import { describe, expect, it } from "vitest";
import { findSharedLink, isStoreLink, linkInText } from "../shared-link";

// Real share text, as phones' Share menus send it (owner's samples, 2026-12-06).
describe("linkInText", () => {
  it("finds the a.co link in the Amazon app's share text, with emoji around it", () => {
    expect(
      linkInText("Check out this deal on Amazon 🔥 Stanley Quencher H2.0 FlowState Tumbler, 40 oz 🥤 https://a.co/d/3xYzAbC"),
    ).toBe("https://a.co/d/3xYzAbC");
  });

  it("finds an a.co link on its own line after the product name (Amazon app on Android)", () => {
    expect(linkInText("Amazon.com: LEGO Icons Orchid 10311 😍\nhttps://a.co/d/0bBjp1Q")).toBe("https://a.co/d/0bBjp1Q");
  });

  it("stops at an emoji stuck to the end of the link", () => {
    expect(linkInText("for mom https://a.co/d/0bBjp1Q🎁🎁")).toBe("https://a.co/d/0bBjp1Q");
  });

  it("takes a bare Safari or Chrome link as it is, query and hash included", () => {
    const link = "https://www.amazon.com/dp/B0CRMZHDG8?ref=ppx_yo2ov_dt_b_fed_asin_title&th=1#customerReviews";
    expect(linkInText(link)).toBe(link);
    expect(linkInText(`  ${link}\n`)).toBe(link);
  });

  it("finds a Target link with its tracking parameters", () => {
    expect(
      linkInText(
        "Check out Threshold Stoneware Mug - 16oz from Target! https://www.target.com/p/stoneware-mug-16oz-threshold/-/A-87654321?clkid=4f3c&cpng=PTID1&TCID=SHR&afid=Mobile#lnk=sametab",
      ),
    ).toBe(
      "https://www.target.com/p/stoneware-mug-16oz-threshold/-/A-87654321?clkid=4f3c&cpng=PTID1&TCID=SHR&afid=Mobile#lnk=sametab",
    );
  });

  it("finds an Etsy link after a title in curly quotes", () => {
    expect(
      linkInText(
        "Look what I found on Etsy: “Personalized Leather Wallet for Men” https://www.etsy.com/listing/1234567890/personalized-leather-wallet?utm_source=Copy&utm_medium=ListingManager&utm_campaign=Share&utm_term=so.lmsm&share_time=1733500000000",
      ),
    ).toBe(
      "https://www.etsy.com/listing/1234567890/personalized-leather-wallet?utm_source=Copy&utm_medium=ListingManager&utm_campaign=Share&utm_term=so.lmsm&share_time=1733500000000",
    );
  });

  it("trims quotes, brackets and punctuation stuck to the link", () => {
    const link = "https://www.walmart.com/ip/Ninja-Air-Fryer/123456789";
    for (const text of [
      `"${link}"`,
      `'${link}'`,
      `“${link}”`,
      `(${link})`,
      `[${link}]`,
      `<${link}>`,
      `See ${link}.`,
      `See ${link}!`,
      `See ${link}, thanks`,
      `See ${link}?`,
      `See ${link};`,
      `See ${link}:`,
      `(see ${link}).`,
      `[Air fryer](${link})`,
    ]) {
      expect(linkInText(text), text).toBe(link);
    }
  });

  it("keeps an apostrophe inside a link", () => {
    expect(linkInText("Levi's jeans https://www.walmart.com/ip/Levi's-Men-505-Jeans/123456?athcpid=1")).toBe(
      "https://www.walmart.com/ip/Levi's-Men-505-Jeans/123456?athcpid=1",
    );
  });

  it("keeps a closing bracket that belongs to the link", () => {
    expect(linkInText("https://example.com/wiki/Mug_(cup)")).toBe("https://example.com/wiki/Mug_(cup)");
  });

  it("prefers a store link when there are several", () => {
    expect(
      linkInText(
        "Get the Target app https://apps.apple.com/us/app/target/id297430070 and see this: https://www.target.com/p/x/-/A-87654321",
      ),
    ).toBe("https://www.target.com/p/x/-/A-87654321");
    expect(linkInText("via https://share.example.org/r/abc https://a.co/d/0bBjp1Q")).toBe("https://a.co/d/0bBjp1Q");
  });

  it("takes the first link when several are store links, or none are", () => {
    expect(linkInText("https://a.co/d/first and https://www.etsy.com/listing/1/second")).toBe("https://a.co/d/first");
    expect(linkInText("https://example.com/a then https://example.org/b")).toBe("https://example.com/a");
  });

  it("finds nothing in text without an http(s) link", () => {
    expect(linkInText("Stanley tumbler in pink, 40 oz")).toBeNull();
    expect(linkInText("amazon.com is great")).toBeNull();
    expect(linkInText("ftp://files.example.com/x")).toBeNull();
    expect(linkInText("https://")).toBeNull();
    expect(linkInText("")).toBeNull();
  });

  it("reads an upper-case scheme", () => {
    expect(linkInText("HTTPS://A.CO/d/0bBjp1Q")).toBe("HTTPS://A.CO/d/0bBjp1Q");
  });
});

describe("findSharedLink", () => {
  it("checks the link, then the text, then the title (Android's share target)", () => {
    expect(
      findSharedLink({
        url: "https://www.walmart.com/ip/1",
        text: "see https://www.target.com/p/x/-/A-1",
        title: "https://www.etsy.com/listing/1/x",
      }),
    ).toEqual({ link: "https://www.walmart.com/ip/1" });
    expect(
      findSharedLink({ url: "", text: "LEGO Orchid https://a.co/d/0bBjp1Q", title: "https://www.etsy.com/listing/1/x" }),
    ).toEqual({ link: "https://a.co/d/0bBjp1Q" });
    expect(findSharedLink({ title: "https://www.etsy.com/listing/1/x" })).toEqual({
      link: "https://www.etsy.com/listing/1/x",
    });
  });

  it("reads add (the iPhone Shortcut) first", () => {
    expect(findSharedLink({ add: "Stanley 🥤 https://a.co/d/3xYzAbC", url: "https://www.walmart.com/ip/1" })).toEqual({
      link: "https://a.co/d/3xYzAbC",
    });
  });

  it("hands back the text when no part has a link, so nothing is lost", () => {
    expect(findSharedLink({ text: "  Stanley tumbler in pink  ", title: "Note" })).toEqual({
      link: null,
      text: "Stanley tumbler in pink",
    });
    expect(findSharedLink({ title: "Wish list idea" })).toEqual({ link: null, text: "Wish list idea" });
  });

  it("is null when nothing was shared", () => {
    expect(findSharedLink({})).toBeNull();
    expect(findSharedLink({ add: " ", url: null, text: "" })).toBeNull();
  });
});

describe("isStoreLink", () => {
  it.each([
    "https://a.co/d/0bBjp1Q",
    "https://amzn.to/3xYz",
    "https://www.amazon.com/Stanley-Quencher/dp/B0CRMZHDG8",
    "https://www.target.com/p/stoneware-mug/-/A-87654321",
    "https://www.walmart.com/ip/Ninja/123456789",
    "https://www.etsy.com/listing/1234567890/wallet",
    "https://www.ebay.com/itm/123456",
    "https://www.bestbuy.com/site/sony-headphones/6505727.p?skuId=6505727",
    "https://shop.example.com/products/mug",
  ])("is true for a product page: %s", (link) => {
    expect(isStoreLink(link)).toBe(true);
  });

  it.each([
    "https://www.amazon.com/gp/cart/view.html",
    "https://apps.apple.com/us/app/target/id297430070",
    "https://docs.google.com/document/d/1abc/edit",
    "https://abc.supabase.co/auth/v1/verify?token=x",
    "not a link",
  ])("is false otherwise: %s", (link) => {
    expect(isStoreLink(link)).toBe(false);
  });
});
