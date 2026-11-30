import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../google", () => ({
  googleConnectionStatus: vi.fn(async () => ({ connected: true, freeBusy: true, email: "", lastError: null })),
  calendarRequest: vi.fn(),
}));
import { calendarRequest } from "../../google";
import { readStaffBusy, staffCalendarStatus, writeStaffEvent } from "../google";
import type { Database } from "@/lib/db";

const db = {} as Database;
const from = new Date("2026-12-01T00:00:00Z"), to = new Date("2026-12-15T00:00:00Z");
const cals = ["a@example.com", "b@example.com"];
afterEach(() => vi.mocked(calendarRequest).mockReset());

describe("readStaffBusy", () => {
  it("throws when one calendar is not shared (Google says notFound)", async () => {
    vi.mocked(calendarRequest).mockResolvedValue({ calendars: { "a@example.com": { busy: [] }, "b@example.com": { errors: [{ reason: "notFound" }], busy: [] } } });
    await expect(readStaffBusy("admin@example.com", cals, from, to, db)).rejects.toThrow(/b@example.com \(notFound\)/);
    expect((await staffCalendarStatus("admin@example.com", cals, db)).map((c) => c.readable)).toEqual([true, false]);
  });
  it("throws when a calendar is missing from the answer", async () => {
    vi.mocked(calendarRequest).mockResolvedValue({ calendars: { "a@example.com": { busy: [] } } });
    await expect(readStaffBusy("admin@example.com", cals, from, to, db)).rejects.toThrow(/b@example.com/);
  });
  it("joins the busy time of every calendar", async () => {
    vi.mocked(calendarRequest).mockResolvedValue({ calendars: {
      "a@example.com": { busy: [{ start: "2026-12-02T03:00:00Z", end: "2026-12-02T04:00:00Z" }] },
      "b@example.com": { busy: [{ start: "2026-12-03T03:00:00Z", end: "2026-12-03T04:00:00Z" }] },
    } });
    expect(await readStaffBusy("admin@example.com", cals, from, to, db)).toHaveLength(2);
  });
});

describe("writeStaffEvent", () => {
  const input = { title: "t", description: "d", start: from, end: to, guests: cals, meet: true, location: "Office" };
  it("puts the role's calendars as guests, never the candidate, and asks Google for a Meet link", async () => {
    vi.mocked(calendarRequest).mockResolvedValueOnce(null).mockResolvedValueOnce({ hangoutLink: "https://meet.google.com/x" });
    expect(await writeStaffEvent("admin@example.com", "abc", input, db)).toEqual({ meetUrl: "https://meet.google.com/x" });
    const [, path, init] = vi.mocked(calendarRequest).mock.calls[1];
    expect(path).toContain("conferenceDataVersion=1");
    expect(JSON.parse(String(init?.body)).attendees).toEqual([{ email: "a@example.com" }, { email: "b@example.com" }]);
  });
  it("a retry returns the existing event and makes no second one", async () => {
    vi.mocked(calendarRequest).mockResolvedValueOnce({ status: "confirmed", hangoutLink: "https://meet.google.com/y",
      start: { dateTime: from.toISOString() }, end: { dateTime: to.toISOString() } });
    expect(await writeStaffEvent("admin@example.com", "abc", input, db)).toEqual({ meetUrl: "https://meet.google.com/y" });
    expect(calendarRequest).toHaveBeenCalledTimes(1);
  });
  it("a moved booking patches the event's time", async () => {
    vi.mocked(calendarRequest).mockResolvedValueOnce({ status: "confirmed", hangoutLink: "https://meet.google.com/y",
      start: { dateTime: "2026-11-01T00:00:00Z" }, end: { dateTime: "2026-11-01T00:30:00Z" } }).mockResolvedValueOnce(null);
    await writeStaffEvent("admin@example.com", "abc", input, db);
    expect(vi.mocked(calendarRequest).mock.calls[1][2]?.method).toBe("PATCH");
  });
});
