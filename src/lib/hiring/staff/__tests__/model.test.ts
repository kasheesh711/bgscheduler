import { describe, expect, it } from "vitest";
import { canMove, messageKey, staffActions } from "../model";

const now = new Date("2026-12-01T05:00:00Z");
const row = (over: Partial<Parameters<typeof staffActions>[0]>) =>
  ({ stage: "new" as const, interviewStart: null, inPrescreen: true, seekApplicationId: "123", ...over });

describe("staffActions", () => {
  it("offers Send only to a new person still in Prescreen or added by hand", () => {
    expect(staffActions(row({}), now)).toEqual(["invite", "cancel"]);
    expect(staffActions(row({ inPrescreen: false }), now)).toEqual(["cancel"]);
    expect(staffActions(row({ inPrescreen: false, seekApplicationId: null }), now)).toEqual(["invite", "cancel"]);
  });
  it("follows the design for the later stages", () => {
    expect(staffActions(row({ stage: "invited" }), now)).toEqual(["newLink", "cancel"]);
    const later = new Date(now.getTime() + 3600_000), earlier = new Date(now.getTime() - 60_000);
    expect(staffActions(row({ stage: "booked", interviewStart: later }), now)).toEqual(["rebook", "cancel"]);
    expect(staffActions(row({ stage: "booked", interviewStart: earlier }), now)).toEqual(["rebook", "cancel", "result"]);
    expect(staffActions(row({ stage: "cancelled" }), now)).toEqual(["newLink"]);
    expect(staffActions(row({ stage: "no_show" }), now)).toEqual(["newLink"]);
    expect(staffActions(row({ stage: "passed" }), now)).toEqual([]);
    expect(staffActions(row({ stage: "not_selected" }), now)).toEqual([]);
  });
});

describe("canMove", () => {
  const at = (hours: number) => new Date(now.getTime() + hours * 3600_000);
  it("allows one move up to 24 hours before the start", () => {
    expect(canMove({ stage: "booked", moved: false, interviewStart: at(25) }, now)).toBe(true);
    expect(canMove({ stage: "booked", moved: false, interviewStart: at(23) }, now)).toBe(false);
    expect(canMove({ stage: "booked", moved: true, interviewStart: at(48) }, now)).toBe(false);
    expect(canMove({ stage: "invited", moved: false, interviewStart: at(48) }, now)).toBe(false);
  });
});

it("messageKey is one key per candidate, kind and time", () => {
  expect(messageKey("c1", "invite", new Date(1000))).toBe("staff:c1:invite:1000");
});
