import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { CATEGORY_GROUPS } from "@gifts-af/core";

// What we know's summary: one row per kind, each opening that kind's page.

import { KnowSummary } from "../know/know-summary";
import type { Knowledge } from "../what-we-know";

const fact = (id: string, category: Knowledge["off"][number]["category"], value: string): Knowledge["off"][number] => ({
  id,
  category,
  value,
  source: "note",
  sourceId: null,
  confirmed: true,
  sourceLabel: "You told us",
  sourceTitle: null,
  sourceUrl: null,
});

const knowledge = (over: Partial<Pick<Knowledge, "groups" | "off">> = {}): Pick<Knowledge, "groups" | "off"> => ({
  groups: [
    { category: "interest", label: "Interests", facts: [fact("f1", "interest", "fly fishing"), fact("f2", "interest", "pottery")] },
    { category: "wants", label: "Wants", facts: [fact("f3", "wants", "a rotary vise")] },
  ],
  off: [],
  ...over,
});

function show(k = knowledge(), hasAccess = true) {
  render(<KnowSummary base="/people/p1" name="Dad" knowledge={k} hasAccess={hasAccess} />);
}

const rows = () => within(screen.getByRole("list", { name: "Kinds" })).getAllByRole("link");

describe("KnowSummary", () => {
  it("has a row for every kind, in order, each opening its page (AC-1)", () => {
    show();
    expect(rows().map((r) => r.getAttribute("href"))).toEqual(CATEGORY_GROUPS.map((g) => `/people/p1/know/${g.category}`));
    expect(rows().map((r) => within(r).getByTestId("kind").textContent)).toEqual(CATEGORY_GROUPS.map((g) => g.label));
  });

  it("previews a kind's facts with its count (AC-1)", () => {
    show();
    const interests = screen.getByRole("link", { name: /^Interests/ });
    expect(interests).toHaveTextContent("fly fishing, pottery");
    expect(within(interests).getByTestId("count")).toHaveTextContent("2");
    expect(screen.getByRole("link", { name: /^Wants/ })).toHaveTextContent("a rotary vise");
  });

  it("previews only the first few facts, and reads the count as facts", () => {
    const many = Array.from({ length: 8 }, (_, i) => fact(`m${i}`, "interest", `hobby ${i}`));
    show(knowledge({ groups: [{ category: "interest", label: "Interests", facts: many }] }));
    const interests = screen.getByRole("link", { name: /^Interests/ });
    expect(interests).toHaveTextContent("hobby 0, hobby 1, hobby 2, hobby 3, hobby 4");
    expect(interests).not.toHaveTextContent("hobby 5");
    expect(interests).toHaveAccessibleName("Interests: hobby 0, hobby 1, hobby 2, hobby 3, hobby 4, 8 facts");
    expect(screen.getByRole("link", { name: /^Wants/ })).toHaveAccessibleName("Wants: Nothing yet");
  });

  it("says Nothing yet and 0 for an empty kind, still opening its page (AC-1)", () => {
    show();
    const sizes = screen.getByRole("link", { name: /^Sizes/ });
    expect(sizes).toHaveTextContent("Nothing yet");
    expect(within(sizes).getByTestId("count")).toHaveTextContent("0");
    expect(sizes).toHaveAttribute("href", "/people/p1/know/size");
  });

  it("has no Turned off row when nothing is off (AC-2)", () => {
    show();
    expect(screen.queryByRole("link", { name: /^Turned off/ })).toBeNull();
  });

  it("adds a Turned off row, last, when something is off (AC-2)", () => {
    show(knowledge({ off: [fact("f4", "interest", "golf"), fact("f5", "brand", "Crocs")] }));
    const off = rows().at(-1)!;
    expect(off).toHaveAttribute("href", "/people/p1/know/off");
    expect(within(off).getByTestId("kind")).toHaveTextContent("Turned off");
    expect(off).toHaveTextContent("Hidden from ideas");
    expect(within(off).getByTestId("count")).toHaveTextContent("2");
    expect(off).not.toHaveTextContent("golf");
  });

  it.each([
    [true, "Nothing yet. Add something above, or capture a page about Dad with the extension and we'll learn from it."],
    [false, "Nothing yet. Add something above, or capture a page about Dad with the extension."],
  ])("with nothing known, points to adding one or a capture; with access %s (AC-19)", (hasAccess, text) => {
    show(knowledge({ groups: [] }), hasAccess);
    expect(screen.getByText(/^Nothing yet\. Add/)).toHaveTextContent(text, { normalizeWhitespace: true });
    expect(rows()).toHaveLength(CATEGORY_GROUPS.length);
  });

  it("doesn't repeat the hint once something is known", () => {
    show();
    expect(screen.queryByText(/^Nothing yet\. Add/)).toBeNull();
  });
});
