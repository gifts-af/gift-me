import type { ActionName } from "./actions";
import type { Channel } from "./channels";
import type { NewLink, NotifyStore } from "./store";
import {
  REPLIES_ARE_NOTES,
  TEMPLATES,
  type NotesReplyKind,
  type NotificationKind,
  type RenderedEmail,
  type TemplateData,
  type TemplateLinks,
} from "./templates";
import { newActionToken } from "./tokens";

// Sends one notification (ALL-23, AC-1, AC-2, AC-13): one-time links in, a
// rendered email out through every channel, one notifications row per send.

export type NotifyDeps = {
  store: NotifyStore;
  channels: Channel[];
  baseUrl: string;
  now: Date;
};

export type NotifyResult = { ok: true } | { ok: false; error: string; maybeSent?: true };

/** The error when the user has no email address: nothing to retry, so callers may treat it as done. */
export const NO_EMAIL = "This user has no email address.";

/**
 * A one-time action link, or (`path`) a plain link to a page of the app, with no token.
 * `personId` and `inboundMessageId` say which note a file_note link files, and to whom (ALL-31).
 */
export type LinkSpec =
  | { action: ActionName; expiresAt: Date; personId?: string; inboundMessageId?: string }
  | { path: string };

export type NotifyInput<K extends NotificationKind> = {
  userId: string;
  roundId?: string;
  /** The person the email is about, saved on the notification row (ALL-31: a reply files to them). */
  personId?: string;
  kind: K;
  data: TemplateData[K];
  links: { [L in keyof TemplateLinks[K]]: LinkSpec };
  /** Only for kinds whose replies are notes; dropped for any other kind (ALL-31 AC-13). */
  replyTo?: K extends NotesReplyKind ? string : never;
};

const repliesAreNotes = (kind: NotificationKind) => (REPLIES_ARE_NOTES as readonly NotificationKind[]).includes(kind);

export async function notify<K extends NotificationKind>(
  input: NotifyInput<K>,
  deps: NotifyDeps,
): Promise<NotifyResult> {
  const { store, channels, baseUrl, now } = deps;
  const roundId = input.roundId ?? null;
  const personId = input.personId ?? null;
  const replyTo = repliesAreNotes(input.kind) ? (input.replyTo as string | undefined) : undefined;

  const { email } = await store.recipient(input.userId);
  if (!email) return { ok: false, error: NO_EMAIL };

  const { urls, links } = mintLinks(input, baseUrl);
  await store.insertLinks(links);

  const render = TEMPLATES[input.kind] as (
    data: TemplateData[K],
    links: TemplateLinks[K],
  ) => RenderedEmail;
  const rendered = render(input.data, urls as TemplateLinks[K]);

  const errors: string[] = [];
  let anySent = false;
  let maybeSent = false;
  for (const [i, channel] of channels.entries()) {
    const id = await store.insertNotification({
      userId: input.userId,
      roundId,
      personId,
      kind: input.kind,
      channel: channel.name,
    });
    if (i === 0) await store.attachLinks(links.map((l) => l.hash), id);

    const result = await channel
      .send({ ...rendered, to: email, replyTo })
      .catch((err: unknown) => ({
        ok: false as const,
        error: err instanceof Error ? err.message : "Send failed",
      }));

    if (result.ok) {
      anySent = true;
      await store.finishNotification(id, { sentAt: now, providerMessageId: result.id });
    } else {
      errors.push(result.error);
      if ("maybeSent" in result && result.maybeSent) maybeSent = true;
      await store.finishNotification(id, { error: result.error });
    }
  }

  if (anySent) return { ok: true };
  return { ok: false, error: errors.join("; ") || "No channels to send through.", ...(maybeSent ? { maybeSent: true as const } : {}) };
}

/** One token per action link (only hashes are stored; raw tokens live in the URLs), and a plain URL per path. */
function mintLinks(input: { userId: string; roundId?: string; links: Record<string, LinkSpec> }, baseUrl: string): { urls: Record<string, string>; links: NewLink[] } {
  const urls: Record<string, string> = {};
  const links: NewLink[] = [];
  for (const [name, spec] of Object.entries(input.links)) {
    if ("path" in spec) {
      urls[name] = `${baseUrl}${spec.path}`;
      continue;
    }
    const { token, hash } = newActionToken();
    urls[name] = `${baseUrl}/a/${token}`;
    links.push({
      hash,
      userId: input.userId,
      roundId: input.roundId ?? null,
      action: spec.action,
      expiresAt: spec.expiresAt,
      ...(spec.personId ? { personId: spec.personId } : {}),
      ...(spec.inboundMessageId ? { inboundMessageId: spec.inboundMessageId } : {}),
    });
  }
  return { urls, links };
}

/**
 * How a combined send ended. "refused": the service said no, so nothing went. "maybe_sent": no
 * answer even after one retry with the same key, so it may have gone. "not_sent": it failed before
 * the email was handed over (a link or row couldn't be saved, or it couldn't be rendered).
 */
export type CombinedResult = { ok: true } | { ok: false; error: string; outcome: "refused" | "maybe_sent" | "not_sent" };

/** What the combined email's render gets: each item's kind, data and minted link URLs. */
export type CombinedPart = { kind: NotificationKind; data: unknown; links: Record<string, string> };

/**
 * One email for several round items (T129): each item gets its own notifications row (its kind and
 * round, no person, so a reply never files under the wrong one) and its own links, and all rows
 * share the one provider message id. Sent once through the first channel with `idempotencyKey`; an
 * answer that never came back is retried once with the same key, which Resend dedupes. A throw
 * before the send comes back as not_sent; a throw after it (finishing the rows) propagates.
 */
export async function notifyCombined(
  input: {
    userId: string;
    items: NotifyInput<NotificationKind>[];
    render: (parts: CombinedPart[]) => RenderedEmail;
    idempotencyKey: string;
  },
  deps: NotifyDeps,
): Promise<CombinedResult> {
  const { store, baseUrl, now } = deps;
  const [channel] = deps.channels;
  if (!channel) return { ok: false, error: "No channels to send through.", outcome: "refused" };

  const ids: string[] = [];
  let rendered: RenderedEmail;
  let email: string | null;
  try {
    ({ email } = await store.recipient(input.userId));
    if (!email) return { ok: false, error: NO_EMAIL, outcome: "refused" };
    const parts: CombinedPart[] = [];
    for (const item of input.items) {
      const { urls, links } = mintLinks(item, baseUrl);
      await store.insertLinks(links);
      const id = await store.insertNotification({ userId: input.userId, roundId: item.roundId ?? null, personId: null, kind: item.kind, channel: channel.name });
      ids.push(id);
      await store.attachLinks(links.map((l) => l.hash), id);
      parts.push({ kind: item.kind, data: item.data, links: urls });
    }
    rendered = input.render(parts);
  } catch (err) {
    const error = err instanceof Error ? err.message : "Building the email failed";
    for (const id of ids) await store.finishNotification(id, { error }).catch(() => {});
    return { ok: false, error, outcome: "not_sent" };
  }

  const to = email;
  // A throw is an answer that never came back, like a dropped connection: it may have gone.
  const send = () =>
    channel
      .send({ ...rendered, to, idempotencyKey: input.idempotencyKey })
      .catch((err: unknown) => ({ ok: false as const, error: err instanceof Error ? err.message : "Send failed", maybeSent: true as const }));
  let result = await send();
  if (!result.ok && result.maybeSent) result = await send();

  if (result.ok) {
    const { id: providerMessageId } = result;
    for (const id of ids) await store.finishNotification(id, { sentAt: now, providerMessageId });
    return { ok: true };
  }
  const { error } = result;
  for (const id of ids) await store.finishNotification(id, { error });
  return { ok: false, error, outcome: result.maybeSent ? "maybe_sent" : "refused" };
}

/** The settings page's "Send test email": kind `test`, link lifetime from app_settings (T23). */
export async function sendTestNotification(userId: string, deps: NotifyDeps): Promise<NotifyResult> {
  const hours = await deps.store.setting("test_action_link_hours");
  const expiresAt = new Date(deps.now.getTime() + hours * 60 * 60 * 1000);
  return notify(
    { userId, kind: "test", data: {}, links: { tryIt: { action: "test", expiresAt } } },
    deps,
  );
}
