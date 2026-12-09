import { describe, expect, it, vi } from "vitest";
import type { Channel } from "../notify/channels";
import { NO_EMAIL, notify, notifyCombined, sendTestNotification, type NotifyInput } from "../notify/notify";
import { SAMPLE_DATA, type NotificationKind } from "../notify/templates";
import { hashActionToken } from "../notify/tokens";
import { FakeStore } from "./fake-store";

const USER = "user-1";
const NOW = new Date("2026-11-01T12:00:00Z");
const BASE = "https://giftsaf.test";
const HOUR = 60 * 60 * 1000;

type Sent = Parameters<Channel["send"]>[0];

function fakeChannel(name: string, result: Awaited<ReturnType<Channel["send"]>>) {
  const sent: Sent[] = [];
  const channel: Channel = {
    name,
    send: vi.fn(async (email: Sent) => {
      sent.push(email);
      return result;
    }),
  };
  return { channel, sent };
}

function storeWithUser(email: string | null = "mom@example.com") {
  const store = new FakeStore();
  store.recipients.set(USER, { email, timezone: "America/New_York" });
  store.settings.set("test_action_link_hours", 24);
  return store;
}

function sendTest(store: FakeStore, channels: Channel[]) {
  return notify(
    {
      userId: USER,
      kind: "test",
      data: {},
      links: { tryIt: { action: "test", expiresAt: new Date(NOW.getTime() + HOUR) } },
    },
    { store, channels, baseUrl: BASE, now: NOW },
  );
}

const tokenIn = (html: string) => html.match(/\/a\/([A-Za-z0-9_-]{43})(?![A-Za-z0-9_-])/)?.[1];

describe("notify", () => {
  it("emails the recipient a one-time link and stores only its hash", async () => {
    const store = storeWithUser();
    const { channel, sent } = fakeChannel("email", { ok: true, id: "msg-1" });

    expect(await sendTest(store, [channel])).toEqual({ ok: true });

    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe("mom@example.com");
    const token = tokenIn(sent[0].html);
    expect(token).toBeDefined();
    expect(sent[0].html).toContain(`${BASE}/a/${token}`);

    expect(store.links).toHaveLength(1);
    const link = store.links[0];
    expect(link.hash).toBe(hashActionToken(token!));
    expect(JSON.stringify(store.links)).not.toContain(token!);
    expect(link).toMatchObject({ userId: USER, roundId: null, action: "test", usedAt: null });
    expect(link.notificationId).toBe(store.notifications[0].id);
  });

  it("finishes the notification row with sentAt and the provider id", async () => {
    const store = storeWithUser();
    const { channel } = fakeChannel("email", { ok: true, id: "msg-1" });
    await sendTest(store, [channel]);

    expect(store.notifications).toEqual([
      expect.objectContaining({
        userId: USER,
        roundId: null,
        kind: "test",
        channel: "email",
        sentAt: NOW,
        providerMessageId: "msg-1",
        error: null,
      }),
    ]);
  });

  it("records a failing channel's error and returns ok: false without throwing", async () => {
    const store = storeWithUser();
    const { channel } = fakeChannel("email", { ok: false, error: "Resend responded 500" });

    expect(await sendTest(store, [channel])).toEqual({ ok: false, error: "Resend responded 500" });
    expect(store.notifications).toHaveLength(1);
    expect(store.notifications[0]).toMatchObject({ error: "Resend responded 500", sentAt: null });
  });

  it("sends through every channel and writes a row for each (AC-13)", async () => {
    const store = storeWithUser();
    const a = fakeChannel("email", { ok: true, id: "msg-1" });
    const b = fakeChannel("sms", { ok: false, error: "no phone" });

    expect(await sendTest(store, [a.channel, b.channel])).toEqual({ ok: true });
    expect(a.channel.send).toHaveBeenCalledTimes(1);
    expect(b.channel.send).toHaveBeenCalledTimes(1);
    expect(store.notifications.map((n) => n.channel)).toEqual(["email", "sms"]);
    expect(store.links[0].notificationId).toBe(store.notifications[0].id);
  });

  it("sends nothing and writes no rows when the recipient has no email", async () => {
    const store = storeWithUser(null);
    const { channel } = fakeChannel("email", { ok: true, id: "msg-1" });

    const result = await sendTest(store, [channel]);
    expect(result.ok).toBe(false);
    expect(channel.send).not.toHaveBeenCalled();
    expect(store.notifications).toHaveLength(0);
    expect(store.links).toHaveLength(0);
  });
});

// ALL-31: emailed notes.
describe("notify for the notes emails (ALL-31)", () => {
  const deps = (store: FakeStore, channels: Channel[]) => ({ store, channels, baseUrl: BASE, now: NOW });
  const expiresAt = new Date(NOW.getTime() + HOUR);
  const NOTES = "notes@in.example.test";

  it("saves personId on the notification row", async () => {
    const store = storeWithUser();
    const { channel } = fakeChannel("email", { ok: true, id: "msg-1" });
    await notify({ userId: USER, personId: "p-1", kind: "notes_tip", data: { personName: "Dad" }, links: {} }, deps(store, [channel]));
    expect(store.notifications[0]).toMatchObject({ kind: "notes_tip", personId: "p-1" });
  });

  it("leaves personId null when not given", async () => {
    const store = storeWithUser();
    const { channel } = fakeChannel("email", { ok: true, id: "msg-1" });
    await sendTest(store, [channel]);
    expect(store.notifications[0].personId).toBeNull();
  });

  it("passes Reply-To for notes_tip (AC-15)", async () => {
    const store = storeWithUser();
    const { channel, sent } = fakeChannel("email", { ok: true, id: "msg-1" });
    await notify({ userId: USER, kind: "notes_tip", data: { personName: "Dad" }, links: {}, replyTo: NOTES }, deps(store, [channel]));
    expect(sent[0].replyTo).toBe(NOTES);
  });

  it("only lets a caller pass Reply-To for notes_tip (checked by pnpm typecheck)", () => {
    const ok: NotifyInput<"notes_tip">["replyTo"] = NOTES;
    // @ts-expect-error a buying email can't take a Reply-To (AC-13)
    const heads: NotifyInput<"heads_up">["replyTo"] = NOTES;
    // @ts-expect-error nor the question, whose replies would loop
    const who: NotifyInput<"who_is_this">["replyTo"] = NOTES;
    expect([ok, heads, who]).toHaveLength(3);
  });

  // AC-13: a reply to a buying email must never become a note (T18), whatever a caller passes.
  // Every kind but the tip, derived so a new kind is covered without editing this list.
  const notTheTip = (Object.keys(SAMPLE_DATA) as NotificationKind[]).filter((k) => k !== "notes_tip");
  it("covers every buying email (AC-13)", () => {
    for (const k of ["heads_up", "hold_setup", "ordered", "failed_late", "price_up", "out_of_stock", "too_late", "missed_on_us"]) {
      expect(notTheTip).toContain(k);
    }
  });
  it.each(notTheTip)(
    "never sends Reply-To for %s, even when a caller passes one (AC-13)",
    async (kind) => {
      const store = storeWithUser();
      const { channel, sent } = fakeChannel("email", { ok: true, id: "msg-1" });
      const links = Object.fromEntries(Object.keys(SAMPLE_DATA[kind].links).map((k) => [k, { action: "open_person", expiresAt }]));
      const input = { userId: USER, kind, data: SAMPLE_DATA[kind].data, links, replyTo: NOTES } as unknown as NotifyInput<"test">;
      expect(await notify(input, deps(store, [channel]))).toEqual({ ok: true });
      expect(sent).toHaveLength(1);
      expect(sent[0].replyTo).toBeUndefined();
    },
  );

  it("turns a path link into a plain URL with no one-time token (who_is_this's Someone else)", async () => {
    const store = storeWithUser();
    const { channel, sent } = fakeChannel("email", { ok: true, id: "msg-1" });
    await notify(
      {
        userId: USER,
        kind: "who_is_this",
        data: { subject: "Fly rod", choices: [{ name: "Dad" }, { name: "Mom" }] },
        links: {
          choice0: { action: "file_note", expiresAt },
          choice1: { action: "file_note", expiresAt },
          someoneElse: { path: "/give" },
        },
      },
      deps(store, [channel]),
    );
    expect(sent[0].text).toContain(`Someone else: ${BASE}/give`);
    expect(sent[0].text).toMatch(new RegExp(`Dad: ${BASE}/a/[A-Za-z0-9_-]{43}`));
    expect(store.links.map((l) => l.action)).toEqual(["file_note", "file_note"]);
  });
});

describe("sendTestNotification", () => {
  it("sends the test email with a link that expires after test_action_link_hours", async () => {
    const store = storeWithUser();
    const { channel, sent } = fakeChannel("email", { ok: true, id: "msg-1" });

    const result = await sendTestNotification(USER, {
      store,
      channels: [channel],
      baseUrl: BASE,
      now: NOW,
    });

    expect(result).toEqual({ ok: true });
    expect(sent).toHaveLength(1);
    expect(store.notifications[0].kind).toBe("test");
    expect(store.links[0].action).toBe("test");
    expect(store.links[0].expiresAt).toEqual(new Date(NOW.getTime() + 24 * HOUR));
  });
});

describe("FakeStore.claimLink", () => {
  it("lets only one of two concurrent claims win", async () => {
    const store = storeWithUser();
    await store.insertLinks([
      {
        hash: "h",
        userId: USER,
        roundId: null,
        action: "test",
        expiresAt: new Date(NOW.getTime() + HOUR),
      },
    ]);
    const results = await Promise.all([
      store.claimLink("h", USER, NOW),
      store.claimLink("h", USER, NOW),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });
});

// ─── T129: one email for several round items, one notifications row each ───

describe("notifyCombined", () => {
  const exp = new Date(NOW.getTime() + HOUR);
  const items = (): NotifyInput<NotificationKind>[] => [
    {
      userId: USER,
      roundId: "round-a",
      kind: "reminder",
      data: { personName: "Jimmy", occasion: "Christmas", dateText: "Fri, Dec 25", ideas: [] },
      links: { choose: { path: "/rounds/round-a" } },
    } as NotifyInput<NotificationKind>,
    {
      userId: USER,
      roundId: "round-b",
      kind: "skipped",
      data: { personName: "Katie", occasion: "Christmas", dateText: "Fri, Dec 25" },
      links: { open: { action: "open_person", expiresAt: exp } },
    } as NotifyInput<NotificationKind>,
  ];
  type Part = { kind: NotificationKind; data: unknown; links: Record<string, string> };
  const render = (parts: Part[]) => ({
    subject: "Combined",
    html: parts.map((p) => Object.values(p.links).join(" ")).join(" | "),
    text: parts.map((p) => p.kind).join(","),
  });
  const send = (store: FakeStore, channel: Channel, key = "batch-1") =>
    notifyCombined({ userId: USER, items: items(), render, idempotencyKey: key }, { store, channels: [channel], baseUrl: BASE, now: NOW });

  it("one email, one row per item with its own kind and round, no person, all with the provider id (AC-6)", async () => {
    const store = storeWithUser();
    const { channel, sent } = fakeChannel("email", { ok: true, id: "msg-9" });
    expect(await send(store, channel)).toEqual({ ok: true });
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe("mom@example.com");
    expect(store.notifications.map((n) => [n.kind, n.roundId, n.personId, n.providerMessageId, n.sentAt])).toEqual([
      ["reminder", "round-a", null, "msg-9", NOW],
      ["skipped", "round-b", null, "msg-9", NOW],
    ]);
  });

  it("each item's action links attach to that item's row", async () => {
    const store = storeWithUser();
    const { channel, sent } = fakeChannel("email", { ok: true, id: "msg-9" });
    await send(store, channel);
    expect(store.links).toHaveLength(1);
    expect(store.links[0]).toMatchObject({ roundId: "round-b", action: "open_person", notificationId: store.notifications[1].id });
    expect(sent[0].html).toContain(`${BASE}/rounds/round-a`);
    expect(sent[0].html).toContain(`${BASE}/a/${tokenIn(sent[0].html)}`);
  });

  it("passes the idempotency key to the channel", async () => {
    const store = storeWithUser();
    const { channel, sent } = fakeChannel("email", { ok: true, id: "msg-9" });
    await send(store, channel, "batch-42");
    expect(sent[0].idempotencyKey).toBe("batch-42");
  });

  it("a refusal marks every row with the error: refused", async () => {
    const store = storeWithUser();
    const { channel } = fakeChannel("email", { ok: false, error: "Resend responded 422" });
    expect(await send(store, channel)).toEqual({ ok: false, error: "Resend responded 422", outcome: "refused" });
    expect(store.notifications.map((n) => [n.error, n.sentAt])).toEqual([
      ["Resend responded 422", null],
      ["Resend responded 422", null],
    ]);
  });

  it("maybeSent retries once with the same key; a success there is ok (AC-8)", async () => {
    const store = storeWithUser();
    const keys: (string | undefined)[] = [];
    const results = [{ ok: false as const, error: "socket hang up", maybeSent: true as const }, { ok: true as const, id: "msg-1" }];
    const channel: Channel = { name: "email", send: async (e) => (keys.push(e.idempotencyKey), results.shift()!) };
    expect(await send(store, channel, "batch-7")).toEqual({ ok: true });
    expect(keys).toEqual(["batch-7", "batch-7"]);
    expect(store.notifications.every((n) => n.providerMessageId === "msg-1")).toBe(true);
  });

  it("maybeSent twice is maybe_sent", async () => {
    const store = storeWithUser();
    const { channel, sent } = fakeChannel("email", { ok: false, error: "socket hang up", maybeSent: true });
    expect(await send(store, channel)).toEqual({ ok: false, error: "socket hang up", outcome: "maybe_sent" });
    expect(sent).toHaveLength(2);
  });

  it("a failure saving links before the send is not_sent, the rows carry the error, and the channel isn't called", async () => {
    const store = storeWithUser();
    let calls = 0;
    store.attachLinks = async (hashes) => {
      if (hashes.length && ++calls) throw new Error("db down");
    };
    const { channel, sent } = fakeChannel("email", { ok: true, id: "msg-9" });
    expect(await send(store, channel)).toEqual({ ok: false, error: "db down", outcome: "not_sent" });
    expect(sent).toHaveLength(0);
    expect(store.notifications.length).toBeGreaterThan(0);
    expect(store.notifications.every((n) => n.error === "db down")).toBe(true);
  });

  it("no email address: refused with NO_EMAIL, nothing written", async () => {
    const store = storeWithUser(null);
    const { channel, sent } = fakeChannel("email", { ok: true, id: "msg-9" });
    expect(await send(store, channel)).toEqual({ ok: false, error: NO_EMAIL, outcome: "refused" });
    expect(sent).toHaveLength(0);
    expect(store.notifications).toHaveLength(0);
    expect(store.links).toHaveLength(0);
  });
});

describe("notify passes maybeSent through", () => {
  it("a send that may have gone says so", async () => {
    const store = storeWithUser();
    const { channel } = fakeChannel("email", { ok: false, error: "socket hang up", maybeSent: true });
    expect(await sendTest(store, [channel])).toEqual({ ok: false, error: "socket hang up", maybeSent: true });
  });
});
