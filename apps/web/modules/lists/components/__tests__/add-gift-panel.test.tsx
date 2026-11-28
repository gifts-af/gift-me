import { renderToString } from "react-dom/server";
import { afterEach, describe, it, expect, onTestFinished, vi } from "vitest";
import { act, render, screen, fireEvent } from "@testing-library/react";
import AddGiftPanel from "../add-gift-panel";

// The details, image URL included, sit behind "Add by hand" (mock-up "list").
function openDetails() {
  render(<AddGiftPanel onAdd={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: "Add by hand" }));
}

function fireLoad(img: HTMLElement, naturalWidth: number) {
  Object.defineProperty(img, "naturalWidth", { configurable: true, value: naturalWidth });
  fireEvent.load(img);
}

it("takes no link until the page can keep it (ALL-161)", async () => {
  const ui = <AddGiftPanel onAdd={() => {}} />;
  const container = document.body.appendChild(document.createElement("div"));
  onTestFinished(() => container.remove());
  container.innerHTML = renderToString(ui);
  const link = () => container.querySelector("#product-url");
  expect(link()).toBeDisabled();
  await act(async () => void render(ui, { container, hydrate: true }));
  expect(link()).toBeEnabled();
});

describe("AddGiftPanel image preview", () => {
  it("renders the preview when a real image loads", () => {
    openDetails();
    fireEvent.change(screen.getByLabelText(/Image URL/), {
      target: { value: "https://example.com/photo.jpg" },
    });
    const img = screen.getByAltText("Preview of the gift image");
    fireLoad(img, 500);
    expect(screen.getByAltText("Preview of the gift image")).toBeInTheDocument();
    expect(screen.queryByTestId("gift-photo-placeholder")).not.toBeInTheDocument();
  });

  it('falls back to the GiftsAF tag when the preview image is a 1x1 placeholder', () => {
    openDetails();
    fireEvent.change(screen.getByLabelText(/Image URL/), {
      target: { value: "https://images-na.ssl-images-amazon.com/images/P/B0DQLXWNTT.01._SCLZZZZZZZ_.jpg" },
    });
    const img = screen.getByAltText("Preview of the gift image");
    fireLoad(img, 1);
    expect(screen.getByTestId("gift-photo-placeholder")).toBeInTheDocument();
    expect(screen.queryByAltText("Preview of the gift image")).not.toBeInTheDocument();
  });

  it('falls back to the GiftsAF tag when the preview image errors', () => {
    openDetails();
    fireEvent.change(screen.getByLabelText(/Image URL/), {
      target: { value: "https://example.com/broken.jpg" },
    });
    fireEvent.error(screen.getByAltText("Preview of the gift image"));
    expect(screen.getByTestId("gift-photo-placeholder")).toBeInTheDocument();
  });

  it("renders nothing when the image URL is empty", () => {
    openDetails();
    expect(screen.queryByAltText("Preview of the gift image")).not.toBeInTheDocument();
    expect(screen.queryByTestId("gift-photo-placeholder")).not.toBeInTheDocument();
  });
});

const STORE = "https://chromewebstore.google.com/detail/giftsaf/abc";
const DESKTOP_CHROME =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";
const ANDROID_CHROME =
  "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36";

describe("AddGiftPanel extension hint", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("points desktop Chrome to the extension", async () => {
    vi.stubEnv("NEXT_PUBLIC_EXTENSION_STORE_URL", STORE);
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(DESKTOP_CHROME);
    render(<AddGiftPanel onAdd={() => {}} />);
    expect(await screen.findByText(/Shopping elsewhere\?/)).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /save from any shop with the extension/i });
    expect(link).toHaveAttribute("href", STORE);
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("says nothing where the extension can't be installed", () => {
    vi.stubEnv("NEXT_PUBLIC_EXTENSION_STORE_URL", STORE);
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(ANDROID_CHROME);
    render(<AddGiftPanel onAdd={() => {}} />);
    expect(screen.queryByText(/Shopping elsewhere\?/)).not.toBeInTheDocument();
  });

  it("steps aside while a gift is being added", async () => {
    vi.stubEnv("NEXT_PUBLIC_EXTENSION_STORE_URL", STORE);
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(DESKTOP_CHROME);
    render(<AddGiftPanel onAdd={() => {}} />);
    await screen.findByText(/Shopping elsewhere\?/);
    fireEvent.click(screen.getByRole("button", { name: "Add by hand" }));
    expect(screen.queryByText(/Shopping elsewhere\?/)).not.toBeInTheDocument();
  });
});
