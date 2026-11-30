import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { startTestDb, stopTestDb } from "@/tests/integration/db-helper";
import { type Database } from "@/lib/db";
import * as s from "@/lib/db/schema";
import { configSchema, mockCanFollow } from "../model";
import { bookingToken } from "../tokens";
import { bookVisit, cancelMockAfterFail, reviewCandidate, visitView } from "../service";
import { draftDecision, sendDecision } from "../decisions";
import { retestKey } from "../retest";
import { availableSlots, verifyLiveSlot } from "../availability";
import { ensureIndex } from "@/lib/search/index";

// The real slot rules against this database. Only the Wise index and the live read are fake.
vi.mock("../availability", async (actual) => ({
  ...(await actual<typeof import("../availability")>()),
  availableSlots: vi.fn(),
  verifyLiveSlot: vi.fn(),
  readLiveBusy: vi.fn(async () => {
    throw new Error("no Wise in tests");
  }),
}));
vi.mock("@/lib/search/index", () => ({ ensureIndex: vi.fn() }));
vi.mock("@/lib/email/outbound", () => ({ createOutboundEmailSender: vi.fn() }));
vi.mock("../google", () => ({ deliverCalendar: vi.fn(), googleConnectionStatus: vi.fn(), readHrBusy: vi.fn() }));
vi.mock("@/lib/line/client", () => ({ pushLineTextMessage: vi.fn(), replyLineMessage: vi.fn(), LinePushError: class extends Error {} }));

let handle: Awaited<ReturnType<typeof startTestDb>>, db: Database;
const now = new Date("2026-10-31T00:00:00Z");
const week = [null, ...Array.from({ length: 5 }, () => ({ start: "10:00", end: "16:00" })), null];
const config = configSchema.parse({
  enabled: true,
  deliveryEnabled: true,
  callThreshold: null,
  interviewers: [{ canonicalKey: "Peat", email: "peat@example.com", subjects: ["Mathematics", "Physics"], fallbackWeek: week }],
  paperPassRules: [
    { subject: "Mathematics", level: "Key Stage 3", percent: 80 },
    { subject: "Mathematics", level: "IGCSE / GCSE", percent: 80 },
    { subject: "Physics", level: "IGCSE / GCSE", percent: 80 },
  ],
});
// A Mathematics paper needs KS3 and IGCSE, so it carries a passed KS3 section and the IGCSE marks decide.
const marks = (scored: number, max: number, ks3 = true) => ({
  comment: "",
  missingPages: null,
  questions: [
    ...(ks3 ? [{ id: "0", level: "Key Stage 3" as const, attempted: true, readable: true, marks: 10, max: 10, reason: "Marked." }] : []),
    { id: "1", level: "IGCSE / GCSE" as const, attempted: true, readable: true, marks: scored, max, reason: "Marked." },
  ],
});
const preScreen = {
  sourceRow: 2,
  submittedAt: "20/10/2026, 01:00:00",
  degree: "PhD",
  field: "Mathematics",
  // Biology has no head, so it is not a retest choice.
  subjects: "Mathematics, Physics, Biology",
  curricula: "IGCSE",
  yearGroups: "Year 10",
  english: "Advanced (C1)",
  englishEvidence: "",
  experience: "5+ years",
  portfolio: "",
  availability: "Weekend Morning (before 12:00)",
  weeklyHours: "20",
  motivation: "Teaching",
  teachingApproach: "Check understanding",
};

beforeAll(async () => {
  handle = await startTestDb();
  db = handle.db as unknown as Database;
});
afterAll(async () => {
  if (handle) await stopTestDb(handle);
});
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  vi.stubEnv("HIRING_WRITES_ENABLED", "true");
  vi.stubEnv("AUTH_SECRET", "test-secret");
  vi.stubEnv("VERCEL_ENV", "production");
  await db.execute(sql`truncate hiring_audit,hiring_outbox,hiring_bookings,hiring_candidates,hiring_settings,progress_line_groups cascade`);
  await db.insert(s.hiringSettings).values({ id: "default", config, updatedBy: "owner@example.com", workerAt: now });
  await db.insert(s.tutorContacts).values({ canonicalKey: "Peat", displayName: "Peat" }).onConflictDoNothing();
  await db.insert(s.progressLineGroups).values({ canonicalKey: "Peat", groupId: "group", groupName: "Peat", enabled: true, registeredBy: "owner" });
  const real = await vi.importActual<typeof import("../availability")>("../availability");
  vi.mocked(availableSlots).mockImplementation((...args) => real.availableSlots(...args));
  vi.mocked(verifyLiveSlot).mockResolvedValue({ source: "wise-live", checkedAt: now.toISOString(), snapshotId: "snapshot" });
  vi.mocked(ensureIndex).mockResolvedValue({
    snapshotId: "snapshot",
    syncedAt: new Date(),
    tutorGroups: [{ canonicalKey: "Peat", leavesCompleteThrough: new Date("2027-06-01T00:00:00Z"), leaves: [], sessionBlocks: [], dataIssues: [], wiseRecords: [] }],
  } as never);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** A candidate whose Mathematics paper (35/50) failed and whose Reject email has left, as Athisaya's did on 28 Nov 2026. */
async function rejected(rejectStatus: "sent" | "pending" = "sent") {
  const [c] = await db
    .insert(s.hiringCandidates)
    .values({ name: "Retest", email: "retest@example.com", stage: "rejected", subjects: ["Mathematics"], visitSubject: "Mathematics", preScreen, preScreenRepliedAt: now })
    .returning();
  const visitId = crypto.randomUUID();
  const shared = { candidateId: c.id, subjects: ["Mathematics" as const], calendarOwner: "owner@example.com", visitId, evidence: {} };
  const [exam] = await db
    .insert(s.hiringBookings)
    .values([
      { ...shared, kind: "paper", startTime: new Date("2026-10-27T03:00:00Z"), endTime: new Date("2026-10-27T05:00:00Z") },
      { ...shared, kind: "mock", status: "cancelled", interviewerKey: "Peat", interviewerEmail: "peat@example.com", lineGroupId: "group", startTime: new Date("2026-10-28T04:00:00Z"), endTime: new Date("2026-10-28T05:00:00Z") },
    ])
    .returning();
  await db.insert(s.hiringPaperResults).values({ candidateId: c.id, subject: "Mathematics", source: "person", status: "done", bookingId: exam.id, marks: marks(35, 50) });
  const [decision] = await db
    .insert(s.hiringDecisions)
    .values({ candidateId: c.id, decision: "reject", reason: "Paper below the pass mark: 70%.", decidedBy: "staff", status: "sent", emailSubject: "Result", emailBody: "Body", sentAt: now })
    .returning();
  const key = `${c.id}:result:${decision.id}`;
  await db.update(s.hiringDecisions).set({ outboxKey: key }).where(eq(s.hiringDecisions.id, decision.id));
  await db.insert(s.hiringOutbox).values({ key, candidateId: c.id, kind: "email", status: rejectStatus, payload: { to: c.email, workflowStage: "rejected" } });
  return { c, exam };
}
const read = async (id: string) => (await db.select().from(s.hiringCandidates).where(eq(s.hiringCandidates.id, id)))[0];
const click = async (id: string) =>
  reviewCandidate(id, { revision: (await read(id)).revision, action: "send_retest_link", subjects: [], reason: "Kevin offered one retest" }, "staff@example.com", db);
const linkIn = (text: string) => text.match(/\/hiring\/book\/([\w.-]+)/)![1];
const choice = (start: string, mockStart: string, subject = "Physics") => ({ start, mockStart, subject, onsiteConfirmed: true, teachingCommitmentConfirmed: true });

describe("retest link", () => {
  it("a rejected candidate gets one retest link, picks a new subject, books the test and mock together, and a fail cancels the mock", async () => {
    const { c, exam: oldExam } = await rejected();
    // A sent decision stands: the old two-day link does not open.
    await expect(visitView(bookingToken(c.id, "two-day", new Date("2026-11-30T00:00:00Z")), db)).rejects.toMatchObject({ status: 404 });

    await click(c.id);
    const [email] = await db.select().from(s.hiringOutbox).where(eq(s.hiringOutbox.key, retestKey(c.id)));
    const text = String(email.payload.text);
    for (const part of ["Mathematics", "35 out of 50 marks (70%)", "The pass mark is 80%", "Physics"]) expect(text).toContain(part);
    expect(email.payload).toMatchObject({ to: "retest@example.com", workflowStage: "rejected", closeLoop: true });
    // The stage stays rejected until the candidate books.
    expect((await read(c.id)).stage).toBe("rejected");
    // Once per candidate ever.
    await expect(click(c.id)).rejects.toThrow(/only one retest/i);

    const token = linkIn(text);
    const pick = await visitView(token, db);
    expect(pick).toMatchObject({ waiting: "subject", retestSubjects: ["Physics"], slots: [] });
    // Never the failed subject, never one with no head.
    await expect(visitView(token, db, new Date(), "Mathematics")).rejects.toMatchObject({ status: 409 });
    await expect(visitView(token, db, new Date(), "Biology")).rejects.toMatchObject({ status: 409 });

    const view = await visitView(token, db, new Date(), "Physics");
    expect(view).toMatchObject({ twoDay: true, subject: "Physics", visit: null, waiting: null, retestSubjects: ["Physics"] });
    const test = view.slots[0];
    const mock = view.mockSlots.find((m) => mockCanFollow(test.examEnd, m.start))!;
    // The subject must be one of the choices.
    await expect(bookVisit(token, choice(test.examStart, mock.start, "Mathematics"), db)).rejects.toMatchObject({ status: 409 });
    await bookVisit(token, choice(test.examStart, mock.start), db);

    const after = await read(c.id);
    expect(after).toMatchObject({ stage: "onsite_booked", visitSubject: "Physics" });
    const bookings = await db.select().from(s.hiringBookings).where(eq(s.hiringBookings.candidateId, c.id));
    const fresh = bookings.filter((b) => b.subjects.includes("Physics"));
    expect(fresh.map((b) => [b.kind, b.status]).sort()).toEqual([["mock", "confirmed"], ["paper", "confirmed"]]);
    expect(fresh[0].visitId).toBe(fresh[1].visitId);
    expect(fresh.every((b) => b.rescheduleOf === null)).toBe(true);
    // The old paper and its result stay as history.
    expect(bookings.find((b) => b.id === oldExam.id)!.status).toBe("confirmed");
    expect(await db.select().from(s.hiringPaperResults).where(eq(s.hiringPaperResults.subject, "Mathematics"))).toHaveLength(1);
    // The Reject no longer stands, so a new result can be sent later.
    expect((await db.select().from(s.hiringDecisions).where(eq(s.hiringDecisions.candidateId, c.id))).map((d) => d.status)).toEqual(["replaced"]);
    // The booked view shows the new visit, and a retry returns it.
    expect((await visitView(token, db, new Date(), "Physics")).visit?.examStart).toBe(test.examStart);
    await bookVisit(token, choice(test.examStart, mock.start), db);
    expect(await db.select().from(s.hiringBookings).where(eq(s.hiringBookings.candidateId, c.id))).toHaveLength(4);

    // The test is marked after it ends: a counted fail cancels the mock of the new visit.
    vi.setSystemTime(new Date(new Date(test.examEnd).getTime() + 60_000));
    await db.insert(s.hiringPaperResults).values({ candidateId: c.id, subject: "Physics", source: "person", status: "done", marks: marks(20, 50, false) });
    expect(await cancelMockAfterFail(db, c.id, "Physics", "staff@example.com")).toBe(true);
    const [newMock] = await db.select().from(s.hiringBookings).where(and(eq(s.hiringBookings.candidateId, c.id), eq(s.hiringBookings.kind, "mock"), eq(s.hiringBookings.subjects, ["Physics"])));
    expect(newMock.status).toBe("cancelled");

    // Staff send a new Reject, and there is no second retest.
    const draft = await draftDecision(c.id, { decision: "reject", reason: "Physics paper below the pass mark." }, "staff@example.com", db);
    await sendDecision(draft.id, { emailSubject: "Result", emailBody: "Body" }, "staff@example.com", db);
    expect((await read(c.id)).stage).toBe("rejected");
    await db.update(s.hiringOutbox).set({ status: "sent" }).where(eq(s.hiringOutbox.key, `${c.id}:result:${draft.id}`));
    await expect(click(c.id)).rejects.toThrow(/only one retest/i);
    // The second Reject ended the retest link too.
    await expect(visitView(token, db, new Date(), "Physics")).rejects.toMatchObject({ status: 404 });
  });

  it("staff can withdraw a retest link before it books: the link ends, an unsent email stays unsent, and the retest stays used", async () => {
    const { c } = await rejected();
    const act = async (action: "send_retest_link" | "withdraw_retest_link") =>
      reviewCandidate(c.id, { revision: (await read(c.id)).revision, action, subjects: [], reason: "Sent to the wrong person" }, "staff@example.com", db);
    // Nothing to withdraw yet.
    await expect(act("withdraw_retest_link")).rejects.toThrow(/no open retest link/i);
    await act("send_retest_link");
    const [email] = await db.select().from(s.hiringOutbox).where(eq(s.hiringOutbox.key, retestKey(c.id)));
    const token = linkIn(String(email.payload.text));
    // The worker holds the email right now: it may be leaving, so a withdraw waits.
    await db.update(s.hiringOutbox).set({ status: "processing" }).where(eq(s.hiringOutbox.id, email.id));
    await expect(act("withdraw_retest_link")).rejects.toThrow(/being sent right now/);
    await db.update(s.hiringOutbox).set({ status: "pending" }).where(eq(s.hiringOutbox.id, email.id));
    await act("withdraw_retest_link");
    expect((await db.select().from(s.hiringOutbox).where(eq(s.hiringOutbox.id, email.id)))[0].status).toBe("cancelled");
    expect(await read(c.id)).toMatchObject({ stage: "rejected", inviteExpiresAt: null });
    await expect(visitView(token, db)).rejects.toMatchObject({ status: 404 });
    await expect(visitView(token, db, new Date(), "Physics")).rejects.toMatchObject({ status: 404 });
    // Once ever still holds, and a second withdraw finds nothing.
    await expect(act("send_retest_link")).rejects.toThrow(/only one retest/i);
    await expect(act("withdraw_retest_link")).rejects.toThrow(/no open retest link/i);
    const [row] = await db.select().from(s.hiringAudit).where(and(eq(s.hiringAudit.candidateId, c.id), eq(s.hiringAudit.action, "withdraw_retest_link")));
    expect(row.detail).toMatchObject({ emailCancelled: true, emailMayHaveLeft: false });
  });

  it("withdraws a link whose email has already left: the link ends and the audit says the email may have left", async () => {
    const { c } = await rejected();
    await click(c.id);
    const [email] = await db.select().from(s.hiringOutbox).where(eq(s.hiringOutbox.key, retestKey(c.id)));
    await db.update(s.hiringOutbox).set({ status: "sent" }).where(eq(s.hiringOutbox.id, email.id));
    await reviewCandidate(c.id, { revision: (await read(c.id)).revision, action: "withdraw_retest_link", subjects: [], reason: "Sent to the wrong person" }, "staff@example.com", db);
    expect((await db.select().from(s.hiringOutbox).where(eq(s.hiringOutbox.id, email.id)))[0].status).toBe("sent");
    await expect(visitView(linkIn(String(email.payload.text)), db)).rejects.toMatchObject({ status: 404 });
    const [row] = await db.select().from(s.hiringAudit).where(and(eq(s.hiringAudit.candidateId, c.id), eq(s.hiringAudit.action, "withdraw_retest_link")));
    expect(row.detail).toMatchObject({ emailCancelled: false, emailMayHaveLeft: true, emailStatus: "sent" });
  });

  it("refuses a withdraw after the retest is booked: Cancel visit handles that", async () => {
    const { c } = await rejected();
    await click(c.id);
    const [email] = await db.select().from(s.hiringOutbox).where(eq(s.hiringOutbox.key, retestKey(c.id)));
    const token = linkIn(String(email.payload.text));
    const view = await visitView(token, db, new Date(), "Physics");
    const mock = view.mockSlots.find((m) => mockCanFollow(view.slots[0].examEnd, m.start))!;
    await bookVisit(token, choice(view.slots[0].examStart, mock.start), db);
    await expect(
      reviewCandidate(c.id, { revision: (await read(c.id)).revision, action: "withdraw_retest_link", subjects: [], reason: "Too late now" }, "staff@example.com", db),
    ).rejects.toThrow(/no open retest link/i);
  });

  it("refuses a candidate whose Reject has not left, one with no counted fail, and one at another stage", async () => {
    const pending = await rejected("pending");
    await expect(click(pending.c.id)).rejects.toThrow(/Reject email/);
    await db.execute(sql`truncate hiring_outbox,hiring_bookings,hiring_candidates cascade`);
    const passed = await rejected();
    await db.update(s.hiringPaperResults).set({ marks: marks(45, 50) }).where(eq(s.hiringPaperResults.candidateId, passed.c.id));
    await expect(click(passed.c.id)).rejects.toThrow(/counted paper fail/);
    await db.update(s.hiringPaperResults).set({ marks: marks(35, 50) }).where(eq(s.hiringPaperResults.candidateId, passed.c.id));
    await db.update(s.hiringCandidates).set({ stage: "no_booking" }).where(eq(s.hiringCandidates.id, passed.c.id));
    await expect(click(passed.c.id)).rejects.toThrow(/Reject email was sent/);
    // Nothing was queued.
    expect(await db.select().from(s.hiringOutbox).where(eq(s.hiringOutbox.key, retestKey(passed.c.id)))).toEqual([]);
  });
});
