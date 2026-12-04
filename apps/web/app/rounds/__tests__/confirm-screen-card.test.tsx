import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { FeeSheet, RoundPageIdea } from "@/modules/concierge";
import { ConfirmScreen, type BuyResult, type ConfirmCard, type ConfirmScreenProps } from "../[id]/buy/confirm-screen";
import type { StartCardResult } from "../card-ui";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

// The confirm page for a card buyer (ALL-98 mock-ups 1a to 1d and 2). The mock-ups' example: a
// $22.59 mouse pad, the $2.00 fixed fee and a 10% cap, so $25.64 at today's price and $27.97 at
// most. The server actions are faked; the real ones run in e2e/card-payments.spec.ts, and
// approveAndBuy's shownMaxCents check in approval-db.test.ts.

const FEE: FeeSheet = {
  label: "GiftsAF fee",
  pricingNote: "Launch pricing: at cost",
  zincFeeCents: 100,
  aiCents: 65,
  runningCents: 35,
  cardFeeBps: 290,
  cardFeeFixedCents: 30,
};

function idea(o: Partial<RoundPageIdea> = {}): RoundPageIdea {
  return {
    id: "i1",
    title: "Mouse pad",
    reason: null,
    retailer: "amazon",
    productUrl: "https://www.amazon.com/dp/B01",
    imageUrl: null,
    source: "generated",
    listItemId: null,
    priceCents: 2000,
    totalCents: 2564,
    goodsCents: 2259,
    overBudget: false,
    rank: 1,
    status: "proposed",
    arriveBy: "2027-03-10",
    claimed: false,
    claimedByMe: false,
    noLongerShared: false,
    livePrice: true,
    ...o,
  };
}

function setup(
  card: Partial<ConfirmCard> = {},
  result: BuyResult = { ok: true, status: "ordered", reason: null },
  start: StartCardResult = { ok: true, url: "https://checkout.stripe.test/c/cs_1" },
  neverMoreThanCents = 2797,
  o: Partial<ConfirmScreenProps> = {},
) {
  const buyAction = vi.fn(async (...a: [string, FormData]): Promise<BuyResult> => (void a, result));
  const startCard = vi.fn(async (): Promise<StartCardResult> => start);
  const props: ConfirmScreenProps = {
    roundId: "r1",
    personName: "Jimmy",
    ideas: [idea()],
    blocked: null,
    budgetCents: 3000,
    overBudgetPct: 10,
    feeCents: 100,
    neverMoreThanCents,
    giftMessageMax: 240,
    balanceCents: null,
    recipient: { kind: "own", city: "Austin", state: "TX" },
    buyerAddress: null,
    buyerAddressUnread: false,
    buyAction,
    card: { on: true, hasCard: true, needsPhone: false, fee: FEE, capGoodsCents: 2485, cardReturn: null, goodsFor: { i1: 2259 }, startCard, ...card },
    ...o,
  };
  render(<ConfirmScreen {...props} />);
  return { buyAction, startCard };
}

describe("ConfirmScreen for a card buyer", () => {
  it("no cap line when the cap is the Total itself (no budget, or a confirmed over-budget round)", () => {
    setup({}, undefined, undefined, 2564);
    const lines = screen.getByRole("list", { name: "What it costs" });
    expect(within(lines).getByText("Total").nextSibling).toHaveTextContent("$25.64");
    expect(lines).not.toHaveTextContent("never charge more than");
  });

  it("AC-4, AC-5: the gift, one GiftsAF fee line, one Total and the cap line; no Zinc, no estimate", () => {
    setup();
    const lines = screen.getByRole("list", { name: "What it costs" });
    expect(within(lines).getByText("Price, shipping and tax").nextSibling).toHaveTextContent("$22.59");
    expect(within(lines).getByText("GiftsAF fee").closest("li")).toHaveTextContent("$3.05");
    expect(within(lines).getByText("Total").nextSibling).toHaveTextContent("$25.64");
    expect(lines).toHaveTextContent("If Amazon's price changes before we order, we'll never charge more than $27.97.");
    // The idea's own price is the goods alone.
    expect(screen.getAllByText("$22.59").length).toBeGreaterThanOrEqual(2);
    expect(document.body).not.toHaveTextContent(/Zinc|balance|Never more than|Estimated|About|about|Most you'll pay/);
  });

  it("1b: a saved card, the card money notice and Buy now, which sends the Most you'll pay shown", async () => {
    const { buyAction } = setup();
    expect(screen.getByText("Saved card")).toBeInTheDocument();
    expect(screen.getByText("Charged only when you tap Buy now.")).toBeInTheDocument();
    expect(screen.getByRole("note")).toHaveTextContent("Each gift costs its price plus the GiftsAF fee, charged to your card.");
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $25.64" }));
    expect(buyAction.mock.calls[0][1].get("shownMaxCents")).toBe("2797");
    expect(await screen.findByText("Ordered")).toBeInTheDocument();
  });

  it("AC-1, AC-5 (1a): no card: Add a card, with no phone asked there, and there's no Buy now", async () => {
    const { startCard, buyAction } = setup({ hasCard: false, needsPhone: true });
    expect(screen.queryByRole("button", { name: /Buy now/ })).toBeNull();
    expect(screen.queryByLabelText("Your phone")).toBeNull();
    expect(screen.getByText(/Nothing is bought until you tap Buy now\./)).toBeInTheDocument();
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    try {
      await userEvent.click(screen.getByRole("button", { name: "Add a card" }));
      expect(startCard).toHaveBeenCalledWith();
      await vi.waitFor(() => expect(assign).toHaveBeenCalledWith("https://checkout.stripe.test/c/cs_1"));
    } finally {
      vi.unstubAllGlobals();
    }
    expect(buyAction).not.toHaveBeenCalled();
  });

  it("AC-5: a card and no phone asks for the phone above Buy now, which sends it", async () => {
    const { buyAction } = setup({ hasCard: true, needsPhone: true });
    const field = screen.getByLabelText("Your phone");
    const buy = screen.getByRole("button", { name: "Buy now · $25.64" });
    // Above the button.
    expect(field.compareDocumentPosition(buy) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await userEvent.type(field, "(555) 123-4567");
    await userEvent.click(buy);
    expect(buyAction.mock.calls[0][1].get("phone")).toBe("(555) 123-4567");
    expect(await screen.findByText("Ordered")).toBeInTheDocument();
  });

  it("AC-5: a refused phone says what to fix and stays on the page, with the button", async () => {
    setup({ hasCard: true, needsPhone: true }, { ok: false, error: "bad_phone" });
    await userEvent.type(screen.getByLabelText("Your phone"), "555");
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $25.64" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter a 10-digit phone number.");
    expect(screen.getByRole("button", { name: "Buy now · $25.64" })).toBeInTheDocument();
  });

  it("a phone that couldn't be saved says nothing was bought and stays on the page, with the phone", async () => {
    setup({ hasCard: true, needsPhone: true }, { ok: false, error: "try_again" });
    await userEvent.type(screen.getByLabelText("Your phone"), "(555) 123-4567");
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $25.64" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Nothing was bought. Try again in a minute.");
    expect(screen.getByLabelText("Your phone")).toHaveValue("(555) 123-4567");
    expect(screen.getByRole("button", { name: "Buy now · $25.64" })).toBeInTheDocument();
  });

  it("a phone already saved isn't asked again, and Buy now sends none", async () => {
    const { buyAction } = setup({ hasCard: true, needsPhone: false });
    expect(screen.queryByLabelText("Your phone")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $25.64" }));
    expect(buyAction.mock.calls[0][1].has("phone")).toBe(false);
  });

  it("Change on the saved card opens Stripe's page again", async () => {
    const { startCard } = setup();
    vi.stubGlobal("location", { ...window.location, assign: vi.fn() });
    try {
      await userEvent.click(screen.getByRole("button", { name: "Change card" }));
      expect(startCard).toHaveBeenCalledWith();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("AC-12 (1c): paused shows Buying is paused, with no Add a card, no Buy now and no ship-to", () => {
    setup({ on: false, hasCard: false });
    expect(screen.getByRole("status")).toHaveTextContent("Buying is pausedWe can't buy gifts right now. Nothing was bought. We'll email you when it's back on.");
    expect(screen.queryByRole("button", { name: /Add a card|Buy/ })).toBeNull();
    expect(screen.queryByText("Ships to")).toBeNull();
    expect(screen.getByRole("link", { name: "See the other ideas" })).toHaveAttribute("href", "/rounds/r1");
  });

  it("back from Stripe after cancelling says no card was saved", () => {
    setup({ hasCard: false, cardReturn: "cancelled" });
    expect(screen.getByText("No card was saved. Nothing was bought.")).toBeInTheDocument();
  });

  it("AC-4: a higher cap from the server buys nothing, shows the new figure and asks again", async () => {
    const { buyAction } = setup({}, { ok: false, error: "price_changed", neverMoreThanCents: 2850 });
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $25.64" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The most we'd charge is now $28.50. Nothing was bought.");
    expect(screen.getByRole("list", { name: "What it costs" })).toHaveTextContent("we'll never charge more than $28.50.");
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $25.64" }));
    expect(buyAction.mock.calls[1][1].get("shownMaxCents")).toBe("2850");
  });

  it("with no address the Ships to row reads Add Sam's address, and nothing is sent (AC-6)", () => {
    const { buyAction } = setup({}, undefined, undefined, undefined, { personName: "Sam", recipient: { kind: "none" } });
    expect(screen.getByRole("button", { name: /Ships to.*Add Sam's address/ })).toBeInTheDocument();
    expect(buyAction).not.toHaveBeenCalled();
  });

  it("tapping Buy now with no address opens Where should it go? on Sam's address with its form, calls no action and keeps the gift note (AC-6b)", async () => {
    const { buyAction } = setup({}, undefined, undefined, undefined, { personName: "Sam", recipient: { kind: "none" } });
    await userEvent.click(screen.getByRole("button", { name: /Gift note/ }));
    await userEvent.type(screen.getByRole("textbox", { name: /Gift note/ }), "Happy birthday, Sam!");
    await userEvent.click(screen.getByRole("button", { name: "Buy now · $25.64" }));
    const dialog = await screen.findByRole("dialog", { name: "Where should it go?" });
    expect(within(dialog).getByRole("radio", { name: "Sam's address" })).toBeChecked();
    expect(within(dialog).getByLabelText("Street address")).toBeInTheDocument();
    expect(buyAction).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    expect(screen.getByRole("textbox", { name: /Gift note/ })).toHaveValue("Happy birthday, Sam!");
  });

  it("AC-4 (2a, 2b): the (i) breakdown lists each part, launch pricing and what the cap allows", async () => {
    setup();
    await userEvent.click(screen.getByRole("button", { name: "What's in the GiftsAF fee" }));
    const sheet = screen.getByRole("dialog");
    expect(within(sheet).getByText("Launch pricing: at cost")).toBeInTheDocument();
    const row = (name: string) => within(sheet).getByText(name).closest("tr")!;
    expect(row("Ordering")).toHaveTextContent("$1.00");
    expect(row("AI suggestions")).toHaveTextContent("$0.65");
    expect(row("Hosting")).toHaveTextContent("$0.35");
    expect(row("Card fee")).toHaveTextContent("what the card company charges: 2.9% + 30¢ of $25.64$1.05");
    expect(sheet).toHaveTextContent("If the price goes up before we order (up to $24.85), the card fee goes up with it, to at most $1.12. We'll never charge more than $27.97.");
    expect(sheet).toHaveTextContent(
      "Every penny of this fee pays for what your gift costs to run: the ordering service, the AI ideas and store lookups, the app's infrastructure, and the card company. We add nothing on top.",
    );
    expect(sheet).not.toHaveTextContent("We don't make money on the fee yet");
    expect(row("Ordering")).toHaveTextContent("Paid to the ordering service that buys it from the store. GiftsAF keeps none of it.");
    expect(row("AI suggestions")).toHaveTextContent("the AI that finds ideas and the store lookups that price them");
    expect(row("AI suggestions")).toHaveTextContent("our estimate per gift");
    expect(row("Hosting")).toHaveTextContent("the infrastructure that runs the app, our estimate per gift");
    await userEvent.click(within(sheet).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
