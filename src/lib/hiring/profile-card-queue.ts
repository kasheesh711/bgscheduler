import { and, eq, isNull, or, sql } from "drizzle-orm";
import type { Database } from "@/lib/db";
import * as s from "@/lib/db/schema";
import type { CardInput, CardText } from "./profile-card";

const NO_PAPER = "No passed paper on record";
const MAX_ATTEMPTS = 3;

/** Takes one card to make. Pending, failed with attempts left (never "no paper"), or running for over an hour. */
export async function claimCard(db: Database, now: Date = new Date()): Promise<{ candidateId: string } | null> {
  const stale = new Date(now.getTime() - 60 * 60 * 1000);
  const result = await db.execute(sql`
    update hiring_profile_cards set status = 'running', claimed_at = ${now}, attempts = attempts + 1, updated_at = ${now}
    where candidate_id = (
      select candidate_id from hiring_profile_cards
      where status = 'pending'
        or (status = 'failed' and attempts < ${MAX_ATTEMPTS} and error is distinct from ${NO_PAPER})
        or (status = 'running' and attempts < ${MAX_ATTEMPTS} and claimed_at < ${stale})
      order by created_at limit 1 for update skip locked
    )
    returning candidate_id`);
  const row = (result as unknown as { rows: { candidate_id: string }[] }).rows[0];
  return row ? { candidateId: row.candidate_id } : null;
}

/** Running for over an hour at the attempt limit: fail it. The alert is sent later, from `cardsNeedingAlert`. */
export async function expireStaleCards(db: Database, now: Date = new Date()): Promise<void> {
  const stale = new Date(now.getTime() - 60 * 60 * 1000);
  await db
    .update(s.hiringProfileCards)
    .set({ status: "failed", error: "Card run did not finish", updatedAt: now })
    .where(and(
      eq(s.hiringProfileCards.status, "running"),
      sql`${s.hiringProfileCards.attempts} >= ${MAX_ATTEMPTS}`,
      sql`${s.hiringProfileCards.claimedAt} < ${stale}`,
    ));
}

/** Failed cards that will not be tried again and have no alert yet. */
export async function cardsNeedingAlert(db: Database): Promise<{ candidateId: string; error: string }[]> {
  const rows = await db
    .select({ candidateId: s.hiringProfileCards.candidateId, error: s.hiringProfileCards.error })
    .from(s.hiringProfileCards)
    .where(and(
      eq(s.hiringProfileCards.status, "failed"),
      isNull(s.hiringProfileCards.alertedAt),
      or(sql`${s.hiringProfileCards.attempts} >= ${MAX_ATTEMPTS}`, eq(s.hiringProfileCards.error, NO_PAPER)),
    ));
  return rows.map((r) => ({ candidateId: r.candidateId, error: r.error ?? "" }));
}

/** Set only after the alert was sent, so a failed push is sent again next cycle. */
export async function markCardAlerted(db: Database, candidateId: string, now: Date = new Date()): Promise<void> {
  await db
    .update(s.hiringProfileCards)
    .set({ alertedAt: now, updatedAt: now })
    .where(and(eq(s.hiringProfileCards.candidateId, candidateId), isNull(s.hiringProfileCards.alertedAt)));
}

/** Puts a failed card back in the queue with a fresh attempt count. False when the card is not failed. */
export async function requeueCard(db: Database, candidateId: string): Promise<boolean> {
  const rows = await db
    .update(s.hiringProfileCards)
    .set({ status: "pending", attempts: 0, error: null, alertedAt: null, claimedAt: null, updatedAt: new Date() })
    .where(and(eq(s.hiringProfileCards.candidateId, candidateId), eq(s.hiringProfileCards.status, "failed")))
    .returning({ candidateId: s.hiringProfileCards.candidateId });
  return rows.length > 0;
}

export async function loadCardInput(db: Database, candidateId: string): Promise<CardInput> {
  const [candidate] = await db
    .select({
      profileText: s.hiringCandidates.profileText,
      passed: s.hiringCandidates.paperPassedSubjects,
      waiver: s.hiringCandidates.paperWaiver,
    })
    .from(s.hiringCandidates)
    .where(eq(s.hiringCandidates.id, candidateId));
  if (!candidate) throw new Error("Candidate not found");
  const [onboarding] = await db
    .select({ intake: s.hiringOnboarding.intake })
    .from(s.hiringOnboarding)
    .where(eq(s.hiringOnboarding.candidateId, candidateId));
  const papers = await db
    .select({ subject: s.hiringPaperResults.subject, marks: s.hiringPaperResults.marks, history: s.hiringPaperResults.history })
    .from(s.hiringPaperResults)
    .where(eq(s.hiringPaperResults.candidateId, candidateId));
  return {
    preferredName: onboarding?.intake.preferredName ?? "",
    profileText: candidate.profileText,
    profileFacts: onboarding?.intake.profileFacts ?? "",
    passedSubjects: candidate.passed ?? [],
    waiverSubject: candidate.waiver?.subject ?? null,
    papers,
  };
}

/** A made card is final: only a running card can be marked made. */
export async function recordCardMade(
  db: Database,
  candidateId: string,
  { designId, editUrl, facts }: { designId: string; editUrl: string; facts: CardText },
) {
  await db
    .update(s.hiringProfileCards)
    .set({ status: "made", canvaDesignId: designId, canvaEditUrl: editUrl, facts, error: null, updatedAt: new Date() })
    .where(and(eq(s.hiringProfileCards.candidateId, candidateId), eq(s.hiringProfileCards.status, "running")));
}

/** Only a running card can fail. The alert is sent later, from `cardsNeedingAlert`. */
export async function recordCardFailed(db: Database, candidateId: string, error: string): Promise<void> {
  await db
    .update(s.hiringProfileCards)
    .set({ status: "failed", error, updatedAt: new Date() })
    .where(and(eq(s.hiringProfileCards.candidateId, candidateId), eq(s.hiringProfileCards.status, "running")));
}
