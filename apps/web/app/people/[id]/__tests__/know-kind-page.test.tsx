import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

// One kind's page of What we know: titled with the kind, back to What we know, its facts, then
// a small add box for that kind. The list and the box have their own tests; here they're stand-ins.

vi.mock("server-only", () => ({}));
const getPerson = vi.hoisted(() => vi.fn());
const getProfile = vi.hoisted(() => vi.fn());
const readAccess = vi.hoisted(() => vi.fn(async () => ({ access: true }) as { access: boolean } | null));
vi.mock("@/modules/concierge", () => ({ getPerson, getProfile }));
vi.mock("@/components/concierge-gate", () => ({ readAccess }));
vi.mock("@/lib/today", () => ({ todayForRequest: async () => "2026-11-01" }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth: { getClaims: async () => ({ data: { claims: { sub: "u1" } } }) } }),
}));
vi.mock("../../actions", () => {
  const action = async () => ({ ok: true });
  return { addFactAction: action, deleteFactAction: action, editFactAction: action, setFactActiveAction: action };
});
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: vi.fn(),
  usePathname: () => "/people/p1/know/interest",
  useRouter: () => ({ push: vi.fn(), back: vi.fn() }),
}));
vi.mock("@/components/app-shell/back-history", () => ({
  BackLink: ({ href, label }: { href: string; label: string }) => <a href={href}>‹ {label}</a>,
}));
vi.mock("../know/add-fact", () => ({
  AddFact: ({ kind, hasAccess }: { kind?: string; hasAccess: boolean }) => (
    <p>
      Add box for {kind}, access {String(hasAccess)}
    </p>
  ),
}));
vi.mock("../what-we-know", () => ({
  KindFacts: ({ kind, knowledge }: { kind: string; knowledge: { groups: unknown[] } }) => (
    <p>
      {kind} facts from {knowledge.groups.length} groups
    </p>
  ),
}));

const kindPage = await import("../know/[kind]/page");

function loaded(node: ReactNode): ReactElement<Record<string, unknown>> {
  const stack: ReactNode[] = [node];
  while (stack.length > 0) {
    const n = stack.pop();
    if (Array.isArray(n)) stack.push(...n);
    else if (isValidElement<{ children?: ReactNode }>(n)) {
      if (typeof n.type === "function" && n.type.name === "Loaded") return n as ReactElement<Record<string, unknown>>;
      stack.push(n.props.children);
    }
  }
  throw new Error("No Loaded component in the page");
}

async function show(kind: string) {
  const el = loaded(kindPage.default({ params: Promise.resolve({ id: "p1", kind }) }));
  render((await (el.type as (props: unknown) => Promise<ReactElement>)(el.props)) as ReactElement);
}

const dad = { id: "p1", name: "Dad", keepsList: true };
const profile = { groups: [{ category: "interest", label: "Interests", facts: [{ id: "f1" }] }], off: [], unread: 0, captureRead: null, openCount: 0 };

describe("A kind's page of What we know", () => {
  beforeEach(() => {
    getPerson.mockResolvedValue(dad);
    getProfile.mockResolvedValue(profile);
  });

  it("is titled with the kind, goes back to What we know, and lists its facts above an add box (AC-3, AC-4)", async () => {
    await show("interest");
    expect(screen.getByRole("heading", { level: 1, name: "Interests" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "‹ What we know" })).toHaveAttribute("href", "/people/p1/know");
    const list = screen.getByText("interest facts from 1 groups");
    const box = screen.getByText("Add box for interest, access true");
    expect(list.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(getProfile.mock.calls[0].slice(1)).toEqual(["p1", true]);
  });

  it("titles Life from the kinds' labels", async () => {
    await show("life");
    expect(screen.getByRole("heading", { level: 1, name: "Life" })).toBeInTheDocument();
  });

  it("offers an add box on Loved too, which Add something offers", async () => {
    await show("loved");
    expect(screen.getByText("Add box for loved, access true")).toBeInTheDocument();
  });

  it("has Turned off with no add box (AC-2, AC-4)", async () => {
    await show("off");
    expect(screen.getByRole("heading", { level: 1, name: "Turned off" })).toBeInTheDocument();
    expect(screen.getByText("off facts from 1 groups")).toBeInTheDocument();
    expect(screen.queryByText(/Add box/)).toBeNull();
  });

  it("hides the saved-for-later line only when access is known", async () => {
    readAccess.mockResolvedValueOnce(null);
    await show("interest");
    expect(screen.getByText("Add box for interest, access true")).toBeInTheDocument();
  });

  it.each(["hobbies", "groups", "Interest"])("is a 404 for an unknown kind %s (AC-6)", async (kind) => {
    await expect(show(kind)).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("is a 404 for a person who isn't found", async () => {
    getPerson.mockResolvedValue(null);
    await expect(show("interest")).rejects.toThrow("NEXT_NOT_FOUND");
  });
});
