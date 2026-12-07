import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CardPayment, FeeSheet } from "@/modules/concierge";
import { PaymentsList } from "../payments-list";
import { ReceiptView } from "../receipt-view";

// Settings > Paying for gifts > Payments and a receipt. The rows' words are payment-line.test.ts;
// the read is card-payments-history-db.test.ts, and the page e2e/payment-history.spec.ts.

describe("PaymentsList", () => {
  it("one row per order, each a link to its receipt", () => {
    render(
      <PaymentsList
        rows={[
          { id: "o2", date: "Dec 3", title: "Cake tester", personName: "Jenn", amount: "$13.33", status: "Charged · Ordered", charged: true },
          { id: "o1", date: "Dec 1", title: "Cake tester", personName: "Jenn", amount: "$0", status: "Not charged · Store couldn't buy", charged: false },
        ]}
      />,
    );
    const links = screen.getAllByRole("link");
    expect(links.map((l) => l.getAttribute("href"))).toEqual(["/settings/paying/o2", "/settings/paying/o1"]);
    expect(links[0]).toHaveTextContent("Dec 3Cake tester → JennCharged · Ordered$13.33");
    expect(links[1]).toHaveTextContent("Not charged · Store couldn't buy$0");
  });

  it("says so when there are none, or when they couldn't be read", () => {
    const { rerender } = render(<PaymentsList rows={[]} />);
    expect(screen.getByText("No payments yet. Gifts you buy with your card show here.")).toBeInTheDocument();
    rerender(<PaymentsList rows={null} />);
    expect(screen.getByRole("status")).toHaveTextContent("We couldn't load your payments.");
  });
});

const PAID: CardPayment = {
  id: "o1",
  roundId: "r1",
  title: "Cake tester",
  personName: "Jenn",
  status: "delivered",
  failureType: null,
  failureCode: null,
  createdAt: "2026-12-03T15:00:00Z",
  placedAt: "2026-12-03T15:01:00Z",
  deliveredAt: null,
  subtotalCents: 1000,
  shippingCents: 0,
  taxCents: 60,
  goodsCents: 1060,
  chargedCents: 1333,
  maxChargeCents: 1500,
  refundCents: null,
  fees: { marginCents: 50, zincFeeCents: 100, cardFeeBps: 290, cardFeeFixedCents: 30 },
  feeParts: { aiCents: 30, runningCents: 20 },
};
const FEE: FeeSheet = { label: "GiftsAF fee", pricingNote: "At cost, shared by everyone", zincFeeCents: 100, aiCents: 30, runningCents: 20, cardFeeBps: 290, cardFeeFixedCents: 30 };

describe("ReceiptView", () => {
  it("shows price, shipping, tax, the fee with its breakdown, the total charged and the gift's link", async () => {
    render(<ReceiptView payment={PAID} date="Dec 3" fee={FEE} />);
    expect(screen.getByText("For Jenn · Dec 3")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Charged · Delivered");
    const cost = screen.getByRole("list", { name: "What it cost" });
    expect(cost).toHaveTextContent("Price$10.00Shipping$0.00Tax$0.60GiftsAF feei$2.73Total charged$13.33");
    expect(screen.getByRole("link", { name: "See the gift" })).toHaveAttribute("href", "/rounds/r1");
    await userEvent.click(within(cost).getByRole("button", { name: "What's in the GiftsAF fee" }));
    expect(within(screen.getByRole("dialog")).getByText("Ordering")).toBeInTheDocument();
  });

  it("the breakdown shows the AI and hosting parts the order was charged, after the settings change", async () => {
    // Charged at 65 + 35 cents; the settings are 25 + 20 today.
    const charged = { ...PAID, chargedCents: 1393, fees: { ...PAID.fees!, marginCents: 100 }, feeParts: { aiCents: 65, runningCents: 35 } };
    render(<ReceiptView payment={charged} date="Dec 3" fee={{ ...FEE, aiCents: 25, runningCents: 20 }} />);
    await userEvent.click(screen.getByRole("button", { name: "What's in the GiftsAF fee" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("$0.65");
    expect(dialog).toHaveTextContent("$0.35");
    expect(dialog).not.toHaveTextContent("$0.80");
  });

  it("an order whose parts aren't known shows the fee as one line, with no made-up split", () => {
    render(<ReceiptView payment={{ ...PAID, feeParts: null }} date="Dec 3" fee={FEE} />);
    expect(screen.getByRole("list", { name: "What it cost" })).toHaveTextContent("GiftsAF fee$2.73");
    expect(screen.queryByRole("button", { name: "What's in the GiftsAF fee" })).toBeNull();
  });

  it("a failed order charged nothing", () => {
    render(<ReceiptView payment={{ ...PAID, status: "failed", failureType: "out_of_stock", chargedCents: null, goodsCents: null, subtotalCents: null }} date="Dec 1" fee={FEE} />);
    expect(screen.getByRole("status")).toHaveTextContent("Not charged · No longer available");
    expect(screen.getByRole("list", { name: "What it cost" })).toHaveTextContent("Total charged$0Nothing was charged to your card.");
    expect(screen.queryByRole("button", { name: /What's in/ })).toBeNull();
  });

  it("a store cancel shows the whole charge refunded to the card, not Zinc's wallet figure", () => {
    render(<ReceiptView payment={{ ...PAID, status: "failed", failureType: "store_cancelled", refundCents: 1060 }} date="Dec 1" fee={FEE} />);
    expect(screen.getByRole("list", { name: "What it cost" })).toHaveTextContent("Total charged$13.33Refunded to your card−$13.33");
  });

  it("placed before the exact charge is known: charged up to the most it could be", () => {
    render(<ReceiptView payment={{ ...PAID, status: "placed", chargedCents: null }} date="Dec 1" fee={FEE} />);
    expect(screen.getByRole("status")).toHaveTextContent("Charged · Ordered");
    expect(screen.getByRole("list", { name: "What it cost" })).toHaveTextContent("Total chargedup to $15The store hasn't confirmed the exact amount yet.");
  });

  it("while it's being ordered, the hold", () => {
    render(<ReceiptView payment={{ ...PAID, status: "placing", chargedCents: null }} date="Dec 1" fee={FEE} />);
    expect(screen.getByRole("list", { name: "What it cost" })).toHaveTextContent("Held on your cardup to $15");
  });
});
