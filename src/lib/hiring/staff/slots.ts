import { instant, overlap } from "../model";
import { STAFF_LUNCH, STAFF_STEP } from "./model";

type Range = { start: Date; end: Date };

/**
 * Interview starts on `dates` within the role's hours, every 30 minutes, lunch (12:00 to 13:00) left out. A start is kept
 * only when it is after `now`, before `until` (the link's end) and clear of every busy range: all the role's calendars and
 * the other staff candidates' interviews.
 */
export function staffSlots(
  dates: string[],
  busy: Range[],
  now: Date,
  role: { minutes: number; dayStartMinute: number; dayEndMinute: number },
  until?: Date,
) {
  const slots: { date: string; start: string; end: string }[] = [];
  for (const date of dates)
    for (let minute = role.dayStartMinute; minute + role.minutes <= role.dayEndMinute; minute += STAFF_STEP) {
      if (minute < STAFF_LUNCH.end && minute + role.minutes > STAFF_LUNCH.start) continue;
      const range = { start: instant(date, minute), end: instant(date, minute + role.minutes) };
      if (range.start <= now || (until && range.start >= until)) continue;
      if (busy.some((other) => overlap(range, other))) continue;
      slots.push({ date, start: range.start.toISOString(), end: range.end.toISOString() });
    }
  return slots;
}

/**
 * The interview starts still open in the booking window, for the tab: the booking page's rule for every active role, each
 * start counted once. `null` when a role's calendar gave no answer (fail closed: no number is better than a wrong one).
 */
export function staffFreeTimes(
  roles: { minutes: number; dayStartMinute: number; dayEndMinute: number; calendars: string[] }[],
  calendars: { email: string; readable: boolean; busy: Range[] }[],
  held: Range[],
  dates: string[],
  now: Date,
) {
  if (!roles.length || !dates.length) return null;
  const open = new Map<string, string>();
  for (const role of roles) {
    const own = role.calendars.map((email) => calendars.find((c) => c.email === email));
    if (!own.every((c) => c?.readable)) return null;
    // shortcut: roles with different calendars are counted as one pool; split per interviewer when a second interviewer starts.
    for (const slot of staffSlots(dates, [...own.flatMap((c) => c!.busy), ...held], now, role)) open.set(slot.start, slot.date);
  }
  return {
    until: dates.at(-1)!,
    total: open.size,
    days: dates.map((date) => ({ date, count: [...open.values()].filter((d) => d === date).length })),
  };
}
