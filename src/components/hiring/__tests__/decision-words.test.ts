import { describe, expect, it } from "vitest";
import { rejectionWaits, withReason, withoutReason } from "../decision-words";

describe("decision words", () => {
  it("puts a reason in front of her own words and replaces an earlier reason", () => {
    expect(withReason("", "Delivery")).toBe("Delivery");
    expect(withReason("  spoke too fast ", "Delivery")).toBe("Delivery: spoke too fast");
    expect(withReason("Delivery: spoke too fast", "English")).toBe("English: spoke too fast");
    expect(withReason("Delivery", "Conduct")).toBe("Conduct");
    // "Other" takes the reason's words off and keeps hers.
    expect(withoutReason("English")).toBe("");
    expect(withoutReason("English: too fast")).toBe("too fast");
    expect(withoutReason("English is weak")).toBe("English is weak");
  });

  it("waits for 18:00 Bangkok before it and not after it, as the server does", () => {
    expect(rejectionWaits(new Date("2026-11-30T10:59:00Z"))).toBe(true); // 17:59 Bangkok
    expect(rejectionWaits(new Date("2026-11-30T11:00:00Z"))).toBe(false); // 18:00 Bangkok
    expect(rejectionWaits(new Date("2026-11-30T17:30:00Z"))).toBe(true); // 00:30 Bangkok, next day
  });
});
