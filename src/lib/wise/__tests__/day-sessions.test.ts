import { describe, expect, it, vi } from "vitest";
import { fetchWiseSessionsForBangkokDates } from "../day-sessions";
import type { WiseClient } from "../client";

const date = "2026-09-12";
const now = new Date("2026-09-11T10:00:00Z");
const row = (id: string) => ({ _id: id, scheduledStartTime: "2026-09-12T02:00:00Z", scheduledEndTime: "2026-09-12T03:00:00Z" });
const page = (sessions: unknown[], page_count = 1) => ({ data: { sessions, page_count } });
/** Each date is read after the window before it. `mock` answers that earlier window with an empty page. */
function mock(...responses: unknown[]) {
  const get = vi.fn(async (_path: string, params: Record<string, string>) => (params.startDate === date ? responses.shift() : page([], 0)));
  return { get } as unknown as Pick<WiseClient, "get">;
}
/** Answers every call in order, the earlier window included. */
function raw(...responses: unknown[]) {
  const get = vi.fn();
  for (const response of responses) get.mockResolvedValueOnce(response);
  return { get } as unknown as Pick<WiseClient, "get">;
}

describe("complete Bangkok-day Wise reads", () => {
  it("reads all pages with an exclusive next-day boundary", async () => {
    const client = mock(page(Array.from({ length: 100 }, (_, i) => row(String(i))), 2), page([row("last")], 2));
    expect(await fetchWiseSessionsForBangkokDates(client, "institute", [date], { now })).toHaveLength(101);
    expect(client.get).toHaveBeenLastCalledWith( "/institutes/institute/sessions", expect.objectContaining({
      paginateBy: "DATE", status: "FUTURE", startDate: date, endDate: "2026-09-13", page_number: "2", page_size: "100",
    }), expect.objectContaining({ cache: "no-store" }));
  });
  it("reads PAST and FUTURE for today across the Bangkok midnight boundary", async () => {
    // 00:01 Bangkok on the date: the window before it holds "now", so it is read as PAST and FUTURE.
    const client = raw(page([], 0), page([], 0), page([row("future")]));
    await fetchWiseSessionsForBangkokDates(client, "i", [date], { now: new Date("2026-09-11T17:01:00Z") });
    expect(vi.mocked(client.get).mock.calls.map(call => [call[1]?.startDate, call[1]?.status])).toEqual([
      ["2026-09-11", "FUTURE"], ["2026-09-11", "PAST"], [date, "FUTURE"],
    ]);
  });
  it("finds a class before 07:00 Bangkok in the window before its date, and leaves out other dates", async () => {
    // Production case, 11 Dec 2026: a 06:00 Bangkok class is listed by Wise under the day before.
    const early = { _id: "early", scheduledStartTime: "2026-09-11T23:00:00Z", scheduledEndTime: "2026-09-12T00:00:00Z" };
    const nextDay = { _id: "next", scheduledStartTime: "2026-09-12T23:00:00Z", scheduledEndTime: "2026-09-13T00:00:00Z" };
    const dayBefore = { _id: "before", scheduledStartTime: "2026-09-11T02:00:00Z", scheduledEndTime: "2026-09-11T03:00:00Z" };
    // An older cancelled class that Wise lists again in a later window.
    const client = raw(page([dayBefore, early]), page([], 0), page([dayBefore, row("a"), nextDay, early]));
    expect((await fetchWiseSessionsForBangkokDates(client, "i", [date], { now })).map(s => s._id)).toEqual(["early", "a"]);
  });
  it("counts once a cancelled class that Wise lists under PAST and under FUTURE", async () => {
    const client = mock(page([row("cancelled")]), page([row("cancelled"), row("later")]));
    expect(await fetchWiseSessionsForBangkokDates(client, "i", [date], { now: new Date("2026-09-12T05:00:00Z") })).toHaveLength(2);
  });
  it("refuses a class that Wise lists in two different states", async () => {
    const client = mock(page([{ ...row("x"), meetingStatus: "UPCOMING" }]), page([{ ...row("x"), meetingStatus: "CANCELLED" }]));
    await expect(fetchWiseSessionsForBangkokDates(client, "i", [date], { now: new Date("2026-09-12T05:00:00Z") })).rejects.toThrow("two states");
  });
  it("reads FUTURE too for the window before now, for a class still in progress across 07:00 Bangkok", async () => {
    // 07:10 Bangkok on the date: a 06:30 to 07:30 class sits in the window before, and is not PAST yet.
    const running = { _id: "running", scheduledStartTime: "2026-09-11T23:30:00Z", scheduledEndTime: "2026-09-12T00:30:00Z" };
    const client = raw(page([running]), page([], 0), page([], 0), page([], 0));
    expect(await fetchWiseSessionsForBangkokDates(client, "i", [date], { now: new Date("2026-09-12T00:10:00Z") })).toHaveLength(1);
    expect(vi.mocked(client.get).mock.calls.map(call => [call[1]?.startDate, call[1]?.status])).toEqual([
      ["2026-09-11", "FUTURE"], ["2026-09-11", "PAST"], [date, "FUTURE"], [date, "PAST"],
    ]);
  });
  it("reads PAST for an earlier date and accepts an explicitly empty day", async () => {
    const client = mock(page([], 0));
    expect(await fetchWiseSessionsForBangkokDates(client, "i", [date], { now: new Date("2026-09-14T00:00:00Z") })).toEqual([]);
    expect(vi.mocked(client.get).mock.calls.map(call => call[1]?.status)).toEqual(["PAST", "PAST"]);
  });
  it("can read only the strict PAST listing when the caller handles FUTURE separately", async () => {
    const client = mock(page([row("ended")]));
    expect(await fetchWiseSessionsForBangkokDates(client, "i", [date], { now: new Date("2026-09-12T08:00:00Z"), pastOnly: true })).toHaveLength(1);
    expect(vi.mocked(client.get).mock.calls.map(call => call[1]?.status)).toEqual(["PAST", "PAST"]);
  });
  it.each([
    {}, page([row("a")], 0), page([row("a")], 2), page([], 2), page([row("a"), row("a")]),
    page([{ ...row("a"), scheduledEndTime: "invalid" }]),
  ])("rejects incomplete or invalid evidence %#", async response => {
    await expect(fetchWiseSessionsForBangkokDates(mock(response), "i", [date], { now })).rejects.toThrow();
  });
  it("rejects page-count changes and an empty advertised final page", async () => {
    const first = page(Array.from({ length: 100 }, (_, i) => row(String(i))), 2);
    await expect(fetchWiseSessionsForBangkokDates(mock(first, page([row("last")], 3)), "i", [date], { now })).rejects.toThrow("pagination");
    await expect(fetchWiseSessionsForBangkokDates(mock(first, page([], 2)), "i", [date], { now })).rejects.toThrow("pagination");
  });
  it("does not return partial results after a later request fails", async () => {
    const pages: unknown[] = [page(Array.from({ length: 100 }, (_, i) => row(String(i))), 2)];
    const get = vi.fn(async (_path: string, params: Record<string, string>) => {
      if (params.startDate !== date) return page([], 0);
      if (!pages.length) throw new Error("429");
      return pages.shift();
    });
    const client = { get } as unknown as Pick<WiseClient, "get">;
    await expect(fetchWiseSessionsForBangkokDates(client, "i", [date], { now })).rejects.toThrow("429");
  });
});
