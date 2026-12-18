import { and, eq, gte, inArray, isNull, lt } from "drizzle-orm";
import type { Database } from "@/lib/db";
import { hiringBookings as b, hiringCandidates as c, hiringStaffCandidates as staff, hiringStaffRoles as roles } from "@/lib/db/schema";
import { withDatabaseTransaction } from "@/lib/db/transaction";
import { hiringEmail } from "./email";
import { HiringError, instant, localDate, runtimeWritesAllowed, shiftDate, type HiringConfig } from "./model";
import { audit, bangkok, enqueue, settings } from "./service";
import { bookingToken, readBookingToken } from "./tokens";
import { helpUrl } from "./contact";
import { sendStaffMessage } from "./staff/service";
import { messageKey } from "./staff/model";

const tomorrow = (now: Date) => shiftDate(localDate(now), 1);
const unavailable = () => new HiringError(409, "This appointment has changed or the confirmation window has closed.");
const label = { paper: "Paper test", mock: "Mock teaching", contract: "Contract signing", call: "Call" };

function active(kind: string, stage: string) {
  return kind === "contract" ? stage === "hired" : kind !== "call" && !["stopped", "rejected", "hired", "no_booking"].includes(stage);
}

// One arrival per visit and Bangkok date. A separate mock day has its own link.
export async function attendance(db: Database, token: string, confirm = false, now = new Date()) {
  const cap = readBookingToken(token, now);
  if (confirm && (!runtimeWritesAllowed() || !(await settings(db)).config.enabled))
    throw new HiringError(503, "Confirmations are temporarily paused.");
  return withDatabaseTransaction(db, async tx => {
    if (cap.kind === "staff-attendance") {
      const [row] = await tx.select().from(staff).where(eq(staff.id, cap.id)).for("update");
      if (row?.stage !== "booked" || !row.interviewStart || +row.interviewStart !== cap.exp * 1000 ||
          localDate(row.interviewStart) !== tomorrow(now)) throw unavailable();
      if (confirm && !row.attendanceConfirmedAt)
        await tx.update(staff).set({ attendanceConfirmedAt: now }).where(eq(staff.id, cap.id));
      return { title: "Office interview", when: bangkok(row.interviewStart), confirmed: confirm || !!row.attendanceConfirmedAt };
    }
    if (cap.kind !== "attendance") throw unavailable();
    const [booking] = await tx.select().from(b).where(eq(b.id, cap.id));
    if (!booking) throw unavailable();
    const [candidate] = await tx.select({ stage: c.stage }).from(c).where(eq(c.id, booking.candidateId)).for("update");
    const [row] = await tx.select().from(b).where(eq(b.id, cap.id)).for("update");
    if (row?.status !== "confirmed" || !active(row.kind, candidate.stage) || localDate(row.startTime) !== tomorrow(now)) throw unavailable();
    if (confirm && !row.evidence.attendanceConfirmedAt) {
      await tx.update(b).set({ evidence: { ...row.evidence, attendanceConfirmedAt: now.toISOString() } }).where(eq(b.id, row.id));
      await audit(tx, "candidate", "attendance-confirmed", row.candidateId, { bookingId: row.id });
    }
    return { title: label[row.kind], when: bangkok(row.startTime), confirmed: confirm || !!row.evidence.attendanceConfirmedAt };
  });
}

export async function requestAttendance(db: Database, config: HiringConfig, now = new Date()) {
  if (!runtimeWritesAllowed() || !config.enabled || !config.deliveryEnabled || now < instant(localDate(now), 9 * 60)) return;
  const start = instant(tomorrow(now), 0), end = instant(shiftDate(tomorrow(now), 1), 0);
  const mail = (name: string, title: string, time: Date, token: string, mockSubject?: string) => hiringEmail({
    mockSubject,
    name, category: "BeGifted Hiring", tone: "ink",
    subject: "Confirm tomorrow’s BeGifted visit online today",
    preheader: "Email replies do not confirm attendance. Open your visit page and select “I will attend tomorrow”.",
    title: "Confirm your visit online",
    paragraphs: [
      "Please confirm before midnight today (Bangkok time). An email reply will not confirm your visit.",
      "1. Open your visit page using the link below.",
      "2. Select “I will attend tomorrow” on that page. Look for “Attendance confirmed”.",
      "If you cannot attend, use “Send a request” on the same page instead.",
    ],
    actionFirst: true,
    details: [{ label: "Appointment", value: title }, { label: "Arrival (Bangkok)", value: bangkok(time) },
      { label: "Location", value: config.location }],
    action: { label: "Open my visit page", url: helpUrl(token) },
  });
  const rows = await db.select({ booking: b, name: c.name, email: c.email, stage: c.stage }).from(b)
    .innerJoin(c, eq(b.candidateId, c.id)).where(and(eq(b.status, "confirmed"), gte(b.startTime, start), lt(b.startTime, end),
      inArray(b.kind, ["paper", "mock", "contract"]))).orderBy(b.startTime);
  const seen = new Set<string>();
  for (const { booking, name, email, stage } of rows) {
    const visit = booking.visitId ?? booking.id;
    if (seen.has(visit)) continue;
    seen.add(visit);
    if (!email || !active(booking.kind, stage) || booking.evidence.attendanceConfirmedAt) continue;
    const title = booking.kind === "paper" && rows.some(r => r.booking.visitId === visit && r.booking.kind === "mock")
      ? "Paper test and mock teaching if you pass" : label[booking.kind];
    await enqueue(db, {
      key: `booking:${booking.id}:attendance`, bookingId: booking.id, candidateId: booking.candidateId, kind: "email",
      payload: { to: email, cc: [], attendance: true, ...(booking.kind === "contract" && { workflowStage: "hired" }),
        ...mail(name, title, booking.startTime, bookingToken(booking.id, "attendance", start),
          booking.kind === "mock" || (booking.kind === "paper" && booking.visitId) ? booking.subjects.join(", ") : undefined) },
    });
  }
  const office = await db.select({ person: staff }).from(staff).innerJoin(roles, eq(roles.id, staff.roleId))
    .where(and(eq(roles.mode, "onsite"), eq(staff.stage, "booked"), isNull(staff.attendanceConfirmedAt),
      gte(staff.interviewStart, start), lt(staff.interviewStart, end)));
  for (const { person } of office) {
    if (!person.interviewStart || !person.invitedAt) continue;
    await sendStaffMessage(db, {
      candidateId: person.id, kind: "attendance", to: person.email,
      key: messageKey(person.id, "attendance", person.invitedAt, person.interviewStart),
      email: mail(person.name, "Office interview", person.interviewStart, bookingToken(person.id, "staff-attendance", person.interviewStart)),
    });
  }
}
