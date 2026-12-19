import { signingFiles, verifySigningFiles } from "./signing-documents";
import { retireVisit } from "./retirement";
import { z } from "zod";
import { queueRecruitmentMock } from "./recruitment";
import { PRESTIGE_RULES } from "./prestige";
import { createHash, randomUUID } from "node:crypto";
import { fromZonedTime } from "date-fns-tz";
import { and, asc, desc, eq, getTableColumns, gt, gte, ilike, inArray, isNotNull, like, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb, type Database } from "@/lib/db";
import { withDatabaseTransaction } from "@/lib/db/transaction";
import * as s from "@/lib/db/schema";
import { weekendTestRooms } from "./rooms";
import { availableSlots, availableVisitSlots, callSlots, r1Slots, readLiveBusy, readWiseWindows, verifyLiveSlot, type LiveBusy } from "./availability";
import {
  baseConfigSchema,
  withSeekJobs,
  bookingSchema,
  CALL_DAY_END,
  CALL_DAY_START,
  CALL_LINK_DAYS,
  CALL_MINUTES,
  CONTRACT_HOLIDAYS,
  CONTRACT_MINUTES,
  contractTestAllowed,
  callBookingSchema,
  configRuleErrors,
  configSchema,
  HiringError,
  HR_CALENDAR,
  HR_CALL_KEY,
  instant,
  isVisitBooking,
  PRE_SCREEN_URL,
  SUBJECTS,
  portfolioPath,
  answersSchema,
  answersToPreScreen,
  normalizeSubjects,
  overlap,
  runtimeWritesAllowed,
  shiftDate,
  isDecided,
  localDate,
  rejectionSendAt,
  visitBookingSchema,
  ZONE,
  businessDates,
  type HiringConfig,
  type Stage,
  type Subject,
  mockCanFollow,
  VISIT_GAP_MINUTES,
} from "./model";
import {
  availabilityFraction,
  hardStops,
  preScreenPoints,
  highSchoolFraction,
  highSchoolMatch,
  profileParts,
  profileScore,
  workRightsPenalty,
  supportedVisitSubjects,
  topHiringSubject,
  meetsTimeRule,
  visitSubject,
  workRightsAccepted,
} from "./scoring";
import { googleConnectionStatus, readHrBusy } from "./google";
import { visitClashes } from "./head-schedule";
import { bookingToken, readBookingToken, VISIT_LINK_DAYS } from "./tokens";
import { storedResume } from "./resume-files";
import { portfolioUploaded } from "./portfolio";
import { blockingLimit, headWeekMocks, releaseQueue, type Funnel, type LimitName, type QueueHold } from "./limits";
import {
  callInviteSentAt,
  inviteRows,
  linkSentAt,
  lockQueue,
  callEntries,
  callQueue,
  formCandidates,
  onsiteEntries,
  onsiteRows,
  preScreenEntries,
  preScreenTotal,
  readLimitUsage,
  unsoftReject,
} from "./queue";
import { profileGate } from "./insights";
import { FUNNEL_AUDIT_ACTIONS, windowStart } from "./funnel";
import { headDayState, hiringMockWeek, weekWith } from "./rules";
import { attendanceAccessForEmail } from "@/lib/tutor-attendance/access";
import { attendanceConfig } from "@/lib/tutor-attendance/data";
import { saveAttendanceSettings } from "@/lib/tutor-attendance/service";
import { applicableSchedule, AttendanceError, weekSchema, type Week } from "@/lib/tutor-attendance/model";
import { headOverride, paperChecks } from "./paper-check";
import { checkRubric, sheetFor, RUBRIC_ITEMS, rubricNeedsCheck, rubricTotals, type MockRubric } from "./marking-sheet";
import { formatInTimeZone } from "date-fns-tz";
import { hiringEmail, TWO_DAY_STEPS, VISIT_BRING, VISIT_TIMES, VISIT_STEPS } from "./email";
import { profileDegree, type KnownDegree } from "./profile-degree";
import { listCandidate } from "./list-candidate";
import { parseWeekHours } from "./week-hours";
import { OFFER_TYPES, type OfferType } from "./offer-letters";
import { retestEmail, retestKey, retestScore, retestSubjects } from "./retest";
import type { OfferRow } from "./offer-rows";

export type Candidate = typeof s.hiringCandidates.$inferSelect;
export async function settings(db: Database = getDb()) {
  const [row] = await db
    .select()
    .from(s.hiringSettings)
    .where(eq(s.hiringSettings.id, "default"));
  // Reads use the shape without the cross-field rules, so a stored config that breaks one still loads.
  // The dashboard lists the problem, and `saveSettings` refuses to store it again.
  return { row, config: baseConfigSchema.parse(withSeekJobs(row?.config ?? {})) };
}
export async function audit(
  db: Database,
  actor: string,
  action: string,
  candidateId: string | null,
  detail: Record<string, unknown> = {},
) {
  await db.insert(s.hiringAudit).values({ actor, action, candidateId, detail });
}
export async function saveSettings(
  value: unknown,
  revision: number,
  actor: string,
  db: Database = getDb(),
) {
  const config = configSchema.parse(value);
  if (
    (config.enabled || config.deliveryEnabled) &&
    (!config.rubricApproved || !runtimeWritesAllowed())
  )
    throw new HiringError(
      409,
      "Approve the rubric and enable the production write gate before starting automation.",
    );
  if (
    config.enabled &&
    (!config.interviewers.length ||
      new Set(config.interviewers.map((i) => i.canonicalKey)).size !==
        config.interviewers.length)
  )
    throw new HiringError(
      400,
      "Choose distinct interviewers before enabling hiring.",
    );
  if (
    config.deliveryEnabled &&
    !(await googleConnectionStatus(config.connectedEmail, db)).connected
  )
    throw new HiringError(
      409,
      "Connect the organizer's Google Calendar before enabling messages.",
    );
  // An office ad in the tutor list would be imported, scored and emailed as tutors (staff hiring design, 30 Nov 2026).
  const jobIds = config.seekJobs.map((job) => job.jobId);
  const [office] = jobIds.length
    ? await db.select({ id: s.hiringStaffRoles.seekJobId }).from(s.hiringStaffRoles).where(inArray(s.hiringStaffRoles.seekJobId, jobIds))
    : [];
  if (office) throw new HiringError(409, `SEEK job ${office.id} is an office role in Staff hiring. A tutor ad cannot use it.`);
  return withDatabaseTransaction(db, async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext('hiring-settings'))`,
    );
    const current = await settings(tx);
    if ((current.row?.revision ?? 0) !== revision)
      throw new HiringError(409, "Settings changed. Refresh this page.");
    await tx
      .insert(s.hiringSettings)
      .values({
        id: "default",
        config,
        revision: revision + 1,
        updatedBy: actor,
      })
      .onConflictDoUpdate({
        target: s.hiringSettings.id,
        set: {
          config,
          revision: revision + 1,
          updatedBy: actor,
          updatedAt: new Date(),
        },
      });
    await audit(tx, actor, "settings", null, {
      revision: revision + 1,
      config,
    });
  });
}
const ATTENDANCE_ADMIN_NEEDED =
  "Changing this head's days also changes Tutor Attendance, which needs Tutor Attendance admin access. Ask an attendance admin to make the change.";
/**
 * Confirmed mocks with this head, from `from`, on a weekday the new week removes. The app moves none of them.
 * `iso` weekday: 1 is Monday, which is also the index of Monday in a Tutor Attendance week.
 */
async function visitsOnRemovedDays(db: Database, key: string, before: Week | null, after: Week, from: Date) {
  const removed = [1, 2, 3, 4, 5].filter((i) => before?.[i] && !after[i]);
  if (!removed.length) return 0;
  const rows = await db
    .select({ startTime: s.hiringBookings.startTime })
    .from(s.hiringBookings)
    .where(
      and(
        eq(s.hiringBookings.interviewerKey, key),
        eq(s.hiringBookings.kind, "mock"),
        eq(s.hiringBookings.status, "confirmed"),
        sql`${s.hiringBookings.startTime} >= ${from.toISOString()}::timestamptz`,
      ),
    );
  return rows.filter((r) => removed.includes(Number(formatInTimeZone(r.startTime, ZONE, "i")))).length;
}
/**
 * The count runs after the change is saved, so a failure here must not report an error for a change that saved.
 * It logs the error name only and returns null; the screen then asks staff to check Head schedules.
 */
async function countVisits(count: () => Promise<number>): Promise<number | null> {
  try {
    return await count();
  } catch (error) {
    console.error("Counting visits on a removed day failed", error instanceof Error ? error.name : "UnknownError");
    return null;
  }
}
/**
 * Saves one head's Monday to Friday days. `days[0]` is Monday. `revision` is the Hiring settings revision the screen
 * loaded, and a stale one gets a 409 on both paths.
 * Tito uses Hiring hours. Any other enrolled head goes through Tutor Attendance as a new schedule version from the next Bangkok day, with the actor in
 * its audit; that needs attendance admin. The new week is the version in force on that day, and a later version is
 * refused, because it would undo this change. Any other head gets a fallback week in Hiring settings and is not enrolled.
 * `affectedVisits` counts booked visits that now fall on a removed day. The app does not move them. It is null when the count failed.
 */
export async function saveHeadDays(
  key: string,
  days: boolean[],
  revision: number,
  actor: string,
  db: Database = getDb(),
  now = new Date(),
): Promise<{ revision: number; fallbackWeek?: Week; affectedVisits: number | null }> {
  if (days.length !== 5) throw new HiringError(400, "Choose Monday to Friday.");
  const current = await settings(db);
  const stale = () => new HiringError(409, "Settings changed. Refresh this page.");
  if (!current.row) throw new HiringError(409, "Save the rules and setup once before you change head days.");
  const target = current.config.interviewers.find((i) => i.canonicalKey === key);
  if (!target) throw new HiringError(404, "Head not found.");
  if (current.row.revision !== revision) throw stale();
  const [enrollment] = await db
    .select()
    .from(s.tutorAttendanceEnrollments)
    .where(eq(s.tutorAttendanceEnrollments.canonicalKey, key));

  const mockWeek = hiringMockWeek(target);
  if (mockWeek && enrollment && (!enrollment.active || (enrollment.endDate && enrollment.endDate < localDate(now))))
    throw new HiringError(409, "This head’s Tutor Attendance enrollment has ended.");
  if (!enrollment && !mockWeek && target.hoursFromWise)
    throw new HiringError(409, "This head's hours come from Wise. Change them in Wise, or untick Hours from Wise first.");
  if (!enrollment || mockWeek) {
    const saved = await withDatabaseTransaction(db, async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hiring-settings'))`);
      const fresh = await settings(tx);
      if (!fresh.row || fresh.row.revision !== revision) throw stale();
      const head = fresh.config.interviewers.find((i) => i.canonicalKey === key);
      if (!head) throw new HiringError(404, "Head not found.");
      const before = hiringMockWeek(head) ?? head.fallbackWeek ?? null;
      const fallbackWeek = weekSchema.parse(weekWith(days, before));
      const config = {
        ...fresh.config,
        interviewers: fresh.config.interviewers.map((i) => (i.canonicalKey === key ? { ...i, fallbackWeek } : i)),
      };
      await tx
        .update(s.hiringSettings)
        .set({ config, revision: revision + 1, updatedBy: actor, updatedAt: new Date() })
        .where(eq(s.hiringSettings.id, "default"));
      await audit(tx, actor, "head-days", null, { key, days, via: "hiring-settings", revision: revision + 1 });
      return { revision: revision + 1, fallbackWeek, before };
    });
    // After the commit: a failed read inside the transaction would have aborted it. A fallback week applies at once,
    // so every visit from now is checked.
    const affectedVisits = await countVisits(() => visitsOnRemovedDays(db, key, saved.before, saved.fallbackWeek, now));
    return { revision: saved.revision, fallbackWeek: saved.fallbackWeek, affectedVisits };
  }
  const effectiveFrom = shiftDate(localDate(now), 1);
  // A switched-off or finished enrollment still makes headOfficeWindow return no hours, so a fallback week would be ignored.
  if (!enrollment.active || (enrollment.endDate && enrollment.endDate < effectiveFrom))
    throw new HiringError(
      409,
      "This head's Tutor Attendance enrollment has ended, so Hiring cannot set days for them. Switch the enrollment back on in Tutor Attendance first.",
    );
  let affectedVisits: number | null = 0;
  try {
    const access = await attendanceAccessForEmail(actor, db);
    // Read the revision first: a change made while this runs then fails the revision check instead of passing it.
    const expectedRevision = (await attendanceConfig(db)).revision;
    const schedules = await db
      .select()
      .from(s.tutorAttendanceSchedules)
      .where(eq(s.tutorAttendanceSchedules.canonicalKey, key));
    // A version that starts later would take over from this one, and undo it.
    const later = schedules.find((v) => v.effectiveFrom > effectiveFrom);
    if (later)
      throw new HiringError(409, `Tutor Attendance has a schedule starting ${later.effectiveFrom}. Change it there.`);
    const base = applicableSchedule(effectiveFrom, key, schedules)?.week ?? null;
    const week = weekWith(days, base);
    await saveAttendanceSettings(
      access,
      {
        action: "schedule",
        canonicalKey: key,
        effectiveFrom,
        week,
        reason: `Changed in Hiring by ${actor}.`,
        expectedRevision,
      },
      db,
      now,
    );
    affectedVisits = await countVisits(() => visitsOnRemovedDays(db, key, base, week, instant(effectiveFrom, 0)));
  } catch (error) {
    if (!(error instanceof AttendanceError)) throw error;
    throw new HiringError(
      error.status,
      error.status === 403
        ? ATTENDANCE_ADMIN_NEEDED
        : error.code === "STALE_REVISION"
          ? "Tutor Attendance changed while you were saving. Refresh this page and try again."
          : error.message,
    );
  }
  // The attendance change is committed. A failed Hiring audit row must not turn that into an error.
  await audit(db, actor, "head-days", null, { key, days, via: "tutor-attendance" }).catch((error) =>
    console.error("Hiring audit for a head-days save failed", error instanceof Error ? error.name : "UnknownError"),
  );
  return { revision, affectedVisits };
}
export async function candidateById(db: Database, id: string) {
  const [row] = await db
    .select()
    .from(s.hiringCandidates)
    .where(eq(s.hiringCandidates.id, id));
  if (!row) throw new HiringError(404, "Candidate not found.");
  return row;
}
/** Returns false when the key already exists: nothing new was queued. */
export async function enqueue(
  db: Database,
  value: typeof s.hiringOutbox.$inferInsert,
) {
  const rows = await db
    .insert(s.hiringOutbox)
    .values(value)
    .onConflictDoNothing({ target: s.hiringOutbox.key })
    .returning({ id: s.hiringOutbox.id });
  return rows.length > 0;
}
/** A recorded paper pass opens the mock booking link. */
export async function inviteToMock(
  db: Database,
  candidate: Candidate,
  config: HiringConfig,
  key: string,
) {
  if (!candidate.email)
    throw new HiringError(409, "A verified application email is required.");
  const expiry = new Date(Date.now() + 14 * 86400000);
  const token = bookingToken(candidate.id, "mock", expiry);
  const url = new URL(
    `/hiring/book/${token}`,
    process.env.APP_BASE_URL || "https://bgscheduler.vercel.app",
  ).toString();
  const subjects = (candidate.paperWaiver ? [candidate.paperWaiver.subject] : candidate.paperPassedSubjects).join(", ");
  await enqueue(db, {
    key,
    candidateId: candidate.id,
    kind: "email",
    payload: {
      to: candidate.email,
      ...hiringEmail({
        subject: "BeGifted mock teaching invitation",
        preheader: "Book your onsite mock teaching session.",
        title: "Book your mock teaching session",
        tone: "ink",
        name: candidate.name,
        paragraphs: [
          candidate.paperWaiver ? `We waived your ${subjects} paper test. Please choose a time to teach onsite.` : `You passed your ${subjects} paper test. Please choose a time to teach onsite.`,
        ],
        details: [
          { label: "Subjects", value: subjects },
          { label: "Session", value: "1 hour for each subject" },
          { label: "Location", value: config.location },
        ],
        action: { label: "Book your session", url },
        mockSubject: subjects,
        after: ["Choose a weekday when your subject head is free. Our teachers have classes all weekend."],
      }),
      workflowStage: candidate.paperWaiver ? "mock_invited" : "paper_passed",
      ...(candidate.visitSubject ? { closeLoop: true } : {}),
    },
  });
  await db
    .update(s.hiringCandidates)
    .set({ inviteExpiresAt: expiry, updatedAt: new Date() })
    .where(eq(s.hiringCandidates.id, candidate.id));
}
/**
 * The "Next steps" email (Kevin, 22 Nov 2026): the form and the visit link together. The visit link books at once;
 * the answers never gate it (Kevin, 24 Nov 2026). `inviteExpiresAt` holds the link's second, and `inviteToVisit`
 * keeps it, so a later onsite invitation sends this same link.
 */
export async function inviteToPreScreen(db: Database, candidate: Candidate, now = new Date()) {
  if (!candidate.email)
    throw new HiringError(409, "A verified application email is required.");
  const expires = new Date((Math.floor(now.getTime() / 1000) + VISIT_LINK_DAYS * 86400) * 1000);
  const queued = await enqueue(db, {
    key: `${candidate.id}:pre-screen`,
    candidateId: candidate.id,
    kind: "email",
    // Day and week limits read this time, so it comes from the same clock as the limit check.
    createdAt: now,
    payload: {
      to: candidate.email,
      workflowStage: "pre_screen",
      ...preScreenEmail(candidate.name, candidate.email, false, visitLink(candidate.id, expires),
        // Not for a candidate whose HR interview took place and went well: for them the sentence would be false.
        !candidate.callReview?.good && !!(await callInviteSentAt(db, candidate.id))),
    },
  });
  if (queued)
    await db.update(s.hiringCandidates).set({ inviteExpiresAt: expires }).where(eq(s.hiringCandidates.id, candidate.id));
  return queued;
}
/**
 * New links are "two-day" (Kevin, 24 Nov 2026): the test, Monday to Sunday, and the final-round mock teaching on a later
 * day, Monday to Friday, booked together. A "visit" link sent earlier still books both on one day, and a "paper-visit"
 * the test only.
 */
export const visitLink = (id: string, expires: Date, kind: VisitLink["kind"] = "two-day") =>
  new URL(
    `/hiring/book/${bookingToken(id, kind, expires)}`,
    process.env.APP_BASE_URL || "https://bgscheduler.vercel.app",
  ).toString();
export const callLink = (id: string, expires: Date) =>
  new URL(
    `/hiring/book/${bookingToken(id, "call", expires)}`,
    process.env.APP_BASE_URL || "https://bgscheduler.vercel.app",
  ).toString();
/**
 * The invitation to book R1: HR Interview (Kevin, 22 Nov 2026: thank and congratulate the candidate, and show the
 * process). It holds no times: the page reads HR's calendar when it opens.
 */
export const callInviteEmail = (input: { name: string; url: string; reminder?: boolean }) =>
  hiringEmail({
    subject: input.reminder ? "Reminder: book your R1: HR Interview with BeGifted" : "Congratulations! Book your R1: HR Interview with BeGifted",
    preheader: input.reminder
      ? `Your R1 interview is still open to book: a ${CALL_MINUTES}-minute Google Meet with our HR team.`
      : `You are through to R1: a ${CALL_MINUTES}-minute Google Meet with our HR team. Choose a time.`,
    title: input.reminder ? "Your R1 interview is still open to book" : "Congratulations! You are through to R1",
    name: input.name,
    paragraphs: [
      input.reminder
        ? "We invited you to R1: HR Interview for the BeGifted tutor role, and we do not have a booking from you yet. Your place is still open."
        : "Thank you for your application to become a BeGifted tutor. Congratulations: your application stood out, and we invite you to R1: HR Interview.",
      `R1 is a ${CALL_MINUTES}-minute video call on Google Meet with our HR team. Please choose a time that suits you.`,
    ],
    details: [
      { label: "Interview", value: "R1: HR Interview" },
      { label: "Format", value: `${CALL_MINUTES} minutes, Google Meet video call` },
      { label: "Times", value: "Monday to Friday, 13:15–18:00 (Bangkok time)" },
      { label: "Link closes", value: `${CALL_LINK_DAYS} days after this email` },
    ],
    action: { label: "Book your R1 interview", url: input.url },
    hero: "r1",
    process: 1,
    after: [
      "After you book, Google Calendar sends you an invitation with the Google Meet link. The booking page also asks for a phone number, which we use only if the video call fails.",
    ],
  });
/**
 * Queues the call booking link, once per candidate. `workflowStage` cancels it if the candidate leaves `new` before it
 * is sent, and a SEEK contact or a stop cancels it while it waits, like any other invitation.
 */
export async function inviteToCall(db: Database, candidate: Candidate, now = new Date(), reminder = false) {
  if (!candidate.email)
    throw new HiringError(409, "A verified application email is required.");
  // The reminder holds a new link with a full life. The first link stays valid until its own end.
  const expires = new Date((Math.floor(now.getTime() / 1000) + CALL_LINK_DAYS * 86400) * 1000);
  return enqueue(db, {
    key: `${candidate.id}:call-invite${reminder ? "-reminder" : ""}`,
    candidateId: candidate.id,
    kind: "email",
    // The day limit reads this time, so it comes from the same clock as the limit check.
    createdAt: now,
    payload: {
      to: candidate.email,
      workflowStage: "new",
      ...callInviteEmail({ name: candidate.name, url: callLink(candidate.id, expires), reminder }),
    },
  });
}
/**
 * The form invitation and its reminder. With a visit link it is the "Next steps" email: answer the questions, then book
 * the test and the mock teaching on that link. A form sent before 22 Nov 2026 has no visit link.
 * `hrLeft` is for a candidate who got a link to the old R1: HR Interview (Kevin, 24 Nov 2026: say that the HRBP is no
 * longer available, thank the candidate for their patience and apologise).
 */
export const preScreenEmail = (name: string, email: string, reminder: boolean, visitUrl?: string, hrLeft = false) =>
  visitUrl
    ? hiringEmail({
        subject: reminder
          ? "Reminder: answer your BeGifted pre-screening questions"
          : "Next steps: your BeGifted pre-screening questions and onsite visit",
        preheader: "Answer a few questions, then book your test and your mock teaching on one page.",
        hero: "next",
        title: reminder ? "Your questions are still open" : "Here are your next steps",
        name,
        paragraphs: reminder
          ? [
              "Please finish the questions to book your test and mock teaching.",
            ]
          : hrLeft
            ? [
                "Thank you for your interest in joining BeGifted, and for your patience.",
                "Our HR Business Partner is no longer available because of emergency circumstances, so there is no HR interview. Your link to book the HR interview is closed. We sincerely apologise for the inconvenience.",
                "The good news is that you go directly to the next steps: a subject test and a final-round mock teaching interview at BeGifted.",
              ]
            : ["Please prepare your lesson before the test."],
        details: [
          { label: "Questions", value: "About 5–7 minutes" },
          { label: "Paper", value: "2 hours, Monday to Sunday" },
          { label: "If you pass", value: "1 hour of mock teaching, Monday to Friday" },
        ],
        // One page holds the questions and the booking (Kevin, 24 Nov 2026), so the email has one button.
        action: { label: "Answer the questions and book", url: visitUrl },
        mockSubject: "your chosen subject",
        after: [
          "Tell us which subject you want to be tested on. Then you choose your two times on the same page. Book the test first, and the mock teaching on the same day or a later day.",
        ],
      })
    : hiringEmail({
        subject: reminder ? "Reminder: BeGifted tutor pre-screening questionnaire" : "BeGifted tutor pre-screening questionnaire",
        preheader: "A short questionnaire, about 5–7 minutes.",
        title: reminder ? "Your questionnaire is still open" : "Your pre-screening questionnaire",
        name,
        paragraphs: [
          reminder
            ? "We have not yet received your pre-screening questionnaire. If you are still interested in joining BeGifted, please complete it."
            : "Thank you for your interest in joining BeGifted. Please complete our short pre-screening questionnaire.",
        ],
        details: [
          { label: "Use this email", value: email },
          { label: "Time needed", value: "About 5–7 minutes" },
        ],
        action: { label: "Open the questionnaire", url: PRE_SCREEN_URL },
        after: reminder ? [] : ["We will contact you after reviewing your response."],
      });
/** The onsite visit invitation and its reminder. */
export const visitInviteEmail = (input: { name: string; subject: string; url: string; location: string; expireDays?: number }) =>
  hiringEmail({
    subject: input.expireDays === undefined ? "Reminder: book your BeGifted onsite visit" : "BeGifted onsite visit invitation",
    preheader: `Book your test and your mock teaching for ${input.subject}.`,
    title: input.expireDays === undefined ? "Choose your two times" : "Book your test and mock teaching",
    tone: "ink",
    name: input.name,
    paragraphs: [
      input.expireDays === undefined
        ? "Please book both times and prepare your lesson before the test."
        : "Please book both times together. Prepare your lesson before the test.",
    ],
    details: [
      { label: "Subject", value: input.subject },
      ...VISIT_TIMES,
      { label: "Location", value: input.location },
      ...(input.expireDays === undefined ? [] : [{ label: "Link closes", value: `${input.expireDays} days after this email` }]),
    ],
    action: { label: "Book your two times", url: input.url },
    steps: TWO_DAY_STEPS,
    list: VISIT_BRING,
    mockSubject: input.subject,
    after: ["Choose a weekday when your subject head is free. Our teachers have classes all weekend."],
  });
const withHelp = (text: string) => `${text} Use the contact link in your email for help.`;
const DAY = 86400000;
const LIMIT_TEXT: Record<LimitName, string> = {
  perDay: "per day",
  perWeek: "per week",
  waiting: "waiting for reply",
  unbooked: "invited, not booked",
  perSubject: "open per subject",
};
// A candidate at any other stage already holds an invitation, is stopped, or stays on the old flow.
// `new` here is a response scored by the backfill, which changes no stage.
// `stopped` is an earlier response a person chooses to invite. No queue reads `new` or `stopped`, so only a click reaches them.
const INVITABLE: Stage[] = ["new", "pre_screen", "no_reply", "review", "no_booking", "stopped"];
/**
 * The one gate for every onsite invitation, from a release or a click. It takes the queue lock and reads the limits
 * itself, so the two cannot both use the last place. Call it inside a transaction, before locking the candidate row:
 * the lock order is queue, then candidate.
 */
export async function inviteToVisit(
  tx: Database,
  candidate: Candidate,
  config: HiringConfig,
  key: string,
  now = new Date(),
  // A repeat to someone already invited. They hold a place already, so the limits do not stop it.
  resend = false,
) {
  await lockQueue(tx);
  const [c] = await tx
    .select()
    .from(s.hiringCandidates)
    .where(eq(s.hiringCandidates.id, candidate.id))
    .for("update");
  if (!c) throw new HiringError(404, "Candidate not found.");
  if (!INVITABLE.includes(c.stage) && !(resend && c.stage === "onsite_invited"))
    throw new HiringError(409, "This candidate cannot get an onsite invitation at this stage.");
  if (!c.email)
    throw new HiringError(409, "A verified application email is required.");
  // After a visit (cancel, no-show, No booking) the new link keeps that visit's subject: the pre-screen never gates
  // booking (Kevin, 24 Nov 2026), and a candidate may have booked on a Next steps link without passing answers.
  const again = c.stage === "no_booking" ? c.visitSubject : null;
  if (!again) {
    if (!c.preScreen || !c.preScreenAssessment)
      throw new HiringError(409, "The pre-screen response has no score yet.");
    const { stops } = hardStops(
      c.preScreen,
      c.workRightsAnswer,
      normalizeSubjects(c.preScreen.subjects),
      config,
    );
    if (stops.length) throw new HiringError(409, stops.join(" "));
    const supported = supportedVisitSubjects(c.preScreen, c.workRightsAnswer, config);
    if (!topHiringSubject(supported, config.subjectPriority))
      throw new HiringError(409, "No supported subject is open for hiring.");
    if (!visitSubject(c.preScreen, c.workRightsAnswer, config))
      throw new HiringError(409, `No head is set for the subject: ${supported.join(", ")}.`);
  }
  const subject = again ?? visitSubject(c.preScreen!, c.workRightsAnswer, config)!;
  const limit = resend ? null : blockingLimit("onsite", subject, await readLimitUsage(tx, "onsite", now), config);
  if (limit)
    throw new HiringError(409, `The onsite limit "${LIMIT_TEXT[limit]}" is full. Raise the number to send more.`);
  // The "Next steps" email already gave this candidate a visit link. Keep its second, so that link now books the visit,
  // but only while it outlasts the whole onsite window: a shorter link would show few times and expire early.
  const kept =
    !resend &&
    ["pre_screen", "no_reply"].includes(c.stage) &&
    c.inviteExpiresAt &&
    c.inviteExpiresAt.getTime() >= now.getTime() + config.onsiteFollowUp.expireDays * DAY
      ? c.inviteExpiresAt
      : null;
  const expires = kept ?? new Date(
    (Math.floor(now.getTime() / 1000) + VISIT_LINK_DAYS * 86400) * 1000,
  );
  const revision = c.revision + 1;
  const queued = await enqueue(tx, {
    key,
    candidateId: c.id,
    kind: "email",
    createdAt: now,
    payload: {
      to: c.email,
      workflowStage: "onsite_invited",
      // The follow-up reminder for this link uses this number, so a later change to the row cannot send a second one.
      revision,
      ...(resend ? { resend: true } : {}),
      ...visitInviteEmail({
        name: c.name,
        subject,
        url: visitLink(c.id, expires),
        location: config.location,
        expireDays: config.onsiteFollowUp.expireDays,
      }),
    },
  });
  if (!queued)
    throw new HiringError(
      409,
      "This invitation was already queued or sent. Use Send new link after a cancel, a no-show or No booking.",
    );
  await tx
    .update(s.hiringCandidates)
    .set({
      stage: "onsite_invited",
      visitSubject: subject,
      inviteExpiresAt: expires,
      revision,
      updatedAt: now,
    })
    .where(eq(s.hiringCandidates.id, c.id));
  return subject;
}
/** Longer than the route's 300 seconds, so a live run is never taken for a dead one. */
export const MARKING_STUCK_AFTER_MS = 6 * 60_000;
/**
 * Results, the paper library and this month's marking cost. The AI's first answer stays on the server.
 * shortcut: full marks go in every dashboard read. Fetch them on panel open if papers near 400, the 4.5 MB response limit.
 */
async function assessmentData(db: Database, now: Date) {
  const monthStart = fromZonedTime(`${localDate(now).slice(0, 7)}-01T00:00:00`, ZONE);
  const [papers, mocks, decisions, library, [spent = { usd: 0, unknown: 0 }]] = await Promise.all([
    db.select().from(s.hiringPaperResults).orderBy(asc(s.hiringPaperResults.subject)),
    db.select().from(s.hiringMockResults).orderBy(asc(s.hiringMockResults.subject)),
    db.select().from(s.hiringDecisions).orderBy(desc(s.hiringDecisions.createdAt)),
    db
      .select({
        id: s.hiringAssessmentFiles.id,
        kind: s.hiringAssessmentFiles.kind,
        subject: s.hiringAssessmentFiles.subject,
        name: s.hiringAssessmentFiles.name,
        // The run sheet offers only a ready paper.
        status: s.hiringAssessmentFiles.status,
        createdAt: s.hiringAssessmentFiles.createdAt,
      })
      .from(s.hiringAssessmentFiles)
      .where(eq(s.hiringAssessmentFiles.active, true)),
    // Each model call writes one audit row, so a repeat of a paper still counts.
    db
      .select({
        usd: sql<number>`coalesce(sum((${s.hiringAudit.detail}->>'costUsd')::float), 0)::float`,
        unknown: sql<number>`(count(*) filter (where ${s.hiringAudit.detail}->>'costUsd' is null))::int`,
      })
      .from(s.hiringAudit)
      .where(and(eq(s.hiringAudit.action, "assessment-ai-call"), gte(s.hiringAudit.createdAt, monthStart))),
  ]);
  return {
    papers: papers.map((row) => ({ ...row, aiMarks: undefined, stuck: row.status === "marking" && now.getTime() - row.updatedAt.getTime() > MARKING_STUCK_AFTER_MS })),
    mocks: mocks.map((row) => ({ ...row, aiRubric: undefined, stuck: row.status === "marking" && now.getTime() - row.updatedAt.getTime() > MARKING_STUCK_AFTER_MS })),
    decisions,
    library,
    // A provider can leave the cost out, and then the total is only a floor.
    markingSpend: { usd: spent.usd, complete: spent.unknown === 0 },
  };
}

// The dashboard never reads the profile text (5.5 MB over all rows). It only needs to know if there is any.
const { profileText, ...candidateColumns } = getTableColumns(s.hiringCandidates);
/** Not-blank text, as JS `.trim()` sees it: ASCII space and the Unicode spaces it also strips (NBSP, U+FEFF, U+3000…). Listed, so the Postgres locale cannot change it. */
export const NOT_BLANK_PATTERN = "[^\\t\\n\\v\\f\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]";
const candidateSummary = { ...candidateColumns, hasSourceText: sql<boolean>`${profileText} ~ ${NOT_BLANK_PATTERN}` };

function dashboardCandidate(c: Omit<Candidate, "profileText"> & { hasSourceText: boolean }, config: HiringConfig, callInvited: boolean, callBooked: boolean) {
  const parts = c.preScreenAssessment && c.preScreen ? preScreenPoints(c.preScreenAssessment, config.preScreenWeights,
    c.universityAssessment?.fraction ?? 0, availabilityFraction(c.preScreen)) : null;
  const penalty = workRightsPenalty(c.workRightsAnswer, config);
  return {
    ...c,
    queueManual: !!c.queueManual,
    workRightsConfirmed: undefined,
    resumePath: undefined,
    resumeSha256: undefined,
    resumeState: (c.resumePath ? "available" : c.resumeStoredAt ? "deleted" : "none") as "available" | "deleted" | "none",
    profileScore: c.profileAssessment ? profileScore(c.profileAssessment, config.profileWeights,
      c.universityAssessment?.fraction ?? 0, penalty, highSchoolFraction(c.profileAssessment, config)) : null,
    highSchool: highSchoolMatch(c.profileAssessment?.schools, config.highSchools),
    preScreenScore: parts?.total ?? null,
    preScreenParts: parts,
    workRightsPenalty: penalty,
    workRightsAccepted: workRightsAccepted(c.workRightsAnswer, config.acceptedWorkRights),
    callInvited,
    callBooked,
  };
}

type ListCandidate = ReturnType<typeof listCandidate<ReturnType<typeof dashboardCandidate>>>;

export function searchHiringCandidates(db: Database, query: string) {
  const { id, name, email, visitSubject } = s.hiringCandidates;
  const value = query.replace(/[\\%_]/g, "\\$&");
  return db.select({ id, name, email, visitSubject }).from(s.hiringCandidates)
    .where(or(ilike(name, `%${value}%`), ilike(email, `%${value}%`)))
    .orderBy(desc(sql<boolean>`coalesce(${email} ilike ${value}, false)`), desc(ilike(name, `${value}%`)), asc(name), asc(id))
    .limit(25);
}

export async function hiringCandidateRecord(db: Database, id: string) {
  const b = s.hiringBookings;
  const [[candidate], { config }, sentAt, booked] = await Promise.all([
    db.select(candidateSummary).from(s.hiringCandidates).where(eq(s.hiringCandidates.id, id)),
    settings(db),
    callInviteSentAt(db, id),
    db.select({ id: b.id }).from(b).where(and(eq(b.candidateId, id), eq(b.kind, "call"), eq(b.status, "confirmed"))).limit(1),
  ]);
  if (!candidate) throw new HiringError(404, "Candidate not found.");
  return dashboardCandidate(candidate, config, !!sentAt, booked.length > 0);
}

/** No link secret means no head links. The dashboard must still load. */
function briefPaths(bookings: { id: string; kind: string; status: string; endTime: Date }[], now: Date): Record<string, string> {
  try {
    return Object.fromEntries(
      bookings
        .filter((b) => b.kind === "mock" && b.status === "confirmed" && b.endTime.getTime() > now.getTime() - BRIEF_DAYS * 86400000)
        .map((b) => [b.id, new URL(briefLink(b)).pathname]),
    );
  } catch (error) {
    if (error instanceof HiringError) return {};
    throw error;
  }
}

export async function approvedOffers(db: Database): Promise<OfferRow[] | null> {
  const d = s.hiringDecisions;
  const c = s.hiringCandidates;
  const o = s.hiringOutbox;
  const b = s.hiringBookings;
  const a = s.hiringAudit;
  const form = s.hiringOnboarding;
  const packet = alias(a, "offer_packet");
  const read = async <T>(source: string, query: PromiseLike<T>) => {
    try {
      return await query;
    } catch (error) {
      console.error(`Hiring dashboard could not read ${source}`, error instanceof Error ? error.name : "UnknownError");
      return null;
    }
  };
  const decisions = await read("approved offers", db.select({
    decisionId: d.id, candidateId: c.id, name: c.name, visitSubject: c.visitSubject, subjects: c.subjects, key: d.outboxKey,
  }).from(d).innerJoin(c, eq(c.id, d.candidateId))
    .where(and(eq(d.status, "sent"), eq(d.decision, "hire"), eq(c.stage, "hired"))).orderBy(desc(d.createdAt)));
  if (!decisions?.length) return decisions && [];

  const keys = decisions.flatMap(({ key }) => key ? [key] : []);
  const candidates = [...new Set(decisions.map(({ candidateId }) => candidateId))];
  const decisionIds = decisions.map(({ decisionId }) => decisionId);
  const [emails, bookings, forms, types, directTypes, pdfs] = await Promise.all([
    read("offer emails", db.select({ key: o.key, status: o.status, sentAt: o.sentAt }).from(o)
      .where(and(eq(o.kind, "email"), inArray(o.key, keys)))),
    read("contract bookings", db.select({ candidateId: b.candidateId, evidence: b.evidence, startTime: b.startTime, endTime: b.endTime })
      .from(b).where(confirmedContractBooking(inArray(b.candidateId, candidates))).orderBy(asc(b.startTime))),
    read("onboarding dates", db.select({ candidateId: form.candidateId, decisionId: form.decisionId, submittedAt: form.submittedAt })
      .from(form).where(inArray(form.decisionId, decisionIds))),
    read("approved offer types", db.select({
      key: sql<string>`${a.detail}->>'key'`, type: sql<OfferType | null>`${packet.detail}->>'offerType'`,
    }).from(a).innerJoin(packet, and(eq(packet.candidateId, a.candidateId), eq(packet.action, "final-review-packet"),
      sql`${packet.id}::text = ${a.detail}->>'packetId'`))
      .where(and(eq(a.action, "final-review-signed"), inArray(sql`${a.detail}->>'key'`, keys)))),
    // Older direct hires share the same database transaction timestamp with their audit row.
    read("direct hire offer types", db.select({
      decisionId: d.id, type: sql<OfferType | null>`min(${a.detail}->>'offer')`,
    }).from(d).innerJoin(a, and(eq(a.candidateId, d.candidateId),
      sql`case when ${a.detail} ? 'decisionId' then ${a.detail}->>'decisionId' = ${d.id}::text else ${a.createdAt} = ${d.createdAt} end`,
      eq(a.action, "head-decision"), sql`${a.detail}->>'decision' = 'hire'`, sql`${a.detail} ? 'offer'`))
      .where(inArray(d.id, decisionIds)).groupBy(d.id).having(sql`count(*) = 1`)),
    read("signed contracts", (async () => {
      const [{ list }, { signedContractPath }] = await Promise.all([import("@vercel/blob"), import("./contract-templates")]);
      const paths = new Map(candidates.map((id) => [signedContractPath(id), id]));
      const samplePath = signedContractPath("");
      const prefix = samplePath.slice(0, samplePath.lastIndexOf("/") + 1);
      const dates = new Map<string, string>();
      const abortSignal = AbortSignal.timeout(2_000);
      let cursor: string | undefined;
      do {
        const page = await list({ prefix, cursor, abortSignal });
        for (const blob of page.blobs) {
          const id = paths.get(blob.pathname);
          if (id) dates.set(id, blob.uploadedAt.toISOString());
        }
        cursor = page.cursor;
      } while (cursor && dates.size < paths.size);
      return dates;
    })()),
  ]);
  const emailByKey = new Map(emails?.map((email) => [email.key, email]));
  const bookingByCandidate = new Map(bookings?.map((booking) => [booking.candidateId, booking]));
  const formByDecision = new Map(forms?.map((entry) => [entry.decisionId, entry]));
  const typeByKey = new Map(types?.map((entry) => [entry.key, entry.type]));
  const typeByDecision = new Map(directTypes?.map((entry) => [entry.decisionId, entry.type]));
  return decisions.map(({ candidateId, decisionId, name, visitSubject, subjects, key }) => {
    const email = key ? emailByKey.get(key) : undefined;
    const type = key && typeByKey.has(key) ? typeByKey.get(key) : typeByDecision.get(decisionId);
    const offerType = type && OFFER_TYPES.includes(type) ? type : null;
    const booking = bookingByCandidate.get(candidateId);
    const form = formByDecision.get(decisionId);
    return {
      candidateId, decisionId, outboxKey: key, name, subject: visitSubject ?? subjects[0] ?? null,
      emailStatus: email?.status ?? null, sentAt: email?.sentAt?.toISOString() ?? null, offerType,
      booking: booking ? { start: booking.startTime.toISOString(), end: booking.endTime.toISOString(),
        documents: booking.evidence.decisionId === decisionId ? signingFiles.parse(booking.evidence.documents).map(f => f.kind) : undefined,
        ...(booking.evidence.attendanceConfirmedAt ? { attendanceConfirmed: true } : {}) } : null,
      uploadedAt: pdfs?.get(candidateId) ?? null,
      submittedAt: form?.candidateId === candidateId ? form.submittedAt.toISOString() : null,
      unknown: { email: emails === null, offerType: !offerType, booking: !bookings, pdf: !pdfs, form: !forms },
    };
  });
}

export async function dashboard(db: Database = getDb()) {
  const now = new Date();
  const c = s.hiringCandidates;
  const b = s.hiringBookings;
  const visitKinds = ["paper", "mock"] as const;
  const candidateOrder = [desc(c.updatedAt), asc(c.id)];
  const bookingOrder = [desc(b.startTime), asc(b.id)];
  const recentCandidates = db.$with("recent_candidates").as(db.select({ id: c.id }).from(c).orderBy(...candidateOrder).limit(2000));
  const recentBookings = db.$with("recent_bookings").as(db.select({ id: b.id }).from(b).orderBy(...bookingOrder).limit(2000));
  // Every read here is independent, so they go in one wave. Only visitClashes and the onsite entries wait for this one.
  const [
    { row, config },
    candidateRows,
    bookingRows,
    outbox,
    contacts,
    groups,
    auditRows,
    preScreenUsage,
    onsiteUsage,
    forms,
    enrollments,
    schedules,
    inviteOutbox,
    assessment,
    funnelAudit,
    onsiteRead,
    headDecisionRows,
    paperCheckRows,
    packetRows,
    offers,
  ] = await Promise.all([
    settings(db),
    // Older records are available in assessment lookup without changing the rows used by other views.
    db.with(recentCandidates)
      .select({ ...candidateSummary, recent: sql<boolean>`${recentCandidates.id} is not null` })
      .from(c)
      .leftJoin(recentCandidates, eq(c.id, recentCandidates.id))
      .where(or(
        isNotNull(recentCandidates.id),
        inArray(c.id, db.select({ id: b.candidateId }).from(b).where(inArray(b.kind, visitKinds))),
        inArray(c.id, db.select({ id: s.hiringPaperResults.candidateId }).from(s.hiringPaperResults)),
        inArray(c.id, db.select({ id: s.hiringMockResults.candidateId }).from(s.hiringMockResults)),
      ))
      .orderBy(...candidateOrder),
    db.with(recentBookings)
      .select({ ...getTableColumns(b), recent: sql<boolean>`${recentBookings.id} is not null` })
      .from(b)
      .leftJoin(recentBookings, eq(b.id, recentBookings.id))
      .where(or(isNotNull(recentBookings.id), inArray(b.kind, visitKinds)))
      .orderBy(...bookingOrder),
    db
      .select({
        id: s.hiringOutbox.id,
        key: s.hiringOutbox.key,
        candidateId: s.hiringOutbox.candidateId,
        kind: s.hiringOutbox.kind,
        status: s.hiringOutbox.status,
        error: s.hiringOutbox.error,
        sentAt: s.hiringOutbox.sentAt,
        // Never select the payload: it holds the email body.
        workflowStage: sql<string | null>`${s.hiringOutbox.payload}->>'workflowStage'`,
      })
      .from(s.hiringOutbox)
      .orderBy(desc(s.hiringOutbox.createdAt))
      .limit(4000),
    db.select().from(s.tutorContacts).where(eq(s.tutorContacts.active, true)),
    db.select().from(s.progressLineGroups),
    db
      .select()
      .from(s.hiringAudit)
      .where(ne(s.hiringAudit.action, "final-review-packet"))
      .orderBy(desc(s.hiringAudit.createdAt))
      .limit(50),
    // The meters and the queue notes read the same counts and the same release function the worker uses. Postgres only.
    readLimitUsage(db, "pre_screen", now),
    readLimitUsage(db, "onsite", now),
    // One read for the call queue and the form queue.
    formCandidates(db),
    db.select().from(s.tutorAttendanceEnrollments),
    db.select().from(s.tutorAttendanceSchedules),
    db
      .select({
        key: s.hiringOutbox.key,
        candidateId: s.hiringOutbox.candidateId,
        status: s.hiringOutbox.status,
        error: s.hiringOutbox.error,
        sentAt: s.hiringOutbox.sentAt,
      })
      .from(s.hiringOutbox)
      .where(
        sql`${s.hiringOutbox.key} = ${s.hiringOutbox.candidateId}::text || ':pre-screen' or ${s.hiringOutbox.key} = ${s.hiringOutbox.candidateId}::text || ':call-invite' or ${s.hiringOutbox.key} like ${s.hiringOutbox.candidateId}::text || ':visit-invite%' or ${s.hiringOutbox.key} like ${s.hiringOutbox.candidateId}::text || ':result:%'`,
      )
      .orderBy(desc(s.hiringOutbox.createdAt)),
    assessmentData(db, now),
    db
      .select({ candidateId: s.hiringAudit.candidateId, action: s.hiringAudit.action, at: s.hiringAudit.createdAt })
      .from(s.hiringAudit)
      // The funnel counts only people first seen in its window, and their events come after that.
      .where(
        and(
          inArray(s.hiringAudit.action, FUNNEL_AUDIT_ACTIONS),
          gte(s.hiringAudit.createdAt, new Date(windowStart(now))),
        ),
      ),
    // The onsite reads need no config; only the gate below does.
    onsiteRows(db),
    // Head decisions, newest first. The role screens show the newest one for each candidate.
    db
      .select({ candidateId: s.hiringAudit.candidateId, detail: s.hiringAudit.detail, at: s.hiringAudit.createdAt })
      .from(s.hiringAudit)
      .where(eq(s.hiringAudit.action, "head-decision"))
      .orderBy(desc(s.hiringAudit.createdAt))
      .limit(200),
    paperChecks(db, now),
    // Who has a final review packet, so Gift's list holds the reviews she can sign now. Never the packet itself.
    db.select({ candidateId: s.hiringAudit.candidateId }).from(s.hiringAudit).where(eq(s.hiringAudit.action, "final-review-packet")),
    approvedOffers(db),
  ]);
  // The visit screens never see an HR call. The Calls tab reads `calls`.
  const allBookings = bookingRows.flatMap(({ recent, ...booking }) => recent ? [booking] : []);
  const bookings = allBookings.filter(isVisitBooking);
  const assessmentBookings = bookingRows.flatMap(({ recent, ...booking }) => !recent && isVisitBooking(booking) ? [booking] : []);
  const calls = allBookings
    .filter((b) => b.kind === "call" && b.status === "confirmed")
    .map((b) => ({ candidateId: b.candidateId, start: b.startTime, end: b.endTime }));
  const missedCalls = allBookings
    .filter((b) => b.kind === "call" && b.status === "no_show")
    .map((b) => ({ candidateId: b.candidateId, start: b.startTime }));
  if (!row) {
    const suggested: Record<string, Subject[]> = {
      Peat: ["Mathematics", "Physics"],
      Ek: ["Mathematics", "Physics"],
      Mimi: ["Chemistry"],
      Tito: ["EFL/ESL", "English Language", "English Literature", "IELTS"],
      Gift: [
        "Biology",
        "Computer Science",
        "ICT",
        "Economics",
        "Business Studies",
        "Psychology",
        "Geography",
        "History",
        "Thai",
        "French",
        "Art & Design Technology",
      ],
    };
    config.interviewers = Object.entries(suggested).flatMap(
      ([key, subjects]) => {
        const contact = contacts.find((c) => c.canonicalKey === key);
        const email = contact?.onsiteEmail ?? contact?.primaryEmail;
        return email ? [{ canonicalKey: key, email, subjects }] : [];
      },
    );
  }
  // visitClashes is one shared read for all heads. It never fails the dashboard: a missing index reports stale.
  // The queue gates below run after the suggested heads above, because they read config.
  const [clashes, wiseWindows, testRooms] = await Promise.all([
    visitClashes(db, bookings),
    // Like visitClashes, this never fails the dashboard: on an error the Rules row shows no Wise hours.
    readWiseWindows(db, config.interviewers.filter((h) => h.hoursFromWise).map((h) => h.canonicalKey)).catch((error) => {
      console.error("Hiring dashboard could not read Wise hours", error instanceof Error ? error.name : "UnknownError");
      return {} as Awaited<ReturnType<typeof readWiseWindows>>;
    }),
    // A failed read leaves every weekend test at "no room" on the run sheet; it never fails the dashboard.
    weekendTestRooms(db, [...bookings, ...assessmentBookings]).catch((error) => {
      console.error("Hiring dashboard could not read weekend test rooms", error instanceof Error ? error.name : "UnknownError");
      return new Map<string, string | null>();
    }),
  ]);
  const usage = { preScreen: preScreenUsage, onsite: onsiteUsage };
  const holds: Record<string, QueueHold> = {};
  let preScreenOrder: string[] = [];
  // Booked calls first, in time order (the newest booking of a candidate decides); then the automatic order.
  const callAt = new Map<string, number>();
  for (const call of [...calls].reverse()) callAt.set(call.candidateId, call.start.getTime());
  const toCall = callEntries(forms, config).map((entry) => entry.id);
  const callOrder = [
    ...toCall.filter((id) => callAt.has(id)).sort((a, b) => callAt.get(a)! - callAt.get(b)!),
    ...toCall.filter((id) => !callAt.has(id)),
  ];
  for (const funnel of ["pre_screen", "onsite"] as const satisfies Funnel[]) {
    const entries = funnel === "pre_screen" ? preScreenEntries(forms, config) : onsiteEntries(onsiteRead, config);
    const { release, held, order } = releaseQueue(funnel, entries, funnel === "pre_screen" ? usage.preScreen : usage.onsite, config);
    if (funnel === "pre_screen") preScreenOrder = order;
    for (const e of release) holds[e.id] = { funnel, state: "next", position: 0, limit: null, subject: e.subject };
    for (const e of held) holds[e.id] = { funnel, state: "held", position: e.position, limit: e.limit, subject: e.subject };
  }
  const invitedCalls = new Set(inviteOutbox.filter((o) => o.status === "sent" && o.key === `${o.candidateId}:call-invite`).map((o) => o.candidateId));
  const bookedCalls = new Set(calls.map((call) => call.candidateId));
  const candidates: ListCandidate[] = [];
  const assessmentCandidates: ListCandidate[] = [];
  for (const { recent, ...candidate } of candidateRows) {
    const present = listCandidate(dashboardCandidate(candidate, config, invitedCalls.has(candidate.id), bookedCalls.has(candidate.id)));
    (recent ? candidates : assessmentCandidates).push(present);
  }
  const withRoom = (booking: typeof bookings[number]) => testRooms.has(booking.id) ? { ...booking, room: testRooms.get(booking.id) } : booking;
  return {
    config,
    offers,
    ...assessment,
    // False until the first save: the interviewers shown then are suggestions, not stored heads.
    configSaved: !!row,
    // Rules the stored config breaks. The screen shows them, and a save will not pass until they are fixed.
    configProblems: configRuleErrors(config).map((e) => e.message),
    usage,
    holds,
    preScreenOrder,
    callOrder,
    headMocks: headWeekMocks(bookings, now),
    heads: Object.fromEntries(
      config.interviewers.map((head) => [head.canonicalKey, headDayState(head, enrollments, schedules, localDate(now), wiseWindows[head.canonicalKey])]),
    ),
    revision: row?.revision ?? 0,
    workerAt: row?.workerAt ?? null,
    workerSummary: row?.workerSummary ?? null,
    workerError: row?.workerError ?? null,
    writeGate: runtimeWritesAllowed(),
    candidates,
    bookings: bookings.map(withRoom),
    assessmentCandidates,
    assessmentBookings: assessmentBookings.map(withRoom),
    calls,
    missedCalls,
    headDecisions: headDecisionRows.map((row) => ({
      candidateId: row.candidateId,
      bookingId: typeof row.detail.bookingId === "string" ? row.detail.bookingId : null,
      decision: row.detail.decision === "hire" ? ("hire" as const) : ("reject" as const),
      reason: String(row.detail.reason ?? ""),
      head: String(row.detail.head ?? ""),
      draftProblem: typeof row.detail.draftProblem === "string" ? row.detail.draftProblem : null,
      at: row.at,
    })),
    reviewPackets: [...new Set(packetRows.flatMap((packet) => (packet.candidateId ? [packet.candidateId] : [])))],
    // Near-miss papers sent to a head for a check (Kevin, 24 Nov 2026), with the head's link while open.
    // `headLabel` and `done.head` are display names; `head` stays the key the Heads screen matches.
    paperChecks: paperCheckRows.map((check) => {
      const label = (key: string | null) => (key && contacts.find((c) => c.canonicalKey === key)?.displayName) || key;
      return { ...check, headLabel: label(check.head), done: check.done && { ...check.done, head: label(check.done.head) ?? check.done.head } };
    }),
    // The head's page for each mock (scores and decision), as a path. The same link the head gets in LINE.
    briefPaths: briefPaths(bookings, now),
    visitClashes: clashes,
    outbox,
    // The capped list above holds every kind of row, so the pre-screen screen reads its proof from this full read.
    inviteOutbox,
    audit: auditRows,
    // The funnel dates stages from these. The audit list above holds the newest 50 rows only.
    funnelEvents: [
      ...funnelAudit,
      ...allBookings
        .filter((b) => b.kind === "call")
        .map((b) => ({ candidateId: b.candidateId, action: "call-booked", at: b.createdAt })),
    ],
    tutors: contacts.map((c) => ({
      canonicalKey: c.canonicalKey,
      name: c.displayName,
      email: c.onsiteEmail ?? c.primaryEmail ?? null,
      lineReady: groups.some(
        (g) => g.canonicalKey === c.canonicalKey && g.enabled,
      ),
    })),
  };
}
function oldFlowToken(token: string, now: Date) {
  const cap = readBookingToken(token, now);
  if (cap.kind !== "paper" && cap.kind !== "mock")
    throw new HiringError(404, "This booking link is no longer active.");
  return { ...cap, kind: cap.kind };
}
/**
 * The live Wise read for a time list. On any failure the list falls back to the 30-minute Wise copy
 * (owner decision, 11 Nov 2026): the confirm step still reads Wise live, so no clash can be booked.
 */
async function liveForList(db: Database, config: HiringConfig, subjects: Subject[], now: Date): Promise<LiveBusy | null> {
  try {
    return await readLiveBusy(
      db,
      config.interviewers.filter((h) => subjects.every((v) => h.subjects.includes(v))).map((h) => h.canonicalKey),
      // The page's live read stays on the first five business dates so the Wise load does not grow. Later dates use the
      // 30-minute Wise copy, and the confirm step always reads the chosen date live.
      businessDates(now, config.holidays, 5),
      { cacheMs: 60_000, deadlineMs: 12_000 },
    );
  } catch (error) {
    // A HiringError message is our own text (for example a class with no teacher), so it is safe to log.
    console.error("[hiring] live Wise list read failed", error instanceof HiringError ? error.message : error instanceof Error ? error.name : "unknown");
    return null;
  }
}
async function assertPassingPaper(db: Database, candidateId: string, subject: Subject, config: HiringConfig) {
  const [result] = await db.select().from(s.hiringPaperResults).where(and(
    eq(s.hiringPaperResults.candidateId, candidateId), eq(s.hiringPaperResults.subject, subject),
  ));
  if (result?.status !== "done" || !result.fileId || !result.marks ||
    (sheetFor(result.marks, config, subject).result !== "passed" && !(await headOverride(db, result))))
    throw new HiringError(409, "Finish grading and confirm a passing paper before booking mock teaching.");
}

export async function bookingView(
  token: string,
  subjects?: Subject[],
  db: Database = getDb(),
  now = new Date(),
) {
  const cap = oldFlowToken(token, now);
  const candidate = await candidateById(db, cap.id);
  const { config } = await settings(db);
  const permitted =
    cap.kind === "paper" ? candidate.subjects : candidate.paperWaiver ? [candidate.paperWaiver.subject] : candidate.paperPassedSubjects;
  // The onsite link covers the paper. A separate mock link requires a recorded pass.
  if (
    candidate.stage === "stopped" ||
    isDecided(candidate.stage) ||
    (candidate.visitSubject && (cap.kind !== "mock" || (!candidate.paperPassedAt && !candidate.paperWaiver) || !["paper_passed", "mock_invited", "mock_booked"].includes(candidate.stage))) ||
    !candidate.inviteExpiresAt ||
    candidate.inviteExpiresAt.getTime() < cap.exp * 1000
  )
    throw new HiringError(404, "This booking link is no longer active.");
  if (!candidate.preScreen) throw new HiringError(409, "Complete the BeGifted pre-screen questionnaire first. " + PRE_SCREEN_URL);
  if (cap.kind === "mock" && !candidate.paperPassedAt && !candidate.paperWaiver)
    throw new HiringError(409, "The paper result has not been confirmed.");
  if (
    cap.kind === "paper" &&
    !["paper_invited", "paper_booked"].includes(candidate.stage)
  )
    throw new HiringError(409, "This assessment is not ready to book.");
  if (cap.kind === "mock" && candidate.visitSubject) {
    if (!config.deliveryEnabled) throw new HiringError(503, "Mock booking is temporarily unavailable.");
    if (candidate.paperWaiver?.subject !== candidate.visitSubject) await assertPassingPaper(db, candidate.id, candidate.visitSubject, config);
  }
  const chosen = subjects ?? permitted.slice(0, 1);
  if (chosen.some((v) => !permitted.includes(v)) || !chosen.length)
    throw new HiringError(400, "Select a permitted subject.");
  const booked = await db
    .select()
    .from(s.hiringBookings)
    .where(
      and(
        eq(s.hiringBookings.candidateId, candidate.id),
        eq(s.hiringBookings.status, "confirmed"),
      ),
    );
  const remaining = chosen.filter(
    (subject) =>
      !booked.some((b) => b.kind === cap.kind && b.subjects.includes(subject)),
  );
  const canBook =
    config.enabled && config.rubricApproved && runtimeWritesAllowed();
  const open = canBook && remaining.length === chosen.length;
  const live = open && cap.kind === "mock" ? await liveForList(db, config, chosen, now) : null;
  return {
    kind: cap.kind,
    checkedAt: live?.checkedAt ?? null,
    subjects: permitted,
    selectedSubjects: chosen,
    location: config.location,
    enabled: canBook,
    bookings: booked.map((b) => ({
      id: b.id,
      kind: b.kind,
      subjects: b.subjects,
      start: b.startTime.toISOString(),
      end: b.endTime.toISOString(),
      interviewer: b.interviewerKey,
    })),
    slots:
      open
        ? (await availableSlots(db, config, cap.kind, chosen, now, db, live ?? undefined)).filter(
            (slot) =>
              !booked.some((b) =>
                overlap(
                  { start: new Date(slot.start), end: new Date(slot.end) },
                  { start: b.startTime, end: b.endTime },
                ),
              ),
          )
        : [],
  };
}
export async function bookInterview(
  token: string,
  value: unknown,
  db: Database = getDb(),
  now = new Date(),
) {
  const input = bookingSchema.parse(value);
  const cap = oldFlowToken(token, now);
  if (new Set(input.subjects).size !== input.subjects.length)
    throw new HiringError(400, "A subject can only be selected once.");
  const { config } = await settings(db);
  if (!config.enabled || !config.rubricApproved || !runtimeWritesAllowed())
    throw new HiringError(503, "Booking is temporarily unavailable.");
  // Retries return the original appointment, even after the candidate has advanced.
  const prior = await db
    .select()
    .from(s.hiringBookings)
    .where(
      and(
        eq(s.hiringBookings.candidateId, cap.id),
        eq(s.hiringBookings.kind, cap.kind),
        eq(s.hiringBookings.status, "confirmed"),
      ),
    );
  const same = prior.find(
    (b) =>
      b.startTime.toISOString() === input.start &&
      b.interviewerKey === input.interviewerKey &&
      JSON.stringify([...b.subjects].sort()) ===
        JSON.stringify([...input.subjects].sort()),
  );
  if (same) return same;
  const view = await bookingView(token, input.subjects, db, now);
  const slot = view.slots.find(
    (s) => s.start === input.start && s.interviewerKey === input.interviewerKey,
  );
  if (!slot)
    throw new HiringError(
      409,
      "That appointment is no longer available. Refresh the available times.",
    );
  const evidence = await verifyLiveSlot(db, slot);
  return withDatabaseTransaction(db, async (tx) => {
    await tx.execute(
      sql`select id from hiring_candidates where id=${cap.id} for update`,
    );
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${"hiring-candidate:" + cap.id},0))`,
    );
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${slot.interviewerKey ? "sit-in:" + slot.interviewerKey : "hiring:paper"},0))`,
    );
    const candidate = await candidateById(tx, cap.id);
    if (!candidate.preScreen) throw new HiringError(409, "Complete the BeGifted pre-screen questionnaire first. " + PRE_SCREEN_URL);
    if (
      candidate.stage === "stopped" ||
      isDecided(candidate.stage) ||
      (candidate.visitSubject && (cap.kind !== "mock" || (!candidate.paperPassedAt && !candidate.paperWaiver) || !["paper_passed", "mock_invited", "mock_booked"].includes(candidate.stage))) ||
      !candidate.inviteExpiresAt ||
      candidate.inviteExpiresAt.getTime() < cap.exp * 1000
    )
      throw new HiringError(409, "This invitation changed. Contact BeGifted.");
    const existing = await tx
      .select()
      .from(s.hiringBookings)
      .where(
        and(
          eq(s.hiringBookings.candidateId, candidate.id),
          eq(s.hiringBookings.kind, cap.kind),
          eq(s.hiringBookings.status, "confirmed"),
        ),
      );
    const identical = existing.find(
      (b) =>
        b.startTime.toISOString() === input.start &&
        b.interviewerKey === input.interviewerKey &&
        JSON.stringify([...b.subjects].sort()) ===
          JSON.stringify([...input.subjects].sort()),
    );
    if (identical) return identical;
    if (
      existing.some((b) =>
        b.subjects.some((subject) => input.subjects.includes(subject)),
      )
    )
      throw new HiringError(409, "This subject already has an appointment.");
    if (
      cap.kind === "mock" &&
      (!candidate.paperPassedAt && !candidate.paperWaiver ||
        input.subjects.some(
          (subject) => candidate.paperWaiver?.subject !== subject && !candidate.paperPassedSubjects.includes(subject),
        ))
    )
      throw new HiringError(409, "The paper result changed. Contact BeGifted.");
    const latest = await settings(tx);
    if (
      !latest.config.enabled ||
      !latest.config.rubricApproved ||
      !runtimeWritesAllowed()
    )
      throw new HiringError(503, "Booking has been paused.");
    if (cap.kind === "mock" && candidate.visitSubject) {
      if (!latest.config.deliveryEnabled) throw new HiringError(503, "Mock booking is temporarily unavailable.");
      if (candidate.paperWaiver?.subject !== candidate.visitSubject) await assertPassingPaper(tx, candidate.id, candidate.visitSubject, latest.config);
    }
    const fresh = (
      await availableSlots(
        tx,
        latest.config,
        cap.kind,
        input.subjects,
        new Date(),
        db,
      )
    ).find(
      (s) =>
        s.start === input.start && s.interviewerKey === input.interviewerKey,
    );
    if (!fresh)
      throw new HiringError(
        409,
        "This appointment was just taken or availability changed. Choose another time.",
      );
    const interviewer = latest.config.interviewers.find(
      (i) => i.canonicalKey === slot.interviewerKey,
    );
    const [group] = slot.interviewerKey
      ? await tx
          .select()
          .from(s.progressLineGroups)
          .where(
            and(
              eq(s.progressLineGroups.canonicalKey, slot.interviewerKey),
              eq(s.progressLineGroups.enabled, true),
            ),
          )
      : [];
    if (cap.kind === "mock" && (!interviewer || !group))
      throw new HiringError(
        409,
        "Interviewer notifications are not configured.",
      );
    const id = randomUUID();
    const [booking] = await tx
      .insert(s.hiringBookings)
      .values({
        id,
        candidateId: cap.id,
        kind: cap.kind,
        subjects: input.subjects,
        interviewerKey: slot.interviewerKey,
        interviewerEmail: interviewer?.email,
        lineGroupId: group?.groupId,
        calendarOwner: latest.config.connectedEmail,
        startTime: new Date(slot.start),
        endTime: new Date(slot.end),
        evidence,
      })
      .returning();
    await tx
      .update(s.hiringCandidates)
      .set({
        stage: cap.kind === "mock" ? "mock_booked" : "paper_booked",
        revision: candidate.revision + 1,
        updatedAt: new Date(),
      })
      .where(eq(s.hiringCandidates.id, candidate.id));
    if (candidate.email)
      await enqueue(tx, {
        key: `booking:${id}:email`,
        candidateId: cap.id,
        bookingId: id,
        kind: "email",
        payload: {
          to: candidate.email,
          ...hiringEmail({
            subject: `BeGifted ${cap.kind === "mock" ? "mock teaching" : "paper assessment"} confirmed`,
            hero: cap.kind === "mock" ? undefined : "visit",
            preheader: `Your ${cap.kind === "mock" ? "mock teaching" : "paper assessment"} appointment is confirmed.`,
            title: `Your ${cap.kind === "mock" ? "mock teaching" : "paper assessment"} is confirmed`,
            tone: "ink",
            name: candidate.name,
            paragraphs: [`Your ${cap.kind === "mock" ? "mock teaching" : "paper assessment"} appointment is confirmed.`],
            details: [
              { label: "Subjects", value: input.subjects.join(", ") },
              {
                label: "Time",
                value: `${bangkok(new Date(slot.start))}–${bangkokTime(new Date(slot.end))} (Bangkok)`,
              },
              { label: "Location", value: latest.config.location },
              ...(interviewer ? [{ label: "Interviewer", value: interviewer.canonicalKey }] : []),
            ],
            mockSubject: cap.kind === "mock" ? input.subjects.join(", ") : undefined,
            after: ["For changes, use the contact link below."],
          }),
        },
      });
    await enqueue(tx, {
      key: `booking:${id}:calendar`,
      candidateId: cap.id,
      bookingId: id,
      kind: "calendar",
      payload: {},
    });
    if (cap.kind === "mock") {
      const [booked] = await tx.select().from(s.hiringBookings).where(eq(s.hiringBookings.id, id));
      await queueRecruitmentMock(tx, booked, "booked");
      if (candidate.visitSubject && interviewer) {
        const brief = briefLink(booked);
        const files = new URL(`/api${new URL(brief).pathname}`, brief).toString();
        await enqueue(tx, {
          key: `booking:${id}:tutor-email`, candidateId: candidate.id, bookingId: id, kind: "email",
          payload: { to: interviewer.email, cc: [], ...hiringEmail({
            subject: `Mock teaching materials for ${candidate.name}`, preheader: bangkok(booking.startTime),
            title: "Prepare for mock teaching", name: interviewer.canonicalKey,
            paragraphs: [candidate.paperWaiver ? `The paper was waived. Review the résumé before mock teaching with ${candidate.name}.` : `Review the graded paper and résumé before the mock teaching session with ${candidate.name}.`],
            details: [{ label: "Time", value: `${bangkok(booking.startTime)} (Bangkok)` }],
            action: { label: "Open candidate page", url: brief },
            links: [
              ...(candidate.paperWaiver ? [] : [{ title: "Graded paper", description: "Marked exam PDF", url: `${files}/paper` }]),
              { title: "Résumé", description: "Original file", url: `${files}/resume` },
            ],
          }) },
        });
      }
    }
    if (group)
      await enqueue(tx, {
        key: `booking:${id}:line`,
        candidateId: cap.id,
        bookingId: id,
        kind: "line",
        payload: {},
      });
    await audit(tx, "candidate-link", "booking", cap.id, {
      bookingId: id,
      kind: cap.kind,
      subjects: input.subjects,
      interviewer: slot.interviewerKey,
    });
    return booking;
  });
}
const BRIEF_DAYS = 7;
/** The interviewer's page for one mock: the form answers and the résumé. The link ends BRIEF_DAYS after the mock. */
export const briefLink = (mock: { id: string; endTime: Date }) =>
  new URL(
    `/hiring/brief/${bookingToken(mock.id, "brief", new Date(mock.endTime.getTime() + BRIEF_DAYS * 86400000))}`,
    process.env.APP_BASE_URL || "https://bgscheduler.vercel.app",
  ).toString();
/**
 * The mock (or, for a call notice's résumé link, the HR call) behind a link. Only a confirmed booking opens it, so a cancel, a move or a no-show ends the link at
 * once. A stopped candidate or a sent result ends it too: a past mock stays `confirmed`, and a person who asked BeGifted
 * to stop must not stay readable. Every failure is the same 404, so a link tells nothing about a booking.
 */
export async function briefMock(token: string, db: Database, now: Date, kinds: ("mock" | "call")[] = ["mock"]) {
  const cap = readBookingToken(token, now);
  const [row] =
    cap.kind === "brief"
      ? await db
          .select({ mock: s.hiringBookings, stage: s.hiringCandidates.stage })
          .from(s.hiringBookings)
          .innerJoin(s.hiringCandidates, eq(s.hiringCandidates.id, s.hiringBookings.candidateId))
          .where(
            and(eq(s.hiringBookings.id, cap.id), inArray(s.hiringBookings.kind, kinds), eq(s.hiringBookings.status, "confirmed")),
          )
      : [];
  if (!row || row.stage === "stopped" || isDecided(row.stage))
    throw new HiringError(404, "This link is invalid or has expired.");
  return row.mock;
}
/** The candidate whose stored résumé an interviewer link, or a call notice's résumé link, may open. The brief page stays mock-only. */
export async function briefCandidateId(token: string, db: Database = getDb(), now = new Date()) {
  return (await briefMock(token, db, now, ["mock", "call"])).candidateId;
}
/** The résumé (ATS) score in parts, with the same numbers as the final review. Null before the résumé is assessed. */
export function resumeAts(
  candidate: Pick<typeof s.hiringCandidates.$inferSelect, "profileAssessment" | "universityAssessment" | "workRightsAnswer">,
  config: HiringConfig,
) {
  if (!candidate.profileAssessment) return null;
  const prestige = candidate.universityAssessment?.fraction ?? 0;
  const school = highSchoolFraction(candidate.profileAssessment, config);
  const penalty = workRightsPenalty(candidate.workRightsAnswer, config);
  return {
    score: profileScore(candidate.profileAssessment, config.profileWeights, prestige, penalty, school),
    parts: profileParts(candidate.profileAssessment, config.profileWeights, prestige, school),
    penalty,
  };
}
/**
 * What the interviewer sees. No contact details. The résumé score breakdown shows (Kevin, 24 Nov 2026; before that,
 * no AI score showed: Kevin, 12 Nov 2026). The paper marks and other people's mock scores stay off the page.
 */
export async function briefView(token: string, db: Database = getDb(), now = new Date()) {
  const mock = await briefMock(token, db, now);
  const [candidate] = await db
    .select({
      name: s.hiringCandidates.name,
      paperWaiver: s.hiringCandidates.paperWaiver,
      preScreen: s.hiringCandidates.preScreen,
      resumePath: s.hiringCandidates.resumePath,
      resumeType: s.hiringCandidates.resumeType,
      profileAssessment: s.hiringCandidates.profileAssessment,
      universityAssessment: s.hiringCandidates.universityAssessment,
      workRightsAnswer: s.hiringCandidates.workRightsAnswer,
    })
    .from(s.hiringCandidates)
    .where(eq(s.hiringCandidates.id, mock.candidateId));
  if (!candidate) throw new HiringError(404, "This link is invalid or has expired.");
  const [exam] = mock.visitId
    ? await db
        .select({ startTime: s.hiringBookings.startTime, endTime: s.hiringBookings.endTime })
        .from(s.hiringBookings)
        .where(
          and(
            eq(s.hiringBookings.visitId, mock.visitId),
            eq(s.hiringBookings.kind, "paper"),
            eq(s.hiringBookings.status, "confirmed"),
          ),
        )
    : [];
  const { config } = await settings(db);
  // Only the head's own scores and the form's state go to the page, never the stored row.
  const own = await briefRubric(mock, db, now);
  const [decided] = await db
    .select({ detail: s.hiringAudit.detail })
    .from(s.hiringAudit)
    .where(and(eq(s.hiringAudit.candidateId, mock.candidateId), eq(s.hiringAudit.action, "head-decision")))
    .orderBy(desc(s.hiringAudit.createdAt))
    .limit(1);
  const recommendationReady = now >= mock.endTime && !!(await completedBriefResult(db, mock));
  const result = own.replaced;
  const checking = result?.bookingId === mock.id && (result.status === "uploaded" || result.status === "marking");
  return {
    // The last head decision for this candidate, so the page shows what was sent.
    // Gift's Hire on her own mock that sent the offer, not an earlier recommendation of hers.
    offerSent: !!decided?.detail.offer,
    decision: (!decided?.detail.bookingId || decided.detail.bookingId === mock.id) && decided?.detail.decision === "hire" ? ("hire" as const) : decided?.detail.decision === "reject" ? ("reject" as const) : null,
    paperWaived: !!candidate.paperWaiver,
    name: candidate.name,
    subject: mock.subjects.join(", "),
    gradedPaper: !!(await db.select({ id: s.hiringPaperResults.id }).from(s.hiringPaperResults).where(and(eq(s.hiringPaperResults.candidateId, mock.candidateId), eq(s.hiringPaperResults.subject, mock.subjects[0]), eq(s.hiringPaperResults.status, "done"), isNotNull(s.hiringPaperResults.fileId))).limit(1)).length,
    exam: exam ? `${bangkok(exam.startTime)}–${bangkokTime(exam.endTime)}` : null,
    mock: `${bangkok(mock.startTime)}–${bangkokTime(mock.endTime)}`,
    interviewer: mock.interviewerKey,
    location: config.location,
    answers: candidate.preScreen,
    ats: resumeAts(candidate, config),
    resume: storedResume(mock.candidateId, candidate.resumePath, candidate.resumeType)?.extension ?? null,
    // The interviewer's own scores for this mock, to show again. Never an AI score or another person's.
    rubric: own.rubric,
    form: own.form,
    recommendationReady,
    // The head scores while they watch; only the recommendation waits for the lesson to end.
    mockStarted: now >= mock.startTime,
    mockEnded: now >= mock.endTime,
    recommendationBlock: own.form !== "closed" || recommendationReady || now < mock.endTime ? null : checking ? ("checking" as const) : ("admin" as const),
  };
}
/** Read the completed result for this booking, using the same check for the brief and its decision. */
export async function completedBriefResult(db: Database, mock: { id: string; candidateId: string }) {
  const m = s.hiringMockResults;
  const [result] = await db.select({ id: m.id, rubric: m.rubric }).from(m).where(and(eq(m.candidateId, mock.candidateId),
    eq(m.bookingId, mock.id), eq(m.status, "done")));
  return result?.rubric && !checkRubric(result.rubric).length && !rubricNeedsCheck(result.rubric) ? result : null;
}
const briefSubject = (mock: { subjects: Subject[] }) => mock.subjects[0];
type MockResult = typeof s.hiringMockResults.$inferSelect;
/** The head's own sent scores, which no person with Hiring access has changed or confirmed since. */
const ownBriefRubric = (row: MockResult | undefined, mockId: string) =>
  row?.source === "person" && row.bookingId === mockId && !row.changedBy && !row.checkedBy ? row.rubric : null;
/**
 * What the score form shows. `wait`: the lesson has not ended, so the head can score during it but the recommendation
 * waits (Kevin, 24 Nov 2026: heads fill the sheet in while they watch). `closed`: a result that is not this head's own untouched
 * scores is recorded, or a decision is drafted, so only a person with Hiring access can change it. The page shows a
 * rubric only when it is the head's own.
 */
async function briefRubric(mock: { id: string; candidateId: string; subjects: Subject[]; endTime: Date }, db: Database, now: Date) {
  const m = s.hiringMockResults;
  const subject = briefSubject(mock);
  const [row] = subject ? await db.select().from(m).where(and(eq(m.candidateId, mock.candidateId), eq(m.subject, subject))) : [];
  const [draft] = await db
    .select({ id: s.hiringDecisions.id })
    .from(s.hiringDecisions)
    .where(and(eq(s.hiringDecisions.candidateId, mock.candidateId), eq(s.hiringDecisions.status, "draft")))
    .limit(1);
  const rubric = ownBriefRubric(row, mock.id);
  const [recommended] = await db.select({ id: s.hiringAudit.id }).from(s.hiringAudit).where(and(
    eq(s.hiringAudit.candidateId, mock.candidateId), eq(s.hiringAudit.action, "head-decision"),
    sql`${s.hiringAudit.detail}->>'bookingId' = ${mock.id}`,
  )).limit(1);
  const closed = !subject || !!draft || !!recommended || (!!row && row.source !== "tracker" && !rubric);
  return { rubric, form: closed ? ("closed" as const) : now < mock.endTime ? ("wait" as const) : ("open" as const), replaced: row };
}
/**
 * The interviewer's scores for one mock, sent from the interviewer link (Kevin's decision, 13 Nov 2026: a score form,
 * not a file). The link is the only access check, as for the page. The result counts at once. It can replace only a
 * past tracker result or this head's own earlier send: never an upload, and never scores a person with Hiring access
 * changed or confirmed. A drafted decision closes it too, so a decision is never sent on scores nobody read. The audit
 * row keeps what it replaced. It changes no stage and queues no message.
 */
export const BRIEF_CLOSED = "Scores for this mock are already recorded. Ask BeGifted admin to change them.";
export async function saveBriefRubric(token: string, rubric: MockRubric, db: Database = getDb(), now = new Date()) {
  if (!runtimeWritesAllowed()) throw new HiringError(503, "Scores can be saved only on the live site.");
  const booking = await briefMock(token, db, now);
  return withDatabaseTransaction(db, async (tx) => {
    await tx.execute(sql`select id from hiring_candidates where id=${booking.candidateId} for update`);
    const mock = await briefMock(token, tx, now);
    const subject = briefSubject(mock);
    const { form, replaced: before } = await briefRubric(mock, tx, now);
    if (form === "closed" || !subject) throw new HiringError(409, BRIEF_CLOSED);
    const problems = checkRubric(rubric);
    // The head's form is always the current one, so a send without an item is refused.
    if (problems.length || rubricNeedsCheck(rubric) || RUBRIC_ITEMS.some((id) => !(id in rubric.items)))
      throw new HiringError(400, "Give every item a whole score from 1 to 10.");
    const m = s.hiringMockResults;
    const fresh = {
      bookingId: mock.id,
      source: "person" as const,
      status: "done" as const,
      fileId: null,
      aiRubric: null,
      rubric,
      history: null,
      model: null,
      promptVersion: null,
      costUsd: null,
      costKnown: true,
      error: null,
      checkedBy: null,
      checkedAt: null,
      changedBy: null,
      changedAt: null,
      updatedAt: now,
    };
    // The same rule again inside the write, so an upload or a change that lands between the read and here is not replaced.
    const saved = await tx
      .insert(m)
      .values({ candidateId: mock.candidateId, subject, ...fresh })
      .onConflictDoUpdate({
        target: [m.candidateId, m.subject],
        set: fresh,
        setWhere: sql`${m.source} = 'tracker' or (${m.source} = 'person' and ${m.bookingId} = ${mock.id} and ${m.changedBy} is null and ${m.checkedBy} is null)`,
      })
      .returning({ id: m.id });
    if (!saved.length) throw new HiringError(409, BRIEF_CLOSED);
    await audit(tx, `interviewer:${mock.interviewerKey ?? "unknown"}`, "mock-rubric-submitted", mock.candidateId, {
      subject,
      bookingId: mock.id,
      replaced: before ? { source: before.source, status: before.status, rubric: before.rubric, history: before.history } : null,
    });
    return rubricTotals(rubric).total;
  });
}
type VisitLink = { id: string; exp: number; kind: "visit" | "paper-visit" | "two-day" | "retest" };
function visitToken(token: string, now: Date): VisitLink {
  const cap = readBookingToken(token, now);
  if (cap.kind !== "visit" && cap.kind !== "paper-visit" && cap.kind !== "two-day" && cap.kind !== "retest")
    throw new HiringError(404, withHelp("This booking link is no longer active."));
  return { ...cap, kind: cap.kind };
}
const bookable = (config: HiringConfig, candidateId: string) =>
  (config.enabled || config.bookingTestCandidateId === candidateId) && config.rubricApproved && runtimeWritesAllowed();
const visitRows = (db: Database, candidateId: string) =>
  db
    .select()
    .from(s.hiringBookings)
    .where(
      and(
        eq(s.hiringBookings.candidateId, candidateId),
        eq(s.hiringBookings.status, "confirmed"),
        isNotNull(s.hiringBookings.visitId),
        // After a retest link the earlier visit is history: its sat paper stays confirmed, but only rows booked later count.
        sql`${s.hiringBookings.createdAt} > coalesce((select o.created_at from hiring_outbox o where o.key = ${retestKey(candidateId)}), '-infinity'::timestamptz)`,
      ),
    );
type VisitRow = Awaited<ReturnType<typeof visitRows>>[number];
const examOf = (rows: VisitRow[]) => rows.find((b) => b.kind === "paper");

/** Stages where a live "Next steps" link books at once: the pre-screen answers never gate booking (Kevin, 24 Nov 2026). */
const NEXT_STEPS_OPEN = ["pre_screen", "no_reply", "review"];
/**
 * The answers' visit subject when one is usable. Else, because the answers never gate booking: the subject the
 * candidate chose or ticked even when a hard stop dropped it, then the CV subjects, then any subject, each time the
 * highest-ranked one that is hiring and has a head. So a candidate who answered always gets times.
 */
function nextStepsSubject(c: Candidate, config: HiringConfig): Subject | null {
  const top = (subjects: readonly Subject[]) =>
    topHiringSubject(subjects.filter((v) => config.interviewers.some((i) => i.subjects.includes(v))), config.subjectPriority);
  return (
    (c.preScreen && visitSubject(c.preScreen, c.workRightsAnswer, config)) ||
    top(normalizeSubjects(c.preScreen?.testSubject ?? "")) ||
    top(normalizeSubjects(c.preScreen?.subjects ?? "")) ||
    top(c.subjects) ||
    top(SUBJECTS)
  );
}

/**
 * The link's expiry second must equal the row's, so a new link ends the old one. A booked link stays open until the visit
 * starts. An unbooked link closes at expireDays even when the worker is not running to mark No booking.
 */
/**
 * A live "Next steps" link whose questions are not answered yet: the page asks them before it shows the times (Kevin,
 * 24 Nov 2026: answer first). The answers themselves never gate booking.
 */
const answersFirst = (candidate: Candidate, cap: VisitLink) =>
  candidate.inviteExpiresAt?.getTime() === cap.exp * 1000 &&
  cap.kind !== "paper-visit" &&
  NEXT_STEPS_OPEN.includes(candidate.stage) &&
  !candidate.preScreen;
const ANSWERS_FIRST = "Please answer the questions on this page first. Then you can choose your times.";

/** The candidate of a link whose questions are still open. For the portfolio upload, which comes before the answers. */
export async function questionsOpen(token: string, db: Database = getDb(), now = new Date()) {
  const cap = visitToken(token, now);
  if (!answersFirst(await candidateById(db, cap.id), cap))
    throw new HiringError(409, "The questions of this link are closed.");
  return cap.id;
}

/**
 * The questions on the booking page (Kevin, 24 Nov 2026). The answers are stored in the Google Form's shape, and the
 * same link then books at once: the answers never gate booking. A hard stop only moves the candidate to review with a
 * note for staff, at once, because a booking can come before the worker's next cycle. The AI scores the answers later.
 */
export async function answerPreScreen(token: string, value: unknown, db: Database = getDb(), now = new Date()) {
  const answers = answersSchema.parse(value);
  const cap = visitToken(token, now);
  // Art & Design needs a portfolio: a file uploaded on the page, or a link. Storage is read before the lock.
  const art = answers.subjects.includes("Art & Design Technology");
  const file = art && (await portfolioUploaded(cap.id))
    ? `Uploaded file: ${new URL(`/api/hiring/portfolio/${cap.id}`, process.env.APP_BASE_URL || "https://bgscheduler.vercel.app")}`
    : "";
  await withDatabaseTransaction(db, async (tx) => {
    const [row] = await tx.select().from(s.hiringCandidates).where(eq(s.hiringCandidates.id, cap.id)).for("update");
    if (!row) throw new HiringError(404, withHelp("This booking link is no longer active."));
    // A second send, or a Google Form answer that came first: the page reloads and shows what is true now.
    if (!answersFirst(row, cap)) return;
    if (art && !file && !answers.portfolio) throw new HiringError(400, "Upload your Art & Design portfolio, or add a link to it.");
    const preScreen = answersToPreScreen(answers, now, file);
    const { config } = await settings(tx);
    const { stops } = hardStops(preScreen, row.workRightsAnswer, normalizeSubjects(preScreen.subjects), config);
    await tx
      .update(s.hiringCandidates)
      .set({
        preScreen,
        preScreenRepliedAt: now,
        // A late answer wakes a No reply row, as in the sheet import. A row in review stays there.
        stage: stops.length ? "review" : row.stage === "no_reply" ? "pre_screen" : row.stage,
        ...(stops.length ? { reviewNote: stops.join(" ") } : {}),
        revision: row.revision + 1,
        updatedAt: now,
      })
      .where(eq(s.hiringCandidates.id, row.id));
    // They answered, so an unsent form or reminder must not follow, as in the sheet import.
    await tx
      .update(s.hiringOutbox)
      .set({ status: "cancelled" })
      .where(
        and(
          eq(s.hiringOutbox.candidateId, row.id),
          sql`${s.hiringOutbox.payload}->>'workflowStage' = 'pre_screen'`,
          inArray(s.hiringOutbox.status, ["pending", "failed"]),
        ),
      );
    await audit(tx, "candidate", "pre-screen-answered", row.id, { source: "booking-page", stops });
    if (stops.length && row.stage !== "review") await audit(tx, "hiring-queue", "move-to-review", row.id, { phase: "pre", reasons: stops });
  });
}

/** The subjects this candidate's retest can be in, from the form's ticks and every paper already sat. */
async function retestOptions(db: Database, c: Candidate, config: HiringConfig) {
  const sat = await db.select({ subject: s.hiringPaperResults.subject }).from(s.hiringPaperResults).where(eq(s.hiringPaperResults.candidateId, c.id));
  return retestSubjects(normalizeSubjects(c.preScreen?.subjects ?? ""), [...sat.map((r) => r.subject), ...(c.visitSubject ? [c.visitSubject] : [])], config);
}
/** A retest link that has not booked: its candidate is still `rejected`. The page asks for the subject before the times. */
const retestOpen = (candidate: Candidate, cap: VisitLink) => cap.kind === "retest" && candidate.stage === "rejected";
/** The choices of a live retest link. The second Reject clears inviteExpiresAt, so the link then ends. */
async function liveRetestOptions(db: Database, candidate: Candidate, cap: VisitLink, config: HiringConfig) {
  const options = candidate.inviteExpiresAt?.getTime() === cap.exp * 1000 ? await retestOptions(db, candidate, config) : [];
  if (!options.length) throw new HiringError(404, withHelp("This booking link is no longer active."));
  return options;
}

/** `pick` is the subject a retest link's candidate chose; other links ignore it. */
async function openVisit(db: Database, cap: VisitLink, config: HiringConfig, now: Date, pick?: Subject) {
  const candidate = await candidateById(db, cap.id);
  const rows = await visitRows(db, cap.id);
  const linked = candidate.inviteExpiresAt?.getTime() === cap.exp * 1000;
  if (retestOpen(candidate, cap)) {
    // The one way past a sent decision (Kevin, 30 Nov 2026).
    const options = await liveRetestOptions(db, candidate, cap, config);
    if (!pick || !options.includes(pick)) throw new HiringError(409, withHelp("Choose one subject from the list."));
    return { candidate, subject: pick, rows, options };
  }
  if (linked && !candidate.preScreen) throw new HiringError(409, ANSWERS_FIRST);
  let subject = candidate.visitSubject;
  let open = linked && !!subject;
  if (open && candidate.stage === "onsite_booked") {
    const exam = examOf(rows);
    open = !!exam && exam.startTime > now;
  } else if (open && candidate.stage === "onsite_invited") {
    // A "Next steps" candidate already holds this link, so a cancelled invitation (a hold) must close it too.
    const live = await linkSentAt(db, cap.id);
    open = !!live && (!live.sentAt || now.getTime() - live.sentAt.getTime() < config.onsiteFollowUp.expireDays * DAY);
  } else if (linked && cap.kind !== "paper-visit" && NEXT_STEPS_OPEN.includes(candidate.stage)) {
    // Answer first: the page asks the questions before the times, and a booking is refused with the same words.
    if (!candidate.preScreen) throw new HiringError(409, ANSWERS_FIRST);
    subject ??= nextStepsSubject(candidate, config);
    if (!subject) throw new HiringError(409, withHelp("There are no open visit times at the moment. Please try again later."));
    open = true;
  } else open = false;
  if (!open) throw new HiringError(404, withHelp("This booking link is no longer active."));
  return { candidate, subject: subject!, rows, options: [] as Subject[] };
}

/** How many times a candidate can move one visit through the link (Kevin, 10 Dec 2026: twice, was once). */
export const CANDIDATE_MOVES = 2;
/**
 * The moves this visit has used: the length of the `reschedule_of` chain behind its test. A new link (send_new_link needs
 * a visit with no confirmed rows) and a staff change of the test time both insert a row with no `reschedule_of`, so each
 * starts the count again.
 */
async function movesUsed(db: Database, rows: VisitRow[]) {
  let used = 0;
  let at = examOf(rows)?.rescheduleOf;
  while (at && used < CANDIDATE_MOVES) {
    used++;
    const [earlier] = await db.select({ at: s.hiringBookings.rescheduleOf }).from(s.hiringBookings).where(eq(s.hiringBookings.id, at));
    at = earlier?.at;
  }
  return used;
}
const movesLeftText = (left: number, thing: string, until: string) =>
  left > 0 ? `You can move ${thing} ${left === 1 ? "one more time" : `${left} times`}, up to 24 hours before ${until}.` : "This booking cannot move again through the link.";
/** Why this booked visit cannot move, or null. `used` is `movesUsed`. */
function moveRefusal(rows: VisitRow[], now: Date, used: number) {
  if (used >= CANDIDATE_MOVES) return withHelp("This visit has already moved twice.");
  if (examOf(rows)!.startTime.getTime() - now.getTime() < DAY)
    return withHelp("A visit cannot move within 24 hours of its start.");
  return null;
}

/** The current time is not a choice, and every time starts inside the link's life, so the link outlasts the wait for any booked visit. */
const paperVisitSlots = async (db: Database, config: HiringConfig, subject: Subject, cap: VisitLink, rows: VisitRow[], now: Date) =>
  (await availableSlots(db, config, "paper", [subject], now, db, undefined, cap.id))
    .filter((slot) => Date.parse(slot.start) < cap.exp * 1000 && slot.start !== examOf(rows)?.startTime.toISOString())
    .map((slot) => ({ date: slot.date, examStart: slot.start, examEnd: slot.end, mockStart: null, mockEnd: null }));

/**
 * A "two-day" link: every open test time (Monday to Sunday, by the test office hours) and every open mock teaching hour
 * (Monday to Friday, by the head's saved hours, Wise and the weekly limit). The candidate's own booked times stay in the
 * lists, so a move can change one and keep the other.
 * shortcut: with two free heads the first in settings order gets the mock; use `assignHead` if one head fills up first.
 */
const twoDaySlots = async (db: Database, config: HiringConfig, subject: Subject, cap: VisitLink, now: Date, indexDb = db, live?: LiveBusy) => {
  const open = (start: string) => Date.parse(start) < cap.exp * 1000;
  const tests = (await availableSlots(db, config, "paper", [subject], now, db, undefined, cap.id))
    .filter((slot) => open(slot.start))
    .map((slot) => ({ date: slot.date, examStart: slot.start, examEnd: slot.end, mockStart: null, mockEnd: null }));
  const seen = new Set<string>();
  const mocks = (await availableSlots(db, config, "mock", [subject], now, indexDb, live, cap.id))
    .filter((slot) => open(slot.start) && !seen.has(slot.start) && !!seen.add(slot.start))
    .map((slot) => ({ date: slot.date, start: slot.start, end: slot.end, interviewerKey: slot.interviewerKey! }));
  // The mock teaching follows the test (same day after the grading gap, or a later day), so a time with no partner is not a choice.
  return {
    tests: tests.filter((test) => mocks.some((mock) => mockCanFollow(test.examEnd, mock.start))),
    mocks: mocks.filter((mock) => tests.some((test) => mockCanFollow(test.examEnd, mock.start))),
  };
};

const offeredSlots = async (db: Database, config: HiringConfig, subject: Subject, cap: VisitLink, rows: VisitRow[], now: Date, indexDb = db, live?: LiveBusy) =>
  (await availableVisitSlots(db, config, subject, now, cap.id, indexDb, live)).filter((slot) => {
    const start = new Date(slot.examStart).getTime();
    return start < cap.exp * 1000 && start !== examOf(rows)?.startTime.getTime();
  });

/** `pick` is the subject chosen on a retest link (the page's `?subject=`). */
export async function visitView(token: string, db: Database = getDb(), now = new Date(), pick?: Subject) {
  const cap = visitToken(token, now);
  const { config } = await settings(db);
  const candidate = await candidateById(db, cap.id);
  // A retest link with no subject yet: the page lists the choices first (Kevin, 30 Nov 2026). openVisit checks the link.
  const subjectFirst = retestOpen(candidate, cap) && !pick;
  if (answersFirst(candidate, cap) || subjectFirst)
    return {
      kind: "visit" as const,
      paired: true,
      twoDay: cap.kind === "two-day" || cap.kind === "retest",
      mockSlots: [] as { date: string; start: string; end: string }[],
      subject: "",
      location: config.location,
      enabled: false,
      slots: [],
      visit: null,
      canMove: false,
      movesLeft: CANDIDATE_MOVES,
      notice: (subjectFirst ? null : ANSWERS_FIRST) as string | null,
      checkedAt: null,
      waiting: (subjectFirst ? "subject" : "answers") as "answers" | "subject" | null,
      // A retest link's choices, before it books. Empty for every other link.
      retestSubjects: subjectFirst ? await liveRetestOptions(db, candidate, cap, config) : ([] as Subject[]),
      // Where the page uploads an Art & Design portfolio while the questions are open.
      portfolioPath: portfolioPath(cap.id) as string | null,
      // The link holder's own résumé degree, for a one-tap confirm in place of the two degree questions (Kevin, 24 Nov 2026).
      knownDegree: profileDegree(candidate.profileAssessment) as KnownDegree | null,
      // Subjects a visit can be in now (hiring, with a head), highest priority first: the page lists them first.
      testSubjects: config.subjectPriority
        .filter((p) => p.hiring && config.interviewers.some((i) => i.subjects.includes(p.subject)))
        .map((p) => p.subject) as Subject[],
      timeRuleMet: false,
      liveDates: [] as string[],
    };
  const { subject, rows, options } = await openVisit(db, cap, config, now, pick);
  const enabled = bookable(config, cap.id);
  const exam = examOf(rows);
  const mock = rows.find((b) => b.kind === "mock");
  const used = await movesUsed(db, rows);
  const refusal = exam ? moveRefusal(rows, now, used) : null;
  const paired = cap.kind === "visit" || !!mock;
  let slots: (Awaited<ReturnType<typeof paperVisitSlots>>[number] | Awaited<ReturnType<typeof offeredSlots>>[number])[] = [];
  let mockSlots: { date: string; start: string; end: string }[] = [];
  // A retest is a two-day visit once its subject is chosen.
  const twoDay = cap.kind === "two-day" || cap.kind === "retest";
  let notice: string | null = null;
  let live: LiveBusy | null = null;
  if (!enabled) notice = withHelp("Booking is temporarily paused.");
  else if (refusal) notice = refusal;
  else {
    try {
      if (twoDay) {
        live = await liveForList(db, config, [subject], now);
        const lists = await twoDaySlots(db, config, subject, cap, now, db, live ?? undefined);
        slots = lists.tests;
        // The head is the server's choice, so the page gets no name.
        mockSlots = lists.mocks.map(({ date, start, end }) => ({ date, start, end }));
      } else if (paired) {
        live = await liveForList(db, config, [subject], now);
        slots = await offeredSlots(db, config, subject, cap, rows, now, db, live ?? undefined);
      } else slots = await paperVisitSlots(db, config, subject, cap, rows, now);
      if (!slots.length) notice = withHelp("There are no open visit times at the moment. Please try again later.");
    } catch (error) {
      // A stale Wise snapshot. Anything else is not a state the candidate can act on.
      if (!(error instanceof HiringError)) throw error;
      notice = withHelp("Visit times cannot be shown at the moment. Please try again later.");
    }
  }
  return {
    kind: "visit" as const,
    paired: paired || twoDay,
    // The test and the mock teaching are two choices on two days. `mockSlots` is empty for every other link.
    twoDay,
    mockSlots,
    subject,
    location: config.location,
    enabled,
    slots,
    visit:
      exam
        ? {
            examStart: exam.startTime.toISOString(),
            examEnd: exam.endTime.toISOString(),
            mockStart: mock?.startTime.toISOString() ?? null,
            mockEnd: mock?.endTime.toISOString() ?? null,
            head: mock?.interviewerKey ?? null,
          }
        : null,
    canMove: enabled && !!exam && !refusal,
    /** The moves the candidate still has through the link. */
    movesLeft: CANDIDATE_MOVES - used,
    notice,
    // When the times were checked against live Wise. Null means the 30-minute Wise copy was used.
    checkedAt: live?.checkedAt ?? null,
    waiting: null as "answers" | "subject" | null,
    retestSubjects: options,
    portfolioPath: null as string | null,
    knownDegree: null as KnownDegree | null,
    testSubjects: [] as Subject[],
    // The saved answers already give a weekend hour and a weekday hour from 15:00: the page ticks that box for the candidate.
    // Only an exact grid answer ticks the box for the candidate; old sheet or form text still asks (code review r23).
    timeRuleMet: !!candidate.preScreen && !!parseWeekHours(candidate.preScreen.availability) && meetsTimeRule(candidate.preScreen.availability),
    // The dates the live Wise read covered (liveForList): the page says "checked live" on these only (code review r4).
    liveDates: live ? businessDates(now, config.holidays, 5) : ([] as string[]),
  };
}

export const bangkok = (date: Date) =>
  date.toLocaleString("en-GB", { timeZone: ZONE, weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
const bangkokTime = (date: Date) =>
  date.toLocaleTimeString("en-GB", { timeZone: ZONE, hour: "2-digit", minute: "2-digit" });
const headNotice = (mock: VisitRow, notice?: "moved" | "cancelled", movedFrom?: Date) => ({
  key: `booking:${mock.id}:line${notice === "cancelled" ? "-cancelled" : ""}`,
  candidateId: mock.candidateId,
  bookingId: mock.id,
  kind: "line" as const,
  payload: { ...(notice ? { notice } : {}), ...(movedFrom ? { movedFrom: movedFrom.toISOString() } : {}) },
});
/**
 * Kevin, 22 Nov 2026: a test-only visit has no mock row, so no head heard of it. Each roster head of the subject gets
 * one notice. The worker finds the head's LINE group at send time.
 * shortcut: a later move to a paired link tells only the head of the new mock; add a notice to the others if heads ask.
 */
const paperHeadNotices = (paper: VisitRow, config: HiringConfig, notice?: "moved" | "cancelled", movedFrom?: Date) =>
  config.interviewers
    .filter((head) => paper.subjects.every((subject) => head.subjects.includes(subject)))
    .map((head) => ({
      key: `booking:${paper.id}:line:${head.canonicalKey}${notice === "cancelled" ? ":cancelled" : ""}`,
      candidateId: paper.candidateId,
      bookingId: paper.id,
      kind: "line" as const,
      payload: { head: head.canonicalKey, ...(notice ? { notice } : {}), ...(movedFrom ? { movedFrom: movedFrom.toISOString() } : {}) },
    }));

/** Stops a visit's rows blocking anyone. Unsent messages for them go; events still ahead are cancelled. */
export async function endVisit(tx: Database, rows: VisitRow[], status: "cancelled" | "no_show", now: Date, notifyRecruitment = true, waitForRejection = false) {
  if (notifyRecruitment) for (const row of rows) {
    if (row.kind === "mock" && row.startTime > now) await queueRecruitmentMock(tx, row, "cancelled");
  }
  const ids = rows.map((b) => b.id);
  const candidateId = rows[0].candidateId;
  await tx.update(s.hiringBookings).set({ status }).where(inArray(s.hiringBookings.id, ids));
  await tx
    .update(s.hiringOutbox)
    .set({ status: "cancelled" })
    .where(
      and(
        eq(s.hiringOutbox.candidateId, candidateId),
        inArray(s.hiringOutbox.status, ["pending", "failed"]),
        or(inArray(s.hiringOutbox.bookingId, ids), like(s.hiringOutbox.key, `${candidateId}:visit-reminder:%`)),
      ),
    );
  for (const row of rows)
    if (row.startTime > now)
      await enqueue(tx, {
        key: `booking:${row.id}:calendar-cancel`,
        candidateId,
        bookingId: row.id,
        kind: "calendar_cancel",
        createdAt: now,
        nextAttemptAt: waitForRejection ? rejectionSendAt(now) : null,
        payload: waitForRejection ? { waitForRejection: true } : {},
      });
}

/**
 * Kevin, 22 Nov 2026: a failed paper cancels the mock of the same visit, and the head hears at once. Fail closed, so a
 * head is never sent away in error: only a counted result ("done") that is "not passed" does it. A missing pass mark, a
 * result that still needs a check, and a mock that has started all leave the mock in place. The stage does not change:
 * a person still sends the Reject result.
 */
export const lockCandidate = (tx: Database, candidateId: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"hiring-candidate:" + candidateId},0))`);

/** A counted paper fail in this subject, read under the caller's `lockCandidate`. Null for anything else. */
export async function countedFail(tx: Database, candidateId: string, subject: Subject) {
  const { config } = await settings(tx);
  const [result] = await tx.select().from(s.hiringPaperResults).where(and(
    eq(s.hiringPaperResults.candidateId, candidateId), eq(s.hiringPaperResults.subject, subject),
  ));
  // A sheet with no question tried is more likely the wrong scan than a fail, so a person decides that one.
  if (result?.status !== "done" || !result.marks?.questions.some((q) => q.attempted)) return null;
  const sheet = sheetFor(result.marks, config, subject);
  // A head's override passes a near miss, so it is not a fail.
  return sheet.result === "not_passed" && !(await headOverride(tx, result)) ? { result, sheet, config } : null;
}

/** The caller holds `lockCandidate` and has read a counted fail. Returns the mock cancelled and the paper booking it followed. */
export async function cancelFailedMock(tx: Database, result: { candidateId: string; subject: Subject; bookingId: string | null }, actor: string, now: Date) {
  const rows = await visitRows(tx, result.candidateId);
  const mock = rows.find((b) => b.kind === "mock" && b.subjects.includes(result.subject) && b.startTime > now);
  // The result must be for this visit's paper: that paper has started, and a result tied to another booking is an older one.
  const exam = mock && rows.find((b) => b.kind === "paper" && b.visitId === mock.visitId);
  if (!mock || !exam || exam.startTime > now || (result.bookingId && result.bookingId !== exam.id)) return null;
  // Free the slot and alert staff now. A later-day Calendar notice must follow the result email.
  await endVisit(tx, [mock], "cancelled", now, true, localDate(mock.startTime) !== localDate(exam.startTime));
  await enqueue(tx, headNotice(mock, "cancelled"));
  await audit(tx, actor, "mock-cancelled-after-fail", result.candidateId, { subject: result.subject, bookingId: mock.id });
  return { mock, exam };
}

export async function cancelMockAfterFail(db: Database, candidateId: string, subject: Subject, actor: string, now = new Date()) {
  return withDatabaseTransaction(db, async (tx) => {
    await lockCandidate(tx, candidateId);
    // Read under the lock, so a mark changed back to a pass a moment ago is seen.
    const fail = await countedFail(tx, candidateId, subject);
    return !!fail && !!(await cancelFailedMock(tx, fail.result, actor, now));
  });
}

// ---- The HR pre-screen call that a candidate books (Kevin's decisions, 12 Nov 2026) ----

type CallLink = { id: string; exp: number };
function callToken(token: string, now: Date): CallLink {
  const cap = readBookingToken(token, now);
  if (cap.kind !== "call") throw new HiringError(404, withHelp("This booking link is no longer active."));
  return cap;
}
const callRows = (db: Database, candidateId: string) =>
  db
    .select()
    .from(s.hiringBookings)
    .where(
      and(
        eq(s.hiringBookings.candidateId, candidateId),
        eq(s.hiringBookings.kind, "call"),
        eq(s.hiringBookings.status, "confirmed"),
      ),
    );
type CallRow = Awaited<ReturnType<typeof callRows>>[number];
/** A confirmed HR call exists, ahead or started with no result yet: the `callBooked` that `profileGate` reads. */
export const hasBookedCall = async (db: Database, candidateId: string) => (await callRows(db, candidateId)).length > 0;
/** A booking or a good call answers the reminder, so one that still waits must not leave. */
export const cancelCallReminder = (tx: Database, candidateId: string) =>
  tx
    .update(s.hiringOutbox)
    .set({ status: "cancelled" })
    .where(and(eq(s.hiringOutbox.key, `${candidateId}:call-invite-reminder`), inArray(s.hiringOutbox.status, ["pending", "failed"])));
/** The candidate's call that has not ended. A call that ended with no result stays in the past and does not stop a new one. */
const comingCall = async (db: Database, candidateId: string, now: Date) =>
  (await callRows(db, candidateId)).find((b) => b.endTime > now);
/** After a good call, a stop or a hand invite, HR will not make a call that is still ahead. */
export async function cancelComingCall(tx: Database, candidateId: string, now: Date) {
  const rows = (await callRows(tx, candidateId)).filter((b) => b.startTime > now);
  if (rows.length) await endVisit(tx, rows, "cancelled", now, false);
}
/** HR's "No answer" for a call that has started. The slot is closed as a no-show, and the link lets the candidate book again. */
export async function missStartedCall(tx: Database, candidateId: string, now: Date) {
  const rows = (await callRows(tx, candidateId)).filter((b) => b.startTime <= now);
  if (rows.length) await endVisit(tx, rows, "no_show", now, false);
}
/**
 * The link works only while HR must still call this candidate: the same rule as the Calls tab. A good call, a stop, a
 * move to review or a closed subject ends it. Returns the subject the form would go for.
 */
async function openCall(db: Database, cap: CallLink, config: HiringConfig) {
  const [entry] = await callQueue(db, config, cap.id);
  if (!entry) throw new HiringError(404, withHelp("This booking link is no longer active."));
  return entry.subject;
}
function callMoveRefusal(call: CallRow, now: Date) {
  if (call.rescheduleOf) return withHelp("This R1 interview has already moved once.");
  if (call.startTime <= now) return withHelp("This R1 interview has started and cannot move.");
  return null;
}
type HrBusyRead = { at: number; key: string; read: ReturnType<typeof readHrBusy> };
const hrBusyCache = globalThis as { __bgscheduler_hiringHrBusy?: HrBusyRead };
/**
 * HR's calendar for the dates on offer. It throws when Google gives no complete answer, so no time is shown.
 * A page read keeps one answer for 60 seconds on this server instance: every candidate reads the same calendar, and a
 * link must not be able to flood Google. A failed read stays cached too. `fresh` is the confirm step: it always reads
 * live, and it drops the kept answer so a refusal is not followed by a list that still shows the same time.
 */
async function hrBusy(db: Database, config: HiringConfig, now: Date, fresh = false, signing = false) {
  const dates = businessDates(now, signing ? [...config.holidays, ...CONTRACT_HOLIDAYS] : config.holidays);
  const from = instant(dates[0], CALL_DAY_START),
    to = instant(dates.at(-1)!, CALL_DAY_END);
  const key = `${signing}|${config.connectedEmail}|${from.toISOString()}|${to.toISOString()}`;
  const hit = hrBusyCache.__bgscheduler_hiringHrBusy;
  if (!fresh && hit?.key === key && Date.now() - hit.at < 60_000) return { dates, busy: await hit.read };
  const read = readHrBusy(config.connectedEmail, from, to, db, signing);
  hrBusyCache.__bgscheduler_hiringHrBusy = fresh ? undefined : { at: Date.now(), key, read };
  // The kept promise must not become an unhandled rejection when no later page read awaits it.
  if (!fresh) read.catch(() => {});
  return { dates, busy: await read };
}
/**
 * A call whose time has passed with no result from HR. The candidate waits for HR: a "No answer" closes it and opens the
 * link again. Without this a link could book a new call every time the last one ended.
 */
const CALL_PASSED = "Your R1 interview time has passed. BeGifted will contact you about a new time.";
/**
 * Can the call page show times now? Rules and setup shows this, and no call link leaves unless it says `readable`.
 * It shares the page's 60-second read, so it reports what a candidate would get.
 */
export async function callCalendarState(db: Database, config: HiringConfig, now = new Date(), signing = false) {
  if (!(await googleConnectionStatus(config.connectedEmail, db)).freeBusy) return "reconnect" as const;
  try {
    await hrBusy(db, config, now, signing, signing);
    return "readable" as const;
  } catch (error) {
    if (!(error instanceof HiringError)) throw error;
    return "unreadable" as const;
  }
}
const passedCall = (rows: CallRow[], now: Date) => rows.some((b) => b.endTime <= now);
/** The calls other candidates hold. HR's calendar shows them too once the event exists; this covers the time before that. */
const otherCalls = async (db: Database, candidateId: string, now: Date) =>
  (
    await db
      .select({ candidateId: s.hiringBookings.candidateId, start: s.hiringBookings.startTime, end: s.hiringBookings.endTime })
      .from(s.hiringBookings)
      .where(and(inArray(s.hiringBookings.kind, ["call", "contract"]), eq(s.hiringBookings.status, "confirmed"), gte(s.hiringBookings.endTime, now)))
  ).filter((b) => b.candidateId !== candidateId);

export async function callView(token: string, db: Database = getDb(), now = new Date()) {
  const cap = callToken(token, now);
  const { config } = await settings(db);
  await openCall(db, cap, config);
  const enabled = bookable(config, cap.id);
  const rows = await callRows(db, cap.id);
  const own = rows.find((b) => b.endTime > now);
  const refusal = own ? callMoveRefusal(own, now) : passedCall(rows, now) ? withHelp(CALL_PASSED) : null;
  let slots: ReturnType<typeof callSlots> = [];
  let notice: string | null = null;
  if (!enabled) notice = withHelp("Booking is temporarily paused.");
  else if (refusal) notice = refusal;
  else {
    try {
      const { dates, busy } = await hrBusy(db, config, now);
      slots = r1Slots(dates, [...busy, ...(await otherCalls(db, cap.id, now))], now).filter(
        (slot) => new Date(slot.start).getTime() < cap.exp * 1000 && slot.start !== own?.startTime.toISOString(),
      );
      if (!slots.length) notice = withHelp("There are no open R1 interview times at the moment. Please try again later.");
    } catch (error) {
      // The calendar could not be read. A time that cannot be proved free is not shown.
      if (!(error instanceof HiringError)) throw error;
      notice = withHelp("R1 interview times cannot be shown at the moment. Please try again later.");
    }
  }
  // The stored phone number is never returned: the link is the only check, and a link can be forwarded.
  return {
    kind: "call" as const,
    // A call booked before 22 Nov 2026 lasts 15 minutes.
    minutes: own ? Math.round((own.endTime.getTime() - own.startTime.getTime()) / 60000) : CALL_MINUTES,
    enabled,
    slots,
    call: own ? { start: own.startTime.toISOString(), end: own.endTime.toISOString() } : null,
    canMove: enabled && !!own && !refusal,
    notice,
  };
}

/** The HR call email's résumé line. The worker changes it when the file cannot be attached at send time. */
export const RESUME_ATTACHED = "Attached to this email";
export const RESUME_NOT_ATTACHED = "Could not be attached. See the Hiring page.";

/** The candidate chooses a call time and gives the number to call. A move is this with `move: true`, once. */
export async function bookCall(token: string, value: unknown, db: Database = getDb(), now = new Date()) {
  const input = callBookingSchema.parse(value);
  const cap = callToken(token, now);
  const start = new Date(input.start).getTime();
  const { config } = await settings(db);
  if (!bookable(config, cap.id)) throw new HiringError(503, "Booking is temporarily unavailable.");
  await openCall(db, cap, config);
  // A retry returns the original call. It still saves the number, so a corrected number is not lost.
  const prior = await comingCall(db, cap.id, now);
  if (prior?.startTime.getTime() === start) {
    await db.update(s.hiringCandidates).set({ phone: input.phone }).where(eq(s.hiringCandidates.id, cap.id));
    return prior;
  }
  const refuseChange = (own: CallRow | undefined, rows: CallRow[]) => {
    if (!own) {
      if (passedCall(rows, now)) throw new HiringError(409, withHelp(CALL_PASSED));
      return;
    }
    if (!input.move) throw new HiringError(409, "You already have a booked R1 interview. Use Move this R1 interview to change it.");
    const refusal = callMoveRefusal(own, now);
    if (refusal) throw new HiringError(409, refusal);
  };
  refuseChange(prior, await callRows(db, cap.id));
  // One live read of HR's calendar, just before the transaction: a Google call inside it would hold HR's lock for seconds.
  const calendar = await hrBusy(db, config, now, true).catch((error) => {
    if (!(error instanceof HiringError)) throw error;
    throw new HiringError(503, withHelp("R1 interview times cannot be checked at the moment. Please try again later."));
  });
  return withDatabaseTransaction(db, async (tx) => {
    await tx.execute(sql`select id from hiring_candidates where id=${cap.id} for update`);
    // The booking trigger takes these two locks as well. Taking them here, in its order, serialises every call booking.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"hiring-candidate:" + cap.id},0))`);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"sit-in:" + HR_CALL_KEY},0))`);
    const latest = await settings(tx);
    if (!bookable(latest.config, cap.id)) throw new HiringError(503, "Booking has been paused.");
    const subject = await openCall(tx, cap, latest.config);
    const rows = await callRows(tx, cap.id);
    const own = rows.find((b) => b.endTime > now);
    if (own?.startTime.getTime() === start) return own;
    refuseChange(own, rows);
    const slot = r1Slots(calendar.dates, [...calendar.busy, ...(await otherCalls(tx, cap.id, now))], new Date()).find(
      (v) => new Date(v.start).getTime() === start && start < cap.exp * 1000,
    );
    if (!slot) throw new HiringError(409, "That R1 interview time is no longer available. Choose another time.");
    const candidate = await candidateById(tx, cap.id);
    if (own) await endVisit(tx, [own], "cancelled", now, false);
    const [call] = await tx
      .insert(s.hiringBookings)
      .values({
        candidateId: cap.id,
        kind: "call",
        subjects: [subject],
        interviewerKey: HR_CALL_KEY,
        interviewerEmail: HR_CALENDAR,
        calendarOwner: latest.config.connectedEmail,
        startTime: new Date(slot.start),
        endTime: new Date(slot.end),
        rescheduleOf: own?.id,
        evidence: { checkedAt: new Date().toISOString(), source: "google-freebusy" },
      })
      .returning();
    // No revision change: HR's next click on an open Calls tab sends the revision it loaded.
    await tx.update(s.hiringCandidates).set({ phone: input.phone }).where(eq(s.hiringCandidates.id, cap.id));
    if (candidate.email)
      await enqueue(tx, {
        key: `booking:${call.id}:email`,
        candidateId: cap.id,
        bookingId: call.id,
        kind: "email",
        payload: {
          to: candidate.email,
          // HR gets its own email below, with the résumé. The candidate's copy must not carry the file.
          cc: [],
          ...hiringEmail({
            subject: `BeGifted R1: HR Interview ${own ? "moved" : "confirmed"}`,
            hero: "r1",
            process: 1,
            preheader: `${bangkok(call.startTime)} (Bangkok). Google Meet video call.`,
            title: own ? "Your R1 interview has moved" : "Your R1 interview is confirmed",
            name: candidate.name,
            paragraphs: [`Your R1: HR Interview with BeGifted ${own ? "has moved. The new time is below" : "is confirmed"}.`],
            details: [
              { label: "Time", value: `${bangkok(call.startTime)}–${bangkokTime(call.endTime)} (Bangkok)` },
              { label: "Where", value: "Google Meet. The link is in your Google Calendar invitation." },
              { label: "Backup phone", value: input.phone },
            ],
            ...(own ? {} : { action: { label: "Move your R1 interview", url: callLink(cap.id, new Date(cap.exp * 1000)) } }),
            after: [
              own ? "This interview cannot move again through the link." : "You can move this interview once, before it starts.",
              "Please join from a quiet place, with your camera and microphone on.",
              "For other changes, use the contact link below.",
            ],
          }),
        },
      });
    const resume = !!storedResume(cap.id, candidate.resumePath, candidate.resumeType);
    await enqueue(tx, {
      key: `booking:${call.id}:hr-email`,
      candidateId: cap.id,
      bookingId: call.id,
      kind: "email",
      payload: {
        to: HR_CALENDAR,
        cc: [],
        attachResume: resume,
        ...hiringEmail({
          subject: `R1 ${own ? "moved" : "booked"}: ${candidate.name}`,
          preheader: `${bangkok(call.startTime)} (Bangkok). Google Meet. Backup phone ${input.phone}.`,
          title: `R1: HR Interview ${own ? "moved" : "booked"}`,
          name: "HR team",
          paragraphs: [`${candidate.name} ${own ? "moved" : "booked"} R1: HR Interview. Join with the Google Meet link in the calendar event. Phone the backup number only if the video call fails.`],
          details: [
            { label: "Candidate", value: candidate.name },
            { label: "Subject", value: subject },
            { label: "Time", value: `${bangkok(call.startTime)}–${bangkokTime(call.endTime)} (Bangkok)` },
            { label: "Backup phone", value: input.phone },
            { label: "Email", value: candidate.email ?? "Not recorded" },
            { label: "Résumé", value: resume ? RESUME_ATTACHED : "No file stored. See the Hiring page." },
          ],
          ...(own ? { after: [`The old time, ${bangkok(own.startTime)} (Bangkok), is cancelled.`] } : {}),
        }),
      },
    });
    await enqueue(tx, {
      key: `booking:${call.id}:calendar`,
      candidateId: cap.id,
      bookingId: call.id,
      kind: "calendar",
      payload: {},
    });
    await cancelCallReminder(tx, cap.id);
    // The phone number stays out of the audit row.
    await audit(tx, "candidate", own ? "call-moved" : "call-booked", cap.id, { start: slot.start });
    return call;
  });
}

/** The candidate chooses a time and the server assigns the head. A move is this with `move: true`, once. */
export async function bookVisit(token: string, value: unknown, db: Database = getDb(), now = new Date()) {
  const input = visitBookingSchema.parse(value);
  const cap = visitToken(token, now);
  const start = new Date(input.start).getTime();
  const { config } = await settings(db);
  if (!bookable(config, cap.id)) throw new HiringError(503, "Booking is temporarily unavailable.");
  // A retry returns the original visit.
  const twoDay = cap.kind === "two-day" || cap.kind === "retest";
  const mockStart = input.mockStart ? new Date(input.mockStart).getTime() : null;
  /** The booked visit already has these times: a retry, which returns the original. */
  const same = (rows: VisitRow[]) =>
    examOf(rows)?.startTime.getTime() === start && (!twoDay || rows.find((b) => b.kind === "mock")?.startTime.getTime() === mockStart);
  const priorRows = await visitRows(db, cap.id);
  if (same(priorRows)) return examOf(priorRows)!;
  const open = await openVisit(db, cap, config, now, input.subject);
  if (twoDay && mockStart === null) throw new HiringError(400, "Choose a mock teaching time too.");
  if (cap.kind === "paper-visit" && !open.rows.some((row) => row.kind === "mock")) {
    return withDatabaseTransaction(db, async (tx) => {
      await tx.execute(sql`select id from hiring_candidates where id=${cap.id} for update`);
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"hiring-candidate:" + cap.id},0))`);
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('hiring:paper',0))`);
      const { config: current } = await settings(tx);
      if (!bookable(current, cap.id)) throw new HiringError(503, "Booking has been paused.");
      const { candidate, subject, rows } = await openVisit(tx, cap, current, now);
      const previous = examOf(rows);
      if (previous?.startTime.getTime() === start) return previous;
      const used = await movesUsed(tx, rows);
      if (previous && (!input.move || moveRefusal(rows, now, used)))
        throw new HiringError(409, moveRefusal(rows, now, used) ?? "Use Move this visit to choose another time.");
      const left = CANDIDATE_MOVES - (previous ? used + 1 : 0);
      if (input.subject !== subject) throw new HiringError(409, "This assessment is for another subject.");
      const slot = (await paperVisitSlots(tx, current, subject, cap, rows, new Date())).find((v) => Date.parse(v.examStart) === start);
      if (!slot) throw new HiringError(409, "That paper assessment time is no longer available. Choose another time.");
      if (previous) await endVisit(tx, rows, "cancelled", now, false);
      const [paper] = await tx.insert(s.hiringBookings).values({
        candidateId: cap.id, kind: "paper", subjects: [subject], visitId: randomUUID(),
        calendarOwner: current.connectedEmail, startTime: new Date(slot.examStart), endTime: new Date(slot.examEnd),
        rescheduleOf: previous?.id, evidence: { checkedAt: now.toISOString(), source: "office-capacity" },
      }).returning();
      await tx.update(s.hiringCandidates).set({ stage: "onsite_booked", revision: candidate.revision + 1, updatedAt: now }).where(eq(s.hiringCandidates.id, cap.id));
      if (candidate.email) await enqueue(tx, {
        key: `booking:${paper.id}:email`, candidateId: cap.id, bookingId: paper.id, kind: "email",
        payload: { to: candidate.email, ...hiringEmail({
          subject: "BeGifted paper assessment confirmed", preheader: bangkok(paper.startTime),
          hero: "visit",
          title: "Your paper assessment is confirmed", name: candidate.name,
          paragraphs: ["We will contact you after we grade your paper."],
          details: [
            { label: "Subject", value: subject },
            { label: "Time", value: `${bangkok(paper.startTime)}–${bangkokTime(paper.endTime)} (Bangkok)` },
            { label: "Location", value: current.location },
          ],
          ...(left > 0 ? { action: { label: "Move your visit", url: visitLink(cap.id, candidate.inviteExpiresAt!, "paper-visit") } } : {}),
          after: [movesLeftText(left, "this visit", "it starts")],
        }) },
      });
      await enqueue(tx, { key: `booking:${paper.id}:calendar`, candidateId: cap.id, bookingId: paper.id, kind: "calendar", payload: {} });
      for (const job of paperHeadNotices(paper, current, previous ? "moved" : undefined, previous?.startTime)) await enqueue(tx, job);
      await audit(tx, "candidate-link", previous ? "visit-move" : "visit-booking", cap.id, { visitId: paper.visitId, subject, examStart: slot.examStart });
      return paper;
    });
  }
  /** Refuses a change that is not a move the candidate still has. Returns the moves used. */
  const refuseChange = async (d: Database, rows: VisitRow[]) => {
    if (!rows.length) return 0;
    if (!input.move) throw new HiringError(409, "You already have a booked visit. Use Move this visit to change it.");
    const used = await movesUsed(d, rows);
    const refusal = moveRefusal(rows, now, used);
    if (refusal) throw new HiringError(409, refusal);
    return used;
  };
  await refuseChange(db, open.rows);
  if (input.subject !== open.subject)
    throw new HiringError(409, withHelp("This visit is for another subject."));
  const unavailable = () => new HiringError(409, "That visit time is no longer available. Choose another time.");
  // The same live read as the list, so the head assigned here is the head the candidate's list was built on.
  const live = (await liveForList(db, config, [open.subject], now)) ?? undefined;
  /** The chosen times, if still open. A two-day visit joins a test time and a mock teaching hour that follows it (`mockCanFollow`). */
  const pick = async (d: Database, c: HiringConfig, subject: Subject, rows: VisitRow[], at: Date) => {
    if (!twoDay) return (await offeredSlots(d, c, subject, cap, rows, at, db, live)).find((v) => new Date(v.examStart).getTime() === start);
    const { tests, mocks } = await twoDaySlots(d, c, subject, cap, at, db, live);
    const test = tests.find((v) => Date.parse(v.examStart) === start);
    const mock = mocks.find((v) => Date.parse(v.start) === mockStart);
    // `date` is the day of the head's hour: the live Wise check reads it.
    return test && mock && mockCanFollow(test.examEnd, mock.start)
      ? { date: mock.date, examStart: test.examStart, examEnd: test.examEnd, mockStart: mock.start, mockEnd: mock.end, interviewerKey: mock.interviewerKey, subject }
      : undefined;
  };
  const slot = await pick(db, config, open.subject, open.rows, now);
  if (!slot) throw unavailable();
  // The head's hour is the only part Wise can block. Office staff supervise the exam.
  const evidence = await verifyLiveSlot(db, {
    date: slot.date,
    start: slot.mockStart,
    end: slot.mockEnd,
    interviewerKey: slot.interviewerKey,
    subjects: [slot.subject],
  });
  return withDatabaseTransaction(db, async (tx) => {
    await tx.execute(sql`select id from hiring_candidates where id=${cap.id} for update`);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"hiring-candidate:" + cap.id},0))`);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"hiring:paper"},0))`);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"sit-in:" + slot.interviewerKey},0))`);
    const latest = await settings(tx);
    if (!bookable(latest.config, cap.id)) throw new HiringError(503, "Booking has been paused.");
    const { candidate, subject, rows } = await openVisit(tx, cap, latest.config, now, input.subject);
    if (same(rows)) return examOf(rows)!;
    const left = CANDIDATE_MOVES - (rows.length ? (await refuseChange(tx, rows)) + 1 : 0);
    if (input.subject !== subject) throw new HiringError(409, withHelp("This visit is for another subject."));
    const fresh = await pick(tx, latest.config, subject, rows, new Date());
    // Only this head's lock is held, and the live read was for this head.
    if (!fresh || fresh.interviewerKey !== slot.interviewerKey) throw unavailable();
    const head = latest.config.interviewers.find((i) => i.canonicalKey === fresh.interviewerKey);
    const [group] = await tx
      .select()
      .from(s.progressLineGroups)
      .where(and(eq(s.progressLineGroups.canonicalKey, fresh.interviewerKey), eq(s.progressLineGroups.enabled, true)));
    if (!head || !group) throw new HiringError(409, withHelp("Interviewer notifications are not configured."));
    const oldMock = rows.find((b) => b.kind === "mock");
    if (rows.length) await endVisit(tx, rows, "cancelled", now, false);
    const visitId = randomUUID();
    const shared = {
      candidateId: cap.id,
      subjects: [subject],
      calendarOwner: latest.config.connectedEmail,
      visitId,
    };
    const examRange = { startTime: new Date(fresh.examStart), endTime: new Date(fresh.examEnd) };
    const mockRange = { startTime: new Date(fresh.mockStart), endTime: new Date(fresh.mockEnd) };
    const [exam, mock] = await tx
      .insert(s.hiringBookings)
      .values([
        {
          ...shared,
          ...examRange,
          kind: "paper" as const,
          rescheduleOf: examOf(rows)?.id,
          evidence: { checkedAt: new Date().toISOString(), source: "office-capacity" },
        },
        {
          ...shared,
          ...mockRange,
          kind: "mock" as const,
          interviewerKey: head.canonicalKey,
          interviewerEmail: head.email,
          lineGroupId: group.groupId,
          rescheduleOf: oldMock?.id,
          evidence,
        },
      ])
      .returning();
    await tx
      .update(s.hiringCandidates)
      .set({ stage: "onsite_booked", visitSubject: subject, revision: candidate.revision + 1, updatedAt: new Date() })
      .where(eq(s.hiringCandidates.id, candidate.id));
    // A retest booking: the Reject no longer stands, so a later result can be sent (decisions.ts assertAllowed).
    if (candidate.stage === "rejected")
      await tx
        .update(s.hiringDecisions)
        .set({ status: "replaced" })
        .where(and(eq(s.hiringDecisions.candidateId, candidate.id), eq(s.hiringDecisions.status, "sent")));
    if (candidate.email)
      await enqueue(tx, {
        key: `booking:${exam.id}:email`,
        candidateId: cap.id,
        bookingId: exam.id,
        kind: "email",
        payload: {
          to: candidate.email,
          ...hiringEmail({
            subject: `BeGifted onsite visit ${rows.length ? "moved" : "confirmed"}`,
            preheader: `Test ${bangkok(exam.startTime)} (Bangkok). If you pass, mock teaching follows ${twoDay ? `on ${bangkok(mock.startTime)}` : "on the same day"}.`,
            title: rows.length ? "Your visit has moved" : "Your visit is confirmed",
            tone: "ink",
            name: candidate.name,
            paragraphs: ["Prepare your lesson before the test. You will teach only if you pass."],
            details: [
              { label: "Subject", value: subject },
              { label: "Test", value: `${bangkok(exam.startTime)}–${bangkokTime(exam.endTime)} (Bangkok)` },
              { label: twoDay ? "Final round: mock teaching, if you pass" : "Mock teaching, if you pass", value: `${bangkok(mock.startTime)}–${bangkokTime(mock.endTime)} (Bangkok), with ${head.canonicalKey}` },
              { label: "Location", value: latest.config.location },
            ],
            ...(left > 0
              ? { action: { label: twoDay ? "Move your times" : "Move your visit", url: visitLink(cap.id, candidate.inviteExpiresAt!, twoDay ? "two-day" : "visit") } }
              : {}),
            steps: twoDay ? TWO_DAY_STEPS : VISIT_STEPS,
            list: VISIT_BRING,
            after: [
              movesLeftText(left, twoDay ? "your times" : "this visit", twoDay ? "the test starts" : "it starts"),
              "For other changes, use the contact link below.",
            ],
            mockSubject: subject,
          }),
        },
      });
    for (const row of [exam, mock])
      await enqueue(tx, {
        key: `booking:${row.id}:calendar`,
        candidateId: cap.id,
        bookingId: row.id,
        kind: "calendar",
        payload: {},
      });
    // A paper-only booking that moves to a paired link has no old mock, so its mock is new to the head.
    await queueRecruitmentMock(tx, mock, oldMock ? "moved" : "booked", oldMock?.startTime);
    await enqueue(tx, headNotice(mock, oldMock ? "moved" : undefined, oldMock?.startTime));
    // With a new head, the old head still needs to hear that the hour is free.
    if (oldMock && oldMock.interviewerKey !== head.canonicalKey) await enqueue(tx, headNotice(oldMock, "cancelled"));
    await audit(tx, "candidate-link", rows.length ? "visit-move" : "visit-booking", cap.id, {
      visitId,
      subject,
      head: head.canonicalKey,
      examStart: fresh.examStart,
      movedFrom: examOf(rows)?.startTime.toISOString() ?? null,
      ...(candidate.stage === "rejected" ? { retest: true } : {}),
    });
    return exam;
  });
}

/**
 * The appointment staff can change (Kevin, 10 Dec 2026): the mock teaching still ahead, with the test of the same visit
 * (ahead or already sat), or a test still ahead with no mock. An older mock with no visit id counts too.
 */
async function staffVisit(db: Database, id: string, now: Date) {
  const rows = await db
    .select()
    .from(s.hiringBookings)
    .where(and(eq(s.hiringBookings.candidateId, id), eq(s.hiringBookings.status, "confirmed"), inArray(s.hiringBookings.kind, ["paper", "mock"])));
  const ahead = rows.filter((b) => b.startTime > now).sort((a, b) => a.startTime.getTime() - b.startTime.getTime());
  const mock = ahead.find((b) => b.kind === "mock");
  const exam = mock ? (mock.visitId ? rows.find((b) => b.kind === "paper" && b.visitId === mock.visitId) : undefined) : ahead.find((b) => b.kind === "paper");
  if (!mock && !exam) throw new HiringError(409, "This candidate has no appointment ahead to change.");
  return { exam, mock, examAhead: !!exam && exam.startTime > now };
}
type StaffVisit = Awaited<ReturnType<typeof staffVisit>>;

/**
 * The times staff can choose: the same lists the candidate's link builds (`availableSlots`), so every rule holds: test
 * office hours and room, the head's saved office days and hours (a work-from-home day gives no time), Wise classes and
 * leave, lunch, sit-ins, other hiring bookings and the weekly limit. The candidate's own times stay in the lists. When
 * two heads are free at one time, the current head keeps the mock.
 */
async function staffSlots(db: Database, config: HiringConfig, id: string, visit: StaffVisit, now: Date, indexDb = db, live?: LiveBusy, want = { tests: true, mocks: true }) {
  const tests = want.tests && visit.examAhead ? await availableSlots(db, config, "paper", visit.exam!.subjects, now, db, undefined, id) : [];
  const byStart = new Map<string, Awaited<ReturnType<typeof availableSlots>>[number]>();
  if (want.mocks && visit.mock)
    for (const slot of await availableSlots(db, config, "mock", visit.mock.subjects, now, indexDb, live, id))
      if (!byStart.has(slot.start) || slot.interviewerKey === visit.mock.interviewerKey) byStart.set(slot.start, slot);
  return { tests, mocks: [...byStart.values()] };
}

/** The worker drops every message for a stopped or decided candidate, so a change would tell no one. */
function staffChangeAllowed(stage: string) {
  if (stage === "stopped" || isDecided(stage as never))
    throw new HiringError(409, "This candidate is stopped or has a sent decision. Cancel the visit instead.");
}

/** What the "Change time" panel shows: the booked times and every time that is open now. */
export async function staffVisitTimes(id: string, db: Database = getDb(), now = new Date()) {
  const { config } = await settings(db);
  staffChangeAllowed((await candidateById(db, id)).stage);
  const visit = await staffVisit(db, id, now);
  const { exam, mock } = visit;
  let lists: Awaited<ReturnType<typeof staffSlots>> = { tests: [], mocks: [] };
  let notice: string | null = null;
  let live: LiveBusy | null = null;
  if (!bookable(config, id)) notice = "Booking is paused in Hiring settings, so no time can change.";
  else {
    // The test list does not read Wise, so a stale Wise copy leaves it open.
    lists = await staffSlots(db, config, id, visit, now, db, undefined, { tests: true, mocks: false });
    try {
      live = mock ? await liveForList(db, config, mock.subjects, now) : null;
      lists.mocks = (await staffSlots(db, config, id, visit, now, db, live ?? undefined, { tests: false, mocks: true })).mocks;
    } catch (error) {
      // A stale Wise copy: no mock teaching time is shown, as on the candidate's page.
      if (!(error instanceof HiringError)) throw error;
      notice = error.message;
    }
  }
  return {
    subject: (mock ?? exam)!.subjects.join(", "),
    exam: exam ? { start: exam.startTime.toISOString(), end: exam.endTime.toISOString(), ahead: visit.examAhead } : null,
    mock: mock ? { start: mock.startTime.toISOString(), end: mock.endTime.toISOString(), head: mock.interviewerKey } : null,
    tests: lists.tests.map(({ date, start, end }) => ({ date, start, end })),
    mocks: lists.mocks.map(({ date, start, end, interviewerKey }) => ({ date, start, end, head: interviewerKey ?? null })),
    gapMinutes: VISIT_GAP_MINUTES,
    checkedAt: live?.checkedAt ?? null,
    // The booked head cannot take the booked hour now. Only days the lists cover can say so: today is never listed.
    mockLost: !!mock && !notice && businessDates(now, config.holidays).includes(localDate(mock.startTime))
      && !lists.mocks.some((slot) => Date.parse(slot.start) === mock.startTime.getTime() && slot.interviewerKey === mock.interviewerKey),
    notice,
  };
}

/**
 * Staff change the test time, the mock teaching time, or both, from the Hiring page. Only a row whose time changes is
 * replaced. A new time must be in `staffSlots` (read again inside the lock), the head's hour gets the live Wise check,
 * and the mock must still follow the test. The candidate's move count and the 24-hour rule do not apply to staff.
 */
export async function moveVisitByStaff(
  id: string,
  input: { revision: number; start?: string; mockStart?: string; reason: string },
  actor: string,
  db: Database = getDb(),
  now = new Date(),
) {
  const { config } = await settings(db);
  if (!bookable(config, id)) throw new HiringError(503, "Booking is paused in Hiring settings.");
  // Before any Wise read: a refused candidate must get this answer, not a Wise one. Checked again inside the lock.
  staffChangeAllowed((await candidateById(db, id)).stage);
  const visit = await staffVisit(db, id, now);
  // A test-only change reads no Wise data, so a stale Wise copy does not stop it.
  const want = { tests: !!input.start, mocks: !!input.mockStart };
  const live = want.mocks && visit.mock ? ((await liveForList(db, config, visit.mock.subjects, now)) ?? undefined) : undefined;
  const gone = (what: string) => new HiringError(409, `That ${what} time is no longer open. Choose another time.`);
  /** The rows to replace: null keeps a row. */
  const plan = async (d: Database, c: HiringConfig, v: StaffVisit, at: Date) => {
    const newTest = !!input.start && Date.parse(input.start) !== v.exam?.startTime.getTime();
    if (newTest && !v.exam) throw new HiringError(409, "This booking has no test to change.");
    if (newTest && !v.examAhead) throw new HiringError(409, "The test has started, so its time cannot change.");
    if (input.mockStart && !v.mock) throw new HiringError(409, "This candidate has no mock teaching ahead.");
    const { tests, mocks } = await staffSlots(d, c, id, v, at, db, live, want);
    const test = newTest ? tests.find((slot) => Date.parse(slot.start) === Date.parse(input.start!)) : null;
    const open = input.mockStart ? mocks.find((slot) => Date.parse(slot.start) === Date.parse(input.mockStart!)) : null;
    // The booked hour is a change too when only another head can take it (the booked head is not in the office).
    const sameHour = !!input.mockStart && Date.parse(input.mockStart) === v.mock?.startTime.getTime();
    // An hour that no head can take now is refused, never kept without a word: `undefined` stays `undefined`.
    const mock = sameHour && open?.interviewerKey === v.mock!.interviewerKey ? null : open;
    if (test === undefined) throw gone("test");
    if (mock === undefined) throw gone("mock teaching");
    if (!test && !mock) throw new HiringError(409, "Choose a new time first.");
    const examEnd = test?.end ?? v.exam?.endTime;
    const mockAt = mock?.start ?? v.mock?.startTime;
    if (examEnd && mockAt && !mockCanFollow(examEnd, mockAt))
      throw new HiringError(409, `The mock teaching must start at least ${VISIT_GAP_MINUTES} minutes after the test ends. Change both times.`);
    return { test, mock };
  };
  const first = await plan(db, config, visit, now);
  // The head's hour is the only part Wise can block, as for a candidate's booking.
  const evidence = first.mock
    ? await verifyLiveSlot(db, { ...first.mock, subjects: visit.mock!.subjects })
    : null;
  return withDatabaseTransaction(db, async (tx) => {
    await tx.execute(sql`select id from hiring_candidates where id=${id} for update`);
    await lockCandidate(tx, id);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"hiring:paper"},0))`);
    if (first.mock) await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"sit-in:" + first.mock.interviewerKey},0))`);
    const latest = await settings(tx);
    if (!bookable(latest.config, id)) throw new HiringError(503, "Booking is paused in Hiring settings.");
    const candidate = await candidateById(tx, id);
    staffChangeAllowed(candidate.stage);
    const v = await staffVisit(tx, id, now);
    if (candidate.revision !== input.revision || v.exam?.id !== visit.exam?.id || v.mock?.id !== visit.mock?.id)
      throw new HiringError(409, "This candidate changed. Refresh the page.");
    const fresh = await plan(tx, latest.config, v, new Date());
    // Only this head's lock is held, and the live read was for this head.
    if (fresh.mock?.interviewerKey !== first.mock?.interviewerKey) throw gone("mock teaching");
    const head = fresh.mock ? latest.config.interviewers.find((i) => i.canonicalKey === fresh.mock!.interviewerKey) : undefined;
    const [group] = head
      ? await tx.select().from(s.progressLineGroups).where(and(eq(s.progressLineGroups.canonicalKey, head.canonicalKey), eq(s.progressLineGroups.enabled, true)))
      : [];
    if (fresh.mock && (!head || !group)) throw new HiringError(409, "Interviewer notifications are not configured for this head.");
    const newExam = fresh.test ? { startTime: new Date(fresh.test.start), endTime: new Date(fresh.test.end) } : null;
    await endVisit(tx, [newExam ? v.exam! : null, fresh.mock ? v.mock! : null].filter((row) => row !== null), "cancelled", now, false);
    // An earlier email holds both times, keyed by either row. One that has not left yet must not follow the new email.
    await tx
      .update(s.hiringOutbox)
      .set({ status: "cancelled" })
      .where(and(
        inArray(s.hiringOutbox.key, [v.exam, v.mock].filter((row) => !!row).map((row) => `booking:${row!.id}:email`)),
        inArray(s.hiringOutbox.status, ["pending", "failed"]),
      ));
    // Readers take a visit's rows by visit id and expect one status, so the changed visit gets a new id and a kept row
    // moves to it. An old-flow booking has no visit id and stays so.
    const visitId = (v.exam ?? v.mock)!.visitId ? randomUUID() : null;
    if (visitId)
      await tx
        .update(s.hiringBookings)
        .set({ visitId })
        .where(inArray(s.hiringBookings.id, [newExam ? null : v.exam?.id, fresh.mock ? null : v.mock?.id].filter((x) => !!x) as string[]));
    const base = { candidateId: id, calendarOwner: latest.config.connectedEmail, visitId };
    const [exam] = newExam
      ? await tx
          .insert(s.hiringBookings)
          .values({
            ...base, kind: "paper", subjects: v.exam!.subjects, ...newExam,
            evidence: { checkedAt: new Date().toISOString(), source: "office-capacity" },
          })
          .returning()
      : [v.exam && { ...v.exam, visitId }];
    const [mock] = fresh.mock
      ? await tx
          .insert(s.hiringBookings)
          .values({
            ...base, kind: "mock", subjects: v.mock!.subjects,
            startTime: new Date(fresh.mock.start), endTime: new Date(fresh.mock.end),
            interviewerKey: head!.canonicalKey, interviewerEmail: head!.email, lineGroupId: group.groupId, evidence: evidence!,
          })
          .returning()
      : [v.mock && { ...v.mock, visitId }];
    await tx.update(s.hiringCandidates).set({ revision: candidate.revision + 1, updatedAt: now }).where(eq(s.hiringCandidates.id, id));
    const changed = [newExam ? exam! : null, fresh.mock ? mock! : null].filter((row) => row !== null);
    // The candidate's own link works only while the test is more than 24 hours ahead, inside the link's life, with a move left.
    const link = candidate.inviteExpiresAt && candidate.stage === "onsite_booked" && exam?.visitId
      && exam.startTime.getTime() - now.getTime() >= DAY && exam.startTime < candidate.inviteExpiresAt && (await movesUsed(tx, [exam])) < CANDIDATE_MOVES
      ? visitLink(id, candidate.inviteExpiresAt, mock ? "two-day" : "paper-visit")
      : null;
    if (candidate.email)
      await enqueue(tx, {
        key: `booking:${changed[0].id}:email`,
        candidateId: id,
        bookingId: changed[0].id,
        kind: "email",
        payload: {
          to: candidate.email,
          ...hiringEmail({
            subject: "BeGifted changed your appointment time",
            hero: mock ? undefined : "visit",
            preheader: changed.map((row) => `${row.kind === "paper" ? "Test" : "Mock teaching"} ${bangkok(row.startTime)} (Bangkok)`).join(". "),
            title: "Your appointment time has changed",
            tone: "ink",
            name: candidate.name,
            paragraphs: ["BeGifted changed your booking. Your times are below."],
            details: [
              { label: "Subject", value: (mock ?? exam)!.subjects.join(", ") },
              ...(exam ? [{ label: `Test${fresh.test ? " (new time)" : ""}`, value: `${bangkok(exam.startTime)}–${bangkokTime(exam.endTime)} (Bangkok)` }] : []),
              ...(mock ? [{ label: `Mock teaching${fresh.mock ? " (new time)" : ""}`, value: `${bangkok(mock.startTime)}–${bangkokTime(mock.endTime)} (Bangkok)${mock.interviewerKey ? `, with ${mock.interviewerKey}` : ""}` }] : []),
              { label: "Location", value: latest.config.location },
            ],
            ...(link ? { action: { label: "Move your times", url: link } } : {}),
            mockSubject: mock?.subjects.join(", "),
            after: ["If you cannot come at these times, use the contact link below."],
          }),
        },
      });
    for (const row of changed)
      await enqueue(tx, { key: `booking:${row.id}:calendar`, candidateId: id, bookingId: row.id, kind: "calendar", payload: {} });
    // A kept test still ahead names the head in its title and color. With a new head, its event is brought up to date
    // in place: no cancel, no new invitation.
    if (fresh.mock && !newExam && v.examAhead && v.mock!.interviewerKey !== mock!.interviewerKey)
      await enqueue(tx, { key: `booking:${exam!.id}:calendar:head:${mock!.id}`, candidateId: id, bookingId: exam!.id, kind: "calendar", payload: {} });
    if (fresh.mock) {
      await queueRecruitmentMock(tx, mock!, "moved", v.mock!.startTime);
      await enqueue(tx, headNotice(mock!, "moved", v.mock!.startTime));
      // With a new head, the old head still needs to hear that the hour is free.
      if (v.mock!.interviewerKey !== mock!.interviewerKey) await enqueue(tx, headNotice(v.mock!, "cancelled"));
    }
    // A test-only visit has no head, so each head of the subject hears of the new test time.
    if (newExam && !mock)
      for (const job of paperHeadNotices(exam!, latest.config, "moved", v.exam?.startTime)) await enqueue(tx, job);
    await audit(tx, actor, "visit-move-staff", id, {
      reason: input.reason,
      ...(fresh.test ? { examFrom: v.exam!.startTime.toISOString(), examStart: fresh.test.start } : {}),
      ...(fresh.mock ? { mockFrom: v.mock!.startTime.toISOString(), mockStart: fresh.mock.start, head: mock!.interviewerKey } : {}),
    });
    return { examStart: exam?.startTime.toISOString() ?? null, mockStart: mock?.startTime.toISOString() ?? null };
  });
}
const WAITING_INVITE = ["pending", "failed", "uncertain"] as const;
const isVisitStageRow = sql`${s.hiringOutbox.payload}->>'workflowStage' = 'onsite_invited'`;
/**
 * A new link replaces every unsent invitation and reminder of this candidate. They hold the old link, and the worker would
 * otherwise send them too. A row the worker holds right now may be leaving, so that refuses.
 */
async function cancelWaitingInvites(tx: Database, id: string) {
  const rows = await tx
    .select({ status: s.hiringOutbox.status })
    .from(s.hiringOutbox)
    .where(and(eq(s.hiringOutbox.candidateId, id), isVisitStageRow));
  if (rows.some((row) => row.status === "processing"))
    throw new HiringError(409, "The invitation is being sent right now. Wait a minute and check before sending a new link.");
  await tx
    .update(s.hiringOutbox)
    .set({ status: "cancelled" })
    .where(and(eq(s.hiringOutbox.candidateId, id), isVisitStageRow, inArray(s.hiringOutbox.status, [...WAITING_INVITE])));
}
/**
 * Kevin, 30 Nov 2026: one retest in another subject, for a counted paper fail whose Reject email has left. The stage
 * stays `rejected` until the candidate books, so nothing else reopens; the outbox key makes it once per candidate ever.
 * The caller holds the queue lock and the candidate row.
 */
async function sendRetestLink(tx: Database, c: Candidate, config: HiringConfig, reason: string, now: Date) {
  const once = new HiringError(409, "A retest link was already sent to this candidate. There is only one retest.");
  if ((await tx.select({ id: s.hiringOutbox.id }).from(s.hiringOutbox).where(eq(s.hiringOutbox.key, retestKey(c.id)))).length) throw once;
  if (c.stage !== "rejected") throw new HiringError(409, "A retest link is only for a candidate whose Reject email was sent.");
  if (!c.email) throw new HiringError(409, "A verified application email is required.");
  if (!config.deliveryEnabled) throw new HiringError(409, "Messages are off, so a retest link cannot leave.");
  const [decision] = await tx
    .select({ outboxKey: s.hiringDecisions.outboxKey })
    .from(s.hiringDecisions)
    .where(and(eq(s.hiringDecisions.candidateId, c.id), eq(s.hiringDecisions.status, "sent"), eq(s.hiringDecisions.decision, "reject")));
  const [email] = decision?.outboxKey
    ? await tx.select({ status: s.hiringOutbox.status }).from(s.hiringOutbox).where(eq(s.hiringOutbox.key, decision.outboxKey))
    : [];
  if (email?.status !== "sent") throw new HiringError(409, "The Reject email has not left yet. Send the retest link after it has.");
  await lockCandidate(tx, c.id);
  const fail = c.visitSubject ? await countedFail(tx, c.id, c.visitSubject) : null;
  if (!fail) throw new HiringError(409, "A retest needs a counted paper fail, and this candidate's result is not one.");
  const [ahead] = await tx
    .select({ id: s.hiringBookings.id })
    .from(s.hiringBookings)
    .where(and(eq(s.hiringBookings.candidateId, c.id), eq(s.hiringBookings.status, "confirmed"), gt(s.hiringBookings.endTime, now)));
  if (ahead) throw new HiringError(409, "This candidate has an appointment ahead. Resolve it first.");
  const subjects = await retestOptions(tx, c, config);
  if (!subjects.length) throw new HiringError(409, "No other subject the candidate ticked is open for hiring with a head.");
  const expires = new Date((Math.floor(now.getTime() / 1000) + VISIT_LINK_DAYS * 86400) * 1000);
  const score = retestScore(fail.sheet);
  const queued = await enqueue(tx, {
    key: retestKey(c.id),
    candidateId: c.id,
    kind: "email",
    // No createdAt: visitRows compares this row's time with the bookings' database times.
    payload: {
      to: c.email,
      // The worker drops it if the stage moves first; closeLoop lets the delivery cron send it without the Mac worker.
      workflowStage: "rejected",
      closeLoop: true,
      ...retestEmail({
        name: c.name,
        failed: c.visitSubject!,
        score,
        subjects,
        url: visitLink(c.id, expires, "retest"),
        location: config.location,
        days: VISIT_LINK_DAYS,
      }),
    },
  });
  if (!queued) throw once;
  await tx
    .update(s.hiringCandidates)
    .set({ inviteExpiresAt: expires, reviewNote: reason, revision: c.revision + 1, updatedAt: now })
    .where(eq(s.hiringCandidates.id, c.id));
  return { failedSubject: c.visitSubject, ...score, retestSubjects: subjects };
}
/**
 * Kevin, 30 Nov 2026: staff can end a retest link sent by mistake, before it books (after a booking, Cancel visit does
 * it). The link closes and an email that has not left is cancelled. The key row stays, so the one retest stays used.
 */
async function withdrawRetestLink(tx: Database, c: Candidate, reason: string, now: Date) {
  const [email] = await tx.select().from(s.hiringOutbox).where(eq(s.hiringOutbox.key, retestKey(c.id)));
  if (!email || c.stage !== "rejected" || !c.inviteExpiresAt) throw new HiringError(409, "There is no open retest link to withdraw.");
  const busy = new HiringError(409, "The retest email is being sent right now. Wait a minute and try again.");
  if (email.status === "processing") throw busy;
  // `uncertain` may have left (Gmail has no idempotency key). Cancelling it still stops a person resending a dead link.
  const unsent = ["pending", "failed"].includes(email.status);
  if (unsent || email.status === "uncertain") {
    // The status condition matters: the worker claims a row by its status alone, without the locks held here.
    const [stopped] = await tx
      .update(s.hiringOutbox)
      .set({ status: "cancelled" })
      .where(and(eq(s.hiringOutbox.id, email.id), eq(s.hiringOutbox.status, email.status)))
      .returning({ id: s.hiringOutbox.id });
    if (!stopped) throw busy;
  }
  await tx
    .update(s.hiringCandidates)
    .set({ inviteExpiresAt: null, reviewNote: reason, revision: c.revision + 1, updatedAt: now })
    .where(eq(s.hiringCandidates.id, c.id));
  return { emailCancelled: unsent, emailMayHaveLeft: !unsent, emailStatus: email.status };
}
/**
 * A person's score beside the AI's. It sends nothing and changes no stage. The queue then holds the reply for a person.
 * It raises the revision, so another open panel cannot invite on the old score.
 */
export async function changePreScreenScore(
  id: string,
  input: { revision: number; score: number; reason: string },
  actor: string,
  db: Database = getDb(),
  now = new Date(),
) {
  if (input.reason.trim().length < 5) throw new HiringError(400, "Write a reason of at least 5 characters.");
  return withDatabaseTransaction(db, async (tx) => {
    await tx.execute(sql`select id from hiring_candidates where id=${id} for update`);
    const c = await candidateById(tx, id);
    if (c.revision !== input.revision) throw new HiringError(409, "This candidate changed. Refresh the page.");
    if (!c.preScreen || !c.preScreenAssessment)
      throw new HiringError(409, "This candidate has no scored pre-screen response.");
    const waiting = await tx
      .select({ id: s.hiringOutbox.id })
      .from(s.hiringOutbox)
      .where(and(eq(s.hiringOutbox.candidateId, id), isVisitStageRow, inArray(s.hiringOutbox.status, [...WAITING_INVITE, "processing"])));
    // The score change promises no email follows, and this one would. Stop cancels it.
    if (waiting.length) throw new HiringError(409, "A visit email is waiting to send. Stop this candidate first if it must not go.");
    const before = c.preScreenOverride?.score ?? null;
    const reason = input.reason.trim();
    await tx
      .update(s.hiringCandidates)
      .set({ preScreenOverride: { score: input.score, reason, by: actor, at: now.toISOString() }, revision: c.revision + 1 })
      .where(eq(s.hiringCandidates.id, id));
    await audit(tx, actor, "pre-screen-score", id, { score: input.score, before, reason });
  });
}
export class HiringEmailPreview extends Error {
  constructor(readonly messagePreview: { to: string; subject: string; html: string }) { super("Email preview"); }
}

export async function reviewCandidate(
  id: string,
  input: {
    revision: number;
    action: "advance" | "waive_paper" | "cancel_funnel_visit" | "paper_pass" | "stop" | "invite_onsite" | "send_new_link" | "cancel_visit" | "mark_no_show" | "bring_back" | "send_retest_link" | "withdraw_retest_link";
    subjects: Subject[];
    reason: string;
    visitBookingIds?: string[];
    expectedRecipient?: string;
    funnel?: boolean;
    preview?: boolean;
  },
  actor: string,
  db: Database = getDb(),
  now = new Date(),
) {
  if (input.reason.trim().length < 5)
    throw new HiringError(400, "Write a reason of at least 5 characters.");
  return withDatabaseTransaction(db, async (tx) => {
    // Queue, then candidate, like a release: the other way round can deadlock against one. Settings come after the lock,
    // so a click uses the limits in force when it runs.
    await lockQueue(tx);
    await tx.execute(
      sql`select id from hiring_candidates where id=${id} for update`,
    );
    const c = await candidateById(tx, id),
      { config } = await settings(tx);
    if (c.revision !== input.revision)
      throw new HiringError(409, "This candidate changed. Refresh the page.");
    let detail: Record<string, unknown> = {};
    let messageKey: string | undefined;
    if (input.funnel && (!runtimeWritesAllowed() || !config.enabled || !config.deliveryEnabled))
      throw new HiringError(409, "Hiring messages are paused. The candidate has not moved.");
    if (input.funnel && !input.preview && input.expectedRecipient !== c.email) throw new HiringError(409, "The email address changed. Refresh and review the message.");
    if (input.action === "waive_paper" || input.action === "cancel_funnel_visit") {
      if (!c.email) throw new HiringError(409, "A candidate email address is required.");
      const appointments = await tx.select().from(s.hiringBookings).where(and(eq(s.hiringBookings.candidateId, id),
        eq(s.hiringBookings.status, "confirmed"), inArray(s.hiringBookings.kind, ["mock", "paper"]))).for("update");
      const future = appointments.filter(b => b.startTime > now);
      const ids = input.visitBookingIds ?? [];
      if (input.action === "cancel_funnel_visit") {
        const first = future.find(b => b.id === ids[0]);
        const visit = first && future.filter(b => first.visitId ? b.visitId === first.visitId : b.id === first.id);
        if (!visit?.length || ids.length !== visit.length || visit.some(b => !ids.includes(b.id)))
          throw new HiringError(409, "The visit changed. Refresh and check its appointments.");
        await endVisit(tx, visit, "cancelled", now);
        for (const b of visit.filter(b => b.kind === "mock")) await enqueue(tx, headNotice(b, "cancelled"));
        const other = future.find(b => !ids.includes(b.id));
        const stage = other || isDecided(c.stage) || c.stage === "stopped" ? c.stage : "no_booking";
        await tx.update(s.hiringCandidates).set({ stage, revision: c.revision + 1, updatedAt: now,
          ...(other ? {} : { inviteExpiresAt: null }), reviewNote: input.reason }).where(eq(s.hiringCandidates.id, id));
        messageKey = `${id}:visit-cancelled:${c.revision + 1}`;
        await enqueue(tx, { key: messageKey, candidateId: id, kind: "email", payload: {
          to: c.email, notice: "cancelled", closeLoop: true, ...hiringEmail({
            name: c.name, title: "Your visit has been cancelled", subject: "BeGifted visit cancellation",
            preheader: "Your cancelled appointments", paragraphs: ["We have cancelled the appointments below. To request another visit, use the contact link below."],
            details: visit.map(b => ({ label: b.kind === "mock" ? "Mock teaching" : "Paper assessment", value: bangkok(b.startTime) + " (Bangkok)" })),
          }),
        } });
        detail = { appointments: ids };
      } else {
        if (!c.preScreen || !c.preScreenRepliedAt) throw new HiringError(409, "The candidate must complete pre-screen first.");
        if (!["pre_screen","review","onsite_invited","onsite_booked","paper_invited","paper_booked"].includes(c.stage) || c.paperWaiver || c.paperPassedAt)
          throw new HiringError(409, "A paper waiver is unavailable at this stage.");
        const { stops } = hardStops(c.preScreen, c.workRightsAnswer, normalizeSubjects(c.preScreen.subjects), config);
        if (stops.length) throw new HiringError(409, stops.join(" "));
        const subject = visitSubject(c.preScreen, c.workRightsAnswer, config);
        if (!subject || c.visitSubject && c.visitSubject !== subject) throw new HiringError(409, "Check the subject and assigned head first.");
        if (!storedResume(id, c.resumePath, c.resumeType)) throw new HiringError(409, "Import the original résumé first.");
        const [result] = await tx.select({ id: s.hiringPaperResults.id }).from(s.hiringPaperResults)
          .where(and(eq(s.hiringPaperResults.candidateId, id), eq(s.hiringPaperResults.subject, subject), ne(s.hiringPaperResults.source, "tracker"))).limit(1);
        if (result || appointments.some(b => b.kind === "paper" && b.startTime <= now))
          throw new HiringError(409, "The paper has started or has a recorded result.");
        if (ids.length !== future.length || future.some(b => !ids.includes(b.id) || !b.subjects.includes(subject)))
          throw new HiringError(409, "The bookings changed. Refresh and review the appointments.");
        const papers = future.filter(b => b.kind === "paper");
        if (papers.length) await endVisit(tx, papers, "cancelled", now);
        const mock = future.find(b => b.kind === "mock");
        const [updated] = await tx.update(s.hiringCandidates).set({ stage: mock ? "mock_booked" : "mock_invited",
          paperWaiver: { subject, at: now.toISOString(), by: actor, reason: input.reason }, visitSubject: subject,
          reviewNote: input.reason, updatedAt: now, revision: c.revision + 1 }).where(eq(s.hiringCandidates.id, id)).returning();
        messageKey = `${id}:mock-invite:${updated.revision}`;
        if (!mock) await inviteToMock(tx, updated, config, messageKey);
        else await enqueue(tx, { key: messageKey, kind: "email", candidateId: id, payload: {
          to: c.email, workflowStage: "mock_booked", closeLoop: true, ...hiringEmail({
            name: c.name, mockSubject: subject, title: "Your mock teaching appointment", subject: "BeGifted mock teaching update",
            preheader: "Your paper assessment has been waived.", paragraphs: ["Your paper assessment has been waived. Your mock teaching appointment is confirmed."],
            details: [{ label: "Mock teaching", value: bangkok(mock.startTime) + " (Bangkok)" }, { label: "Subject", value: subject }],
          }),
        } });
        detail = { subject, cancelled: papers.map(b => b.id), retained: mock?.id };
      }
    } else if (input.action === "send_retest_link") {
      messageKey = retestKey(id);
      detail = await sendRetestLink(tx, c, config, input.reason, now);
    } else if (input.action === "withdraw_retest_link") {
      detail = await withdrawRetestLink(tx, c, input.reason, now);
    } else if (input.action === "send_new_link" && c.stage === "no_booking" && (c.paperWaiver || c.paperPassedAt)) {
      if (!c.preScreen || !config.deliveryEnabled) throw new HiringError(409, "Complete pre-screen and enable messages before sending a mock link.");
      if (c.visitSubject && c.paperWaiver?.subject !== c.visitSubject) await assertPassingPaper(tx,id,c.visitSubject,config);
      const [updated] = await tx.update(s.hiringCandidates).set({stage:c.paperWaiver?"mock_invited":"paper_passed",
        revision:c.revision+1,reviewNote:input.reason,updatedAt:now}).where(eq(s.hiringCandidates.id,id)).returning();
      messageKey = `${id}:mock-invite:${updated.revision}`;
      await inviteToMock(tx,updated,config,messageKey);
    } else if (
      input.action === "invite_onsite" ||
      input.action === "send_new_link" ||
      (input.action === "advance" && c.preScreen)
    ) {
      const resend = input.action === "send_new_link" && c.stage === "onsite_invited";
      if (input.action === "send_new_link" && c.stage !== "no_booking" && !resend)
        throw new HiringError(409, "A new link can be sent only to someone invited and not booked, or after a cancel, a no-show or No booking.");
      if (resend && !config.deliveryEnabled)
        throw new HiringError(409, "Messages are off, so a new link cannot leave. The old link stays valid.");
      if (input.action === "send_new_link") await cancelWaitingInvites(tx, id);
      // A first invitation has one key, shared with the queue, so only send_new_link can ever send another.
      // A stopped candidate's invitation that was cancelled before it left is not a repeat. One that may have left still refuses.
      const earlier = c.stage === "stopped" ? await inviteRows(tx, id) : [];
      const unsent = earlier.length > 0 && earlier.every((r) => r.status === "cancelled");
      const key =
        input.action === "send_new_link" || unsent ? `${id}:visit-invite:${c.revision + 1}` : `${id}:visit-invite`;
      messageKey = key;
      if (input.funnel && (!c.preScreen || !c.preScreenRepliedAt)) throw new HiringError(409, ANSWERS_FIRST);
      const subject = await inviteToVisit(tx, c, config, key, now, resend);
      await tx.update(s.hiringCandidates).set({ reviewNote: input.reason }).where(eq(s.hiringCandidates.id, id));
      detail = { subject, score: c.preScreen && c.preScreenAssessment ? preScreenTotal(c, config) : null, passScore: config.preScreenThreshold };
    } else if (input.action === "cancel_visit" || input.action === "mark_no_show") {
      const rows = await visitRows(tx, id);
      const exam = examOf(rows);
      if (!exam) throw new HiringError(409, "This candidate has no booked visit.");
      if (input.action === "cancel_visit" && exam.startTime <= now)
        throw new HiringError(409, "This visit has started. Mark a no-show instead.");
      if (input.action === "mark_no_show" && exam.startTime > now)
        throw new HiringError(409, "This visit has not started. Cancel it instead.");
      await endVisit(tx, rows, input.action === "cancel_visit" ? "cancelled" : "no_show", now);
      const mock = rows.find((b) => b.kind === "mock");
      if (mock && mock.startTime > now) await enqueue(tx, headNotice(mock, "cancelled"));
      if (!mock && exam.startTime > now) for (const job of paperHeadNotices(exam, config, "cancelled")) await enqueue(tx, job);
      await tx
        .update(s.hiringCandidates)
        .set({
          // A SEEK stop can leave a future visit behind, and that candidate stays stopped. A sent decision stands too.
          stage: c.stage === "stopped" || isDecided(c.stage) ? c.stage : "no_booking",
          inviteExpiresAt: null,
          reviewNote: input.reason,
          revision: c.revision + 1,
          updatedAt: now,
        })
        .where(eq(s.hiringCandidates.id, id));
      detail = { visitId: exam.visitId, examStart: exam.startTime.toISOString() };
    } else if (input.action === "bring_back") {
      // Kevin, 25 Nov 2026: a soft-rejected candidate comes back to New, and the pass score no longer holds them.
      // The worker's gate and queue then decide as for anyone else. No email here.
      if (c.stage !== "soft_rejected") throw new HiringError(409, "Only a soft-rejected candidate can be brought back.");
      // Back where they were: a review row goes back to review, where only a person emails it.
      await tx
        .update(s.hiringCandidates)
        .set({ ...unsoftReject(c), broughtBackAt: now, reviewNote: input.reason, revision: c.revision + 1, updatedAt: now })
        .where(eq(s.hiringCandidates.id, id));
    } else if (input.action === "stop") {
      if (isDecided(c.stage)) throw new HiringError(409, "A result was already sent to this candidate. Send a new decision to change it.");
      // HR's bad call is this action, so a booked call never refuses it: one still ahead is cancelled first.
      await cancelComingCall(tx, id, now);
      const appointments = await tx
        .select()
        .from(s.hiringBookings)
        .where(
          and(
            eq(s.hiringBookings.candidateId, id),
            eq(s.hiringBookings.status, "confirmed"),
          ),
        );
      if (appointments.some((b) => b.kind !== "call" && b.endTime > new Date()))
        throw new HiringError(
          409,
          "This candidate has a future appointment. Resolve it with the hiring coordinator before stopping processing.",
        );
      await tx
        .update(s.hiringCandidates)
        .set({
          stage: "stopped",
          reviewNote: input.reason,
          revision: c.revision + 1,
          inviteExpiresAt: null,
        })
        .where(eq(s.hiringCandidates.id, id));
      await tx
        .update(s.hiringOutbox)
        .set({ status: "cancelled" })
        .where(
          and(
            eq(s.hiringOutbox.candidateId, id),
            inArray(s.hiringOutbox.status, ["pending", "failed"]),
            // A visit cancelled just before this stop must still leave the calendars.
            sql`${s.hiringOutbox.kind} <> 'calendar_cancel' and coalesce(${s.hiringOutbox.payload}->>'notice','') <> 'cancelled'`,
          ),
        );
    } else {
      if (new Set(input.subjects).size !== input.subjects.length)
        throw new HiringError(400, "Each subject can appear only once.");
      if (input.action === "paper_pass") {
        if (!input.subjects.length) throw new HiringError(400, "Select the subject of the passed paper assessment.");
        if(input.funnel){
          if(!c.preScreen || !c.preScreenRepliedAt) throw new HiringError(409, ANSWERS_FIRST);
          for(const subject of input.subjects) await assertPassingPaper(tx,id,subject,config);
        }
        if (
          ![
            "onsite_booked",
            "paper_booked",
            "paper_invited",
            "paper_passed",
            "mock_booked",
          ].includes(c.stage) ||
          input.subjects.some((subject) => !(c.visitSubject ? [c.visitSubject] : c.subjects).includes(subject))
        )
          throw new HiringError(
            409,
            "Record a pass only for subjects selected for the paper assessment.",
          );
        const papers = await tx
          .select()
          .from(s.hiringBookings)
          .where(
            and(
              eq(s.hiringBookings.candidateId, id),
              eq(s.hiringBookings.kind, "paper"),
              eq(s.hiringBookings.status, "confirmed"),
            ),
          );
        if (papers.some((p) => p.endTime > new Date()))
          throw new HiringError(
            409,
            "The booked paper assessment has not finished.",
          );
        if (c.visitSubject) {
          if (!papers.some((paper) => paper.subjects.includes(c.visitSubject!)))
            throw new HiringError(409, "A completed paper assessment is required.");
          await assertPassingPaper(tx, id, c.visitSubject, config);
          if (!storedResume(c.id, c.resumePath, c.resumeType))
            throw new HiringError(409, "Import the original résumé before inviting the candidate to mock teaching.");
          const [existing] = await tx.select({ id: s.hiringBookings.id }).from(s.hiringBookings)
            .where(and(eq(s.hiringBookings.candidateId, id), eq(s.hiringBookings.kind, "mock"), eq(s.hiringBookings.status, "confirmed")));
          if (existing) throw new HiringError(409, "This candidate already has a mock appointment.");
        }
        const [updated] = await tx
          .update(s.hiringCandidates)
          .set({
            stage: "paper_passed",
            paperPassedSubjects: input.subjects,
            paperPassedAt: new Date(),
            paperRecordedBy: actor,
            reviewNote: input.reason,
            revision: c.revision + 1,
            updatedAt: new Date(),
          })
          .where(eq(s.hiringCandidates.id, id))
          .returning();
        messageKey = `${id}:mock-invite:${updated.revision}`;
        await inviteToMock(tx, updated, config, messageKey);
      } else {
        // The form. A response went to the visit branch above, so this path can never send a paper invitation.
        if (!["new", "review"].includes(c.stage))
          throw new HiringError(
            409,
            "This candidate already had the pre-screen form. Do not send another.",
          );
        if (!workRightsAccepted(c.workRightsAnswer, config.acceptedWorkRights))
          throw new HiringError(409, "The work-rights answer is missing or not accepted.");
        const subjects = input.subjects.length ? input.subjects : c.subjects;
        const subject = topHiringSubject(subjects, config.subjectPriority);
        if (!config.subjectPriority.some((p) => p.hiring))
          throw new HiringError(409, "No subject is open for hiring.");
        if (subjects.length && !subject)
          throw new HiringError(409, "None of the selected subjects is open for hiring.");
        const limit = blockingLimit("pre_screen", subject, await readLimitUsage(tx, "pre_screen", now), config);
        if (limit)
          throw new HiringError(409, `The pre-screen limit "${LIMIT_TEXT[limit]}" is full. Raise the number to send more.`);
        messageKey = `${id}:pre-screen`;
        if (!(await inviteToPreScreen(tx, c, now)))
          throw new HiringError(409, "A pre-screen form was already queued for this candidate. No new form can be sent.");
        // Kevin's rule: a click past the call queue counts as HR's good call.
        const skippedCall = profileGate({ ...c, callBooked: await hasBookedCall(tx, id) }, config).awaitingCall;
        if (skippedCall) detail = { goodCall: "manual" };
        await cancelComingCall(tx, id, now);
        await tx
          .update(s.hiringCandidates)
          .set({
            ...(skippedCall && {
              callReview: { ...c.callReview, good: { at: now.toISOString(), by: actor, manual: true as const }, tries: c.callReview?.tries ?? [] },
            }),
            stage: "pre_screen",
            // The limits read the first subject as the queue subject.
            subjects: subject ? [subject, ...subjects.filter((v) => v !== subject)] : [],
            reviewNote: input.reason,
            revision: c.revision + 1,
            updatedAt: now,
          })
          .where(eq(s.hiringCandidates.id, id));
      }
    }
    if (input.preview && messageKey) {
      const [message] = await tx.select({ payload: s.hiringOutbox.payload }).from(s.hiringOutbox).where(eq(s.hiringOutbox.key, messageKey));
      if (!message?.payload.html || !message.payload.to) throw new HiringError(409, "The email is unavailable.");
      // Roll back the same command used for confirmation, including every booking and outbox change.
      throw new HiringEmailPreview({ to: String(message.payload.to), subject: String(message.payload.subject), html: String(message.payload.html) });
    }
    await audit(tx, actor, input.action, id, {
      subjects: input.subjects,
      reason: input.reason,
      ...detail,
    });
    if (input.action === "mark_no_show" && config.enabled && runtimeWritesAllowed()) await retireVisit(tx, id, now);
    return messageKey;
  });
}
// Postgres JSONB reorders keys; evidence hashes must survive that round trip.
/** The hash a stored university result carries: the catalog and the version of the match rules. */
export const prestigeCatalogHash = (universities: HiringConfig["universities"]) =>
  sourceHash([PRESTIGE_RULES, universities]);
export const sourceHash = (value: unknown) =>
  createHash("sha256")
    .update(
      JSON.stringify(value, (_key, item) =>
        item && typeof item === "object" && !Array.isArray(item)
          ? Object.fromEntries(
              Object.entries(item).sort(([a], [b]) => a.localeCompare(b)),
            )
          : item,
      ),
    )
    .digest("hex");

const contractBookingSchema = z.object({ documents: signingFiles.default([]), start: z.iso.datetime({ offset: true }) }).strict();

async function openContract(db: Database, decisionId: string) {
  const [row] = await db.select({ candidate: s.hiringCandidates }).from(s.hiringDecisions)
    .innerJoin(s.hiringCandidates, eq(s.hiringCandidates.id, s.hiringDecisions.candidateId))
    .innerJoin(s.hiringOutbox, eq(s.hiringOutbox.key, s.hiringDecisions.outboxKey))
    .where(and(eq(s.hiringOutbox.status, "sent"), eq(s.hiringDecisions.id, decisionId), eq(s.hiringDecisions.status, "sent"),
      eq(s.hiringDecisions.decision, "hire"), eq(s.hiringCandidates.stage, "hired")));
  if (!row?.candidate.email) throw new HiringError(404, "This contract signing link is no longer active.");
  return row.candidate;
}

const confirmedContractBooking = (candidate: ReturnType<typeof eq>) =>
  and(candidate, eq(s.hiringBookings.kind, "contract"), eq(s.hiringBookings.status, "confirmed"));

const contractBooking = async (db: Database, id: string) =>
  (await db.select().from(s.hiringBookings).where(confirmedContractBooking(eq(s.hiringBookings.candidateId, id))))[0];

async function contractSlots(db: Database, id: string, calendar: Awaited<ReturnType<typeof hrBusy>>, now: Date, exp: number) {
  return callSlots(calendar.dates, [...calendar.busy, ...await otherCalls(db, id, now)], now, CONTRACT_MINUTES)
    .filter((slot) => Date.parse(slot.end) <= exp * 1000);
}

export async function contractView(token: string, db: Database = getDb(), now = new Date()) {
  const cap = readBookingToken(token, now);
  if (cap.kind !== "contract") throw new HiringError(404, "This contract signing link is no longer active.");
  const candidate = await openContract(db, cap.id);
  const { config } = await settings(db);
  const booking = await contractBooking(db, candidate.id);
  const enabled = (config.enabled && config.deliveryEnabled || contractTestAllowed(config, candidate.id)) && runtimeWritesAllowed();
  let slots: Awaited<ReturnType<typeof contractSlots>> = [];
  if (enabled && !booking) {
    try {
      slots = await contractSlots(db, candidate.id, await hrBusy(db, config, now, false, true), now, cap.exp);
    } catch (error) {
      if (!(error instanceof HiringError)) throw error;
    }
  }
  return {
    kind: "contract" as const, decisionId: cap.id, location: config.location, minutes: CONTRACT_MINUTES, enabled, slots,
    call: booking ? { start: booking.startTime.toISOString(), end: booking.endTime.toISOString() } : null,
    canMove: false,
    notice: booking || slots.length ? null : withHelp("No contract signing times are available now. Please try again later."),
  };
}

export async function bookContract(token: string, value: unknown, db: Database = getDb(), now = new Date()) {
  const { start, documents } = contractBookingSchema.parse(value);
  const cap = readBookingToken(token, now);
  if (cap.kind !== "contract") throw new HiringError(404, "This contract signing link is no longer active.");
  const candidate = await openContract(db, cap.id);
  const { config } = await settings(db);
  if ((!config.enabled || !config.deliveryEnabled) && !contractTestAllowed(config, candidate.id) || !runtimeWritesAllowed())
    throw new HiringError(503, "Booking is temporarily unavailable.");
  const prior = await contractBooking(db, candidate.id);
  if (prior) {
    if (prior.startTime.getTime() === Date.parse(start)) return prior;
    throw new HiringError(409, "Your contract signing is already booked.");
  }
  await verifySigningFiles(cap.id, documents);
  const calendar = await hrBusy(db, config, now, true, true);
  return withDatabaseTransaction(db, async (tx) => {
    await tx.execute(sql`select id from hiring_candidates where id=${candidate.id} for update`);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"hiring-candidate:" + candidate.id},0))`);
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"sit-in:" + HR_CALL_KEY},0))`);
    const latest = await settings(tx);
    if ((!latest.config.enabled || !latest.config.deliveryEnabled) && !contractTestAllowed(latest.config, candidate.id) || latest.config.connectedEmail !== config.connectedEmail)
      throw new HiringError(503, "Booking has been paused or the calendar changed. Refresh the page.");
    const current = await openContract(tx, cap.id);
    const existing = await contractBooking(tx, candidate.id);
    if (existing) {
      if (existing.startTime.getTime() === Date.parse(start)) return existing;
      throw new HiringError(409, "Your contract signing is already booked.");
    }
    const slot = (await contractSlots(tx, candidate.id, calendar, new Date(), cap.exp)).find((item) => Date.parse(item.start) === Date.parse(start));
    if (!slot || !businessDates(now, [...latest.config.holidays, ...CONTRACT_HOLIDAYS]).includes(slot.date))
      throw new HiringError(409, "That time is no longer available. Choose another time.");
    const [booking] = await tx.insert(s.hiringBookings).values({
      candidateId: candidate.id, kind: "contract", subjects: current.visitSubject ? [current.visitSubject] : current.subjects,
      interviewerKey: HR_CALL_KEY, interviewerEmail: HR_CALENDAR, calendarOwner: latest.config.connectedEmail,
      startTime: new Date(slot.start), endTime: new Date(slot.end), evidence: { documents, decisionId: cap.id, checkedAt: now.toISOString(), source: "google-freebusy" },
    }).returning();
    const mail = hiringEmail({
      subject: "BeGifted contract signing confirmed", preheader: bangkok(booking.startTime),
      hero: "offer",
      title: "Your contract signing is confirmed", name: current.name,
      paragraphs: ["Please meet Chacha and Pakwalan at the location below. If you have questions, call 082 995 6596."],
      details: [
        { label: "Time", value: `${bangkok(booking.startTime)}–${bangkokTime(booking.endTime)} (Bangkok)` },
        { label: "Location", value: latest.config.location },
      ],
    });
    await enqueue(tx, { key: `booking:${booking.id}:email`, candidateId: candidate.id, bookingId: booking.id,
      kind: "email", payload: { to: current.email, ...mail, workflowStage: "hired", closeLoop: true } });
    await enqueue(tx, { key: `booking:${booking.id}:calendar`, candidateId: candidate.id, bookingId: booking.id,
      kind: "calendar", payload: { workflowStage: "hired", closeLoop: true } });
    await audit(tx, "candidate-link", "contract-booked", candidate.id, { bookingId: booking.id, start: slot.start });
    return booking;
  });
}
