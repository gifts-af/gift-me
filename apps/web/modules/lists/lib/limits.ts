// Text limits that match the database's checks on lists.list_items, kept apart
// from save-list.ts so client components can import them without server code.

/** list_items.name: char_length between 1 and 300. */
export const MAX_NAME_LENGTH = 300;
/** list_items.note: char_length between 1 and 500. */
export const MAX_NOTE_LENGTH = 500;
/** The longest link a save keeps (cleanUrl in save-list.ts); a longer one is dropped. */
export const MAX_URL_LENGTH = 2048;
