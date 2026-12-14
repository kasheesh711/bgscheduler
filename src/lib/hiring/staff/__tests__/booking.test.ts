import { describe, expect, it } from "vitest";
import { tokenKindSchema } from "../../model";
import { bookingToken, readBookingToken } from "../../tokens";
import { staffLinkCurrent } from "../booking";

const id = "4f6b1c2e-8a1d-4c3e-9b2a-1d2e3f4a5b6c";
const secret = "test-secret";

describe("staff-interview link", () => {
  it("round-trips, and the older kinds keep their place in the token", () => {
    const expires = new Date("2026-12-15T05:00:00Z");
    expect(readBookingToken(bookingToken(id, "staff-interview", expires, secret), new Date("2026-12-01T00:00:00Z"), secret))
      .toEqual({ id, kind: "staff-interview", exp: expires.getTime() / 1000 });
    // Links already sent store the kind's index, so a new kind goes last.
    expect(tokenKindSchema.options.indexOf("call")).toBe(6);
    expect(tokenKindSchema.options.indexOf("staff-interview")).toBe(11);
  });
  it("a link is current only while its expiry is the one stored", () => {
    const stored = new Date("2026-12-15T05:00:00Z");
    expect(staffLinkCurrent({ linkExpiresAt: stored }, stored.getTime() / 1000)).toBe(true);
    expect(staffLinkCurrent({ linkExpiresAt: stored }, stored.getTime() / 1000 - 5)).toBe(false);
    expect(staffLinkCurrent({ linkExpiresAt: null }, stored.getTime() / 1000)).toBe(false);
  });
});
