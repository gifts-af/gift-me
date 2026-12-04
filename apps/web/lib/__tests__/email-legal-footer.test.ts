import { describe, expect, it } from "vitest";
import { renderEmail } from "@/lib/email-layout";

describe("every email's footer", () => {
  const { html, text } = renderEmail({ heading: "Hi", paragraphs: ["Body"] });

  it("names support@ for help, and links Terms and Privacy", () => {
    expect(html).toContain('href="mailto:support@giftsaf.com"');
    expect(html).toContain('href="https://giftsaf.com/terms"');
    expect(html).toContain('href="https://giftsaf.com/privacy"');
    expect(text).toContain("support@giftsaf.com");
    expect(text).toContain("Terms: https://giftsaf.com/terms");
    expect(text).toContain("Privacy: https://giftsaf.com/privacy");
  });

  it("comes last, after an email's own footer", () => {
    const own = renderEmail({ heading: "Hi", paragraphs: ["Body"], footer: "You get this because…" });
    expect(own.html.indexOf("You get this because")).toBeLessThan(own.html.indexOf("mailto:support@giftsaf.com"));
    expect(own.text.indexOf("You get this because")).toBeLessThan(own.text.indexOf("Terms: https://giftsaf.com/terms"));
  });
});
