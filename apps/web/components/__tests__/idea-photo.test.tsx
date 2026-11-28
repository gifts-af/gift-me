import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { IdeaPhoto } from "../idea-photo";

// Owner, 2026-11-28: nobody should ever see a missing image; the GiftsAF tag stands in.
describe("IdeaPhoto", () => {
  it("shows the photo when there is one", () => {
    render(<IdeaPhoto url="https://m.media-amazon.com/x.jpg" title="Mug" />);
    expect(screen.getByRole("img", { name: "Mug" }).tagName).toBe("IMG");
    expect(screen.queryByTestId("gift-photo-placeholder")).toBeNull();
  });

  it("shows the GiftsAF tag when there's no photo", () => {
    render(<IdeaPhoto url={null} title="Mug" />);
    expect(screen.getByRole("img", { name: "Mug" })).toContainElement(screen.getByTestId("gift-photo-placeholder"));
  });

  it("swaps a photo that fails to load for the GiftsAF tag", () => {
    render(<IdeaPhoto url="https://m.media-amazon.com/x.jpg" title="Mug" />);
    fireEvent.error(screen.getByRole("img", { name: "Mug" }));
    expect(screen.getByTestId("gift-photo-placeholder")).toBeInTheDocument();
  });
});
