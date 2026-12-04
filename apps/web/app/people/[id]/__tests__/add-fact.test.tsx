import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CATEGORY_GROUPS } from "@gifts-af/core";
import { isSensitive } from "@/lib/ai/sensitive";

// "Add something" on What we know (ALL-186): the words and a kind, saved as a new fact.

const hydrated = vi.hoisted(() => ({ value: true }));
vi.mock("@/lib/use-hydrated", () => ({ useHydrated: () => hydrated.value }));

import { AddFact } from "../know/add-fact";

type Result = { ok: true } | { ok: false; error: string };

beforeEach(() => {
  hydrated.value = true;
});

function setup(result: Result = { ok: true }, hasAccess = true) {
  const action = vi.fn(async (...a: [unknown, FormData]) => (void a, result));
  render(<AddFact personId="p1" action={action} hasAccess={hasAccess} />);
  return { action, user: userEvent.setup() };
}

const box = () => screen.getByRole("textbox", { name: "Add something" });
const type = () => screen.getByRole("combobox", { name: "Type" });
const add = () => screen.getByRole("button", { name: "Add" });
const sent = (fn: { mock: { calls: [unknown, FormData][] } }) => Object.fromEntries(fn.mock.calls[0][1].entries());

describe("AddFact", () => {
  it("has a box with an example, and every kind, starting on Interests", () => {
    setup();
    expect(box()).toHaveAttribute("placeholder", "Loves pottery, cold brew…");
    expect(type()).toHaveValue("interest");
    expect([...(type() as HTMLSelectElement).options].map((o) => o.textContent)).toEqual(CATEGORY_GROUPS.map((g) => g.label));
  });

  // An example that mixes kinds invites a size saved as an interest (review of ALL-186).
  it("gives each kind its own example, never one the sensitive-topics rule would refuse", async () => {
    const { user } = setup();
    await user.selectOptions(type(), "size");
    expect(box()).toHaveAttribute("placeholder", "Size M tops, shoe size 9…");
    const examples = new Set<string>();
    for (const g of CATEGORY_GROUPS) {
      await user.selectOptions(type(), g.category);
      const example = box().getAttribute("placeholder") ?? "";
      expect(example, g.category).toMatch(/…$/);
      expect(isSensitive(example), example).toBe(false);
      expect(example, example).not.toMatch(/allerg|diet|gluten|vegan|sober|medic/i);
      examples.add(example);
    }
    expect(examples.size).toBe(CATEGORY_GROUPS.length);
  });

  it("sends the words and the kind picked, then empties the box and says Added", async () => {
    const { action, user } = setup();
    await user.type(box(), "size M tops");
    await user.selectOptions(type(), "size");
    await user.click(add());
    await waitFor(() => expect(action).toHaveBeenCalledOnce());
    expect(sent(action)).toEqual({ personId: "p1", value: "size M tops", category: "size" });
    expect(await screen.findByRole("status")).toHaveTextContent("Added");
    expect(box()).toHaveValue("");
    expect(type()).toHaveValue("interest");
  });

  it("adds on Enter", async () => {
    const { action, user } = setup();
    await user.type(box(), "loves pottery{Enter}");
    await waitFor(() => expect(action).toHaveBeenCalledOnce());
    expect(sent(action)).toMatchObject({ value: "loves pottery", category: "interest" });
  });

  it("sends nothing for an empty box, and says why", async () => {
    const { action, user } = setup();
    await user.type(box(), "   ");
    await user.click(add());
    expect(screen.getByRole("alert")).toHaveTextContent("Type something first.");
    expect(action).not.toHaveBeenCalled();
  });

  it("keeps the words and says why when it's refused", async () => {
    const { user } = setup({ ok: false, error: "That's already on their profile." });
    await user.type(box(), "tea");
    await user.click(add());
    expect(await screen.findByRole("alert")).toHaveTextContent("That's already on their profile.");
    expect(box()).toHaveValue("tea");
    expect(screen.queryByText("Added")).toBeNull();
  });

  const savedForLater = "Saved for when your concierge opens. We'll use it for gift ideas.";

  it("tells someone without concierge access what their facts are for", () => {
    setup({ ok: true }, false);
    expect(screen.getByText(savedForLater)).toBeInTheDocument();
  });

  it("doesn't explain it to someone with concierge access", () => {
    setup({ ok: true }, true);
    expect(screen.queryByText(savedForLater)).toBeNull();
  });

  it("keeps the fields off until the page can save (ALL-110)", () => {
    hydrated.value = false;
    setup();
    expect(box()).toBeDisabled();
    expect(add()).toBeDisabled();
  });
});

describe("AddFact for one kind (AC-4)", () => {
  function setupKind(kind: (typeof CATEGORY_GROUPS)[number]["category"]) {
    const action = vi.fn(async (...a: [unknown, FormData]) => (void a, { ok: true } as Result));
    render(<AddFact personId="p1" action={action} hasAccess kind={kind} />);
    return { action, user: userEvent.setup() };
  }

  it("is named for its kind, with its example and no kind picker", () => {
    setupKind("interest");
    expect(screen.getByRole("textbox", { name: "Add an interest" })).toHaveAttribute("placeholder", "Loves pottery, cold brew…");
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("adds to its kind and stays on it", async () => {
    const { action, user } = setupKind("size");
    const input = screen.getByRole("textbox", { name: "Add a size" });
    await user.type(input, "shoe 9{Enter}");
    await waitFor(() => expect(action).toHaveBeenCalledOnce());
    expect(sent(action)).toEqual({ personId: "p1", value: "shoe 9", category: "size" });
    expect(await screen.findByRole("status")).toHaveTextContent("Added");
    expect(input).toHaveValue("");
  });

  it("names every kind's box differently", () => {
    const names = new Set<string>();
    for (const g of CATEGORY_GROUPS) {
      const { unmount } = render(<AddFact personId="p1" action={vi.fn()} hasAccess kind={g.category} />);
      const name = screen.getByRole("textbox").getAttribute("id")!;
      names.add(document.querySelector(`label[for="${name}"]`)!.textContent!);
      unmount();
    }
    expect(names.size).toBe(CATEGORY_GROUPS.length);
    for (const n of names) expect(n).toMatch(/^Add /);
  });
});
