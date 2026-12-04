import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Settings for everyone (ALL-193 mock-ups 4a to 4c): the card screens show to an account that pays
// by card (no account row counts) with access, whenever a card visit would be allowed (the
// concierge is open, or the account already has paid features), the rule startCardSession uses.
// The concierge module is faked here; card-db.test.ts runs cardBuyer, cardVisitAllowed and
// waitingCardGifts against the real database.
const m = vi.hoisted(() => ({
  readAccess: vi.fn(),
  settings: vi.fn(),
  payment: vi.fn(),
  zincWiring: vi.fn(),
  stripeWiring: vi.fn(),
  paid: vi.fn(),
  buyer: vi.fn(),
  allowed: vi.fn(),
  waiting: vi.fn(),
  savedCard: vi.fn(),
  zincConnection: vi.fn(),
  paymentStatus: vi.fn(),
  rows: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/components/concierge-gate", () => ({ readAccess: m.readAccess, AccessCheckFailed: () => <p>Refresh to try again.</p> }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getClaims: async () => ({ data: { claims: { sub: "u1" } }, error: null }) } }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/wiring", () => ({ zincWiring: m.zincWiring, stripeWiring: m.stripeWiring }));
vi.mock("@/lib/site-url", () => ({ siteUrl: () => "https://giftsaf.test" }));
vi.mock("@/app/rounds/actions", () => ({ startCardAction: vi.fn() }));
// The Payments list under the card: payments-list.test.tsx and card-payments-history-db.test.ts.
vi.mock("../payments-load", () => ({ paymentRows: m.rows }));
vi.mock("../actions", () => ({
  cancelZincConnect: vi.fn(),
  disconnectZincAccount: vi.fn(),
  pollZincConnect: vi.fn(),
  removeCardAction: vi.fn(),
  saveBuyerPhone: vi.fn(),
  saveCardPhoneAction: vi.fn(),
  startZincConnect: vi.fn(),
}));
vi.mock("@/modules/concierge", () => ({
  getConciergeSettings: m.settings,
  getPaymentSummary: m.payment,
  getPaymentStatus: m.paymentStatus,
  hasPaidFeatures: m.paid,
  hasZincConnection: m.zincConnection,
  cardBuyer: m.buyer,
  cardVisitAllowed: m.allowed,
  waitingCardGifts: m.waiting,
  savedCard: m.savedCard,
}));

import { ConciergeGroups } from "../concierge-groups";
import { PayingForGiftsSection } from "../paying-for-gifts-section";
import { CardPaying, type CardPayingActions, type CardPayingInitial } from "../card-paying";

const START_LINE = "Gift ideas and reminders start once you add a card.";

beforeEach(() => {
  vi.clearAllMocks();
  m.readAccess.mockResolvedValue({ access: true });
  m.settings.mockResolvedValue({ overBudgetPct: 20 });
  m.payment.mockResolvedValue("not_allowed");
  m.zincWiring.mockResolvedValue(null);
  m.stripeWiring.mockResolvedValue(null);
  m.paid.mockResolvedValue(false);
  m.zincConnection.mockResolvedValue(false);
  m.waiting.mockResolvedValue(0);
  m.rows.mockResolvedValue([]);
  // A fresh account with no account row: cardBuyer reads it as a card buyer with no card.
  m.buyer.mockResolvedValue({ mode: "connect", on: true, hasCard: false, phone: null });
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("Settings' concierge groups (AC-14)", () => {
  it("a no-row account, with a card visit allowed, reads No card · Add a card, with the line under the group", async () => {
    m.allowed.mockResolvedValue(true);
    render(await ConciergeGroups());
    expect(screen.queryAllByRole("heading").map((h) => h.textContent)).toEqual(["Reminders", "Gift ideas", "Paying for gifts"]);
    const row = screen.getByRole("link", { name: /^Card/ });
    expect(row).toHaveTextContent("No card · Add a card");
    expect(row).toHaveAttribute("href", "/settings/paying");
    expect(screen.getByText(START_LINE)).toBeInTheDocument();
    expect(screen.queryByText("Zinc")).toBeNull();
    expect(m.allowed).toHaveBeenCalledWith(expect.anything(), "u1");
  });

  it("while a card visit isn't allowed (closed, no paid features), nothing changes: no Add a card, no line", async () => {
    m.allowed.mockResolvedValue(false);
    render(await ConciergeGroups());
    expect(screen.queryByText(/Add a card/)).toBeNull();
    expect(screen.queryByText(START_LINE)).toBeNull();
    expect(screen.getByText("Zinc")).toBeInTheDocument();
    expect(screen.getByText("Not available yet")).toBeInTheDocument();
  });

  it("AC-10: an account with the admin flag and no card gets Add a card, but not the line: its ideas already run", async () => {
    m.allowed.mockResolvedValue(true);
    m.paid.mockResolvedValue(true);
    render(await ConciergeGroups());
    expect(screen.getByRole("link", { name: /^Card/ })).toHaveTextContent("No card · Add a card");
    expect(screen.queryByText(START_LINE)).toBeNull();
  });

  it("a saved card reads Saved, with no line", async () => {
    m.allowed.mockResolvedValue(true);
    m.buyer.mockResolvedValue({ mode: "connect", on: true, hasCard: true, phone: "5555550100" });
    render(await ConciergeGroups());
    expect(screen.getByRole("link", { name: /^Card/ })).toHaveTextContent("Saved");
    expect(screen.queryByText(START_LINE)).toBeNull();
  });

  it("paying by card paused reads Paused, with no Add a card and no line", async () => {
    m.allowed.mockResolvedValue(true);
    m.buyer.mockResolvedValue({ mode: "connect", on: false, hasCard: false, phone: null });
    render(await ConciergeGroups());
    expect(screen.getByRole("link", { name: /^Card/ })).toHaveTextContent("Paused");
    expect(screen.queryByText(/Add a card/)).toBeNull();
    expect(screen.queryByText(START_LINE)).toBeNull();
  });
});

describe("Settings > Paying for gifts (AC-14)", () => {
  it("a no-row account, with a card visit allowed, gets the card screen with Add a card, and no Zinc", async () => {
    m.allowed.mockResolvedValue(true);
    render((await PayingForGiftsSection())!);
    expect(screen.getByRole("button", { name: "Add a card" })).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/Zinc/);
    expect(m.zincWiring).not.toHaveBeenCalled();
  });

  it("with card payments paused (connect_enabled 0) and the concierge open: the card screen, paused, with no Add a card", async () => {
    m.allowed.mockResolvedValue(true);
    m.buyer.mockResolvedValue({ mode: "connect", on: false, hasCard: false, phone: null });
    render((await PayingForGiftsSection())!);
    expect(screen.getByRole("status")).toHaveTextContent("No card saved. Buying is paused right now.");
    expect(screen.queryByRole("button", { name: "Add a card" })).toBeNull();
    expect(document.body).not.toHaveTextContent(/Zinc/);
  });

  it("with card payments paused, a saved card still shows with Remove (and no Replace)", async () => {
    m.allowed.mockResolvedValue(true);
    m.buyer.mockResolvedValue({ mode: "connect", on: false, hasCard: true, phone: "5555550100" });
    m.stripeWiring.mockResolvedValue(null);
    render((await PayingForGiftsSection())!);
    expect(screen.getByRole("button", { name: "Remove card" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Replace card" })).toBeNull();
  });

  it("while a card visit isn't allowed, it's today's screen: no Add a card, and no empty Payments", async () => {
    m.allowed.mockResolvedValue(false);
    render((await PayingForGiftsSection())!);
    expect(screen.queryByRole("button", { name: "Add a card" })).toBeNull();
    expect(screen.queryByText("Payments")).toBeNull();
  });

  it("someone who paid by card before still sees those payments off the card screens", async () => {
    m.allowed.mockResolvedValue(false);
    m.rows.mockResolvedValue([{ id: "o1", date: "Dec 3", title: "Cake tester", personName: "Jenn", amount: "$13.33", status: "Charged · Ordered", charged: true }]);
    render((await PayingForGiftsSection())!);
    expect(screen.getByRole("link", { name: /Cake tester/ })).toHaveAttribute("href", "/settings/paying/o1");
  });
});

describe("removing the card asks first (AC-8)", () => {
  function setup(o: Partial<CardPayingInitial> = {}) {
    const actions: CardPayingActions = {
      startCard: vi.fn(async () => ({ ok: true as const, url: "https://checkout.stripe.test/c/cs_1" })),
      remove: vi.fn(async () => ({ ok: true as const })),
      savePhone: vi.fn(async () => ({ ok: true as const })),
    };
    render(
      <CardPaying initial={{ on: true, card: { brand: "visa", last4: "4242" }, phone: "5551234567", cardReturn: null, waitingGifts: 0, ...o }} actions={actions} />,
    );
    return actions;
  }

  it("says what stops, and Keep it keeps the card", async () => {
    const actions = setup();
    await userEvent.click(screen.getByRole("button", { name: "Remove card" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("heading", { name: "Remove your card?" })).toBeInTheDocument();
    expect(dialog).toHaveTextContent("Gift ideas and reminders stop until you add one. Gifts on their way still arrive.");
    expect(dialog).not.toHaveTextContent(/hasn't been ordered|haven't been ordered/);
    await userEvent.click(within(dialog).getByRole("button", { name: "Keep it" }));
    expect(actions.remove).not.toHaveBeenCalled();
    expect(screen.getByText("Visa ending in 4242")).toBeInTheDocument();
  });

  it.each([
    [1, "1 approved gift that hasn't been ordered yet will need a card again."],
    [2, "2 approved gifts that haven't been ordered yet will need a card again."],
  ])("counts approved gifts waiting to be ordered (%i), and Remove card removes it", async (waitingGifts, line) => {
    const actions = setup({ waitingGifts });
    await userEvent.click(screen.getByRole("button", { name: "Remove card" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent(line);
    await userEvent.click(within(dialog).getByRole("button", { name: "Remove card" }));
    expect(actions.remove).toHaveBeenCalledOnce();
    expect(await screen.findByRole("button", { name: "Add a card" })).toBeInTheDocument();
  });

  it("a saved card says what it turns on", () => {
    setup();
    expect(screen.getByText("Your card turns on gift ideas and reminders for your people.")).toBeInTheDocument();
  });
});
