import { and, eq, gt, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, type Database } from "@/lib/db";
import * as s from "@/lib/db/schema";
import { withDatabaseTransaction } from "@/lib/db/transaction";
import { businessDates, HiringError, instant, runtimeWritesAllowed } from "../model";
import { settings } from "../service";
import { readBookingToken } from "../tokens";
import { readStaffBusy } from "./google";
import { canMove, STAFF_BOOKING_DAYS } from "./model";
import { staffEventId } from "./service";
import { staffSlots } from "./slots";

const EXPIRED = "This booking link is invalid or has expired. Use the contact link in your email for a new link.";
const NO_READ = "Interview times cannot be shown at the moment. Please try again later.";

/** A new link ends every older one: the token's expiry must be the one stored now. */
export const staffLinkCurrent = (row: { linkExpiresAt: Date | null }, exp: number) =>
  !!row.linkExpiresAt && Math.floor(row.linkExpiresAt.getTime() / 1000) === exp;

async function open(db: Database, token: string, now: Date) {
  const cap = readBookingToken(token, now);
  if (cap.kind !== "staff-interview") throw new HiringError(404, EXPIRED);
  const [row] = await db.select().from(s.hiringStaffCandidates)
    .innerJoin(s.hiringStaffRoles, eq(s.hiringStaffRoles.id, s.hiringStaffCandidates.roleId))
    .where(eq(s.hiringStaffCandidates.id, cap.id));
  if (!row || !staffLinkCurrent(row.hiring_staff_candidates, cap.exp)) throw new HiringError(404, EXPIRED);
  return { candidate: row.hiring_staff_candidates, role: row.hiring_staff_roles };
}
type Opened = Awaited<ReturnType<typeof open>>;

/** Times held by the other staff candidates. Their events are on Kem's calendars too; this covers the gap before Google has them. */
const othersHeld = async (db: Database, id: string, now: Date) =>
  (await db.select({ start: s.hiringStaffCandidates.interviewStart, end: s.hiringStaffCandidates.interviewEnd })
    .from(s.hiringStaffCandidates)
    .where(and(eq(s.hiringStaffCandidates.stage, "booked"), ne(s.hiringStaffCandidates.id, id), gt(s.hiringStaffCandidates.interviewEnd, now))))
    .flatMap((r) => (r.start && r.end ? [{ start: r.start, end: r.end }] : []));

/** Every calendar of the role, read live. It throws (fail closed) unless Google answered for each one. */
async function calendarBusy(db: Database, role: Opened["role"], now: Date) {
  const { config } = await settings(db);
  const dates = businessDates(now, config.holidays, STAFF_BOOKING_DAYS);
  const busy = await readStaffBusy(config.connectedEmail, role.calendars, instant(dates[0], role.dayStartMinute),
    instant(dates.at(-1)!, role.dayEndMinute), db);
  return { dates, busy, location: config.location };
}

/** What may this link do now? `null` = nothing (the reason is in `notice`). */
function linkState({ candidate, role }: Opened, now: Date) {
  if (!role.active || !runtimeWritesAllowed()) return { mode: null, notice: "Booking is temporarily paused. Please try again later." };
  if (candidate.stage === "invited") return { mode: "book" as const, notice: null };
  if (candidate.stage === "booked") return canMove(candidate, now) ? { mode: "move" as const, notice: null } : { mode: null, notice: null };
  return { mode: null, notice: "This interview link is closed. Use the contact link in your email if you have a question." };
}

/** The public page's view of a staff interview link. */
export async function staffView(token: string, db: Database = getDb(), now = new Date()) {
  const opened = await open(db, token, now);
  const { candidate, role } = opened;
  const state = linkState(opened, now);
  let slots: ReturnType<typeof staffSlots> = [];
  let notice = state.notice;
  let location: string | null = null;
  if (state.mode) {
    try {
      const read = await calendarBusy(db, role, now);
      location = read.location;
      slots = staffSlots(read.dates, [...read.busy, ...(await othersHeld(db, candidate.id, now))], now, role, candidate.linkExpiresAt!)
        .filter((slot) => slot.start !== candidate.interviewStart?.toISOString());
      if (!slots.length && state.mode === "book") notice = "There are no open interview times at the moment. Please try again later.";
    } catch (error) {
      if (!(error instanceof HiringError)) throw error;
      notice = NO_READ;
    }
  }
  return {
    kind: "staff" as const,
    role: role.title,
    mode: role.mode,
    location: role.mode === "onsite" ? location ?? (await settings(db)).config.location : null,
    minutes: role.minutes,
    enabled: !!state.mode,
    slots,
    call: candidate.stage === "booked" && candidate.interviewStart && candidate.interviewEnd
      ? { start: candidate.interviewStart.toISOString(), end: candidate.interviewEnd.toISOString() } : null,
    canMove: state.mode === "move",
    notice,
  };
}

const bookSchema = z.object({ start: z.iso.datetime(), move: z.boolean().optional() });

/**
 * The candidate books (or moves, once) a time. Google is read again first, outside the transaction; then the save runs
 * under a row lock and one lock for all staff interviews, so two people cannot take one time. The event and the email
 * follow after the save (`deliverStaffBooking`).
 */
export async function bookStaff(token: string, value: unknown, db: Database = getDb(), now = new Date()) {
  const input = bookSchema.parse(value);
  const start = new Date(input.start).getTime();
  const check = (opened: Opened) => {
    const { candidate } = opened;
    // A retry of the same click returns the booking it made.
    if (candidate.stage === "booked" && candidate.interviewStart?.getTime() === start) return "done" as const;
    const state = linkState(opened, now);
    if (state.mode === "book" && !input.move) return "ok" as const;
    if (state.mode === "move" && input.move) return "ok" as const;
    if (candidate.stage === "booked" && !input.move) throw new HiringError(409, "You already have a booked interview. Use Move this interview to change it.");
    throw new HiringError(409, state.notice ?? "This interview can no longer move through the link. Use the contact link in your email for help.");
  };
  const first = await open(db, token, now);
  if (check(first) === "done") return first.candidate;
  const read = await calendarBusy(db, first.role, now).catch((error) => {
    if (!(error instanceof HiringError)) throw error;
    throw new HiringError(503, "Interview times cannot be checked at the moment. Please try again later.");
  });
  return withDatabaseTransaction(db, async (tx) => {
    await tx.select({ id: s.hiringStaffCandidates.id }).from(s.hiringStaffCandidates).where(eq(s.hiringStaffCandidates.id, first.candidate.id)).for("update");
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('hiring-staff-interview',0))`);
    const latest = await open(tx, token, now);
    if (check(latest) === "done") return latest.candidate;
    const { candidate, role } = latest;
    const slot = staffSlots(read.dates, [...read.busy, ...(await othersHeld(tx, candidate.id, now))], now, role, candidate.linkExpiresAt!)
      .find((v) => new Date(v.start).getTime() === start);
    if (!slot || slot.start === candidate.interviewStart?.toISOString())
      throw new HiringError(409, "That interview time is no longer available. Choose another time.");
    const [saved] = await tx.update(s.hiringStaffCandidates).set({
      stage: "booked",
      attendanceConfirmedAt: null,
      interviewStart: new Date(slot.start),
      interviewEnd: new Date(slot.end),
      moved: !!input.move,
      // A move keeps the event (its time is patched); a new booking gets a new event.
      calendarEventId: input.move ? candidate.calendarEventId : staffEventId(candidate.id, candidate.invitedAt ?? now, new Date(slot.start)),
      calendarError: null,
      revision: candidate.revision + 1,
      updatedAt: now,
    }).where(eq(s.hiringStaffCandidates.id, candidate.id)).returning();
    return saved;
  });
}
