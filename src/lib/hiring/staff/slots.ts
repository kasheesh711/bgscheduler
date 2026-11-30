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
