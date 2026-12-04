// The platform's public name (ALL-14, planning decision 44). Code names
// (`gift-me`, `lists`, `concierge`) stay as they are (T21); only what users
// see uses this.
export const APP_NAME = "GiftsAF";
export const APP_DOMAIN = "giftsaf.com";
export const APP_TAGLINE = "The right gift, on time, without the scramble.";

// The home page's hook and pitch (ALL-46), reused for link previews (ALL-55).
export const APP_HOOK = "Gifting, handled AF.";
export const APP_PITCH = "We remember the dates and find the gift. You tap yes; it's ordered and delivered.";

// Public contact addresses (planning/strategy.md > The message). Mail to both
// is received through ImprovMX. Feedback and the health email go to support@ too.
// Always use branded giftsaf.com addresses, never a personal or admin Gmail.
export const HELLO_EMAIL = "hello@giftsaf.com";
export const SUPPORT_EMAIL = "support@giftsaf.com";

// The builders, as their LinkedIn profiles name them. James always comes first.
export const BUILDERS = [
  { name: "James Allen", linkedin: "https://www.linkedin.com/in/ja-james-allen/" },
  { name: "Aaron Allen", linkedin: "https://www.linkedin.com/in/aarontallen/" },
] as const;

// The sender on every email we send (T33).
export const EMAIL_FROM = `${APP_NAME} <hello@giftsaf.com>`;
