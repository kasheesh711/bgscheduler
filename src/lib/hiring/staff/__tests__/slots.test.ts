import { describe, expect, it } from "vitest";
import { instant } from "../../model";
import { staffSlots } from "../slots";

const role = { minutes: 30, dayStartMinute: 600, dayEndMinute: 1020 };
const date = "2026-12-02";
const times = (slots: { start: string }[]) =>
  slots.map((s) => new Date(s.start).toLocaleTimeString("en-GB", { timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit" }));

describe("staffSlots", () => {
  it("steps 30 minutes from 10:00 to 16:30, leaves out lunch and busy time", () => {
    const busy = [{ start: instant(date, 14 * 60), end: instant(date, 14 * 60 + 30) }];
    expect(times(staffSlots([date], busy, new Date("2026-12-01T00:00:00Z"), role))).toEqual([
      "10:00", "10:30", "11:00", "11:30", "13:00", "13:30", "14:30", "15:00", "15:30", "16:00", "16:30",
    ]);
  });
  it("drops times at or before now and at or after the link's end", () => {
    const now = instant(date, 11 * 60);
    expect(times(staffSlots([date], [], now, role, instant(date, 14 * 60)))).toEqual(["11:30", "13:00", "13:30"]);
  });
  it("a 60-minute interview cannot cross lunch", () => {
    expect(times(staffSlots([date], [], new Date(0), { ...role, minutes: 60, dayEndMinute: 14 * 60 }))).toEqual(["10:00", "10:30", "11:00", "13:00"]);
  });
});
