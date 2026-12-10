import type { RoundStatus } from "@gifts-af/core";
import { describe, expect, it, vi } from "vitest";
import type { Channel, ChannelResult } from "../notify/channels";
import { sendEmail } from "../rounds/emails";
import { runMorningMessage, type HeldStep } from "../rounds/morning";
import { FakeMorningStore } from "./fake-morning-store";
import { FakeStore } from "./fake-store";
import { BASE, EMAIL, USER, at, captureLog, harness, named, type Sent } from "./round-engine-fakes";

vi.mock("server-only", () => ({}));

// The morning job (T129): claims a buyer's held round emails and sends them as one (layout A),
// or the item's usual email when there's only one.

captureLog();

const NOW = at("2027-02-16", "12:15:00");

/** A channel that answers each send with the next result (the last one repeats). */
function channel(...results: ChannelResult[]) {
  const sent: Sent[] = [];
  const ch: Channel = {
    name: "email",
    send: async (e) => {
      sent.push(e);
      return results.length > 1 ? results.shift()! : results[0];
    },
  };
  return { ch, sent };
}
const ok = (id = "msg-1"): ChannelResult => ({ ok: true, id });
const refused: ChannelResult = { ok: false, error: "Resend responded 422" };
const unclear: ChannelResult = { ok: false, error: "socket hang up", maybeSent: true };

type Item = { name: string; step: HeldStep; status?: RoundStatus };

/** Rounds for one buyer, one per item, each with its step's key recorded and held. */
async function setup(items: Item[], results: ChannelResult[] = [ok()]) {
  const h = harness();
  await h.tick("2027-02-11"); // makes one round, with ideas, as a template
  const [template] = h.store.rounds;
  h.store.rounds = [];
  const morning = new FakeMorningStore(h.store);
  const ids: string[] = [];
  for (const [i, item] of items.entries()) {
    const id = `round-${i + 1}`;
    const personId = `person-${i + 1}`;
    h.store.people.set(personId, { name: item.name, hasAddress: true });
    h.store.rounds.push({ ...template, id, personId, status: item.status ?? "awaiting_approval", history: [] });
    h.store.ideas.set(id, h.store.ideas.get(template.id) ?? []);
    h.store.sends.set(id, new Set(["heads_up"]));
    await morning.seed(id, item.step);
    ids.push(id);
  }
  const notifyStore = new FakeStore();
  notifyStore.recipients.set(USER, { email: EMAIL, timezone: null });
  const { ch, sent } = channel(...results);
  let n = 0;
  const deps = () => ({
    store: h.store,
    morning,
    notify: { store: notifyStore, channels: [ch], baseUrl: BASE, now: NOW },
    now: NOW,
    newId: () => `batch-${++n}`,
  });
  const run = () => runMorningMessage({ kind: "morning", userId: USER }, deps());
  return { h, morning, notifyStore, sent, ids, run };
}

describe("the morning job", () => {
  it("two held items make one layout-A email and two rows with the same provider id (AC-1, AC-6)", async () => {
    const { sent, notifyStore, morning, ids, run } = await setup([
      { name: "Jimmy", step: "reminder_1" },
      { name: "Katie", step: "skipped", status: "skipped" },
    ]);
    expect(await run()).toBe("advanced");
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toBe("Pick Jimmy's birthday gift, and no gift for Katie");
    expect(notifyStore.notifications.map((n) => [n.kind, n.roundId, n.providerMessageId, n.personId])).toEqual([
      ["reminder", ids[0], "msg-1", null],
      ["skipped", ids[1], "msg-1", null],
    ]);
    expect(morning.held()).toEqual([]);
    expect(named("morning.sent")).toEqual([expect.objectContaining({ user_id: USER, batch_id: "batch-1", items: 2 })]);
  });

  it("one held item sends exactly today's standalone email (AC-2)", async () => {
    const { h, sent, ids, run } = await setup([{ name: "Jimmy", step: "reminder_1" }]);
    await run();
    const round = (await h.store.emailRound(ids[0]))!;
    const ctx = await h.store.roundContext(ids[0]);
    const today = channel(ok());
    const store = new FakeStore();
    store.recipients.set(USER, { email: EMAIL, timezone: null });
    await sendEmail("reminder_1", round, ctx, { notify: { store, channels: [today.ch], baseUrl: BASE, now: NOW } }, {});
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toBe(today.sent[0].subject);
    expect(sent[0].html).toBe(today.sent[0].html);
  });

  it("four plain skips and a reminder: reminder first, one skipped section (AC-3, AC-4)", async () => {
    const { sent, run } = await setup([
      { name: "Katie", step: "skipped", status: "skipped" },
      { name: "Callie", step: "skipped", status: "skipped" },
      { name: "Jimmy", step: "reminder_1" },
      { name: "Mom", step: "skipped", status: "skipped" },
      { name: "Eric", step: "skipped", status: "skipped" },
    ]);
    await run();
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toBe("Pick Jimmy's birthday gift, and no gift for 4 others");
    expect(sent[0].text.indexOf("Jimmy's birthday")).toBeLessThan(sent[0].text.indexOf("No gift this time: Katie, Callie, Mom, Eric"));
    expect(sent[0].text.match(/No gift this time:/g)).toHaveLength(1);
  });

  it("the combined send uses the batch id as the idempotency key", async () => {
    const { sent, run } = await setup([
      { name: "Jimmy", step: "reminder_1" },
      { name: "Katie", step: "skipped", status: "skipped" },
    ]);
    await run();
    expect(sent[0].idempotencyKey).toBe("batch-1");
  });

  it("refused combined send falls back to one email per item; a refused fallback pick releases its key (AC-7)", async () => {
    const { h, sent, morning, ids, run } = await setup(
      [
        { name: "Jimmy", step: "reminder_1" },
        { name: "Katie", step: "skipped", status: "skipped" },
      ],
      [refused, refused, ok("msg-2")],
    );
    expect(await run()).toBe("failed");
    expect(sent.map((s) => s.subject)).toEqual([
      "Pick Jimmy's birthday gift, and no gift for Katie",
      expect.stringMatching(/^Reminder: Jimmy's birthday/),
      "No gift for Katie's birthday this time",
    ]);
    expect(h.store.sends.get(ids[0])?.has("reminder_1")).toBe(false);
    expect(h.store.sends.get(ids[1])?.has("skipped")).toBe(true);
    expect(morning.released).toEqual([`${ids[0]}:reminder_1`]);
    expect(h.store.round(ids[0]).nextActionAt!.getTime()).toBeLessThanOrEqual(NOW.getTime());
    expect(morning.held()).toEqual([]);
    expect(named("morning.fallback")).toHaveLength(1);
  });

  it("a refused fallback skip keeps its key and alerts, since its round won't run again", async () => {
    const { h, morning, ids, run } = await setup(
      [
        { name: "Jimmy", step: "reminder_1" },
        { name: "Katie", step: "skipped", status: "skipped" },
      ],
      [refused, ok("msg-2"), refused],
    );
    expect(await run()).toBe("failed");
    expect(h.store.sends.get(ids[1])?.has("skipped")).toBe(true);
    expect(morning.released).toEqual([]);
    expect(morning.held()).toEqual([]);
    expect(named("round_skip_email_failed")).toEqual([expect.objectContaining({ round_id: ids[1], alert: true })]);
  });

  it("a fallback send that may have gone keeps its key", async () => {
    const { h, morning, ids, run } = await setup(
      [
        { name: "Jimmy", step: "reminder_1" },
        { name: "Katie", step: "skipped", status: "skipped" },
      ],
      [refused, ok("msg-2"), unclear],
    );
    expect(await run()).toBe("advanced");
    expect(h.store.sends.get(ids[1])?.has("skipped")).toBe(true);
    expect(morning.released).toEqual([]);
    expect(morning.held()).toEqual([]);
    expect(named("morning.send_uncertain")).toHaveLength(1);
  });

  it("maybe_sent keeps the items claimed, sends nothing else and alerts (AC-8)", async () => {
    const { sent, morning, run } = await setup(
      [
        { name: "Jimmy", step: "reminder_1" },
        { name: "Katie", step: "skipped", status: "skipped" },
      ],
      [unclear],
    );
    expect(await run()).toBe("failed");
    expect(sent).toHaveLength(2); // the send and its one retry, same key
    expect(sent.map((s) => s.idempotencyKey)).toEqual(["batch-1", "batch-1"]);
    expect(morning.held()).toHaveLength(2);
    expect([...morning.rows.values()].every((r) => r.heldBatch === "batch-1")).toBe(true);
    expect(named("morning.send_uncertain")).toEqual([expect.objectContaining({ alert: true, batch_id: "batch-1" })]);
  });

  it("not_sent unclaims the batch and throws", async () => {
    const { notifyStore, morning, sent, run } = await setup([
      { name: "Jimmy", step: "reminder_1" },
      { name: "Katie", step: "skipped", status: "skipped" },
    ]);
    notifyStore.attachLinks = async (hashes) => {
      if (hashes.length) throw new Error("db down");
    };
    await expect(run()).rejects.toThrow(/db down/);
    expect(sent).toEqual([]);
    expect(morning.held()).toHaveLength(2);
    expect([...morning.rows.values()].every((r) => r.heldBatch === null)).toBe(true);
  });

  it("a failed read unclaims the batch and throws, so the queue tries again with nothing lost", async () => {
    const { h, sent, morning, ids, run } = await setup([
      { name: "Jimmy", step: "reminder_1" },
      { name: "Katie", step: "skipped", status: "skipped" },
      { name: "Mom", step: "skipped", status: "skipped" },
    ]);
    const read = h.store.roundContext.bind(h.store);
    h.store.roundContext = async (id) => (id === ids[1] ? Promise.reject(new Error("read failed")) : read(id));
    await expect(run()).rejects.toThrow(/read failed/);
    expect(sent).toEqual([]);
    expect(morning.released).toEqual([]);
    expect(morning.held()).toHaveLength(3);
    expect([...morning.rows.values()].every((r) => r.heldBatch === null)).toBe(true);
    expect(named("morning.item_failed")).toHaveLength(1);
  });

  it("a deleted round's item is dropped and the rest still go", async () => {
    const { h, sent, morning, ids, run } = await setup([
      { name: "Jimmy", step: "reminder_1" },
      { name: "Katie", step: "skipped", status: "skipped" },
      { name: "Mom", step: "skipped", status: "skipped" },
    ]);
    h.store.rounds = h.store.rounds.filter((r) => r.id !== ids[2]);
    await run();
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toBe("Pick Jimmy's birthday gift, and no gift for Katie");
    expect(morning.held()).toEqual([]);
    expect(named("morning.item_dropped")).toEqual([expect.objectContaining({ round_id: ids[2], reason: "gone" })]);
  });

  it("a pick is dropped once the buyer acted (the round isn't awaiting approval)", async () => {
    const { h, sent, ids, run } = await setup([
      { name: "Jimmy", step: "reminder_1" },
      { name: "Katie", step: "skipped", status: "skipped" },
    ]);
    h.store.round(ids[0]).status = "ordered";
    await run();
    expect(sent.map((s) => s.subject)).toEqual(["No gift for Katie's birthday this time"]);
    expect(h.store.sends.get(ids[0])?.has("reminder_1")).toBe(true);
    expect(named("morning.item_dropped")).toEqual([expect.objectContaining({ round_id: ids[0], reason: "acted" })]);
  });

  it("a no_ideas item is dropped once no_ideas_late is recorded", async () => {
    const { h, sent, ids, run } = await setup([
      { name: "Jimmy", step: "no_ideas", status: "generating" },
      { name: "Katie", step: "skipped", status: "skipped" },
    ]);
    h.store.sends.get(ids[0])!.add("no_ideas_late");
    await run();
    expect(sent.map((s) => s.subject)).toEqual(["No gift for Katie's birthday this time"]);
  });

  it("a no_ideas item goes while its round waits as scheduled (where a round that told no ideas sits)", async () => {
    const { sent, morning, run } = await setup([
      { name: "Jimmy", step: "no_ideas", status: "scheduled" },
      { name: "Katie", step: "skipped", status: "skipped" },
    ]);
    await run();
    expect(sent).toHaveLength(1);
    expect(morning.held()).toEqual([]);
    expect(named("morning.item_dropped")).toEqual([]);
    expect(named("morning.sent")).toEqual([expect.objectContaining({ items: 2 })]);
  });

  it("a no_ideas item is dropped once ideas arrived (the round awaits approval)", async () => {
    const { sent, ids, run } = await setup([
      { name: "Jimmy", step: "no_ideas", status: "awaiting_approval" },
      { name: "Katie", step: "skipped", status: "skipped" },
    ]);
    await run();
    expect(sent.map((s) => s.subject)).toEqual(["No gift for Katie's birthday this time"]);
    expect(named("morning.item_dropped")).toEqual([expect.objectContaining({ round_id: ids[0], reason: "ideas_moved_on" })]);
  });

  it("a second delivery finds nothing to claim and sends nothing", async () => {
    const { sent, run } = await setup([
      { name: "Jimmy", step: "reminder_1" },
      { name: "Katie", step: "skipped", status: "skipped" },
    ]);
    await run();
    expect(await run()).toBe("busy");
    expect(sent).toHaveLength(1);
  });
});
