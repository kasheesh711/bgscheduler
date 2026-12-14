import { beforeAll, afterAll, beforeEach, afterEach, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { startTestDb, stopTestDb } from "@/tests/integration/db-helper";
import type { Database } from "@/lib/db";
import * as s from "@/lib/db/schema";
import { configSchema } from "../model";
import { deliverRecruitment, queueRecruitmentMock, receiveRecruitmentSetup } from "../recruitment";
import { fetchLineGroupSummary, pushLineTextMessage, replyLineMessage } from "@/lib/line/client";
import { deliverOutbox } from "../worker";
import { createOutboundEmailSender } from "@/lib/email/outbound";
import { endVisit } from "../service";

vi.mock("@/lib/email/outbound", () => ({ createOutboundEmailSender: vi.fn() }));
vi.mock("@/lib/line/client", () => ({
  fetchLineGroupSummary: vi.fn(), pushLineTextMessage: vi.fn(), replyLineMessage: vi.fn(),
  LinePushError: class extends Error { status = 500; },
}));
let handle: Awaited<ReturnType<typeof startTestDb>>, db: Database;
const groupId = "C" + "1".repeat(32), userId = "U" + "2".repeat(32);
const now = new Date("2026-11-16T09:00:00+07:00");
const config = configSchema.parse({ enabled: true, deliveryEnabled: true, recruitmentLineGroupId: groupId });
beforeAll(async () => { handle = await startTestDb(); db = handle.db as unknown as Database; });
afterAll(async () => { if (handle) await stopTestDb(handle); });
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(now);
  vi.stubEnv("HIRING_WRITES_ENABLED", "true"); vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("LINE_SCHEDULE_BOT_ADMIN_IDS", userId); vi.clearAllMocks();
  vi.mocked(fetchLineGroupSummary).mockResolvedValue({ groupId, groupName: "BeGifted Recruitment" });
  vi.mocked(pushLineTextMessage).mockResolvedValue({ retryKey: "key", sentMessageId: "message", response: {} });
  await db.execute(sql`truncate hiring_recruitment_deliveries,hiring_outbox,hiring_bookings,hiring_candidates,hiring_settings,hiring_audit cascade`);
  await db.insert(s.hiringSettings).values({ config, updatedBy: "test" });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
// A new row's next_attempt_at is the database default, the real clock, which is after the fake `now`. Make new rows due now.
const due = () => db.update(s.hiringRecruitmentDeliveries).set({ nextAttemptAt: now }).where(eq(s.hiringRecruitmentDeliveries.attempts, 0));
async function candidate(name = "Candidate", email: string | null = `${name.toLowerCase().replace(/\W/g, "")}@example.com`) {
  const [row] = await db.insert(s.hiringCandidates).values({ name, email, subjects: ["Mathematics"] }).returning(); return row;
}
async function mock() {
  const c = await candidate();
  const [row] = await db.insert(s.hiringBookings).values({ candidateId: c.id, kind: "mock", subjects: ["Mathematics"],
    interviewerKey: "Peat", interviewerEmail: "peat@example.com", lineGroupId: groupId, calendarOwner: "owner@example.com", startTime: new Date("2026-11-17T10:00:00+07:00"),
    endTime: new Date("2026-11-17T11:00:00+07:00"), evidence: {} }).returning(); return row;
}
it("requires an admin in the exact group, then binds without changing hiring switches", async () => {
  const event = { type: "message", source: { type: "group", groupId, userId }, message: { type: "text", text: "@Thea recruitment setup" }, replyToken: "reply" };
  await receiveRecruitmentSetup(db, { ...event, source: { ...event.source, userId: "unknown" } });
  expect(fetchLineGroupSummary).not.toHaveBeenCalled();
  vi.mocked(fetchLineGroupSummary).mockResolvedValueOnce({ groupId, groupName: "Family" });
  await receiveRecruitmentSetup(db, event);
  expect((await db.select().from(s.hiringAudit))).toHaveLength(0);
  await db.update(s.hiringSettings).set({ config: { ...config, recruitmentLineGroupId: null, enabled: false } });
  await receiveRecruitmentSetup(db, event);
  const [saved] = await db.select().from(s.hiringSettings);
  expect(saved.config.recruitmentLineGroupId).toBe(groupId); expect(saved.config.enabled).toBe(false);
  expect(replyLineMessage).toHaveBeenLastCalledWith(expect.objectContaining({ tutorBot: true, replyToken: "reply" }));
});
it("queues each mock notice once and suppresses a cancelled booking's old notice", async () => {
  const b = await mock();
  await queueRecruitmentMock(db, b, "booked"); await queueRecruitmentMock(db, b, "booked");
  await due();
  expect(await deliverRecruitment(db)).toBe(1);
  expect(await deliverRecruitment(db)).toBe(0);
  expect(pushLineTextMessage).toHaveBeenCalledWith(expect.objectContaining({ to: groupId, tutorBot: true, text: "🧑‍🏫 Mock teaching booked\nCandidate · Mathematics\nTue 17 Nov, 10:00–11:00 · Head: Peat\ncandidate@example.com" }));
  await queueRecruitmentMock(db, b, "moved", new Date("2026-11-16T10:00:00+07:00"));
  await endVisit(db, [b], "cancelled", now);
  await due();
  expect(await deliverRecruitment(db)).toBe(1);
  expect(vi.mocked(pushLineTextMessage).mock.calls.at(-1)?.[0].text).toContain("cancelled");
  const rows = await db.select().from(s.hiringRecruitmentDeliveries);
  expect(rows.find(row => row.notice === "moved")?.status).toBe("cancelled");
});
it("retries with the same key and stops uncertain sends after the retry window", async () => {
  const b = await mock(); await queueRecruitmentMock(db, b, "booked");
  await due();
  vi.mocked(pushLineTextMessage).mockRejectedValueOnce(new Error("connection lost"));
  expect(await deliverRecruitment(db)).toBe(0);
  const first = vi.mocked(pushLineTextMessage).mock.calls[0][0].retryKey;
  vi.setSystemTime(new Date(now.getTime() + 120000));
  expect(await deliverRecruitment(db, new Date())).toBe(1);
  expect(vi.mocked(pushLineTextMessage).mock.calls[1][0].retryKey).toBe(first);
  await queueRecruitmentMock(db, b, "moved", now);
  await due();
  await db.update(s.hiringRecruitmentDeliveries).set({ firstAttemptAt: new Date(now.getTime() - 24 * 3600000) }).where(eq(s.hiringRecruitmentDeliveries.notice, "moved"));
  expect(await deliverRecruitment(db, new Date())).toBe(0);
  expect((await db.select().from(s.hiringRecruitmentDeliveries).where(eq(s.hiringRecruitmentDeliveries.notice, "moved")))[0].status).toBe("uncertain");
});
it("sends nothing when paused or the group changes", async () => {
  await queueRecruitmentMock(db, await mock(), "booked");
  await due();
  await db.update(s.hiringSettings).set({ config: { ...config, deliveryEnabled: false } });
  expect(await deliverRecruitment(db)).toBe(0);
  await db.update(s.hiringSettings).set({ config: { ...config, recruitmentLineGroupId: "C" + "3".repeat(32) } });
  expect(await deliverRecruitment(db)).toBe(0); expect(pushLineTextMessage).not.toHaveBeenCalled();
  // The group check, not the clock, stopped it.
  expect((await db.select().from(s.hiringRecruitmentDeliveries))[0].status).toBe("cancelled");
});

it("sends the mock invite email with no recruitment group notice (Kevin, 1 Dec 2026)", async () => {
  const c = await candidate();
  await db.update(s.hiringCandidates).set({ stage: "paper_passed", paperPassedSubjects: ["Mathematics"] }).where(eq(s.hiringCandidates.id, c.id));
  await db.insert(s.hiringOutbox).values({ candidateId: c.id, key: `${c.id}:mock-invite`, kind: "email",
    payload: { workflowStage: "paper_passed", to: "candidate@example.com", subject: "Mock invite", text: "Book your mock teaching" } });
  const send = vi.fn().mockRejectedValueOnce(new Error("Connection lost"));
  vi.mocked(createOutboundEmailSender).mockReturnValue({ sendEmail: send });
  await deliverOutbox(db, config);
  expect(await db.select().from(s.hiringRecruitmentDeliveries)).toHaveLength(0);
  const [uncertain] = await db.select().from(s.hiringOutbox);
  expect(uncertain.status).toBe("uncertain");
  // A person confirms it was not sent before allowing a retry.
  await db.update(s.hiringOutbox).set({ status: "pending", nextAttemptAt: null }).where(eq(s.hiringOutbox.id, uncertain.id));
  send.mockResolvedValue({ id: "gmail-receipt" });
  await deliverOutbox(db, config);
  await deliverOutbox(db, config);
  expect(await db.select().from(s.hiringRecruitmentDeliveries)).toHaveLength(0);
  expect((await db.select().from(s.hiringOutbox))[0].status).toBe("sent");
  expect(send).toHaveBeenCalledTimes(2);
});
it("queues no notice for an HR call", async () => {
  const c = await candidate();
  const [call] = await db.insert(s.hiringBookings).values({ candidateId: c.id, kind: "call", interviewerKey: "hr-call", subjects: ["Mathematics"],
    calendarOwner: "owner@example.com", interviewerEmail: "hr@example.com", startTime: new Date("2026-11-17T10:00:00+07:00"),
    endTime: new Date("2026-11-17T10:15:00+07:00"), evidence: {} }).returning();
  await queueRecruitmentMock(db, call, "booked");
  expect(await db.select().from(s.hiringRecruitmentDeliveries)).toHaveLength(0);
});
it("cancels a stopped kind queued before 1 Dec 2026, and a pass notice once the candidate is rejected", async () => {
  const c = await candidate();
  const [result] = await db.insert(s.hiringPaperResults).values({ candidateId: c.id, subject: "Mathematics", source: "person", status: "done" }).returning();
  await db.insert(s.hiringRecruitmentDeliveries).values([
    { key: `form-completed:${c.id}:0000`, groupId, message: "📝 Form completed", notice: "form_completed" },
    { key: `paper-passed:${result.id}:0000`, groupId, message: "✅ Paper PASSED", notice: "paper_passed" },
  ]);
  await db.update(s.hiringCandidates).set({ stage: "rejected" }).where(eq(s.hiringCandidates.id, c.id));
  await due();
  expect(await deliverRecruitment(db)).toBe(0);
  expect(pushLineTextMessage).not.toHaveBeenCalled();
  const rows = await db.select().from(s.hiringRecruitmentDeliveries);
  expect(rows.map((r) => [r.notice, r.status, r.error]).sort()).toEqual([
    ["form_completed", "cancelled", "This notice is no longer sent (1 Dec 2026)."],
    ["paper_passed", "cancelled", "The paper result changed."],
  ]);
  // A pass that still stands goes out.
  await db.update(s.hiringCandidates).set({ stage: "onsite_booked" }).where(eq(s.hiringCandidates.id, c.id));
  await db.update(s.hiringRecruitmentDeliveries).set({ status: "pending", error: null }).where(eq(s.hiringRecruitmentDeliveries.notice, "paper_passed"));
  expect(await deliverRecruitment(db)).toBe(1);
});
