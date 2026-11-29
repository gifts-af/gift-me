import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RoundPageIdea, RoundPageOrder } from "@/modules/concierge";
import { FixScreen, type CheckResult, type FixResult, type FixScreenProps } from "../[id]/fix/[orderId]/fix-screen";
import { removeOffer } from "../remove-offer";
import { WaysOut, type PickAgainResult, type SkipResult } from "../ways-out";

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

// Remove this gift (T104): a failed gift with another in play, or the only gift of a round a list
// buy made. The server action is faked; ways-out-db.test.ts runs dropFailedOrder for real.

let n = 0;
function idea(o: Partial<RoundPageIdea> = {}): RoundPageIdea {
  n += 1;
  return {
    id: `i${n}`,
    title: `Idea ${n}`,
    reason: null,
    retailer: "amazon",
    productUrl: `https://www.amazon.com/dp/B0${n}`,
    imageUrl: null,
    source: "generated",
    listItemId: null,
    priceCents: 1000,
    totalCents: 1240,
    overBudget: false,
    rank: n,
    status: "selected",
    arriveBy: "2026-12-12",
    claimed: false,
    claimedByMe: false,
    noLongerShared: false,
    livePrice: true,
    goodsCents: null,
    ...o,
  };
}

function order(o: Partial<RoundPageOrder> = {}): RoundPageOrder {
  return {
    id: "o1",
    ideaId: "i0",
    title: "Lotus Biscoff cookie butter",
    status: "failed",
    failureType: "out_of_stock",
    totalCents: null,
    refundCents: null,
    maxPriceCents: 1300,
    listBuy: false,
    feeCents: 0,
    estDeliveryDate: null,
    placedAt: null,
    deliveredAt: null,
    packages: [],
    handlingDaysMax: null,
    deliveryDaysMax: null,
    ...o,
  };
}

describe("removeOffer: when Remove this gift is offered", () => {
  const failed = order({ ideaId: "a" });
  const base = { order: failed, ideas: [idea({ id: "a" }), idea({ id: "b" })], liveOrders: [] as RoundPageOrder[], failedOrders: [failed], roundStatus: "needs_attention" };

  it("next to a placed gift, round-screen picks included (owner decision E)", () => {
    expect(removeOffer({ ...base, liveOrders: [order({ id: "o2", status: "placed", failureType: null })] })).toEqual({ kind: "company", others: 1 });
  });

  it("next to another failed gift", () => {
    expect(removeOffer({ ...base, failedOrders: [failed, order({ id: "o2" })] })).toEqual({ kind: "company", others: 1 });
  });

  it("the only gift of a round a list buy made: handed back", () => {
    const listFailed = order({ ideaId: "a", listBuy: true });
    expect(removeOffer({ ...base, order: listFailed, failedOrders: [listFailed], ideas: [idea({ id: "a", source: "list" })] })).toEqual({
      kind: "hand_back",
      others: 0,
    });
  });

  it("not for a round-screen pick that's the round's only gift (Pick a different gift is its way out)", () => {
    expect(removeOffer(base)).toBeNull();
  });

  it("a list buy alone on a round with other ideas: removed back to choosing, never swapped for an idea here", () => {
    const listFailed = order({ ideaId: "a", listBuy: true });
    expect(removeOffer({ ...base, order: listFailed, failedOrders: [listFailed] })).toEqual({ kind: "choosing", others: 0 });
  });

  it("not on a round that doesn't need attention", () => {
    expect(removeOffer({ ...base, roundStatus: "ordered", liveOrders: [order({ id: "o2", status: "placed", failureType: null })] })).toBeNull();
  });
});

function ways(o: Partial<Parameters<typeof WaysOut>[0]> = {}, pick: PickAgainResult = { ok: true, branch: "company" }) {
  const pickAction = vi.fn(async (...a: [string, string]): Promise<PickAgainResult> => (void a, pick));
  const skipAction = vi.fn(async (...a: [string, string[]]): Promise<SkipResult> => (void a, { ok: true }));
  render(
    <WaysOut
      roundId="r1"
      orderId="o1"
      giftTitle="Lotus Biscoff cookie butter"
      failureType="out_of_stock"
      personName="Jennifer Allen"
      occasionKind="birthday"
      canPick={false}
      canSkip={false}
      pickAction={pickAction}
      skipAction={skipAction}
      shownOrderIds={["o1"]}
      {...o}
    />,
  );
  return { pickAction, skipAction };
}

describe("WaysOut: Remove this gift", () => {
  it("with another gift in play it's an outline button with the helper line, in the person's first name", () => {
    ways({ remove: { kind: "company", others: 1 } });
    const button = screen.getByRole("button", { name: "Remove this gift" });
    expect(button).toHaveClass("border", "bg-background");
    expect(screen.getByText("Nothing will be bought in its place. Jennifer's other birthday gift isn't affected.")).toBeInTheDocument();
  });

  it("says gifts when there are several others, and 'gift' when the occasion can't be read", () => {
    ways({ remove: { kind: "company", others: 2 }, occasionKind: "christmas" });
    expect(screen.getByText("Nothing will be bought in its place. Jennifer's other Christmas gifts aren't affected.")).toBeInTheDocument();
  });

  it("the only gift of a list-made round says the occasion goes back to its usual ideas", () => {
    ways({ remove: { kind: "hand_back", others: 0 } });
    expect(screen.getByText("Nothing will be bought in its place. We'll look for ideas for Jennifer's birthday as usual.")).toBeInTheDocument();
  });

  it("a list buy alone on a round with other ideas says those stay to pick from", () => {
    ways({ remove: { kind: "choosing", others: 0 } });
    expect(screen.getByText("Nothing will be bought in its place. You can still pick from Jennifer's other birthday ideas.")).toBeInTheDocument();
  });

  it("asks first, and Keep it removes nothing", async () => {
    const { pickAction } = ways({ remove: { kind: "company", others: 1 } });
    await userEvent.click(screen.getByRole("button", { name: "Remove this gift" }));
    const dialog = await screen.findByRole("dialog", { name: "Remove the Lotus Biscoff cookie butter?" });
    expect(dialog).toHaveTextContent("Nothing will be bought in its place. Jennifer's other birthday gift isn't affected.");
    await userEvent.click(screen.getByRole("button", { name: "Keep it" }));
    expect(pickAction).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Remove it posts the server action and opens the round", async () => {
    router.push.mockClear();
    const { pickAction } = ways({ remove: { kind: "company", others: 1 } });
    await userEvent.click(screen.getByRole("button", { name: "Remove this gift" }));
    await userEvent.click(await screen.findByRole("button", { name: "Remove it" }));
    expect(pickAction).toHaveBeenCalledWith("r1", "o1");
    await vi.waitFor(() => expect(router.push).toHaveBeenCalledWith("/rounds/r1"));
  });

  it("a refused remove says so and stays", async () => {
    router.push.mockClear();
    ways({ remove: { kind: "company", others: 1 } }, { ok: false, error: "busy" });
    await userEvent.click(screen.getByRole("button", { name: "Remove this gift" }));
    await userEvent.click(await screen.findByRole("button", { name: "Remove it" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("This round is busy right now. Try again in a minute.");
    expect(router.push).not.toHaveBeenCalled();
  });

  it("See their list links to the person's list", () => {
    ways({ remove: { kind: "company", others: 1 }, listHref: "/people/p1/list" });
    expect(screen.getByRole("link", { name: "See Jennifer's list" })).toHaveAttribute("href", "/people/p1/list");
  });

  it("nothing without a way out", () => {
    ways();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("region", { name: "Other choices" })).toBeNull();
  });
});

const NOTICE = "Checking today's price is a live lookup, which costs real money: about 1¢.";

function fix(o: Partial<FixScreenProps> = {}) {
  const failed = idea({ title: "Lotus Biscoff cookie butter", source: "list", listItemId: "li1" });
  const props: FixScreenProps = {
    roundId: "r1",
    personId: "p1",
    personName: "Jennifer",
    shipByDeadline: "2026-12-22",
    order: order({ ideaId: failed.id, listBuy: true }),
    idea: failed,
    nextBest: null,
    budgetCents: 3000,
    overBudgetPct: 10,
    committedCents: 0,
    feeCents: 100,
    priceCheckNotice: NOTICE,
    recipient: { kind: "own", city: "Dayton", state: "OH" },
    buyerAddress: { city: "Columbus", state: "OH" },
    returnPath: "/rounds/r1/fix/o1",
    checkPriceAction: vi.fn(async (): Promise<CheckResult> => ({ ok: true, oldCents: 1240, newCents: 1300 })),
    replaceAction: vi.fn(async (): Promise<FixResult> => ({ ok: true, status: "ordered", reason: null })),
    occasionKind: "birthday",
    canPick: false,
    canSkip: false,
    pickAgainAction: vi.fn(async (): Promise<PickAgainResult> => ({ ok: true, branch: "company" })),
    skipRoundAction: vi.fn(async (): Promise<SkipResult> => ({ ok: true })),
    remove: { kind: "company", others: 1 },
    listHref: "/people/p1/list",
    ...o,
  };
  render(<FixScreen {...props} />);
  return { failed };
}

describe("FixScreen: a failed list gift (AC-22, AC-23)", () => {
  it("out of stock: See Jennifer's list and Remove this gift, no next-best idea and no See all ideas", () => {
    fix();
    expect(screen.getByRole("link", { name: "See Jennifer's list" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove this gift" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Or the next-best idea" })).toBeNull();
    expect(screen.queryByRole("link", { name: "See all ideas" })).toBeNull();
  });

  it("a price rise: Check today's price, then Buy at about the new price, beside Remove", async () => {
    fix({ order: order({ ideaId: "x", listBuy: true, failureType: "price_up" }), idea: idea({ id: "x", source: "list" }) });
    await userEvent.click(screen.getByRole("button", { name: "Check today's price" }));
    expect(await screen.findByRole("button", { name: "Buy at about $13" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove this gift" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See Jennifer's list" })).toBeInTheDocument();
  });

  it("an address failure still offers the address fix for the same gift", () => {
    fix({ order: order({ ideaId: "x", listBuy: true, failureType: "address_rejected" }), idea: idea({ id: "x", source: "list" }) });
    expect(screen.getByRole("heading", { name: "Send it somewhere else" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove this gift" })).toBeInTheDocument();
  });

  it("a gift priced from the list (a store Zinc can only check) gets only Remove and See their list (T81)", () => {
    fix({ order: order({ ideaId: "x", listBuy: true, failureType: "price_up" }), idea: idea({ id: "x", source: "list", livePrice: false }) });
    expect(screen.queryByRole("button", { name: "Check today's price" })).toBeNull();
    expect(screen.queryByText(/We can't check today's price/)).toBeNull();
    expect(screen.queryByText(NOTICE)).toBeNull();
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Remove this gift"]);
    expect(screen.getByRole("link", { name: "See Jennifer's list" })).toBeInTheDocument();
  });

  it("a round-screen pick with another gift in play gets Remove beside its fixes and See all ideas", () => {
    fix({ order: order({ ideaId: "x", failureType: "out_of_stock" }), idea: idea({ id: "x" }), listHref: null });
    expect(screen.getByRole("button", { name: "Remove this gift" })).toBeInTheDocument();
    expect(screen.getByText("Nothing will be bought in its place. Jennifer's other birthday gift isn't affected.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See all ideas" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /list/ })).toBeNull();
  });
});
