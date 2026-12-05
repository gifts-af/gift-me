import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// open-signup.spec.ts runs this against the real database.
const m = vi.hoisted(() => ({ readAccess: vi.fn(), settings: vi.fn(), paid: vi.fn(), buyer: vi.fn(), allowed: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/components/concierge-gate", () => ({ readAccess: m.readAccess, AccessCheckFailed: () => <p>Refresh to try again.</p> }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getClaims: async () => ({ data: { claims: { sub: "u1" } }, error: null }) } }),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/modules/concierge", () => ({ getConciergeSettings: m.settings, hasPaidFeatures: m.paid, cardBuyer: m.buyer, cardVisitAllowed: m.allowed }));

import { ConciergeGroups } from "../concierge-groups";

beforeEach(() => {
  vi.clearAllMocks();
  m.settings.mockResolvedValue({ overBudgetPct: 20 });
  m.paid.mockResolvedValue(true);
  m.allowed.mockResolvedValue(true);
  m.buyer.mockRejectedValue(new Error("can't read the account"));
  vi.spyOn(console, "log").mockImplementation(() => {});
});

const headings = () => screen.queryAllByRole("heading").map((h) => h.textContent);

describe("the concierge's groups on Settings (AC-7)", () => {
  it("show with access, even when the payment summary can't load", async () => {
    m.readAccess.mockResolvedValue({ access: true });
    render(await ConciergeGroups());
    expect(headings()).toEqual(["Reminders", "Gift ideas", "Paying for gifts"]);
    expect(screen.getByText("20%")).toBeInTheDocument();
  });

  it.each([
    ["without access", { access: false }, null],
    ["when the check fails, with a retry line", null, "Refresh to try again."],
  ])("don't show, or load anything, %s", async (_, state, text) => {
    m.readAccess.mockResolvedValue(state);
    render(await ConciergeGroups());
    expect(headings()).toEqual([]);
    if (text) expect(screen.getByText(text)).toBeInTheDocument();
    for (const load of [m.settings, m.buyer, m.allowed]) expect(load).not.toHaveBeenCalled();
  });
});

describe("the Paying for gifts row", () => {
  beforeEach(() => m.readAccess.mockResolvedValue({ access: true }));

  it("reads Couldn't load when the account can't be read", async () => {
    render(await ConciergeGroups());
    expect(screen.getByRole("link", { name: /^Card/ })).toHaveTextContent("Couldn't load");
  });

  it.each([
    [{ on: true, hasCard: true }, "Saved"],
    [{ on: true, hasCard: false }, "No card · Add a card"],
    [{ on: false, hasCard: true }, "Paused"],
  ])("the row is about the card (%o: %s), never Zinc", async (state, text) => {
    m.buyer.mockResolvedValue(state);
    render(await ConciergeGroups());
    expect(screen.getByRole("link", { name: /^Card/ })).toHaveTextContent(text);
    expect(screen.queryByText("Zinc")).toBeNull();
  });
});
