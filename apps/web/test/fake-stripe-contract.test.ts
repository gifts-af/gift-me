import { describe, expect, it } from "vitest";
import { checkoutParamRefusal } from "@/test/fake-stripe-contract";

describe("checkoutParamRefusal", () => {
  it("refuses a branding icon URL whose path has no image extension, as Stripe does", () => {
    const body = new URLSearchParams({ "branding_settings[icon][url]": "https://giftsaf.com/apple-icon" });
    expect(checkoutParamRefusal(body)?.body.error.param).toBe("branding_settings[icon][url]");
  });

  it("refuses a logo URL the same way", () => {
    const body = new URLSearchParams({ "branding_settings[logo][url]": "https://giftsaf.com/logo" });
    expect(checkoutParamRefusal(body)?.body.error.param).toBe("branding_settings[logo][url]");
  });

  it("accepts .png icon and logo URLs", () => {
    const body = new URLSearchParams({
      "branding_settings[icon][url]": "https://giftsaf.com/brand-icon.png",
      "branding_settings[logo][url]": "https://giftsaf.com/email-logo.png",
    });
    expect(checkoutParamRefusal(body)).toBeNull();
  });
});
