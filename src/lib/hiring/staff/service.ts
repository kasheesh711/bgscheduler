import { createHash } from "node:crypto";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { getDb, type Database } from "@/lib/db";
import * as s from "@/lib/db/schema";
import { withDatabaseTransaction } from "@/lib/db/transaction";
import { createOutboundEmailSender } from "@/lib/email/outbound";
import { ScheduleEmailRejection } from "@/lib/classrooms/schedule-email";
import { HiringError, runtimeWritesAllowed } from "../model";
import { settings } from "../service";
import { bookingToken } from "../tokens";
import { staffCancelledEmail, staffConfirmedEmail, staffInviteEmail } from "./emails";
import { deleteStaffEvent, staffCalendarStatus, writeStaffEvent } from "./google";
import { messageKey, STAFF_LINK_DAYS, staffActions, type StaffActionInput, type StaffMessageKind } from "./model";

type Candidate = typeof s.hiringStaffCandidates.$inferSelect;
type Role = typeof s.hiringStaffRoles.$inferSelect;

/** The candidate's booking link. Its expiry is stored to the second, so a new link ends every older one. */
export const staffLink = (id: string, expires: Date) =>
  new URL(`/hiring/book/${bookingToken(id, "staff-interview", expires)}`, process.env.APP_BASE_URL || "https://bgscheduler.vercel.app").toString();
const linkEnd = (now: Date) => new Date(Math.floor(now.getTime() / 1000) * 1000 + STAFF_LINK_DAYS * 86400_000);

function requireWrites() {
  if (!runtimeWritesAllowed()) throw new HiringError(503, "Hiring sends are switched off here (HIRING_WRITES_ENABLED).");
}

/**
 * One email, sent once. The key is unique, so a second click finds the row. Only a `pending` or `failed` row is claimed;
 * an `uncertain` answer from Gmail is never sent again by itself (the tutor rule): a person checks the Sent folder first.
 */
export async function sendStaffMessage(
  db: Database,
  message: { key: string; candidateId: string; kind: StaffMessageKind; to: string; email: { subject: string; text: string; html: string } },
) {
  requireWrites();
  await db.insert(s.hiringStaffMessages)
    .values({ key: message.key, candidateId: message.candidateId, kind: message.kind, toEmail: message.to, subject: message.email.subject })
    .onConflictDoNothing();
  const [claimed] = await db.update(s.hiringStaffMessages).set({ status: "sending", error: null })
    .where(and(eq(s.hiringStaffMessages.key, message.key), inArray(s.hiringStaffMessages.status, ["pending", "failed"])))
    .returning({ id: s.hiringStaffMessages.id });
  if (!claimed) return "skipped" as const;
  try {
    await createOutboundEmailSender("primary", { audience: "candidate", strictOutcome: true }).sendEmail({
      to: message.to, cc: [], ...message.email, idempotencyKey: message.key,
    });
    await db.update(s.hiringStaffMessages).set({ status: "sent", sentAt: new Date() }).where(eq(s.hiringStaffMessages.id, claimed.id));
    return "sent" as const;
  } catch (error) {
    const status = error instanceof ScheduleEmailRejection ? "failed" : "uncertain";
    await db.update(s.hiringStaffMessages)
      .set({ status, error: error instanceof Error ? error.message.slice(0, 300) : "Delivery needs review." })
      .where(eq(s.hiringStaffMessages.id, claimed.id));
    return status;
  }
}

async function load(db: Database, id: string) {
  const [row] = await db.select().from(s.hiringStaffCandidates)
    .innerJoin(s.hiringStaffRoles, eq(s.hiringStaffRoles.id, s.hiringStaffCandidates.roleId))
    .where(eq(s.hiringStaffCandidates.id, id));
  if (!row) throw new HiringError(404, "This candidate was not found.");
  return { candidate: row.hiring_staff_candidates, role: row.hiring_staff_roles };
}

/** Changes one candidate under a row lock, after checking that the action is allowed for the stage it has now. */
async function change(db: Database, id: string, action: ReturnType<typeof staffActions>[number] | null, now: Date,
  values: (row: Candidate) => Partial<Candidate>) {
  return withDatabaseTransaction(db, async (tx) => {
    const [row] = await tx.select().from(s.hiringStaffCandidates).where(eq(s.hiringStaffCandidates.id, id)).for("update");
    if (!row) throw new HiringError(404, "This candidate was not found.");
    if (action && !staffActions(row, now).includes(action))
      throw new HiringError(409, "This candidate changed. Reload the page.");
    const [saved] = await tx.update(s.hiringStaffCandidates)
      .set({ ...values(row), revision: row.revision + 1, updatedAt: now })
      .where(eq(s.hiringStaffCandidates.id, id)).returning();
    return { before: row, after: saved };
  });
}

const newLinkValues = (now: Date) => ({
  stage: "invited" as const, invitedAt: now, linkExpiresAt: linkEnd(now), moved: false,
  interviewStart: null, interviewEnd: null, calendarEventId: null, meetUrl: null, calendarError: null,
});

async function sendInvite(db: Database, candidate: Candidate, role: Role, rebook = false) {
  if (!candidate.linkExpiresAt) return "skipped" as const;
  return sendStaffMessage(db, {
    key: messageKey(candidate.id, "invite", candidate.linkExpiresAt),
    candidateId: candidate.id,
    kind: "invite",
    to: candidate.email,
    email: staffInviteEmail({ name: candidate.name, role: role.title, mode: role.mode, minutes: role.minutes,
      link: staffLink(candidate.id, candidate.linkExpiresAt), closes: candidate.linkExpiresAt, rebook }),
  });
}

/** The Google event id for one booking: new for each booking, the same through its move. */
export const staffEventId = (candidateId: string, start: Date) =>
  createHash("sha256").update(`hiring-staff:${candidateId}:${start.getTime()}`).digest("hex");

/**
 * After a booking (or a move) is saved: the calendar event, then the Confirmed or Moved email. Both can be run again
 * (Retry); the event read and the message key make the second run a no-op. The email waits for the event, as it
 * carries the Meet link. A failure is stored on the row for the tab, and the booking stays.
 */
export async function deliverStaffBooking(db: Database, id: string) {
  const { candidate, role } = await load(db, id);
  if (candidate.stage !== "booked" || !candidate.interviewStart || !candidate.interviewEnd || !candidate.calendarEventId) return;
  const { config } = await settings(db);
  let meetUrl = candidate.meetUrl;
  try {
    ({ meetUrl } = await writeStaffEvent(config.connectedEmail, candidate.calendarEventId, {
      title: `BeGifted interview: ${candidate.name} · ${role.title}`,
      description: `${role.title} interview, ${role.minutes} minutes${role.mode === "meet" ? " on Google Meet" : " at the office"}.\n\nCandidate: ${candidate.name}\nEmail: ${candidate.email}\nPhone: ${candidate.phone ?? "not recorded"}${candidate.seekApplicationId ? `\nSEEK ad: https://th.employer.seek.com/candidates/?jobid=${role.seekJobId}` : ""}`,
      start: candidate.interviewStart, end: candidate.interviewEnd, guests: role.calendars, meet: role.mode === "meet", location: config.location,
    }, db));
    await db.update(s.hiringStaffCandidates).set({ meetUrl, calendarError: null }).where(eq(s.hiringStaffCandidates.id, id));
  } catch (error) {
    const message = error instanceof HiringError ? error.message : "The calendar event could not be made.";
    if (!(error instanceof HiringError)) console.error("Staff interview event failed", error instanceof Error ? error.name : "UnknownError");
    await db.update(s.hiringStaffCandidates).set({ calendarError: message.slice(0, 300) }).where(eq(s.hiringStaffCandidates.id, id));
    return;
  }
  const kind = candidate.moved ? "moved" : "confirmed";
  await sendStaffMessage(db, {
    key: messageKey(id, kind, candidate.interviewStart),
    candidateId: id,
    kind,
    to: candidate.email,
    email: staffConfirmedEmail({
      name: candidate.name, role: role.title, start: candidate.interviewStart, end: candidate.interviewEnd, mode: role.mode,
      meetUrl, location: config.location, moved: candidate.moved,
      moveLink: candidate.moved || !candidate.linkExpiresAt ? null : staffLink(id, candidate.linkExpiresAt),
    }),
  });
}

/** One staff action from the tab. */
export async function staffAction(input: StaffActionInput, db: Database = getDb(), now = new Date()) {
  switch (input.action) {
    case "invite":
    case "newLink": {
      requireWrites();
      const { after } = await change(db, input.candidateId, input.action, now, () => newLinkValues(now));
      const { role } = await load(db, after.id);
      return { status: await sendInvite(db, after, role) };
    }
    case "inviteAll": {
      requireWrites();
      const rows = await db.select().from(s.hiringStaffCandidates)
        .where(and(eq(s.hiringStaffCandidates.roleId, input.roleId), eq(s.hiringStaffCandidates.stage, "new")));
      let sent = 0;
      const failed: string[] = [];
      for (const row of rows.filter((r) => staffActions(r, now).includes("invite"))) {
        try {
          if ((await staffAction({ action: "invite", candidateId: row.id }, db, now)).status === "sent") sent++;
          else failed.push(row.name);
        } catch {
          failed.push(row.name);
        }
      }
      return { sent, failed };
    }
    case "rebook":
    case "cancel": {
      const { candidate, role } = await load(db, input.candidateId);
      if (!staffActions(candidate, now).includes(input.action)) throw new HiringError(409, "This candidate changed. Reload the page.");
      const booked = candidate.stage === "booked";
      if (booked || input.action === "rebook") requireWrites();
      // The event goes first: if Google fails, nothing changes and the button can be pressed again.
      if (booked && candidate.calendarEventId) {
        const { config } = await settings(db);
        await deleteStaffEvent(config.connectedEmail, candidate.calendarEventId, db);
      }
      const { after } = await change(db, candidate.id, input.action, now, () =>
        input.action === "rebook" ? newLinkValues(now)
          // Cancel closes the link at once; the interview time stays for the record.
          : { stage: "cancelled", linkExpiresAt: now, calendarEventId: null, meetUrl: null, calendarError: null });
      if (input.action === "rebook") return { status: await sendInvite(db, after, role, true) };
      if (!booked || !candidate.interviewStart) return { status: "skipped" as const };
      return {
        status: await sendStaffMessage(db, {
          key: messageKey(candidate.id, "cancelled", candidate.interviewStart),
          candidateId: candidate.id, kind: "cancelled", to: candidate.email,
          email: staffCancelledEmail({ name: candidate.name, role: role.title, start: candidate.interviewStart }),
        }),
      };
    }
    case "result":
      await change(db, input.candidateId, "result", now, () => ({ stage: input.result, resultNote: input.note || null }));
      return { status: "saved" as const };
    case "retry": {
      requireWrites();
      const { candidate, role } = await load(db, input.candidateId);
      if (candidate.stage === "booked") await deliverStaffBooking(db, candidate.id);
      else if (candidate.stage === "invited") await sendInvite(db, candidate, role);
      else if (candidate.stage === "cancelled" && candidate.interviewStart)
        await sendStaffMessage(db, {
          key: messageKey(candidate.id, "cancelled", candidate.interviewStart),
          candidateId: candidate.id, kind: "cancelled", to: candidate.email,
          email: staffCancelledEmail({ name: candidate.name, role: role.title, start: candidate.interviewStart }),
        });
      return { status: "retried" as const };
    }
    case "saveRole": {
      const { config } = await settings(db);
      // An office ad in the tutor job list would be scored as tutors (design anti-goal).
      if (config.seekJobs.some((job) => job.jobId === input.role.seekJobId))
        throw new HiringError(409, "This SEEK job is a tutor ad. Office roles cannot use it.");
      const { id, ...values } = input.role;
      try {
        if (id) await db.update(s.hiringStaffRoles).set({ ...values, updatedAt: now }).where(eq(s.hiringStaffRoles.id, id));
        else await db.insert(s.hiringStaffRoles).values(values);
      } catch (error) {
        if (sqlState(error) === "23505") throw new HiringError(409, "Another role already has this SEEK job id.");
        throw error;
      }
      return { status: "saved" as const };
    }
    case "addCandidate": {
      try {
        await db.insert(s.hiringStaffCandidates).values({ ...input.candidate, phone: input.candidate.phone || null, seekApplicationId: null });
      } catch (error) {
        if (sqlState(error) === "23505") throw new HiringError(409, "This email is already on this role.");
        throw error;
      }
      return { status: "saved" as const };
    }
  }
}

const sqlState = (error: unknown) =>
  (error as { code?: string } | null)?.code ?? (error as { cause?: { code?: string } } | null)?.cause?.code;

/** The tab: each role with its candidates, and whether each calendar can be read now. */
export async function staffDashboard(db: Database = getDb(), now = new Date()) {
  const [roles, candidates, messages, { config }] = await Promise.all([
    db.select().from(s.hiringStaffRoles).orderBy(asc(s.hiringStaffRoles.title)),
    db.select().from(s.hiringStaffCandidates).orderBy(asc(s.hiringStaffCandidates.createdAt)),
    db.select().from(s.hiringStaffMessages).orderBy(asc(s.hiringStaffMessages.createdAt)),
    settings(db),
  ]);
  const calendars = [...new Set(roles.filter((r) => r.active).flatMap((r) => r.calendars))];
  const status = calendars.length ? await staffCalendarStatus(config.connectedEmail, calendars, db, now) : [];
  return {
    organizer: config.connectedEmail,
    writes: runtimeWritesAllowed(),
    calendars: status,
    roles: roles.map((role) => ({
      ...role,
      candidates: candidates.filter((c) => c.roleId === role.id).map((c) => {
        const own = messages.filter((m) => m.candidateId === c.id);
        return {
          id: c.id, name: c.name, email: c.email, phone: c.phone, seekApplicationId: c.seekApplicationId, inPrescreen: c.inPrescreen,
          stage: c.stage, linkExpiresAt: c.linkExpiresAt?.toISOString() ?? null, interviewStart: c.interviewStart?.toISOString() ?? null,
          moved: c.moved, calendarError: c.calendarError, resultNote: c.resultNote,
          actions: staffActions(c, now),
          messages: own.map((m) => ({ kind: m.kind, status: m.status, error: m.error, sentAt: m.sentAt?.toISOString() ?? null })),
          // Retry is for a failed email or a calendar error. An uncertain email is checked in admin@'s Sent folder first.
          retry: !!c.calendarError || own.some((m) => m.status === "failed"),
        };
      }),
    })),
  };
}
export type StaffDashboard = Awaited<ReturnType<typeof staffDashboard>>;

/**
 * The Mac worker's Prescreen read for one office ad. New people are added; after a complete read, a SEEK row of the role
 * that is not in Prescreen any more gets `in_prescreen = false` (Send skips it). Rows added by hand are not touched.
 */
export async function saveStaffPrescreen(
  db: Database,
  seekJobId: string,
  reads: { applicationId: string; name: string; email: string; phone: string | null }[],
  seenIds: string[],
) {
  const [role] = await db.select().from(s.hiringStaffRoles).where(eq(s.hiringStaffRoles.seekJobId, seekJobId));
  if (!role) throw new Error("No staff role has this SEEK job.");
  let added = 0;
  for (const read of reads) {
    const rows = await db.insert(s.hiringStaffCandidates)
      .values({ roleId: role.id, seekApplicationId: read.applicationId, name: read.name, email: read.email.trim().toLowerCase(), phone: read.phone })
      .onConflictDoNothing().returning({ id: s.hiringStaffCandidates.id });
    added += rows.length;
  }
  await db.update(s.hiringStaffCandidates)
    .set({ inPrescreen: seenIds.length ? inArray(s.hiringStaffCandidates.seekApplicationId, seenIds) : false })
    .where(and(eq(s.hiringStaffCandidates.roleId, role.id), sql`${s.hiringStaffCandidates.seekApplicationId} is not null`));
  return { added };
}

/** SEEK application ids already stored for a role, so the worker opens only new cards. */
export async function staffApplicationIds(db: Database, seekJobId: string) {
  const rows = await db.select({ id: s.hiringStaffCandidates.seekApplicationId }).from(s.hiringStaffCandidates)
    .innerJoin(s.hiringStaffRoles, eq(s.hiringStaffRoles.id, s.hiringStaffCandidates.roleId))
    .where(eq(s.hiringStaffRoles.seekJobId, seekJobId));
  return new Set(rows.flatMap((r) => (r.id ? [r.id] : [])));
}
