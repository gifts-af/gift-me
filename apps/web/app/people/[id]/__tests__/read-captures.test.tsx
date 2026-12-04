import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

// The unread-captures line on What we know's summary (AC-5), with Read it now.

import { ReadCaptures } from "../know/read-captures";

type Result = { ok: true } | { ok: false; error: string };

function setup(unread: number, captureRead: { estimateCents: number } | null = { estimateCents: 2 }) {
  const action = vi.fn(async (...a: [unknown, FormData]) => (void a, { ok: true } as Result));
  const view = render(<ReadCaptures personId="p1" unread={unread} captureRead={captureRead} action={action} />);
  return { action, view };
}

describe("ReadCaptures", () => {
  it("offers to read unread captures", async () => {
    const user = userEvent.setup();
    const { action } = setup(2);
    expect(screen.getByText("2 captures haven't been read.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Read them now" }));
    await waitFor(() => expect(action).toHaveBeenCalledOnce());
    expect(action.mock.calls[0][1].get("personId")).toBe("p1");
  });

  it("shows a failed read's message", async () => {
    const user = userEvent.setup();
    const { action } = setup(1);
    action.mockResolvedValueOnce({ ok: false, error: "That didn't go through." });
    await user.click(screen.getByRole("button", { name: "Read it now" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That didn't go through.");
  });

  it("with paid features, shows the money notice next to Read it now (ALL-94)", () => {
    setup(1);
    expect(screen.getByRole("button", { name: "Read it now" })).toBeInTheDocument();
    expect(screen.getByRole("note")).toHaveTextContent("We read each capture with AI, which costs real money: about 2¢ each.");
  });

  it("without paid features, doesn't offer reading and says why (ALL-94)", () => {
    setup(1, null);
    expect(screen.getByText("1 capture hasn't been read.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Read it now" })).not.toBeInTheDocument();
    expect(screen.getByText("Reading pages with AI costs money, so it's only on for test accounts for now.")).toBeInTheDocument();
  });

  it("shows nothing, and nothing about money, when nothing is waiting to be read (ALL-94)", () => {
    const { view } = setup(0);
    expect(view.container).toBeEmptyDOMElement();
  });
});
