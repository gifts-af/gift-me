import { describe, expect, it } from "vitest";
import { possessive } from "./possessive";

describe("possessive", () => {
  it.each([
    ["Kyle Hayes", "Kyle Hayes'"],
    ["James", "James'"],
    ["CHRIS", "CHRIS'"],
    ["Kyle", "Kyle's"],
    ["Mom", "Mom's"],
    ["Kyle Hayes ", "Kyle Hayes'"],
  ])("%s → %s", (name, expected) => {
    expect(possessive(name)).toBe(expected);
  });
});
