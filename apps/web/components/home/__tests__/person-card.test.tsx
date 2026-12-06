import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import type { PersonCard as Card } from "@/modules/concierge";
import { PersonCard } from "../person-card";

const base: Card = {
  id: "p1",
  name: "Mom",
  relationship: "mother",
  photoUrl: null,
  next: { kind: "birthday", date: "2027-03-13" },
  keepsList: true,
  hasBirthday: true,
};

describe("PersonCard", () => {
  it("shows the name, the next occasion and a link to the person", () => {
    render(<PersonCard person={base} />);
    expect(screen.getByRole("link", { name: "Mom" })).toHaveAttribute("href", "/people/p1");
    expect(screen.getByText("Birthday · Sat, Mar 13")).toBeInTheDocument();
  });

  it("names holidays in plain words", () => {
    render(<PersonCard person={{ ...base, next: { kind: "mothers_day", date: "2027-05-09" } }} />);
    expect(screen.getByText("Mother's Day · Sun, May 9")).toBeInTheDocument();
  });

  it("says 'Their own list' when they keep one, 'No list linked' when not", () => {
    const { rerender } = render(<PersonCard person={base} />);
    expect(screen.getByText("Their own list").parentElement?.querySelector("svg")).not.toBeNull();
    expect(screen.queryByText("No list linked")).toBeNull();
    rerender(<PersonCard person={{ ...base, keepsList: false }} />);
    expect(screen.getByText("No list linked").parentElement?.querySelector("svg")).toBeNull();
    expect(screen.queryByText("Their own list")).toBeNull();
  });

  it("offers 'Add birthday' only when there is no birthday", () => {
    const { rerender } = render(<PersonCard person={base} />);
    expect(screen.queryByRole("link", { name: "Add birthday" })).toBeNull();
    rerender(<PersonCard person={{ ...base, hasBirthday: false }} />);
    // It opens About, where the birthday is set (ALL-127).
    const add = screen.getByRole("link", { name: "Add birthday" });
    expect(add).toHaveAttribute("href", "/people/p1/about");
    // On the list line, not a line of its own, so the card keeps its height.
    expect(add.closest("p")).toHaveTextContent("Their own list·Add birthday");
  });
});
