import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { startTestDb, stopTestDb } from "@/tests/integration/db-helper";
import { type Database } from "@/lib/db";
import * as s from "@/lib/db/schema";
import { updateOnboarding } from "../onboarding";
import {
  cardsNeedingAlert,
  claimCard,
  expireStaleCards,
  loadCardInput,
  markCardAlerted,
  recordCardFailed,
  recordCardMade,
  requeueCard,
} from "../profile-card-queue";

vi.mock("@/lib/line/client", () => ({ fetchLineGroupMember: vi.fn(), pushLineTextMessage: vi.fn(), replyLineMessage: vi.fn(), LinePushError: class extends Error {} }));

let handle: Awaited<ReturnType<typeof startTestDb>>, db: Database;
let candidateId: string;
const hr = "hr@example.com";

beforeAll(async () => {
  handle = await startTestDb();
  db = handle.db as unknown as Database;
});
afterAll(async () => {
  if (handle) await stopTestDb(handle);
});
beforeEach(async () => {
  vi.stubEnv("HIRING_WRITES_ENABLED", "true");
  vi.stubEnv("VERCEL_ENV", "production");
  await db.execute(sql`truncate hiring_audit,hiring_outbox,hiring_candidates,hiring_settings cascade`);
  const [candidate] = await db.insert(s.hiringCandidates).values({ name: "Example Tutor", stage: "hired" }).returning();
  candidateId = candidate.id;
  const [decision] = await db.insert(s.hiringDecisions).values({ candidateId, decision: "hire", status: "sent", reason: "r", emailSubject: "s", emailBody: "b", decidedBy: "owner" }).returning();
  await db.insert(s.hiringOnboarding).values({ candidateId, decisionId: decision.id, intake: { legalName: "Example Tutor" } as never, lineUserId: "U" + "1".repeat(32) });
});

const cards = () => db.select().from(s.hiringProfileCards).where(eq(s.hiringProfileCards.candidateId, candidateId));

describe("profile card queue", () => {
  it("signed creates one pending card row", async () => {
    await updateOnboarding(db, { action: "signed", candidateId }, hr);
    const rows = await cards();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "pending", attempts: 0 });
  });

  it("signed twice makes one card row", async () => {
    await updateOnboarding(db, { action: "signed", candidateId }, hr);
    await updateOnboarding(db, { action: "signed", candidateId }, hr);
    expect(await cards()).toHaveLength(1);
  });

  it("makes no row for invited or joined actions", async () => {
    await expect(updateOnboarding(db, { action: "invited", candidateId }, hr)).rejects.toMatchObject({ status: 409 });
    await expect(updateOnboarding(db, { action: "joined", candidateId }, hr)).rejects.toMatchObject({ status: 409 });
    expect(await cards()).toHaveLength(0);
  });
});

describe("profile card claiming", () => {
  const seed = (v: Partial<typeof s.hiringProfileCards.$inferInsert> = {}) =>
    db.insert(s.hiringProfileCards).values({ candidateId, ...v });
  const row = async () => (await cards())[0];
  const facts = { education: [], experience: null, achievements: [], subjects: ["Mathematics"], curricula: ["Key Stage"] };

  it("claim takes pending then none", async () => {
    await seed();
    expect(await claimCard(db)).toEqual({ candidateId });
    expect(await row()).toMatchObject({ status: "running", attempts: 1 });
    expect(await claimCard(db)).toBeNull();
  });

  it("running row older than one hour is claimed again", async () => {
    const now = new Date("2026-12-01T10:00:00Z");
    await seed({ status: "running", attempts: 1, claimedAt: new Date("2026-12-01T08:59:00Z") });
    expect(await claimCard(db, now)).toEqual({ candidateId });
    expect(await row()).toMatchObject({ status: "running", attempts: 2 });
    expect(await claimCard(db, new Date("2026-12-01T10:30:00Z"))).toBeNull();
  });

  it("stale running at three attempts becomes failed and needs an alert", async () => {
    const now = new Date("2026-12-01T10:00:00Z");
    await seed({ status: "running", attempts: 3, claimedAt: new Date("2026-12-01T08:00:00Z") });
    expect(await claimCard(db, now)).toBeNull();
    await expireStaleCards(db, now);
    expect(await row()).toMatchObject({ status: "failed", error: "Card run did not finish", alertedAt: null });
    expect(await cardsNeedingAlert(db)).toEqual([{ candidateId, error: "Card run did not finish" }]);
    expect(await claimCard(db, now)).toBeNull();
  });

  it("failed after three attempts is not claimed", async () => {
    await seed({ status: "failed", attempts: 2, error: "x" });
    expect(await claimCard(db)).toEqual({ candidateId });
    await recordCardFailed(db, candidateId, "x");
    expect(await row()).toMatchObject({ status: "failed", attempts: 3 });
    expect(await claimCard(db)).toBeNull();
  });

  it("no passed paper is not retried and needs an alert", async () => {
    await seed({ status: "running", attempts: 1 });
    await recordCardFailed(db, candidateId, "No passed paper on record");
    expect(await claimCard(db)).toBeNull();
    expect(await cardsNeedingAlert(db)).toEqual([{ candidateId, error: "No passed paper on record" }]);
  });

  it("a terminal failed card is alerted once, only after it is marked", async () => {
    await seed({ status: "running", attempts: 3 });
    await recordCardFailed(db, candidateId, "x");
    expect((await row()).alertedAt).toBeNull();
    expect(await cardsNeedingAlert(db)).toEqual([{ candidateId, error: "x" }]);
    // The push failed: nothing marked, so the next run sees it again.
    expect(await cardsNeedingAlert(db)).toHaveLength(1);
    await markCardAlerted(db, candidateId);
    expect((await row()).alertedAt).not.toBeNull();
    expect(await cardsNeedingAlert(db)).toEqual([]);
  });

  it("failed before the last attempt does not need an alert", async () => {
    await seed({ status: "running", attempts: 1 });
    await recordCardFailed(db, candidateId, "x");
    expect((await row()).alertedAt).toBeNull();
    expect(await cardsNeedingAlert(db)).toEqual([]);
  });

  it("requeue puts a failed card back as pending", async () => {
    await seed({ status: "failed", attempts: 3, error: "x", alertedAt: new Date(), claimedAt: new Date() });
    expect(await requeueCard(db, candidateId)).toBe(true);
    expect(await row()).toMatchObject({ status: "pending", attempts: 0, error: null, alertedAt: null, claimedAt: null });
    expect(await claimCard(db)).toEqual({ candidateId });
  });

  it("requeue refuses a card that is not failed", async () => {
    await seed({ status: "made", attempts: 1, canvaDesignId: "D1" });
    expect(await requeueCard(db, candidateId)).toBe(false);
    expect(await row()).toMatchObject({ status: "made", attempts: 1 });
  });

  it("made is final", async () => {
    await seed({ status: "running", attempts: 1 });
    await recordCardMade(db, candidateId, { designId: "D1", editUrl: "https://example.com/e", facts });
    expect(await row()).toMatchObject({ status: "made", canvaDesignId: "D1", facts });
    expect(await claimCard(db)).toBeNull();
    await recordCardFailed(db, candidateId, "late");
    expect((await row()).status).toBe("made");
  });

  it("loads card input from candidate, intake and paper rows", async () => {
    await db.update(s.hiringCandidates).set({ profileText: "Example CV", paperPassedSubjects: ["Mathematics"], paperWaiver: { subject: "Physics", by: "hr", at: "t", reason: "r" } }).where(eq(s.hiringCandidates.id, candidateId));
    await db.update(s.hiringOnboarding).set({ intake: { legalName: "Example Tutor", preferredName: "Exa", profileFacts: "Ran a club" } as never }).where(eq(s.hiringOnboarding.candidateId, candidateId));
    await db.insert(s.hiringPaperResults).values({ candidateId, subject: "Mathematics", source: "tracker", status: "done", history: { levels: "IGCSE / GCSE" } as never } as never);
    expect(await loadCardInput(db, candidateId)).toMatchObject({
      preferredName: "Exa", profileText: "Example CV", profileFacts: "Ran a club",
      passedSubjects: ["Mathematics"], waiverSubject: "Physics",
      papers: [{ subject: "Mathematics", marks: null }],
    });
  });
});
