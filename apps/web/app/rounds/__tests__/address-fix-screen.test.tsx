import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AddressFixScreen, type FixAddressResult } from "../[id]/address/address-fix-screen";

const refresh = vi.fn();
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push }) }));

const REJECTED = {
  recipient_first_name: "Alex",
  recipient_last_name: "Morgan",
  address_line1: "88 Pine Avenue",
  address_line2: "Apt 3B",
  city: "Denver",
  state: "CO",
  zip: "80230",
  country: "US",
  phone: null,
};

function shown(o: { shipTo?: "buyer" | "other"; settingsSame?: boolean; byCard?: boolean; result?: FixAddressResult } = {}) {
  const fixAction = vi.fn(async () => o.result ?? ({ ok: true, status: "placing" } as FixAddressResult));
  render(
    <AddressFixScreen
      roundId="r1"
      titles="Ceramic pour-over coffee set"
      shipTo={o.shipTo ?? "buyer"}
      rejected={REJECTED}
      capCents={4340}
      byCard={o.byCard ?? false}
      settingsSame={o.settingsSame ?? false}
      fixAction={fixAction}
    />,
  );
  return fixAction;
}

describe("fixing an address the store rejected", () => {
  it("AC-1: starts from the rejected address, names the gift, the cap and that nothing was charged", () => {
    shown();
    expect(screen.getByText(/couldn't ship/)).toHaveTextContent("The store couldn't ship Ceramic pour-over coffee set to this address.");
    expect(screen.getByLabelText("Street address")).toHaveValue("88 Pine Avenue");
    expect(screen.getByLabelText("Apt, suite (optional)")).toHaveValue("Apt 3B");
    expect(screen.getByLabelText("ZIP code")).toHaveValue("80230");
    expect(screen.getByText(/Ships to/).closest("p")).toHaveTextContent("Ships to You");
    expect(screen.getByText(/Still never more than/)).toHaveTextContent("Still never more than $43.40. You haven't been charged.");
    expect(screen.queryByRole("link", { name: "Update it in Settings" })).toBeNull();
  });

  it("another address never shows the person's name as where it ships, and a card cap says so", () => {
    shown({ shipTo: "other", byCard: true });
    expect(screen.getByText(/Ships to/).closest("p")).toHaveTextContent("Ships to Another address");
    expect(screen.getByText(/Still never more than/)).toHaveTextContent("$43.40 on your card");
  });

  it("never offers a bare Cancel that reads as cancelling the gift; going back opens the gift", async () => {
    shown();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Back to the gift" }));
    expect(push).toHaveBeenCalledWith("/rounds/r1");
  });

  it("AC-4: points at Settings when it holds the rejected address, and changes nothing there", () => {
    shown({ settingsSame: true });
    expect(screen.getByRole("link", { name: "Update it in Settings" })).toHaveAttribute("href", "/settings/address");
  });

  it("AC-3: sends the corrected address and refreshes the page", async () => {
    const fix = shown();
    const zip = screen.getByLabelText("ZIP code");
    await userEvent.clear(zip);
    await userEvent.type(zip, "80203");
    await userEvent.click(screen.getByRole("button", { name: "Order with this address" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    const form = (fix.mock.calls[0] as unknown as [FormData])[0];
    expect(form.get("zip")).toBe("80203");
    expect(form.get("line1")).toBe("88 Pine Avenue");
  });

  it("AC-5: the same address is refused and what was typed stays", async () => {
    shown({ result: { ok: false, error: "same_address" } });
    await userEvent.click(screen.getByRole("button", { name: "Order with this address" }));
    expect(await screen.findByText(/That's the address the store couldn't use/)).toBeInTheDocument();
    expect(screen.getByLabelText("Street address")).toHaveValue("88 Pine Avenue");
  });

  it("AC-7: rejected again says so", async () => {
    shown({ result: { ok: true, status: "held", rejectedAgain: true } });
    await userEvent.click(screen.getByRole("button", { name: "Order with this address" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The store couldn't ship to this address either.");
  });

  it("held for any other reason never claims the store rejected it", async () => {
    shown({ result: { ok: true, status: "held" } });
    await userEvent.click(screen.getByRole("button", { name: "Order with this address" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("We couldn't order it just now. Nothing was charged.");
    expect(alert).not.toHaveTextContent(/either/);
  });
});
