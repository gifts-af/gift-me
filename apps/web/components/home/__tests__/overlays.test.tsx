import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// ALL-53: feedback opens over the page.
const submitFeedback = vi.fn();
vi.mock("@/app/feedback/actions", () => ({ submitFeedback: (...a: unknown[]) => submitFeedback(...a) }));

const { FeedbackButton } = await import("@/components/home/feedback-dialog");
const { FeedbackForm } = await import("@/app/feedback/feedback-form");

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("feedback overlay", () => {
  it("opens the sad story box over the page, with no email link", () => {
    render(<FeedbackButton />);
    const open = screen.getByRole("button", { name: "Send feedback" });
    expect(open).not.toHaveAttribute("href");
    fireEvent.click(open);
    const dialog = screen.getByRole("dialog", { name: "Tell us the sad story" });
    expect(within(dialog).getByLabelText("What happened?")).toBeRequired();
    expect(within(dialog).getByLabelText(/Your email/)).not.toBeRequired();
  });

  // Moved down from e2e/home.spec.ts (ALL-118).
  it("closes on Esc and puts focus back on the button", async () => {
    render(<FeedbackButton />);
    const open = screen.getByRole("button", { name: "Send feedback" });
    fireEvent.click(open);
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Tell us the sad story" }), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(open).toHaveFocus();
  });

  it("shows what to fix when the message is empty, and stays open", async () => {
    submitFeedback.mockResolvedValue({ status: "invalid", errors: { message: "Tell us what happened." } });
    render(<FeedbackButton />);
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("Tell us what happened.")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("keeps the text and says so when sending fails", async () => {
    submitFeedback.mockResolvedValue({ status: "error", message: "We couldn't send that just now. Please try again in a minute." });
    render(<FeedbackButton />);
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    fireEvent.change(screen.getByLabelText("What happened?"), { target: { value: "It broke" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Please try again");
    expect(screen.getByLabelText("What happened?")).toHaveValue("It broke");
  });

  it("thanks them, then closes itself", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    submitFeedback.mockResolvedValue({ status: "sent" });
    render(<FeedbackButton />);
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    fireEvent.change(screen.getByLabelText("What happened?"), { target: { value: "It broke" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("Thanks. Got it.")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    // Let the thank-you's effect schedule the close, then jump past it.
    await act(async () => {});
    await act(async () => {
      vi.advanceTimersByTime(5000);
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("doesn't close a box reopened soon after sending", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    submitFeedback.mockResolvedValue({ status: "sent" });
    render(<FeedbackButton />);
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    fireEvent.change(screen.getByLabelText("What happened?"), { target: { value: "It broke" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("Thanks. Got it.")).toBeInTheDocument();
    await act(async () => {});
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    await act(async () => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByRole("dialog", { name: "Tell us the sad story" })).toBeInTheDocument();
  });
});

// On the feedback page of its own, the thank-you offers a way back.
describe("feedback page form", () => {
  it("offers a way back once it's sent", async () => {
    submitFeedback.mockResolvedValue({ status: "sent" });
    render(<FeedbackForm sentNote="Sent." question="What would you like to tell us?" placeholder="" backHref="/" />);
    fireEvent.change(screen.getByLabelText("What would you like to tell us?"), { target: { value: "It broke" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByRole("link", { name: "Back to GiftsAF" })).toHaveAttribute("href", "/");
  });
});
