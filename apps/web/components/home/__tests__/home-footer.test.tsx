import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HomeFooter } from "@/components/home/home-footer";
import { HELLO_EMAIL, SUPPORT_EMAIL } from "@/lib/brand";

describe("HomeFooter", () => {
  it("credits both builders and keeps to one row of short links", () => {
    render(<HomeFooter />);
    const footer = screen.getByRole("contentinfo");
    expect(footer).toHaveTextContent("Made by James Allen & Aaron Allen");
    expect(screen.getByRole("link", { name: "Contact" })).toHaveAttribute("href", `mailto:${HELLO_EMAIL}`);
    expect(screen.getByRole("link", { name: "Help" })).toHaveAttribute("href", `mailto:${SUPPORT_EMAIL}`);
    expect(screen.getByRole("link", { name: "Feedback" })).toHaveAttribute("href", "/feedback");
    expect(screen.getByRole("link", { name: "Terms" })).toHaveAttribute("href", "/terms");
    expect(screen.getByRole("link", { name: "Privacy" })).toHaveAttribute("href", "/privacy");
    expect(footer).not.toHaveTextContent("Say hi, press");
    expect(footer).not.toHaveTextContent("Help with an account");
  });
});
