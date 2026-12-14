import { attendance, requestAttendance } from "../../attendance";
import { configSchema } from "../../model";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { startTestDb, stopTestDb } from "@/tests/integration/db-helper";
import type { Database } from "@/lib/db";
import * as s from "@/lib/db/schema";
import { ScheduleEmailRejection } from "@/lib/classrooms/schedule-email";
import { createOutboundEmailSender } from "@/lib/email/outbound";
import { bookingToken } from "../../tokens";
import { LEGACY_SEEK_JOB_ID } from "../../model";
import { readStaffBusy, writeStaffEvent } from "../google";
import { bookStaff, staffView } from "../booking";
import { deliverStaffBooking, importStaffCandidates, sendStaffMessage, staffAction, staffDashboard } from "../service";

// Google and Gmail are fake; the database, locks and slot rules are real.
vi.mock("../google", () => ({
  readStaffBusy: vi.fn(async () => []),
  writeStaffEvent: vi.fn(async () => ({ meetUrl: "https://meet.google.com/abc-defg-hij" })),
  deleteStaffEvent: vi.fn(async () => {}),
  staffCalendarStatus: vi.fn(async (_o: string, cals: string[]) => cals.map((email) => ({ email, readable: true, reason: null, busy: [] }))),
}));
vi.mock("@/lib/email/outbound", () => ({ createOutboundEmailSender: vi.fn() }));

let handle: Awaited<ReturnType<typeof startTestDb>>, db: Database;
// Tuesday 1 December 2026, 12:00 Bangkok. The first business date on offer is Wednesday 2 December.
const now = new Date("2026-12-01T05:00:00Z");
const TEN = "2026-12-02T03:00:00.000Z";
// Thursday 3 December 10:00 and 10:30: more than 24 hours away, so one move is allowed.
const THU = "2026-12-03T03:00:00.000Z", THU_HALF = "2026-12-03T03:30:00.000Z";
type Sent = { to: string; subject: string; text: string; html: string; cc?: string[]; idempotencyKey?: string };
const sendEmail = vi.fn<(input: Sent) => Promise<{ id: string }>>(async () => ({ id: "gmail-1" }));
const sent = (n: number) => sendEmail.mock.calls[n]![0];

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
  vi.clearAllMocks();
  sendEmail.mockImplementation(async () => ({ id: "gmail-1" }));
  vi.mocked(createOutboundEmailSender).mockReturnValue({ sendEmail } as never);
  await db.execute(sql`truncate hiring_staff_messages, hiring_staff_candidates, hiring_settings cascade`);
});

const role = async (jobId = "95977289") =>
  (await db.select().from(s.hiringStaffRoles).where(eq(s.hiringStaffRoles.seekJobId, jobId)))[0];
async function person(name: string, emailAddress: string) {
  await staffAction({ action: "addCandidate", candidate: { roleId: (await role()).id, name, email: emailAddress } }, db, now);
  const [row] = await db.select().from(s.hiringStaffCandidates).where(eq(s.hiringStaffCandidates.email, emailAddress));
  return row;
}
async function invited(name: string, emailAddress: string) {
  const row = await person(name, emailAddress);
  await staffAction({ action: "invite", candidateId: row.id }, db, now);
  const [after] = await db.select().from(s.hiringStaffCandidates).where(eq(s.hiringStaffCandidates.id, row.id));
  return { row: after, token: bookingToken(after.id, "staff-interview", after.linkExpiresAt!) };
}

describe("seed and roles", () => {
  it("seeds the four office ads with Kem's two calendars, and refuses a tutor ad", async () => {
    // With no saved tutor rules, the tutor job list is the legacy tutor ad.
    const roles = await db.select().from(s.hiringStaffRoles);
    expect(roles.map((r) => r.seekJobId).sort()).toEqual(["95580121", "95977289", "95977323", "96088431"]);
    expect(roles.every((r) => r.mode === "meet" && r.minutes === 30 && r.dayStartMinute === 600 && r.dayEndMinute === 1020)).toBe(true);
    // Kevin, 30 Nov 2026: free times from Kem's work calendar only; the invite to both addresses.
    expect(roles[0].calendars).toEqual(["kem.w@begiftededucation.com"]);
    expect(roles[0].guests).toEqual(["kem.w@begiftededucation.com", "k.waritpariya@gmail.com"]);
    await expect(staffAction({ action: "saveRole", role: { id: roles[0].id, seekJobId: LEGACY_SEEK_JOB_ID, title: "Tutors", active: true, mode: "meet",
      minutes: 30, dayStartMinute: 600, dayEndMinute: 1020, calendars: ["a@example.com"], guests: ["a@example.com"] } }, db, now)).rejects.toMatchObject({ status: 409 });
  });
});

describe("single-send log", () => {
  it("sends one key once, even when Send is pressed twice", async () => {
    const row = await person("Ann Example", "ann@example.com");
    const message = { key: "staff:test:invite:1", candidateId: row.id, kind: "invite" as const, to: row.email, email: { subject: "s", text: "t", html: "<p>t</p>" } };
    expect(await Promise.all([sendStaffMessage(db, message), sendStaffMessage(db, message)])).toEqual(expect.arrayContaining(["sent", "skipped"]));
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sent(0)).toMatchObject({ to: "ann@example.com", cc: [], idempotencyKey: "staff:test:invite:1" });
  });
  it("never resends an uncertain answer by itself, and retries a rejection", async () => {
    const row = await person("Ann Example", "ann@example.com");
    const message = (key: string) => ({ key, candidateId: row.id, kind: "invite" as const, to: row.email, email: { subject: "s", text: "t", html: "t" } });
    sendEmail.mockRejectedValueOnce(new Error("timeout"));
    expect(await sendStaffMessage(db, message("k1"))).toBe("uncertain");
    expect(await sendStaffMessage(db, message("k1"))).toBe("skipped");
    sendEmail.mockRejectedValueOnce(new ScheduleEmailRejection("bad address"));
    expect(await sendStaffMessage(db, message("k2"))).toBe("failed");
    expect(await sendStaffMessage(db, message("k2"))).toBe("sent");
  });
  it("refuses every send while writes are off", async () => {
    vi.stubEnv("HIRING_WRITES_ENABLED", "false");
    const row = await person("Ann Example", "ann@example.com");
    await expect(staffAction({ action: "invite", candidateId: row.id }, db, now)).rejects.toMatchObject({ status: 503 });
    expect(sendEmail).not.toHaveBeenCalled();
  });
});

describe("invite and booking", () => {
  it("an invite opens a 14-day link and sends one styled email", async () => {
    const { row } = await invited("Ann Example", "ann@example.com");
    expect(row.stage).toBe("invited");
    expect(row.linkExpiresAt!.getTime() - now.getTime()).toBe(14 * 86400_000);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sent(0).html).toContain("Careers");
  });
  it("two candidates who confirm the same time at once get one booking", async () => {
    const a = await invited("Ann Example", "ann@example.com");
    const b = await invited("Ben Example", "ben@example.com");
    const results = await Promise.allSettled([bookStaff(a.token, { start: TEN }, db, now), bookStaff(b.token, { start: TEN }, db, now)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected")).toMatchObject({ reason: { status: 409 } });
    // The time the other one holds is not offered.
    const loser = results[0].status === "fulfilled" ? b : a;
    expect((await staffView(loser.token, db, now)).slots.some((slot) => slot.start === TEN)).toBe(false);
  });
  it("offers no times and says so while a calendar cannot be read", async () => {
    const { token } = await invited("Ann Example", "ann@example.com");
    vi.mocked(readStaffBusy).mockRejectedValueOnce(Object.assign(new (await import("../../model")).HiringError(502, "notFound")));
    const view = await staffView(token, db, now);
    expect(view.slots).toEqual([]);
    expect(view.notice).toMatch(/cannot be shown/);
  });
  it("books, makes the event, sends Confirmed once, and allows one move", async () => {
    const { row, token } = await invited("Ann Example", "ann@example.com");
    await bookStaff(token, { start: THU }, db, now);
    await deliverStaffBooking(db, row.id);
    await deliverStaffBooking(db, row.id);
    expect(writeStaffEvent).toHaveBeenCalledWith(expect.any(String), expect.any(String),
      expect.objectContaining({ guests: ["kem.w@begiftededucation.com", "k.waritpariya@gmail.com"], meet: true }), db);
    expect(readStaffBusy).toHaveBeenCalledWith(expect.any(String), ["kem.w@begiftededucation.com"], expect.any(Date), expect.any(Date), expect.anything());
    // One invite and one Confirmed: the second delivery is a no-op.
    expect(sendEmail).toHaveBeenCalledTimes(2);
    expect(sent(1).text).toContain("https://meet.google.com/abc-defg-hij");
    await bookStaff(token, { start: THU_HALF, move: true }, db, now);
    await deliverStaffBooking(db, row.id);
    expect(sent(2).subject).toMatch(/has moved/);
    await expect(bookStaff(token, { start: THU, move: true }, db, now)).rejects.toMatchObject({ status: 409 });
  });
  it("a booking inside 24 hours cannot move", async () => {
    const { token } = await invited("Ann Example", "ann@example.com");
    await bookStaff(token, { start: TEN }, db, now);
    await expect(bookStaff(token, { start: THU, move: true }, db, now)).rejects.toMatchObject({ status: 409 });
  });
  it("a new link ends the old one", async () => {
    const { row, token } = await invited("Ann Example", "ann@example.com");
    vi.setSystemTime(new Date(now.getTime() + 5000));
    await staffAction({ action: "newLink", candidateId: row.id }, db, new Date(now.getTime() + 5000));
    await expect(staffView(token, db, now)).rejects.toMatchObject({ status: 404 });
  });
});

describe("cancel, then the same time again", () => {
  it("makes a new event and sends a new confirmation", async () => {
    const { row, token } = await invited("Ann Example", "ann@example.com");
    await bookStaff(token, { start: THU }, db, now);
    await deliverStaffBooking(db, row.id);
    await staffAction({ action: "cancel", candidateId: row.id }, db, now);
    const later = new Date(now.getTime() + 60_000);
    vi.setSystemTime(later);
    await staffAction({ action: "newLink", candidateId: row.id }, db, later);
    const [fresh] = await db.select().from(s.hiringStaffCandidates).where(eq(s.hiringStaffCandidates.id, row.id));
    await bookStaff(bookingToken(row.id, "staff-interview", fresh.linkExpiresAt!), { start: THU }, db, later);
    await deliverStaffBooking(db, row.id);
    const ids = vi.mocked(writeStaffEvent).mock.calls.map((call) => call[1]);
    expect(new Set(ids).size).toBe(2);
    // invite, confirmed, cancelled, second invite, second confirmed
    expect(sendEmail.mock.calls.map((c) => c[0].subject.split(":")[0])).toEqual([
      "Book your interview", "Your interview is confirmed", "Your interview is cancelled", "Book your interview", "Your interview is confirmed",
    ]);
  });
});

describe("Ask to rebook and Record result", () => {
  it("rebook removes the event and sends a new link; a result is saved only after the start", async () => {
    const { deleteStaffEvent } = await import("../google");
    const { row, token } = await invited("Ann Example", "ann@example.com");
    await bookStaff(token, { start: THU }, db, now);
    await deliverStaffBooking(db, row.id);
    await expect(staffAction({ action: "result", candidateId: row.id, result: "passed" }, db, now)).rejects.toMatchObject({ status: 409 });
    const later = new Date(now.getTime() + 60_000);
    vi.setSystemTime(later);
    await staffAction({ action: "rebook", candidateId: row.id }, db, later);
    expect(deleteStaffEvent).toHaveBeenCalledTimes(1);
    const [after] = await db.select().from(s.hiringStaffCandidates).where(eq(s.hiringStaffCandidates.id, row.id));
    expect(after).toMatchObject({ stage: "invited", interviewStart: null, calendarEventId: null });
    expect(sent(2).subject).toMatch(/choose a new interview time/i);
    await expect(staffView(token, db, later)).rejects.toMatchObject({ status: 404 });
    const fresh = bookingToken(row.id, "staff-interview", after.linkExpiresAt!);
    await bookStaff(fresh, { start: THU }, db, later);
    const afterStart = new Date("2026-12-03T04:00:00Z");
    await staffAction({ action: "result", candidateId: row.id, result: "not_selected", note: "Kept on file" }, db, afterStart);
    const [done] = await db.select().from(s.hiringStaffCandidates).where(eq(s.hiringStaffCandidates.id, row.id));
    expect(done).toMatchObject({ stage: "not_selected", resultNote: "Kept on file" });
  });
});

it("sends a single day-before reminder for an onsite office interview and refuses the old time after a change", async () => {
  const { row, token } = await invited("Amy", "amy@example.com");
  await bookStaff(token, { start: TEN }, db, now);
  const config = configSchema.parse({ enabled: true, deliveryEnabled: true });
  await db.insert(s.hiringSettings).values({ id: "default", config, updatedBy: "test" });
  await db.update(s.hiringStaffRoles).set({ mode: "onsite" }).where(eq(s.hiringStaffRoles.id, row.roleId));
  try {
    await requestAttendance(db, config, now);
    await requestAttendance(db, config, now);
    expect(sendEmail).toHaveBeenCalledTimes(2);
    const reminder = sent(1).text.match(/book\/([\w-]+)\/help/)![1];
    expect((await attendance(db, reminder, true, now)).confirmed).toBe(true);
    await db.update(s.hiringStaffCandidates).set({ interviewStart: new Date(THU), interviewEnd: new Date(THU_HALF) });
    await expect(attendance(db, reminder, true, now)).rejects.toThrow();
  } finally {
    await db.update(s.hiringStaffRoles).set({ mode: "meet" }).where(eq(s.hiringStaffRoles.id, row.roleId));
  }
});

describe("one-time import and one invite per person", () => {
  it("adds rows once and invites a person in two roles once", async () => {
    const rows = [
      { seekJobId: "95977289", seekApplicationId: "a1", name: "Ann Example", email: "ann@example.com", phone: null },
      { seekJobId: "95977323", seekApplicationId: "a2", name: "Ann Example", email: "ann@example.com", phone: null },
      { seekJobId: "11111111", seekApplicationId: "a3", name: "Ben Example", email: "ben@example.com", phone: null },
    ];
    expect(await importStaffCandidates(db, rows)).toEqual({ added: 2, updated: 0, kept: 0, unknownRole: ["11111111"] });
    expect(await importStaffCandidates(db, rows)).toMatchObject({ added: 0, updated: 2, kept: 0 });
    const first = await staffAction({ action: "inviteAll", roleId: (await role("95977289")).id }, db, now);
    const second = await staffAction({ action: "inviteAll", roleId: (await role("95977323")).id }, db, now);
    expect([first, second]).toEqual([{ sent: 1, failed: [] }, { sent: 0, failed: [] }]);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    // A row past "new" is never changed by a later run.
    expect(await importStaffCandidates(db, [{ ...rows[0], email: "changed@example.com" }])).toMatchObject({ updated: 0, kept: 1 });
    const people = (await staffDashboard(db, now)).roles.flatMap((r) => r.candidates);
    expect(people.find((p) => p.seekApplicationId === "a2")).toMatchObject({ alsoInvited: "People Development Specialist", actions: ["cancel"] });
  });
});
