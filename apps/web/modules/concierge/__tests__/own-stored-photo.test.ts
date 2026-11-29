// Which list photos an idea may reuse (T106): only the file the lists product stored in our own
// bucket for that very gift.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { ownStoredPhoto } = await import("../ideas/store");
// Loaded once, outside any test's time limit: the lists index is large.
const { storedPhotoId } = await import("@/modules/lists");

const OURS = "https://abc.supabase.co";
const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const OTHER = "1b4e28ba-2fa1-11d2-883f-0016d3cca427";
const stored = `${OURS}/storage/v1/object/public/list-photos/${ID}.jpg`;

describe("ownStoredPhoto", () => {
  it("keeps the gift's own photo in our list-photos bucket", () => {
    expect(ownStoredPhoto(stored, ID, OURS)).toBe(stored);
  });

  it("agrees with how lists names a stored photo (T19), so a naming change there fails here", () => {
    expect(storedPhotoId(stored)).toBe(ID);
  });

  it.each([
    ["no photo", null],
    ["another gift's stored file", `${OURS}/storage/v1/object/public/list-photos/${OTHER}.jpg`],
    ["the same path on someone else's server", `https://photos.example/storage/v1/object/public/list-photos/${ID}.jpg`],
    ["a guessed Amazon photo", "https://images-na.ssl-images-amazon.com/images/P/B0ABC12345.01.LZZZZZZZ.jpg"],
    ["a retailer's photo", "https://m.media-amazon.com/images/I/71abc.jpg"],
    ["another bucket of ours", `${OURS}/storage/v1/object/public/person-photos/${ID}.jpg`],
    ["a path that isn't a gift id", `${OURS}/storage/v1/object/public/list-photos/../secret.jpg`],
    ["a query added to it", `${stored}?track=1`],
    ["not a URL", "list-photos/x.jpg"],
  ])("drops %s", (_why, url) => {
    expect(ownStoredPhoto(url, ID, OURS)).toBeNull();
  });
});
