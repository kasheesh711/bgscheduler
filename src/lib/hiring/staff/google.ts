import { calendarRequest, googleConnectionStatus } from "../google";
import { HiringError, ZONE } from "../model";
import type { Database } from "@/lib/db";

type FreeBusy = { calendars?: Record<string, { errors?: unknown[]; busy?: { start?: string; end?: string }[] }> } | null;

async function freeBusy(owner: string, calendars: string[], from: Date, to: Date, db: Database) {
  if (!(await googleConnectionStatus(owner, db)).freeBusy)
    throw new HiringError(409, "Connect Google again as the hiring organizer to let Hiring read calendars.");
  return (await calendarRequest(owner, "freeBusy", {
    method: "POST",
    body: JSON.stringify({ timeMin: from.toISOString(), timeMax: to.toISOString(), items: calendars.map((id) => ({ id })) }),
  }, db).catch((error) => {
    // A timeout or a network failure is also "no answer": the caller shows no times.
    if (error instanceof HiringError) throw error;
    console.error("Staff hiring calendar read failed", error instanceof Error ? error.name : "UnknownError");
    throw new HiringError(502, "Google did not answer for the interview calendars.");
  })) as FreeBusy;
}

/** Google's answer for one calendar, or why it cannot be used. Google says "notFound" for a calendar not shared with us. */
function calendarAnswer(result: FreeBusy, email: string) {
  const calendar = result?.calendars?.[email];
  const busy = calendar?.busy;
  if (!calendar || !Array.isArray(busy)) return { ok: false, reason: "no answer" } as const;
  if (calendar.errors?.length) {
    const reason = (calendar.errors[0] as { reason?: unknown })?.reason;
    return { ok: false, reason: typeof reason === "string" ? reason : "error" } as const;
  }
  return { ok: true, busy } as const;
}

/**
 * The busy time on every calendar of a role, read live. It throws unless Google returned a complete answer for EVERY
 * calendar, so a caller can never show a time it could not prove free (design: fail closed).
 */
const ranges = (busy: { start?: string; end?: string }[]) => busy.map((entry) => {
  const range = { start: new Date(entry.start ?? ""), end: new Date(entry.end ?? "") };
  if (!(range.end > range.start)) throw new HiringError(502, "Google returned a busy time that cannot be read.");
  return range;
});

export async function readStaffBusy(owner: string, calendars: string[], from: Date, to: Date, db: Database) {
  const result = await freeBusy(owner, calendars, from, to, db);
  return calendars.flatMap((email) => {
    const answer = calendarAnswer(result, email);
    if (!answer.ok) throw new HiringError(502, `Google did not return the calendar ${email} (${answer.reason}).`);
    return ranges(answer.busy);
  });
}

/** For the tab: can each calendar be read now, and its busy time up to `to`? It never throws. */
export async function staffCalendarStatus(owner: string, calendars: string[], db: Database, now = new Date(), to = new Date(now.getTime() + 86400_000)) {
  try {
    const result = await freeBusy(owner, calendars, now, to, db);
    return calendars.map((email) => {
      const answer = calendarAnswer(result, email);
      try {
        if (answer.ok) return { email, readable: true, reason: null, busy: ranges(answer.busy) };
      } catch {
        return { email, readable: false, reason: "a busy time cannot be read", busy: [] };
      }
      return { email, readable: false, reason: answer.reason as string, busy: [] };
    });
  } catch (error) {
    const reason = error instanceof HiringError ? error.message : "Google could not be reached.";
    return calendars.map((email) => ({ email, readable: false, reason, busy: [] }));
  }
}

const eventPath = (id: string) => `calendars/primary/events/${id}`;
const meetLink = (event: Record<string, unknown> | null) => (typeof event?.hangoutLink === "string" ? event.hangoutLink : null);

/**
 * The interview event on the organizer's (admin@) calendar, with the role's calendars as guests. The candidate is not a
 * guest: Google's own emails are plain, and the candidate gets the styled ones. An event that already exists (a Retry) is
 * returned as it is, so a retry never makes a second event.
 */
export async function writeStaffEvent(
  owner: string,
  id: string,
  input: { title: string; description: string; start: Date; end: Date; guests: string[]; meet: boolean; location: string },
  db: Database,
) {
  const existing = await calendarRequest(owner, eventPath(id), {}, db);
  if (existing && existing.status !== "cancelled") {
    // A move keeps the event and changes its time; Google tells the guests.
    const start = (existing.start as { dateTime?: string } | undefined)?.dateTime;
    const end = (existing.end as { dateTime?: string } | undefined)?.dateTime;
    if (Date.parse(start ?? "") !== input.start.getTime() || Date.parse(end ?? "") !== input.end.getTime())
      await moveStaffEvent(owner, id, input.start, input.end, db);
    return { meetUrl: meetLink(existing) };
  }
  if (existing) throw new HiringError(409, "The calendar event was deleted in Google. Send a new link.");
  const created = await calendarRequest(owner, `calendars/primary/events?sendUpdates=all${input.meet ? "&conferenceDataVersion=1" : ""}`, {
    method: "POST",
    body: JSON.stringify({
      id,
      summary: input.title,
      description: input.description,
      location: input.meet ? "Google Meet" : input.location,
      ...(input.meet && { conferenceData: { createRequest: { requestId: id, conferenceSolutionKey: { type: "hangoutsMeet" } } } }),
      start: { dateTime: input.start.toISOString(), timeZone: ZONE },
      end: { dateTime: input.end.toISOString(), timeZone: ZONE },
      attendees: input.guests.map((email) => ({ email })),
      visibility: "private",
      guestsCanModify: false,
      guestsCanInviteOthers: false,
    }),
  }, db);
  const meetUrl = meetLink(created);
  if (input.meet && !meetUrl) throw new HiringError(502, "Google made the event without a Google Meet link.");
  return { meetUrl };
}

async function moveStaffEvent(owner: string, id: string, start: Date, end: Date, db: Database) {
  await calendarRequest(owner, `${eventPath(id)}?sendUpdates=all`, {
    method: "PATCH",
    body: JSON.stringify({ start: { dateTime: start.toISOString(), timeZone: ZONE }, end: { dateTime: end.toISOString(), timeZone: ZONE } }),
  }, db);
}

/** Removes the event (Google tells the guests). An event that is gone already counts as done. */
export async function deleteStaffEvent(owner: string, id: string, db: Database) {
  const existing = await calendarRequest(owner, eventPath(id), {}, db);
  if (!existing || existing.status === "cancelled") return;
  await calendarRequest(owner, `${eventPath(id)}?sendUpdates=all`, { method: "DELETE" }, db);
}
