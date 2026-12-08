import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

// The Add a card prompts on Give, a person's page and Gift ideas (ALL-193 AC-1, AC-4, Q6, Q7;
// mock-ups design/mockups/ALL-193-open-concierge.html 2a, 2c, 2d, 3a, 3c). The server action is
// faked; the real visit runs in card-db.test.ts and e2e/open-concierge.spec.ts.

const startCardAction = vi.fn();

const { AddCardPrompt, CardSavedLine } = await import("../add-card-prompt");
const { giveCardCopy, ideasCardCopy, personCardCopy } = await import("../add-card-copy");

/** As the pages pass it: startCardAction bound to where the prompt is. */
const startFrom = (from: unknown) => () => startCardAction(from);

afterEach(() => {
  startCardAction.mockReset();
  vi.unstubAllGlobals();
});

describe("AddCardPrompt", () => {
  it("AC-1: Give's prompt, with Add a card, which leaves for Stripe's page from Give", async () => {
    startCardAction.mockResolvedValue({ ok: true, url: "https://checkout.stripe.test/c/cs_1" });
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    render(<AddCardPrompt {...giveCardCopy()} start={startFrom({ kind: "give" })} />);
    expect(screen.getByRole("heading", { name: "Add a card to start getting gift ideas" })).toBeInTheDocument();
    expect(screen.getByText("No subscription. You're only charged when you approve a gift to buy. Finding ideas costs us real money, so a card tells us you're likely to buy one.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Add a card" }));
    expect(startCardAction).toHaveBeenCalledWith({ kind: "give" });
    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith("https://checkout.stripe.test/c/cs_1"));
    // No phone is asked for here (AC-5).
    expect(screen.queryByLabelText("Your phone")).toBeNull();
  });

  it("AC-4: the person page's prompt names them and their next occasion, and comes back to them", async () => {
    startCardAction.mockResolvedValue({ ok: true, url: "https://checkout.stripe.test/c/cs_2" });
    vi.stubGlobal("location", { ...window.location, assign: vi.fn() });
    render(<AddCardPrompt {...personCardCopy("Jennifer", "christmas")} start={startFrom({ kind: "person", personId: "p1" })} />);
    expect(screen.getByRole("heading", { name: "Add a card to start gift ideas for Jennifer" })).toBeInTheDocument();
    expect(screen.getByText("No subscription. You'll get ideas before Christmas, and you're only charged for a gift you approve. Ideas cost us real money, so a card tells us you might buy one.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Add a card" }));
    expect(startCardAction).toHaveBeenCalledWith({ kind: "person", personId: "p1" });
  });

  it("AC-4: a birthday or no occasion yet reads naturally", () => {
    expect(personCardCopy("Dad", "birthday").text).toBe("No subscription. You'll get ideas before their birthday, and you're only charged for a gift you approve. Ideas cost us real money, so a card tells us you might buy one.");
    expect(personCardCopy("Mom", "mothers_day").text).toBe("No subscription. You'll get ideas before Mother's Day, and you're only charged for a gift you approve. Ideas cost us real money, so a card tells us you might buy one.");
    expect(personCardCopy("Sam", null).text).toBe("No subscription. You'll get ideas before their occasions, and you're only charged for a gift you approve. Ideas cost us real money, so a card tells us you might buy one.");
  });

  it("AC-4: Gift ideas' prompt", () => {
    render(<AddCardPrompt {...ideasCardCopy()} start={startFrom({ kind: "ideas", personId: "p1" })} />);
    expect(screen.getByRole("heading", { name: "Add a card to get gift ideas" })).toBeInTheDocument();
    expect(screen.getByText("No subscription. You're only charged for a gift you approve. Ideas cost us real money, so a card tells us you might buy one. Then ask for ideas here any time.")).toBeInTheDocument();
  });

  it("AC-17: too many card pages today says to try again tomorrow, and stays", async () => {
    startCardAction.mockResolvedValue({ ok: false, error: "limit" });
    render(<AddCardPrompt {...giveCardCopy()} start={startFrom({ kind: "give" })} />);
    await userEvent.click(screen.getByRole("button", { name: "Add a card" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Try again tomorrow.");
  });

  it("Q6: with card payments paused it says so, with no button", () => {
    render(<AddCardPrompt {...giveCardCopy()} start={startFrom({ kind: "give" })} paused />);
    expect(screen.getByRole("status")).toHaveTextContent("Gift ideas are paused right nowWe'll email you when you can add a card. Your people and lists work as usual.");
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText("Add a card to start getting gift ideas")).toBeNull();
  });
});

describe("CardSavedLine", () => {
  it("AC-5: says the card is saved, then drops ?card=saved from the address so it shows once", () => {
    const replaceState = vi.spyOn(window.history, "replaceState");
    window.history.pushState(null, "", "/give?card=saved");
    render(<CardSavedLine />);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Card savedWe'll email you gift ideas ahead of your people's occasions. Nothing is bought until you say so.",
    );
    expect(replaceState).toHaveBeenCalled();
    expect(window.location.search).toBe("");
    replaceState.mockRestore();
  });
});
