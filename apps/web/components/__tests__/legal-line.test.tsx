import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LegalLine } from "../legal-line";

describe("LegalLine", () => {
  it("says what the person agrees to, and links Terms and Privacy", () => {
    const { container } = render(<LegalLine action="continuing" />);
    expect(container).toHaveTextContent("By continuing you agree to our Terms and Privacy Policy.");
    expect(screen.getByRole("link", { name: "Terms" })).toHaveAttribute("href", "/terms");
    expect(screen.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/privacy");
  });
});
