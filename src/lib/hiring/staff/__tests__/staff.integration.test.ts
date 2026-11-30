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
import { deliverStaffBooking, saveStaffPrescreen, sendStaffMessage, staffAction, staffDashboard } from "../service";

// Google and Gmail are fake; the database, locks and slot rules are real.
vi.mock("../google", () => ({
  readStaffBusy: vi.fn(async () => []),
  writeStaffEvent: vi.fn(async () => ({ meetUrl: "https://meet.google.com/abc-defg-hij" })),
  deleteStaffEvent: vi.fn(async () => {}),
  staffCalendarStatus: vi.fn(async (_o: string, cals: string[]) => cals.map((email) => ({ email, readable: true, reason: null }))),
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
  await db.execute(sql`truncate hiring_staff_messages, hiring_staff_candidates cascade`);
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
    expect(roles[0].calendars).toEqual(["kem.w@begiftededucation.com", "k.waritpariya@gmail.com"]);
    await expect(staffAction({ action: "saveRole", role: { seekJobId: LEGACY_SEEK_JOB_ID, title: "Tutors", active: true, mode: "meet",
      minutes: 30, dayStartMinute: 600, dayEndMinute: 1020, calendars: ["a@example.com"] } }, db, now)).rejects.toMatchObject({ status: 409 });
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

describe("Prescreen import", () => {
  it("adds new people and marks a person who left Prescreen", async () => {
    await saveStaffPrescreen(db, "95977289", [
      { applicationId: "a1", name: "Ann Example", email: "Ann@Example.com", phone: null },
      { applicationId: "a2", name: "Ben Example", email: "ben@example.com", phone: "+66 81 000 0000" },
    ], ["a1", "a2"]);
    await saveStaffPrescreen(db, "95977289", [], ["a2"]);
    const rows = await db.select().from(s.hiringStaffCandidates);
    expect(rows.find((r) => r.seekApplicationId === "a1")).toMatchObject({ inPrescreen: false, email: "ann@example.com" });
    expect(rows.find((r) => r.seekApplicationId === "a2")?.inPrescreen).toBe(true);
    const dashboard = await staffDashboard(db, now);
    const people = dashboard.roles.flatMap((r) => r.candidates);
    expect(people.find((p) => p.seekApplicationId === "a1")?.actions).toEqual(["cancel"]);
  });
});
