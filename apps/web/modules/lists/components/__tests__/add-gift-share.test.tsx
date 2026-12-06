import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { PageProduct } from "@gifts-af/core/store-page";
import type { ReadPage } from "@/modules/lists/lib/gift-link";
import AddGiftPanel, { type AddGiftPanelProps } from "../add-gift-panel";

// Getting a product in from a phone's other apps: a link shared to
// /lists?add=… and a copied link.

const WALMART = "https://www.walmart.com/ip/Ninja-Air-Fryer/123456789";
const ETSY = "https://www.etsy.com/listing/1234567890/personalized-leather-wallet";
function pageRead(product: Pick<PageProduct, "name" | "priceCents" | "imageUrl">): Awaited<ReturnType<ReadPage>> {
  return { ok: true, product: { isProduct: true, productId: null, canonicalUrl: null, ...product } };
}

const ninja = () =>
  vi.fn<ReadPage>(async () => pageRead({ name: "Ninja Air Fryer", priceCents: 8999, imageUrl: null }));

function at(address: string) {
  window.history.replaceState(null, "", address);
}

// The browser's clipboard: readText, and the clipboard-read permission's state
// ("granted" on Android Chrome after Allow; Safari doesn't know it).
function clipboard({ text = "", state = "prompt" as PermissionState | "unknown", fails = false } = {}) {
  const readText = vi.fn(async () => {
    if (fails) throw new DOMException("Not allowed", "NotAllowedError");
    return text;
  });
  vi.stubGlobal("navigator", {
    ...window.navigator,
    userAgent: window.navigator.userAgent,
    clipboard: { readText },
    permissions: {
      query: vi.fn(async () => {
        if (state === "unknown") throw new TypeError("clipboard-read is not a valid permission name");
        return { state };
      }),
    },
  });
  return readText;
}

function panel(props: Partial<AddGiftPanelProps> = {}) {
  const onAdd = vi.fn();
  render(<AddGiftPanel onAdd={onAdd} {...props} />);
  return onAdd;
}

beforeEach(() => {
  at("/lists");
  window.localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a link shared to /lists", () => {
  it("looks up the link in the Amazon app's share text and adds it", async () => {
    at(`/lists?add=${encodeURIComponent(`Check out this deal on Amazon 🔥 Ninja Air Fryer 🍟 ${WALMART}`)}`);
    const readStorePage = ninja();
    const onAdd = panel({ readStorePage });
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    expect(readStorePage).toHaveBeenCalledWith(WALMART);
    expect(onAdd.mock.calls[0][0]).toMatchObject({ name: "Ninja Air Fryer", priceCents: 8999, productUrl: WALMART });
    expect(screen.getByRole("status")).toHaveTextContent("Added Ninja Air Fryer to your list.");
  });

  it("puts the link in the box and opens the details when the lookup is partial (a guest)", async () => {
    at(`/lists?text=${encodeURIComponent(`Look what I found on Etsy: “Leather Wallet” ${ETSY}?utm_source=Copy`)}`);
    panel();
    expect(await screen.findByLabelText("Gift name")).toHaveValue("Personalized Leather Wallet");
    expect(screen.getByLabelText("Paste a link")).toHaveValue(`${ETSY}?utm_source=Copy`);
    expect(screen.getByLabelText("Price")).toHaveFocus();
  });

  it("reads Android's url, then text, then title", async () => {
    at(`/lists?title=Wallet&text=${encodeURIComponent("Ninja https://www.target.com/p/x/-/A-1")}&url=${encodeURIComponent(WALMART)}`);
    const readStorePage = ninja();
    panel({ readStorePage });
    await waitFor(() => expect(readStorePage).toHaveBeenCalledWith(WALMART));
  });

  it("keeps text with no link in the box and asks for the link", async () => {
    at(`/lists?add=${encodeURIComponent("Stanley tumbler in pink")}`);
    const onAdd = panel();
    await waitFor(() => expect(screen.getByLabelText("Paste a link")).toHaveValue("Stanley tumbler in pink"));
    expect(screen.getByRole("status")).toHaveTextContent("We couldn't find a link in that. Paste the product link.");
    expect(screen.getByLabelText("Paste a link")).toHaveFocus();
    expect(onAdd).not.toHaveBeenCalled();
  });

  it("takes the share out of the address, so a refresh doesn't add it again", async () => {
    at(`/lists?add=${encodeURIComponent(WALMART)}&keep=1#top`);
    const readStorePage = ninja();
    panel({ readStorePage });
    await waitFor(() => expect(readStorePage).toHaveBeenCalledTimes(1));
    expect(`${window.location.pathname}${window.location.search}${window.location.hash}`).toBe("/lists?keep=1#top");
  });

  it("does nothing on a plain visit", async () => {
    const readStorePage = ninja();
    panel({ readStorePage });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(readStorePage).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Paste a link")).toHaveValue("");
  });
});

describe("a copied link", () => {
  it("is offered on load when the browser already allows reading it, and Add adds it", async () => {
    const readText = clipboard({ text: `Ninja Air Fryer ${WALMART}`, state: "granted" });
    const readStorePage = ninja();
    const onAdd = panel({ readStorePage });
    const offer = await screen.findByRole("group", { name: "Copied link" });
    expect(offer).toHaveTextContent("Add Ninja Air Fryer?");
    expect(readText).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Paste link" })).not.toBeInTheDocument();
    await userEvent.click(within(offer).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    expect(onAdd.mock.calls[0][0]).toMatchObject({ productUrl: WALMART });
    expect(screen.queryByRole("group", { name: "Copied link" })).not.toBeInTheDocument();
  });

  it("names an Amazon short link by its store", async () => {
    clipboard({ text: "https://a.co/d/0bBjp1Q", state: "granted" });
    panel();
    expect(await screen.findByRole("group", { name: "Copied link" })).toHaveTextContent("Add Amazon link?");
  });

  it("isn't offered when it's already on the list, or isn't a link", async () => {
    clipboard({ text: `${WALMART}?utm_source=share`, state: "granted" });
    panel({ onList: [WALMART, null] });
    clipboard({ text: "just some words", state: "granted" });
    panel();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(screen.queryByRole("button", { name: "Not now" })).not.toBeInTheDocument();
  });

  it("isn't offered again after Not now", async () => {
    clipboard({ text: WALMART, state: "granted" });
    const { unmount } = render(<AddGiftPanel onAdd={vi.fn()} />);
    await userEvent.click(await screen.findByRole("button", { name: "Not now" }));
    expect(screen.queryByRole("button", { name: "Not now" })).not.toBeInTheDocument();
    unmount();
    panel();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(screen.queryByRole("button", { name: "Not now" })).not.toBeInTheDocument();
  });

  it("is never read on load without permission: a Paste link button reads it on a tap", async () => {
    const readText = clipboard({ text: `Ninja ${WALMART}`, state: "prompt" });
    const readStorePage = ninja();
    const onAdd = panel({ readStorePage });
    const paste = await screen.findByRole("button", { name: "Paste link" });
    expect(readText).not.toHaveBeenCalled();
    await userEvent.click(paste);
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    expect(readStorePage).toHaveBeenCalledWith(WALMART);
  });

  it("shows Paste link where the permission is unknown (iPhone Safari)", async () => {
    clipboard({ state: "unknown" });
    panel();
    expect(await screen.findByRole("button", { name: "Paste link" })).toBeInTheDocument();
  });

  it("says what went wrong when the paste finds no link, nothing, or is refused", async () => {
    clipboard({ text: "pink tumbler", state: "denied" });
    panel();
    await userEvent.click(await screen.findByRole("button", { name: "Paste link" }));
    expect(screen.getByLabelText("Paste a link")).toHaveValue("pink tumbler");
    expect(screen.getByRole("status")).toHaveTextContent("We couldn't find a link in that.");

    clipboard({ text: "  ", state: "denied" });
    await userEvent.click(screen.getByRole("button", { name: "Paste link" }));
    expect(screen.getByRole("status")).toHaveTextContent("Nothing is copied yet. Copy a product link first.");

    clipboard({ state: "denied", fails: true });
    await userEvent.click(screen.getByRole("button", { name: "Paste link" }));
    expect(screen.getByRole("status")).toHaveTextContent("Couldn't read what you copied. Paste it into the box instead.");
  });

  it("has no Paste link button where the browser can't read the clipboard", async () => {
    vi.stubGlobal("navigator", { ...window.navigator, userAgent: window.navigator.userAgent, clipboard: undefined });
    panel();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(screen.queryByRole("button", { name: "Paste link" })).not.toBeInTheDocument();
  });
});
