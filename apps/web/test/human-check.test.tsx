import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { turnstileMock } from "./turnstile-mock";
const SUPPORT = "support@giftsaf.com";

// ALL-68: Cloudflare's widget (stood in for by test/turnstile-mock.tsx) must
// hand over a token before a public form can be sent.
const auth = { signInWithPassword: vi.fn(), signUp: vi.fn(), resetPasswordForEmail: vi.fn(), signInWithOAuth: vi.fn() };
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/app/feedback/actions", () => ({ submitFeedback: vi.fn() }));
const { LoginForm } = await import("@/components/login-form");
const { SignUpForm } = await import("@/components/sign-up-form");
const { ForgotPasswordForm } = await import("@/components/forgot-password-form");
const { FeedbackButton } = await import("@/components/home/feedback-dialog");
const { HumanCheck } = await import("@/components/human-check");

afterEach(() => {
  vi.useRealTimers();
  turnstileMock.autoToken = true;
  turnstileMock.fails = false;
  vi.unstubAllEnvs();
  vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "test-site-key");
});

describe("the bot check on public forms", () => {
  it.each([
    ["sign in", () => <LoginForm />, "Sign in"],
    ["sign up", () => <SignUpForm />, "Create account"],
    ["forgot password", () => <ForgotPasswordForm />, "Send reset link"],
  ])("%s can't be sent until the check hands over a token", async (_name, form, button) => {
    turnstileMock.autoToken = false;
    render(form());
    await waitFor(() => expect(screen.getByRole("button", { name: button })).toBeDisabled());
  });

  it("feedback can't be sent until the check hands over a token", async () => {
    turnstileMock.autoToken = false;
    render(<FeedbackButton />);
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    await waitFor(() => expect(screen.getByRole("button", { name: /send/i, hidden: false })).toBeInTheDocument());
    const submit = screen.getAllByRole("button").find((b) => b.getAttribute("type") === "submit")!;
    expect(submit).toBeDisabled();
  });

  it("gets a fresh token after a failed sign in, since each one works once", async () => {
    auth.signInWithPassword.mockResolvedValue({ error: { code: "invalid_credentials", message: "Invalid login credentials" } });
    render(<LoginForm />);
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "sam@example.com" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "pw-123456" } });
    const before = turnstileMock.renders;
    await waitFor(() => expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled());
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Sign in" })));
    await screen.findByText(/That email and password don't match/);
    expect(turnstileMock.renders).toBeGreaterThan(before);
  });

  it("says plainly when the site key isn't set, instead of failing quietly", () => {
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "");
    render(<HumanCheck onToken={() => {}} />);
    expect(screen.getByRole("alert")).toHaveTextContent(/bot check isn't set up/i);
  });

  // ALL-69: a person Cloudflare wrongly takes for a bot must be told why the
  // button is grey, and given a way out.
  it("tells someone blocked on sign in to refresh, or use Google instead", async () => {
    turnstileMock.fails = true;
    render(<LoginForm />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/couldn't confirm you're a person/i);
    expect(alert).toHaveTextContent(/refresh/i);
    expect(alert).toHaveTextContent(/Continue with Google/);
    expect(screen.getByRole("button", { name: "Sign in" })).toBeDisabled();
  });

  it("offers sign-up the same way out", async () => {
    turnstileMock.fails = true;
    render(<SignUpForm />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/Continue with Google/);
  });

  it("offers our email on the feedback form, which has no Google", async () => {
    turnstileMock.fails = true;
    render(<FeedbackButton />);
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/couldn't confirm you're a person/i);
    expect(within(alert).getByRole("link", { name: SUPPORT })).toHaveAttribute("href", `mailto:${SUPPORT}`);
    expect(alert).not.toHaveTextContent(/gmail\.com/i);
  });

  it("doesn't show our email until the check has failed", async () => {
    render(<FeedbackButton />);
    fireEvent.click(screen.getByRole("button", { name: "Send feedback" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeEnabled());
    expect(screen.queryByText(SUPPORT)).not.toBeInTheDocument();
  });

  it("explains the grey button if the check takes more than a moment, but not straight away", () => {
    vi.useFakeTimers();
    turnstileMock.autoToken = false;
    render(<LoginForm />);
    expect(screen.queryByText(/Checking you're not a bot/)).not.toBeInTheDocument();
    act(() => vi.advanceTimersByTime(3000));
    expect(screen.getByText(/Checking you're not a bot/)).toBeInTheDocument();
  });
});
