import { beforeAll, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ClaimedSection from "../claimed-section";
import RevealDialog from "../reveal-dialog";
import { groupsFromMyArchive, groupsFromShared, unseenReveal } from "../../lib/reveal-view";

beforeAll(() => {
  // jsdom has <dialog> but not its modal methods.
  HTMLDialogElement.prototype.showModal ??= function () {
    this.open = true;
  };
});

const gifts = [
  { id: "g1", name: "Wool scarf", priceCents: 3000, imageUrl: null, productUrl: null, from: "Sam" },
  { id: "g2", name: "Book light", priceCents: 2000, imageUrl: null, productUrl: null, from: "Someone" },
];

describe("RevealDialog", () => {
  it("AC-10: greets by occasion and lists who each gift is from", () => {
    render(<RevealDialog greeting="Hope you had a great Christmas!" gifts={gifts} stillOnList={3} onSeen={async () => {}} />);
    const dialog = screen.getByRole("dialog", { name: "Hope you had a great Christmas!" });
    expect(within(dialog).getByText("Wool scarf — from Sam")).toBeInTheDocument();
    expect(within(dialog).getByText("Book light — from Someone")).toBeInTheDocument();
    expect(
      within(dialog).getByText("3 gifts are still on your list. Some may have been claimed since; remove any you don't want anymore."),
    ).toBeInTheDocument();
  });

  it("says 1 gift in the singular", () => {
    render(<RevealDialog greeting="Hope you had a great Christmas!" gifts={gifts} stillOnList={1} onSeen={async () => {}} />);
    expect(screen.getByText(/^1 gift is still on your list\./)).toBeInTheDocument();
  });

  it("leaves the nudge out when nothing is left on the list", () => {
    render(<RevealDialog greeting="Hope you had a great Christmas!" gifts={gifts} stillOnList={0} onSeen={async () => {}} />);
    expect(screen.queryByText(/still on your list/)).not.toBeInTheDocument();
  });

  it("AC-10: Review my list closes it and marks it seen once", async () => {
    const onSeen = vi.fn(async () => {});
    render(<RevealDialog greeting="Hope you had a great Christmas!" gifts={gifts} stillOnList={3} onSeen={onSeen} />);
    await userEvent.click(screen.getByRole("button", { name: "Review my list" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(onSeen).toHaveBeenCalledTimes(1);
  });
});

describe("ClaimedSection", () => {
  it("AC-11: shows each occasion's gifts with who they're from, and no Claim button", () => {
    render(<ClaimedSection groups={[{ label: "Christmas 2026", gifts }]} />);
    const section = screen.getByRole("region", { name: "Claimed" });
    expect(within(section).getByRole("heading", { name: "Christmas 2026" })).toBeInTheDocument();
    expect(within(section).getByText("Wool scarf — from Sam")).toBeInTheDocument();
    expect(within(section).queryByRole("button")).not.toBeInTheDocument();
  });

  it("renders nothing with no groups", () => {
    const { container } = render(<ClaimedSection groups={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("reveal-view", () => {
  const reveal = (o: Partial<Parameters<typeof groupsFromMyArchive>[0][number]>) => ({
    id: "r1", kind: "group", first_day: "2026-12-25", cutoff: "2026-12-25", occasions: ["christmas"], late: false, seen: false,
    gifts: [{ id: "g1", name: "Wool scarf", price_cents: 3000, image_url: null, product_url: null, from: "Sam" }],
    ...o,
  });

  it("labels a group with its occasions and first year", () => {
    expect(groupsFromMyArchive([reveal({ first_day: "2026-12-01", occasions: ["birthday", "christmas"] })])[0].label).toBe(
      "Birthday and Christmas 2026",
    );
  });

  it("groups the shared list's archive by reveal", () => {
    const row = { id: "g1", name: "A", price_cents: 1, image_url: null, product_url: null, from: "Sam", occasions: ["christmas"], year: 2026 };
    const groups = groupsFromShared([row, { ...row, id: "g2" }, { ...row, id: "g3", occasions: ["valentines_day"], year: 2027 }]);
    expect(groups.map((g) => [g.label, g.gifts.length])).toEqual([["Christmas 2026", 2], ["Valentine's Day 2027", 1]]);
  });

  it("joins unseen reveals into one greeting, newest gifts first, and never shows late ones", () => {
    const u = unseenReveal([
      reveal({ id: "r2", cutoff: "2027-02-14", occasions: ["valentines_day"], gifts: [{ ...reveal({}).gifts[0], id: "v" }] }),
      reveal({}),
      reveal({ id: "r0", cutoff: "2026-06-01", late: true }),
      reveal({ id: "rs", cutoff: "2026-05-01", seen: true }),
    ]);
    expect(u?.greeting).toBe("Hope you had a great Valentine's Day and Christmas!");
    expect(u?.gifts.map((g) => g.id)).toEqual(["v", "g1"]);
    expect(unseenReveal([reveal({ late: true })])).toBeNull();
  });
});
