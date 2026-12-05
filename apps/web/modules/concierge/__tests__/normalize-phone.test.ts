import { describe, expect, it } from "vitest";
import { normalizePhone } from "../zinc/connect";

describe("normalizePhone: a US number Zinc can use", () => {
  it.each([
    ["(212) 555-1234", "2125551234"],
    ["+1 212 555 1234", "2125551234"],
    ["1-212-555-1234", "2125551234"],
    ["212.555.0200", "2125550200"],
    ["9995550099", "9995550099"],
    ["2125550099", "2125550099"],
    ["2125550200", "2125550200"],
  ])("keeps %s as %s", (raw, digits) => {
    expect(normalizePhone(raw)).toBe(digits);
  });

  it.each([
    ["5555550100", "fictional 555-01xx (the number Zinc refused)"],
    ["(206) 555-0100", "fictional 555-01xx"],
    ["2125550199", "fictional 555-01xx"],
    ["0125551234", "area code starts with 0"],
    ["1125551234", "area code starts with 1"],
    ["2120551234", "exchange starts with 0"],
    ["2121234567", "exchange starts with 1"],
    ["+1 012 555 1234", "area code starts with 0 after the country code"],
    ["123", "too short"],
    ["21255512345", "11 digits not starting with 1"],
    ["", "empty"],
  ])("refuses %s (%s)", (raw) => {
    expect(normalizePhone(raw)).toBeNull();
  });
});
