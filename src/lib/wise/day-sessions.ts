import { addBangkokDays, bangkokDateKey } from "@/lib/room-capacity/dates";
import type { WiseClient } from "./client";
import type { WiseSession, WiseSessionsResponse } from "./types";

/** A complete day is required before callers may infer that a room is free. */
export async function fetchWiseSessionsForBangkokDates(
  client: Pick<WiseClient, "get">,
  instituteId: string,
  dates: string[],
  options: { now?: Date; deadlineAt?: number; pastOnly?: boolean } = {},
): Promise<WiseSession[]> {
  // Wise reads `startDate` as a UTC day: 07:00 Bangkok to 07:00 the next day (probed 11 Dec 2026). A class before
  // 07:00 Bangkok is therefore listed under the day before, so each date also reads the window before it.
  const wanted = new Set(dates);
  for (const date of wanted) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(`${date}T00:00:00Z`))
      || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) throw new Error("Invalid Wise calendar date");
  }
  const nowWindow = (options.now ?? new Date()).toISOString().slice(0, 10);
  const all: WiseSession[] = [];
  const seen = new Map<string, WiseSession>();
  for (const window of [...new Set([...wanted].flatMap((date) => [addBangkokDays(date, -1), date]))].sort()) {
    // The window before the one that holds "now" can still hold a class in progress, which Wise lists under FUTURE.
    // FUTURE is read first: a class that ends between the two reads is then in one list at least.
    const statuses = options.pastOnly ? ["PAST"]
      : window > nowWindow ? ["FUTURE"] : window >= addBangkokDays(nowWindow, -1) ? ["FUTURE", "PAST"] : ["PAST"];
    for (const status of statuses) {
      const listed = new Set<string>();
      let pageCount = 1;
      for (let page = 1; page <= pageCount; page++) {
        const remaining = (options.deadlineAt ?? Infinity) - Date.now();
        if (remaining <= 0) throw new DOMException("Wise day read time budget exceeded", "TimeoutError");
        const res = await client.get<WiseSessionsResponse>(`/institutes/${instituteId}/sessions`, {
          status, paginateBy: "DATE", startDate: window, endDate: addBangkokDays(window, 1),
          page_number: String(page), page_size: "100",
        }, { cache: "no-store", signal: AbortSignal.timeout(Math.min(30_000, remaining)) });
        const rows = res.data?.sessions;
        const pages = res.data?.page_count;
        if (!Array.isArray(rows) || !Number.isInteger(pages) || pages! < 0 || pages! > 1000
          || (page > 1 && pages !== pageCount) || (!rows.length && (page > 1 || pages! > 1))
          || (rows.length > 0 && pages === 0) || rows.length > 100
          || (page < pages! && rows.length !== 100)) {
          throw new Error(`Incomplete Wise day pagination for ${window} (${status}, page ${page})`);
        }
        for (const session of rows) {
          if (!session || typeof session._id !== "string" || !session._id.trim()
            || !Number.isFinite(Date.parse(session.scheduledStartTime))
            || !Number.isFinite(Date.parse(session.scheduledEndTime))
            || Date.parse(session.scheduledEndTime) <= Date.parse(session.scheduledStartTime)) {
            throw new Error(`Invalid Wise session for ${window}`);
          }
          // Wise also lists a class in other windows and under both statuses (seen for cancelled classes). A class
          // on a date nobody asked for is left out; a second copy counts once, and only when it says the same.
          if (!wanted.has(bangkokDateKey(new Date(session.scheduledStartTime)))) continue;
          // A class moving between statuses mid-read can shift one session onto two pages: callers may read again.
          if (listed.has(session._id)) throw new Error(`Duplicate Wise session for ${window} (the listing changed between pages)`);
          listed.add(session._id);
          const first = seen.get(session._id);
          if (first) {
            if (first.meetingStatus !== session.meetingStatus || first.scheduledStartTime !== session.scheduledStartTime
              || first.scheduledEndTime !== session.scheduledEndTime) throw new Error(`Wise lists one session in two states for ${window}`);
            continue;
          }
          seen.set(session._id, session);
          all.push(session);
        }
        pageCount = pages!;
      }
    }
  }
  return all;
}
