import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { FeeSheet, RoundPageIdea, RoundPageOrder } from "@/modules/concierge";
import { FixScreen, type CheckResult, type FixCard, type FixResult, type FixScreenProps } from "../[id]/fix/[orderId]/fix-screen";
import type { StartCardResult } from "../card-ui";

// The fix page for a card that couldn't be charged (ALL-98 mock-ups 3a to 3c), and a card
// buyer's other fixes. Actions are faked; the real ones run in e2e/card-payments.spec.ts and
// replaceFailedOrder's card path in replace.test.ts.

// WaysOut refreshes the page after a skip or pick.
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

const FEE: FeeSheet = {
  label: "GiftsAF fee",
  pricingNote: "Launch pricing: at cost",
  zincFeeCents: 100,
  aiCents: 65,
  runningCents: 35,
  cardFeeBps: 290,
  cardFeeFixedCents: 30,
};
// The same settings as the server's fee inputs (CardBuyer.payer.fees): the margin is its two parts.
const FEES = { marginCents: 100, zincFeeCents: 100, cardFeeBps: 290, cardFeeFixedCents: 30 };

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

function order(o: Partial<RoundPageOrder> = {}): RoundPageOrder {
  return {
    id: "o1",
    ideaId: "i1",
    title: "Mouse pad",
    status: "failed",
    failureType: "card_needed",
    totalCents: null,
    refundCents: null,
    maxPriceCents: 2485,
    listBuy: false,
    feeCents: 312,
    estDeliveryDate: null,
    placedAt: null,
    deliveredAt: null,
    packages: [],
    handlingDaysMax: null,
    deliveryDaysMax: null,
    ...o,
  };
}

const NOTICE = "Checking today's price is a live lookup, which costs real money: about 1¢.";

function setup(card: Partial<FixCard> = {}, o: Partial<FixScreenProps> = {}, results: { check?: CheckResult; fix?: FixResult } = {}) {
  const checkPriceAction = vi.fn(async (...a: [string, string]): Promise<CheckResult> => (void a, results.check ?? { ok: true, oldCents: 2564, newCents: 2564, maxCents: 2797 }));
  const replaceAction = vi.fn(async (...a: [string, string, FormData]): Promise<FixResult> => (void a, results.fix ?? { ok: true, status: "ordered", reason: null }));
  const startCard = vi.fn(async (): Promise<StartCardResult> => ({ ok: true, url: "https://checkout.stripe.test/c/cs_1" }));
  const props: FixScreenProps = {
    roundId: "r1",
    personId: "p1",
    personName: "Jimmy",
    shipByDeadline: "2027-03-10",
    order: order(),
    idea: idea(),
    nextBest: idea({ id: "i2", title: "Desk lamp", totalCents: 3100, goodsCents: 2800 }),
    budgetCents: 5000,
    overBudgetPct: 10,
    committedCents: 0,
    feeCents: 100,
    priceCheckNotice: NOTICE,
    recipient: { kind: "own", city: "Austin", state: "TX" },
    buyerAddress: null,
    returnPath: "/rounds/r1/fix/o1",
    checkPriceAction,
    replaceAction,
    occasionKind: "birthday",
    canPick: false,
    canSkip: false,
    pickAgainAction: vi.fn(),
    skipRoundAction: vi.fn(),
    card: { on: true, hasCard: true, fee: FEE, fees: FEES, goodsFor: { i1: 2259, i2: 2800 }, cardReturn: null, startCard, maxFor: { i1: 2797, i2: 3380 }, ...card },
    ...o,
  };
  render(<FixScreen {...props} />);
  return { checkPriceAction, replaceAction, startCard };
}

describe("FixScreen for a card that couldn't be charged", () => {
  it("AC-6, AC-13 (3a): no card says nothing was bought and offers Add a card, which buys nothing", async () => {
    const { startCard, replaceAction, checkPriceAction } = setup({ hasCard: false });
    expect(screen.getByText("Your card changed or couldn't be charged")).toBeInTheDocument();
    expect(screen.getByText(/^Nothing was bought\. Choose by/)).toBeInTheDocument();
    expect(screen.getByText("You approved $25.64")).toBeInTheDocument();
    expect(screen.getByText(/Then you'll come back here and tap Buy again\./)).toHaveTextContent("Adding a card doesn't buy anything.");
    expect(screen.queryByRole("button", { name: /Buy|Check today's price/ })).toBeNull();
    // No next-best gift while a card is what's missing.
    expect(screen.queryByText("Desk lamp")).toBeNull();
    vi.stubGlobal("location", { ...window.location, assign: vi.fn() });
    try {
      await userEvent.click(screen.getByRole("button", { name: "Add a card" }));
      expect(startCard).toHaveBeenCalledWith();
    } finally {
      vi.unstubAllGlobals();
    }
    expect(replaceAction).not.toHaveBeenCalled();
    expect(checkPriceAction).not.toHaveBeenCalled();
  });

  it("AC-6 (3b): with a card saved, opening the page costs nothing; checking today's price is a tap", () => {
    const { checkPriceAction } = setup();
    expect(checkPriceAction).not.toHaveBeenCalled();
    expect(screen.getByText("Saved card")).toBeInTheDocument();
    expect(screen.getByRole("note")).toHaveTextContent(NOTICE);
    expect(screen.getByRole("button", { name: "Check today's price" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Buy again/ })).toBeNull();
    expect(document.body).not.toHaveTextContent(/Zinc/);
  });

  it("AC-4, AC-6 (3c): after the check, today's price and fee, one Total, the cap line, and Buy again sending it", async () => {
    const { replaceAction } = setup();
    await userEvent.click(screen.getByRole("button", { name: "Check today's price" }));
    const lines = await screen.findByRole("list", { name: "What it costs" });
    expect(within(lines).getByText("Today's price, shipping and tax").nextSibling).toHaveTextContent("$22.59");
    expect(within(lines).getByText("GiftsAF fee").closest("li")).toHaveTextContent("$3.05");
    expect(within(lines).getByText("Total").nextSibling).toHaveTextContent("$25.64");
    expect(lines).toHaveTextContent("price changes before we order, we'll never charge more than $27.97.");
    expect(lines).not.toHaveTextContent(/Estimated|About|Most you'll pay/);
    expect(screen.getByText("Each gift costs its price plus the GiftsAF fee, charged to your card.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Buy again · $25.64" }));
    const form = replaceAction.mock.calls[0][2];
    expect(form.get("ideaId")).toBe("i1");
    expect(form.get("shownMaxCents")).toBe("2797");
  });

  it("AC-6: a gift that can't be priced today is bought at its saved estimate, still capped", async () => {
    const { replaceAction } = setup({}, {}, { check: { ok: false, error: "unavailable" } });
    await userEvent.click(screen.getByRole("button", { name: "Check today's price" }));
    expect(await screen.findByText("Price, shipping and tax")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Buy again · $25.64" }));
    expect(replaceAction.mock.calls[0][2].get("shownMaxCents")).toBe("2797");
  });

  it("AC-12: paused shows Buying is paused and nothing to add or buy", () => {
    setup({ on: false });
    expect(screen.getByText("Buying is paused")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Add a card|Buy|Check today's price/ })).toBeNull();
  });

  it("AC-4: a card buyer's next-best gift sends its own Most you'll pay", async () => {
    const { replaceAction } = setup({}, { order: order({ failureType: "out_of_stock" }) });
    expect(screen.getByText("Each gift costs its price plus the GiftsAF fee, charged to your card.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Buy this instead" }));
    expect(replaceAction.mock.calls[0][2].get("shownMaxCents")).toBe("3380");
  });

  it("back from Stripe after cancelling says no card was saved", () => {
    setup({ hasCard: false, cardReturn: "cancelled" });
    expect(screen.getByText("No card was saved. Nothing was bought.")).toBeInTheDocument();
  });
});

describe("FixScreen for a card gift the store couldn't take", () => {
  const failed = (o: Partial<RoundPageOrder> = {}) => ({ order: order({ failureType: "failed", fundingMode: "connect", canRetry: true, ...o }) });

  it("AC-1: says nothing was charged, and never mentions Zinc", () => {
    setup({}, failed());
    expect(screen.getByRole("heading", { name: "The store couldn't take the order" })).toBeInTheDocument();
    expect(screen.getByText(/Nothing was charged\. If you see a pending hold on your card, it will drop off\./)).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/Zinc/);
  });

  it("AC-2: Try this gift again checks today's price on a tap, then sends the cap for the same gift", async () => {
    const { checkPriceAction, replaceAction } = setup({}, failed(), { check: { ok: true, oldCents: 2564, newCents: 2600, maxCents: 2840 } });
    expect(checkPriceAction).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Check today's price" }));
    expect(checkPriceAction).toHaveBeenCalledWith("r1", "o1");
    expect(screen.getByRole("list", { name: "What it costs" })).toHaveTextContent("we'll never charge more than $28.40.");
    // The next-best gift is still there as the other way.
    expect(screen.getByRole("button", { name: "Buy this instead" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try this gift again · $26" }));
    const form = replaceAction.mock.calls[0][2];
    expect(form.get("ideaId")).toBe("i1");
    expect(form.get("shownMaxCents")).toBe("2840");
  });

  it("after Check today's price every price on the page is today's: the gift card too, and Buy sends that total", async () => {
    const { replaceAction } = setup({}, failed(), { check: { ok: true, oldCents: 2564, newCents: 3139, maxCents: 3420 } });
    const gift = screen.getByText("Mouse pad").closest("div")!;
    expect(gift).toHaveTextContent("$22.59");
    await userEvent.click(screen.getByRole("button", { name: "Check today's price" }));
    const lines = await screen.findByRole("list", { name: "What it costs" });
    const today = within(lines).getByText("Today's price, shipping and tax").nextSibling!.textContent!;
    expect(today).not.toBe("$22.59");
    expect(gift).toHaveTextContent(today);
    expect(gift).not.toHaveTextContent("$22.59");
    await userEvent.click(screen.getByRole("button", { name: "Try this gift again · $31.39" }));
    const form = replaceAction.mock.calls[0][2];
    expect(form.get("shownTotalCents")).toBe("3139");
    expect(form.get("shownMaxCents")).toBe("3420");
  });

  it("a Buy refused because the price moved since the check says so, and offers Check today's price again", async () => {
    const { checkPriceAction } = setup({}, failed(), { check: { ok: true, oldCents: 2564, newCents: 3139, maxCents: 3420 }, fix: { ok: false, error: "price_changed" } });
    await userEvent.click(screen.getByRole("button", { name: "Check today's price" }));
    await userEvent.click(await screen.findByRole("button", { name: "Try this gift again · $31.39" }));
    expect(await screen.findByText("Nothing was bought. Check today's price again.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Check today's price" }));
    expect(checkPriceAction).toHaveBeenCalledTimes(2);
  });

  it("a gift that can't be priced today sends its saved total as the total shown", async () => {
    const { replaceAction } = setup({}, failed(), { check: { ok: false, error: "unavailable" } });
    await userEvent.click(screen.getByRole("button", { name: "Check today's price" }));
    await userEvent.click(await screen.findByRole("button", { name: "Try this gift again · $25.64" }));
    expect(replaceAction.mock.calls[0][2].get("shownTotalCents")).toBe("2564");
  });

  it("AC-3: once it was tried again, only the other ways out remain", () => {
    setup({}, failed({ canRetry: false }));
    expect(screen.queryByRole("button", { name: /Try this gift again|Check today's price/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Buy this instead" })).toBeInTheDocument();
  });

  it("ALL-197 AC-7: retailer_unavailable says the store isn't taking orders through us, nothing charged, and can still be tried again", () => {
    setup({}, failed({ failureCode: "retailer_unavailable" }));
    expect(screen.getByRole("heading", { name: "The store isn't taking orders through us right now" })).toBeInTheDocument();
    expect(screen.getByText(/Nothing was charged\. If you see a pending hold on your card, it will drop off\./)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check today's price" })).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/Zinc|retailer_unavailable/);
  });

  it("ALL-177 AC-6: a phone the store refused says to check it in Settings, with a link there", () => {
    setup({}, failed({ failureCode: "invalid_phone_number" }));
    expect(screen.getByRole("heading", { name: "Check your phone number in Settings" })).toBeInTheDocument();
    expect(screen.getByText(/The store couldn't use your phone number\. Fix it in Settings, then try again\. Nothing was charged\./)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Fix your phone in Settings" })).toHaveAttribute("href", "/settings/paying");
    expect(document.body).not.toHaveTextContent(/Zinc|invalid_phone_number/);
  });

  it("ALL-197 AC-7: an unknown code keeps the plain store-failure words", () => {
    setup({}, failed({ failureCode: "something_new" }));
    expect(screen.getByRole("heading", { name: "The store couldn't take the order" })).toBeInTheDocument();
  });

  it("ALL-197 AC-7: a wallet order with a code keeps its wallet words", () => {
    setup({}, { order: order({ failureType: "failed", failureCode: "retailer_unavailable" }) });
    expect(screen.queryByRole("heading", { name: "The store isn't taking orders through us right now" })).toBeNull();
  });

  it("AC-1: a store cancel by card says the charge is refunded to the card", () => {
    setup({}, failed({ failureType: "store_cancelled", canRetry: false }));
    expect(screen.getByText(/The whole charge is refunded to your card, fee included\./)).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/Zinc/);
  });
});

describe("FixScreen: a card buyer always sees the cap a buy button agrees to", () => {
  const shows = (text: string) => screen.getAllByRole("list", { name: /What it costs|If the price changes/ }).some((l) => l.textContent?.includes(text));

  it("a price rise: after the check, Total and the cap line above Buy at, which sends that cap", async () => {
    const { replaceAction } = setup({}, { order: order({ failureType: "price_up", fundingMode: "connect" }) }, { check: { ok: true, oldCents: 2564, newCents: 2801, maxCents: 3050 } });
    await userEvent.click(screen.getByRole("button", { name: "Check today's price" }));
    expect(await screen.findByText("Total $28.01")).toBeInTheDocument();
    expect(screen.queryByText(/^Now /)).toBeNull();
    expect(shows("we'll never charge more than $30.50.")).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Buy at $28.01" }));
    expect(replaceAction.mock.calls[0][2].get("shownMaxCents")).toBe("3050");
  });

  it("an address failure: the cap line above the buy-for buttons, which send that cap", async () => {
    const { replaceAction } = setup({}, { order: order({ failureType: "address_rejected", fundingMode: "connect" }), buyerAddress: { city: "Dayton", state: "OH" } });
    expect(shows("we'll never charge more than $27.97.")).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Ship it to me · buy for $25.64" }));
    expect(replaceAction.mock.calls[0][2].get("shownMaxCents")).toBe("2797");
  });

  it("the next-best idea: its own cap line above Buy this instead", () => {
    setup({}, { order: order({ failureType: "out_of_stock" }) });
    expect(shows("we'll never charge more than $33.80.")).toBe(true);
  });

  it("no cap line when the cap is the Total itself (no budget, or a confirmed over-budget round)", async () => {
    setup({}, { budgetCents: null }, { check: { ok: true, oldCents: 2564, newCents: 2564, maxCents: 2564 } });
    await userEvent.click(screen.getByRole("button", { name: "Check today's price" }));
    expect(await screen.findByText("Total")).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("never charge more than");
  });
});
