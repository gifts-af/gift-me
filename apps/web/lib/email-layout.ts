// Shared email shell (T33): white background, 600px max, system fonts, inline
// styles only (no <style>, no classes), the GiftsAF wordmark on top (ALL-71)
// and at most one teal button. Shared by the concierge's notifications and the
// public forms (access requests, waitlist, feedback), so it lives in lib.
import { APP_DOMAIN, APP_NAME, SUPPORT_EMAIL } from "@/lib/brand";

// A PNG, since Gmail doesn't show SVG (app/email-logo.png/route.tsx). Drawn at
// twice the size it's shown, for sharp phone screens.
export const EMAIL_LOGO_URL = `https://${APP_DOMAIN}/email-logo.png`;
export const EMAIL_LOGO_SIZE = { width: 120, height: 40 };

// Mark the shared footer, so a check can look at an email's own content alone (emailBody).
const LEGAL_START = "<!-- legal -->";
const LEGAL_END = "<!-- /legal -->";
// The plain-text signature mark: mail clients know it and leave it out of replies.
const LEGAL_MARK_TEXT = "-- ";

/** An email's html or text exactly as it was before the shared footer was added. */
export function emailBody(htmlOrText: string): string {
  const at = htmlOrText.indexOf(LEGAL_START);
  if (at >= 0) return htmlOrText.slice(0, at) + htmlOrText.slice(htmlOrText.indexOf(LEGAL_END) + LEGAL_END.length);
  const t = htmlOrText.lastIndexOf(`\n\n${LEGAL_MARK_TEXT}\n`);
  return t >= 0 ? htmlOrText.slice(0, t) : htmlOrText;
}

const LEGAL = { terms: `https://${APP_DOMAIN}/terms`, privacy: `https://${APP_DOMAIN}/privacy` };

// The light-theme `--primary` token in app/globals.css (175 77% 26%). Email is
// always light, so this is a fixed hex rather than a CSS variable.
const TEAL = "#0f766e";
const INK = "#18181b";
const MUTED = "#52525b";
const RULE = "#e4e4e7";
// The warning box (ALL-32 mock-ups): amber, like Tailwind's amber-50/700/800.
const WARN_BG = "#fffbeb";
const WARN_RULE = "#b45309";
const WARN_INK = "#92400e";
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** A plain link, with optional words in front of it on the same line ("Changed your mind? Cancel this gift"). */
export type EmailLink = { label: string; url: string; before?: string };

/**
 * One row of a list. `reason` is a line in italics under the detail; `link` is an anchor under
 * that (ALL-29: "Buy this"), teal and 44px tall like the other plain links, never a button.
 * `links` are equal choices under that: outlined, 44px tall, two to a row on a phone and four on a
 * wide screen, also never a button.
 */
export type EmailRow = { title: string; detail?: string; reason?: string; link?: { label: string; url: string }; links?: Omit<EmailLink, "before">[] };

export type EmailParts = {
  heading: string;
  paragraphs: string[];
  rows?: EmailRow[];
  /** An amber box above the button, its lead in bold (ALL-32: "Your Zinc balance is low."). */
  warning?: { lead: string; text: string };
  button?: { label: string; url: string };
  /** A small amber note right under the button (ALL-32: the money line). */
  note?: string;
  /** A small grey line after the note, before the plain links (ALL-32: the auto top-up tip). */
  tip?: string;
  /** Plain links under the button, for something optional: never a second button. */
  link?: EmailLink | EmailLink[];
  footer?: string;
  /**
   * Titled parts after the main links and before the main footer (T129: one email a morning). Each
   * has its own rows, button, links and footer; the whole email still has at most one button.
   */
  sections?: { title: string; parts: SectionParts }[];
  /** An email to us (feedback, health), not a customer: no help line, Terms or Privacy. */
  internal?: boolean;
};

export type SectionParts = Omit<EmailParts, "heading" | "sections" | "internal">;

// text-wrap: balanced headings and no lone last word (ALL-32, design/ui.md); mail apps that
// don't know it just ignore it.
const para = (s: string, color = INK, size = 16) =>
  `<p style="margin:0 0 16px;font-size:${size}px;line-height:1.5;color:${color};text-wrap:pretty">${escapeHtml(s)}</p>`;

// 46% plus the gap fits two on the narrowest phone. The padding and border make 44px.
const choice = (l: Omit<EmailLink, "before">) =>
  `<a href="${escapeHtml(l.url)}" style="display:inline-block;vertical-align:top;box-sizing:border-box;width:46%;max-width:128px;margin:0 8px 8px 0;padding:11px 4px;border:1px solid ${TEAL};border-radius:8px;color:${TEAL};text-align:center;text-decoration:none;font-weight:600;font-size:15px;line-height:20px">${escapeHtml(l.label)}</a>`;

const linksOf = (parts: SectionParts) => (parts.link === undefined ? [] : Array.isArray(parts.link) ? parts.link : [parts.link]);

/** Everything after the paragraphs up to the footer: rows, warning, button, note, tip and plain links. */
function middleHtml(parts: SectionParts): string {
  const rows = (parts.rows ?? [])
    .map(
      (r) =>
        `<div style="padding:${r.link ? "12px 0 0" : "12px 0"};border-top:1px solid ${RULE}">` +
        `<div style="font-size:16px;font-weight:600;color:${INK}">${escapeHtml(r.title)}</div>` +
        (r.detail
          ? `<div style="font-size:14px;color:${MUTED}">${escapeHtml(r.detail)}</div>`
          : "") +
        (r.reason
          ? `<div style="font-size:14px;color:${MUTED};font-style:italic">${escapeHtml(r.reason)}</div>`
          : "") +
        (r.link
          ? `<a href="${escapeHtml(r.link.url)}" style="display:inline-block;color:${TEAL};font-weight:600;font-size:15px;line-height:20px;padding:12px 0">${escapeHtml(r.link.label)}</a>`
          : "") +
        (r.links ? `<div style="padding-top:8px">${r.links.map(choice).join("")}</div>` : "") +
        `</div>`,
    )
    .join("");
  return (
    (rows ? `<div style="margin:0 0 24px;border-bottom:1px solid ${RULE}">${rows}</div>` : "") +
    (parts.warning
      ? `<p style="margin:0 0 24px;padding:12px 14px;border-left:3px solid ${WARN_RULE};border-radius:6px;background:${WARN_BG};font-size:15px;line-height:1.5;color:${INK};text-wrap:pretty">` +
        `<strong style="color:${WARN_INK}">${escapeHtml(parts.warning.lead)}</strong> ${escapeHtml(parts.warning.text)}</p>`
      : "") +
    // A fixed line height keeps the button 48px tall whatever the phone's
    // fonts, above the 44px tap minimum (ALL-60).
    (parts.button
      ? `<p style="margin:0 0 24px"><a href="${escapeHtml(parts.button.url)}" style="display:inline-block;background:${TEAL};color:#ffffff;text-decoration:none;font-weight:600;font-size:16px;line-height:20px;padding:14px 20px;border-radius:8px">${escapeHtml(parts.button.label)}</a></p>`
      : "") +
    (parts.note
      ? `<p style="margin:0 0 16px;padding:8px 10px;border-radius:6px;background:${WARN_BG};font-size:13px;line-height:1.5;color:${WARN_INK};text-wrap:pretty">${escapeHtml(parts.note)}</p>`
      : "") +
    (parts.tip ? para(parts.tip, MUTED, 14) : "") +
    // Padding keeps each one above the 44px tap minimum (ALL-60).
    linksOf(parts)
      .map((l) =>
        l.before
          ? `<p style="margin:0 0 16px;font-size:14px;line-height:20px;color:${MUTED};text-wrap:pretty">${escapeHtml(l.before)} ` +
            `<a href="${escapeHtml(l.url)}" style="display:inline-block;color:${INK};font-size:14px;line-height:20px;padding:12px 0">${escapeHtml(l.label)}</a></p>`
          : `<p style="margin:0 0 16px"><a href="${escapeHtml(l.url)}" style="display:inline-block;color:${INK};font-size:16px;line-height:20px;padding:12px 0">${escapeHtml(l.label)}</a></p>`,
      )
      .join("")
  );
}

/** The text version of middleHtml. */
function middleText(parts: SectionParts): string[] {
  const lines: string[] = [];
  if (parts.rows?.length) {
    for (const r of parts.rows) {
      lines.push(r.detail ? `- ${r.title} (${r.detail})` : `- ${r.title}`);
      if (r.reason) lines.push(`  ${r.reason}`);
      if (r.link) lines.push(`  ${r.link.label}: ${r.link.url}`);
      for (const l of r.links ?? []) lines.push(`  ${l.label}: ${l.url}`);
    }
    lines.push("");
  }
  if (parts.warning) lines.push(`${parts.warning.lead} ${parts.warning.text}`, "");
  if (parts.button) lines.push(`${parts.button.label}: ${parts.button.url}`);
  if (parts.note) lines.push("", parts.note);
  if (parts.tip) lines.push(parts.tip);
  for (const l of linksOf(parts)) lines.push(`${l.before ? `${l.before} ` : ""}${l.label}: ${l.url}`);
  return lines;
}

// A section's title: a heavier rule above every one but the first, as in the morning email's mock-up.
const sectionTitle = (title: string, first: boolean) =>
  `<h2 style="margin:${first ? "8px 0 12px;padding-top:0" : `32px 0 12px;padding-top:20px;border-top:2px solid ${RULE}`};font-size:18px;line-height:1.3;color:${INK};text-wrap:balance">${escapeHtml(title)}</h2>`;

export function renderEmail(parts: EmailParts): { html: string; text: string } {
  const sections = parts.sections ?? [];
  // One teal button per email (T33), sections included.
  if ([parts, ...sections.map((s) => s.parts)].filter((p) => p.button).length > 1) {
    throw new Error("An email has at most one button.");
  }

  const html =
    // The viewport tag makes phone mail apps lay it out at the screen's
    // width instead of a 980px desktop width shrunk to fit (ALL-60).
    `<!doctype html><html><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width, initial-scale=1"></head>` +
    `<body style="margin:0;padding:0;background:#ffffff">` +
    `<div style="max-width:600px;margin:0 auto;padding:24px 20px;background:#ffffff;font-family:${FONT}">` +
    `<p style="margin:0 0 20px"><img src="${EMAIL_LOGO_URL}" width="${EMAIL_LOGO_SIZE.width}" height="${EMAIL_LOGO_SIZE.height}" alt="${APP_NAME}" style="display:block;border:0;height:${EMAIL_LOGO_SIZE.height}px;width:${EMAIL_LOGO_SIZE.width}px"></p>` +
    `<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;color:${INK};text-wrap:balance">${escapeHtml(parts.heading)}</h1>` +
    parts.paragraphs.map((s) => para(s)).join("") +
    middleHtml(parts) +
    sections
      .map(
        (s, i) =>
          sectionTitle(s.title, i === 0) +
          s.parts.paragraphs.map((p) => para(p)).join("") +
          middleHtml(s.parts) +
          (s.parts.footer ? para(s.parts.footer, MUTED, 14) : ""),
      )
      .join("") +
    (parts.footer ? para(parts.footer, MUTED, 14) : "") +
    // Every customer email ends the same way: where to get help, and Terms and Privacy.
    (parts.internal
      ? ""
      : LEGAL_START +
    `<p style="margin:24px 0 0;padding-top:12px;border-top:1px solid ${RULE};font-size:13px;line-height:20px;color:${MUTED};text-wrap:pretty">` +
    `Help with a gift or a charge: <a href="mailto:${SUPPORT_EMAIL}" style="display:inline-block;color:${MUTED};padding:12px 0">${SUPPORT_EMAIL}</a><br>` +
    `<a href="${LEGAL.terms}" style="display:inline-block;color:${MUTED};padding:12px 16px 12px 0">Terms</a>` +
    `<a href="${LEGAL.privacy}" style="display:inline-block;color:${MUTED};padding:12px 0">Privacy</a></p>` +
        LEGAL_END) +
    `</div></body></html>`;

  const lines = [parts.heading, "", ...parts.paragraphs.flatMap((s) => [s, ""]), ...middleText(parts)];
  for (const s of sections) {
    if (lines.at(-1) !== "") lines.push("");
    lines.push(s.title, "", ...s.parts.paragraphs.flatMap((p) => [p, ""]), ...middleText(s.parts));
    if (s.parts.footer) lines.push("", s.parts.footer);
  }
  if (parts.footer) lines.push("", parts.footer);
  if (!parts.internal) lines.push("", LEGAL_MARK_TEXT, `Help with a gift or a charge: ${SUPPORT_EMAIL}`, `Terms: ${LEGAL.terms}`, `Privacy: ${LEGAL.privacy}`);

  return { html, text: lines.join("\n") };
}
