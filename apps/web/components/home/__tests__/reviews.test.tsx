import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { Reviews } from "../reviews";

describe("Reviews", () => {
  it("shows each review with the reviewer's first name and last initial", () => {
    render(<Reviews />);
    expect(screen.getByRole("heading", { name: "What people say" })).toBeInTheDocument();
    expect(screen.getByText("“Knocked it out pretty quick. Pretty fun and easy to use.”")).toBeInTheDocument();
    expect(screen.getByText("Dylan S.")).toBeInTheDocument();
  });
});
