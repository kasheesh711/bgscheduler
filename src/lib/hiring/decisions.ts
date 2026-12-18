import { and, desc, eq, gt, inArray, isNotNull, isNull, like, ne, notInArray, sql } from "drizzle-orm";
import { type Database } from "@/lib/db";
import { withDatabaseTransaction } from "@/lib/db/transaction";
import * as s from "@/lib/db/schema";
import { hireBlockers } from "./assessment-view";
import { contractTestAllowed, HiringError, rejectionSendAt, runtimeWritesAllowed, type HiringConfig } from "./model";
import { OFFER_LETTERS, PART_TIME_TITLE, partTimeMessage, type OfferType } from "./offer-letters";
import { hiringEmailHtmlFromText } from "./email";
import { bookingToken } from "./tokens";
import { hiringOrigin, onboardingEnabled } from "./onboarding-config";
import { audit, briefMock, callCalendarState, candidateById, completedBriefResult, endVisit, enqueue, settings } from "./service";

export type Decision = "hire" | "reject";
const d = s.hiringDecisions;
const STAGE = { hire: "hired", reject: "rejected" } as const;

/** The first text in the preview. A person reads and edits it, and nothing leaves without their Send. */
export function resultEmail(decision: Decision, name: string, subject: string | null) {
  const what = subject ? `the ${subject} tutor position` : "the tutor position";
  if (decision === "hire")
    return {
      subject: "Your BeGifted tutor application: good news",
      body: `Dear ${name},\n\nThank you for visiting BeGifted for your assessment. We are pleased to offer you ${what}.\n\nOur team will contact you soon with the next steps. If you have a question, use the contact link below.\n\nBeGifted Education`,
    };
  return {
    subject: "Your BeGifted tutor application",
    body: `Dear ${name},\n\nThank you for your interest in ${what} at BeGifted, and for the time you gave to your application. After careful review, we will not continue with your application at this time.\n\nWe wish you every success.\n\nBeGifted Education`,
  };
}

/** Why a result email cannot leave yet, in words for the screen. Both switches, as Kevin set them to stay off for now. */
export function sendRefusal(config: Pick<HiringConfig, "enabled" | "deliveryEnabled">) {
  if (!config.enabled || !config.deliveryEnabled) return "Automation and Messages must both be on before a result email can leave. The draft stays saved.";
  if (!runtimeWritesAllowed()) return "Result emails leave only from production. The draft stays saved.";
  return null;
}

async function resultsOf(tx: Database, candidateId: string) {
  const [papers, mocks] = await Promise.all([
    tx.select().from(s.hiringPaperResults).where(eq(s.hiringPaperResults.candidateId, candidateId)),
    tx.select().from(s.hiringMockResults).where(eq(s.hiringMockResults.candidateId, candidateId)),
  ]);
  return { papers, mocks };
}

async function assertAllowed(tx: Database, candidate: Awaited<ReturnType<typeof candidateById>>, decision: Decision, reason: string, ignore: string[] = []) {
  if (!candidate.email) throw new HiringError(409, "This candidate has no email address, so a result email cannot go. Use Stop in the full record.");
  if (decision === "reject" && reason.trim().length < 5) throw new HiringError(400, "Write a reason of at least 5 characters.");
  if (decision === "hire") {
    const { papers, mocks } = await resultsOf(tx, candidate.id);
    const blockers = hireBlockers(papers, mocks, !!candidate.paperWaiver && candidate.paperWaiver.subject === candidate.visitSubject);
    if (blockers.length) throw new HiringError(409, blockers.join(" "));
  }
  // Only a visit: an old-flow booking has no Cancel action, so Send ends it instead of stranding the candidate.
  const [ahead] = await tx
    .select({ id: s.hiringBookings.id })
    .from(s.hiringBookings)
    .where(and(eq(s.hiringBookings.candidateId, candidate.id), eq(s.hiringBookings.status, "confirmed"), isNotNull(s.hiringBookings.visitId), gt(s.hiringBookings.endTime, new Date()),
      ignore.length ? notInArray(s.hiringBookings.id, ignore) : undefined))
    .limit(1);
  if (ahead) throw new HiringError(409, "This candidate has a visit ahead. Cancel the visit first.");
  // A stale tab must not send the same result twice. A send that failed can go again.
  const [standing] = await tx.select().from(d).where(and(eq(d.candidateId, candidate.id), eq(d.status, "sent"), eq(d.decision, decision))).limit(1);
  if (standing?.outboxKey) {
    const [row] = await tx.select({ status: s.hiringOutbox.status }).from(s.hiringOutbox).where(eq(s.hiringOutbox.key, standing.outboxKey));
    if (row && ["sent", "pending", "processing"].includes(row.status)) throw new HiringError(409, `This ${decision === "hire" ? "Hire" : "Reject"} email was already sent or is on its way.`);
  }
}

/** Saves a draft with the email text. It changes no stage and creates no outbox row, so nothing can leave later by itself. */
export async function draftDecision(candidateId: string, input: { decision: Decision; reason: string }, actor: string, db: Database) {
  return withDatabaseTransaction(db, async (tx) => {
    await tx.select({ id: s.hiringCandidates.id }).from(s.hiringCandidates).where(eq(s.hiringCandidates.id, candidateId)).for("update");
    const candidate = await candidateById(tx, candidateId);
    if (input.decision === "hire" || (await headRecommendation(tx, candidate.id))?.detail.decision === "hire")
      throw new HiringError(409, "Send the review packet to Gift for sign-off.");
    if (candidate.stage === "hired" || candidate.stage === "rejected")
      throw new HiringError(409, "This application is closed.");
    await assertAllowed(tx, candidate, input.decision, input.reason);
    await tx.update(d).set({ status: "replaced" }).where(and(eq(d.candidateId, candidateId), eq(d.status, "draft")));
    const email = resultEmail(input.decision, candidate.name, candidate.visitSubject ?? candidate.subjects[0] ?? null);
    const [draft] = await tx
      .insert(d)
      .values({ candidateId, decision: input.decision, reason: input.reason.trim(), emailSubject: email.subject, emailBody: email.body, decidedBy: actor })
      .returning();
    await audit(tx, actor, "decision-draft", candidateId, { decision: input.decision, reason: input.reason.trim() });
    return draft;
  });
}

export const HEAD_DECISION = "head-decision";
export async function headRecommendation(db: Database, candidateId: string) {
  const [row] = await db.select().from(s.hiringAudit)
    .where(and(eq(s.hiringAudit.candidateId, candidateId), eq(s.hiringAudit.action, HEAD_DECISION)))
    .orderBy(desc(s.hiringAudit.createdAt)).limit(1);
  return row;
}

export { rejectionSendAt } from "./model";

/**
 * The caller holds the candidate row lock. `styled` replaces the plain Reject text. `ignore` names bookings that may
 * still be open: the paper test that has just been marked.
 */
export async function queueFinalResult(tx: Database, candidate: Awaited<ReturnType<typeof candidateById>>,
  decision: Decision, reason: string, actor: string, offer: string | null, now: Date,
  options: { styled?: { subject: string; text: string; html: string }; ignore?: string[] } = {}) {
  if (["stopped", "hired", "rejected"].includes(candidate.stage))
    throw new HiringError(409, "This application is closed.");
  const ignore = options.ignore ?? [];
  await assertAllowed(tx, candidate, decision, reason, ignore);
  const [future] = await tx.select({ id: s.hiringBookings.id }).from(s.hiringBookings).where(and(
    eq(s.hiringBookings.candidateId, candidate.id), eq(s.hiringBookings.status, "confirmed"), gt(s.hiringBookings.endTime, now),
    ignore.length ? notInArray(s.hiringBookings.id, ignore) : undefined,
  )).limit(1);
  if (future) throw new HiringError(409, "Cancel the future appointment first.");
  const message = decision === "reject" && options.styled
    ? { subject: options.styled.subject, body: options.styled.text }
    : resultEmail(decision, candidate.name, candidate.visitSubject ?? candidate.subjects[0] ?? null);
  const [row] = await tx.insert(d).values({
    candidateId: candidate.id, decision, reason, decidedBy: actor, status: "sent",
    emailSubject: message.subject, emailBody: message.body, sentAt: now,
  }).returning({ id: d.id });
  const outboxKey = `${candidate.id}:result:${row.id}`;
  let html: string | undefined = decision === "reject" ? options.styled?.html : undefined;
  let archivedBody: string | undefined;
  if (decision === "hire") {
    if (!offer) throw new HiringError(409, "Add the offer letter first.");
    const expires = new Date(now.getTime() + 14 * 86400000);
    const link = new URL(`/hiring/book/${bookingToken(row.id, "contract", expires)}`, hiringOrigin()).toString();
    const onboarding = onboardingEnabled()
      ? new URL(`/hiring/onboarding/${bookingToken(row.id, "onboarding", expires)}`, hiringOrigin()).toString()
      : null;
    message.subject = "Your BeGifted offer letter";
    if (offer.startsWith(PART_TIME_TITLE + "\n")) {
      const letter = partTimeMessage(offer, link, onboarding);
      archivedBody = letter.archivedBody;
      message.body = letter.text;
      html = letter.html;
    } else {
      const invitation = `${offer.replace(/\n\nBeGifted Education$/, "")}\n\nBook a 30-minute contract signing with Chacha and Pakwalan at ${(await settings(tx)).config.location}, next to BTS Chit Lom. Call 082 995 6596 if you need help.\n\nUpload your ID card and house registration on the booking page. Include any transcripts and certificates you have. Please do not email these documents.`;
      const setup = "Complete the tutor onboarding form before your appointment.";
      const bookingText = `${invitation}\n${link}`;
      archivedBody = `${bookingText}\n\nBeGifted Education`;
      // The dashboard reads the archived body. Keep the intake link in the outbox only.
      message.body = onboarding ? `${bookingText}\n\n${setup}\n${onboarding}\n\nBeGifted Education` : archivedBody;
      const bookingAction = { label: "Book contract signing", url: link };
      html = onboarding
        ? hiringEmailHtmlFromText(message.subject, `${invitation}\n\n${setup}`, bookingAction, { label: "Complete onboarding", url: onboarding })
        : hiringEmailHtmlFromText(message.subject, invitation, bookingAction);
    }
  }
  const stage = STAGE[decision];
  await tx.update(d).set({ status: "replaced" }).where(and(eq(d.candidateId, candidate.id), eq(d.status, "draft")));
  await enqueue(tx, { key: outboxKey, candidateId: candidate.id, kind: "email", createdAt: now,
    nextAttemptAt: decision === "reject" ? rejectionSendAt(now) : null,
    payload: { to: candidate.email!, subject: message.subject, text: message.body, html, closeLoop: true, workflowStage: stage } });
  await tx.update(d).set({ outboxKey, emailSubject: message.subject, emailBody: archivedBody ?? message.body }).where(eq(d.id, row.id));
  await tx.update(s.hiringCandidates).set({ stage, inviteExpiresAt: null, revision: candidate.revision + 1, updatedAt: now })
    .where(eq(s.hiringCandidates.id, candidate.id));
  await audit(tx, actor, "decision-send", candidate.id, { decision, stage, outboxKey });
  return outboxKey;
}

/**
 * Gift owns the school, so on her own mock a Hire needs no recommendation and no review packet: it sends the offer
 * letter and the contract-signing link at once (Kevin, 25 Nov 2026). The route gives her head key (`key`, null when the
 * lookup fails) and, with `offer`, her checked sign-in.
 */
export type GiftOffer = { key: string | null; offer?: { actor: string; offerType: OfferType } };

export async function saveBriefDecision(token: string, input: { decision: Decision; reason: string }, db: Database, now = new Date(), gift: GiftOffer = { key: null }) {
  const owner = gift.offer;
  if (!runtimeWritesAllowed()) throw new HiringError(503, "A recommendation can be saved only on the live site.");
  const booking = await briefMock(token, db, now);
  const reason = input.reason.trim();
  if (input.decision === "reject" && reason.length < 5) throw new HiringError(400, "Write a reason of at least 5 characters.");
  let calendar: string | null = null;
  if (owner) {
    if (input.decision !== "hire") throw new HiringError(400, "An offer goes only with Hire.");
    if (!gift.key || gift.key !== booking.interviewerKey) throw new HiringError(403, "Only Gift’s own mock goes straight to an offer.");
    const { config } = await settings(db);
    if (await callCalendarState(db, config, now, true) !== "readable")
      throw new HiringError(409, "Check signing calendar access for HR, Chacha and Pakwalan before sending an offer.");
    calendar = config.connectedEmail;
  }
  return withDatabaseTransaction(db, async (tx) => {
    await tx.execute(sql`select id from hiring_candidates where id=${booking.candidateId} for update`);
    const mock = await briefMock(token, tx, now);
    if (now < mock.endTime) throw new HiringError(409, "Send your recommendation after the mock lesson ends.");
    const candidate = await candidateById(tx, mock.candidateId);
    if(owner && candidate.paperWaiver) throw new HiringError(409, "Send this recommendation to final review after a paper waiver.");
    if(!owner && !candidate.paperWaiver && input.decision === "hire" && gift.key === mock.interviewerKey)
      throw new HiringError(409, "This is your own mock. Reload the page, choose the offer letter, then use Hire, send offer.");
    const result = await completedBriefResult(tx, mock);
    if (!result)
      throw new HiringError(409, "Send the completed rubric for this mock first.");
    const last = await headRecommendation(tx, candidate.id);
    if (last?.detail.bookingId === mock.id) {
      if (last.detail.decision === input.decision && last.detail.reason === reason) return { queued: null };
      throw new HiringError(409, "Your recommendation is already recorded. Contact Kevin if it needs a correction.");
    }
    const head = mock.interviewerKey ?? "Interviewer";
    const actor = `interviewer:${head}`;
    let queued: string | null = null;
    if (owner) {
      const { config } = await settings(tx);
      if (config.connectedEmail !== calendar) throw new HiringError(409, "The signing calendar changed. Reload and try again.");
      const refusal = contractTestAllowed(config, candidate.id) ? null : sendRefusal(config);
      if (refusal) throw new HiringError(409, refusal);
      const offer = OFFER_LETTERS[owner.offerType].text(candidate.name, candidate.visitSubject ?? candidate.subjects[0]);
      queued = await queueFinalResult(tx, candidate, "hire", reason, owner.actor, offer, now);
    }
    await tx.insert(s.hiringAudit).values({ actor, action: HEAD_DECISION, candidateId: candidate.id,
      detail: { decision: input.decision, reason, head, bookingId: mock.id, mockResultId: result.id,
        ...(owner && queued ? { offer: owner.offerType, decisionId: queued.split(":").at(-1) } : {}) },
    });
    if (input.decision === "reject") queued = await queueFinalResult(tx, candidate, "reject", reason, actor, null, now);
    return { queued };
  });
}

/** Keeps a person's edits while the switches are off or they stop for now. Nothing leaves until Send. */
export async function saveDraft(id: string, input: { emailSubject: string; emailBody: string }, actor: string, db: Database) {
  const [row] = await db
    .update(d)
    .set({ emailSubject: input.emailSubject.trim(), emailBody: input.emailBody.trim() })
    .where(and(eq(d.id, id), eq(d.status, "draft")))
    .returning();
  if (!row) throw new HiringError(409, "This draft has changed. Refresh the page.");
  await audit(db, actor, "decision-draft-edit", row.candidateId, { decision: row.decision });
}

export async function discardDecision(id: string, actor: string, db: Database) {
  const [row] = await db.update(d).set({ status: "replaced" }).where(and(eq(d.id, id), eq(d.status, "draft"))).returning();
  if (!row) throw new HiringError(409, "This draft has changed. Refresh the page.");
  await audit(db, actor, "decision-discard", row.candidateId, { decision: row.decision });
}

/**
 * The only way a result email leaves. One candidate, one click. It checks the rules again, moves the stage and queues the
 * row in one transaction, so a double click stops at the draft's status. The caller delivers this one row right after.
 */
export async function sendDecision(id: string, input: { emailSubject: string; emailBody: string }, actor: string, db: Database, now = new Date()) {
  const emailSubject = input.emailSubject.trim();
  const emailBody = input.emailBody.trim();
  if (!emailSubject || !emailBody) throw new HiringError(400, "Write a subject and a message.");
  const key = await withDatabaseTransaction(db, async (tx) => {
    const { config } = await settings(tx);
    const refusal = sendRefusal(config);
    if (refusal) throw new HiringError(409, refusal);
    // Candidate first, then draft, the same order as drafting, so the two cannot deadlock.
    const [known] = await tx.select({ candidateId: d.candidateId }).from(d).where(eq(d.id, id));
    if (!known) throw new HiringError(409, "This draft was already sent or replaced. Refresh the page.");
    await tx.select({ id: s.hiringCandidates.id }).from(s.hiringCandidates).where(eq(s.hiringCandidates.id, known.candidateId)).for("update");
    const [draft] = await tx.select().from(d).where(eq(d.id, id)).for("update");
    if (!draft || draft.status !== "draft") throw new HiringError(409, "This draft was already sent or replaced. Refresh the page.");
    const candidate = await candidateById(tx, draft.candidateId);
    if (draft.decision === "hire" || (await headRecommendation(tx, candidate.id))?.detail.decision === "hire")
      throw new HiringError(409, "Send the review packet to Gift for sign-off.");
    if (candidate.stage === "hired" || candidate.stage === "rejected")
      throw new HiringError(409, "This application is closed.");
    await assertAllowed(tx, candidate, draft.decision, draft.reason);
    const stage = STAGE[draft.decision];
    const outboxKey = `${candidate.id}:result:${draft.id}`;
    // An earlier result email that has not left must not follow this one. A row in the worker's hands may be leaving.
    const earlier = await tx
      .select({ status: s.hiringOutbox.status })
      .from(s.hiringOutbox)
      .where(and(eq(s.hiringOutbox.candidateId, candidate.id), like(s.hiringOutbox.key, `${candidate.id}:result:%`)));
    if (earlier.some((row) => row.status === "processing")) throw new HiringError(409, "An earlier result email is being sent right now. Wait a minute and check it first.");
    await tx
      .update(s.hiringOutbox)
      .set({ status: "cancelled" })
      .where(and(eq(s.hiringOutbox.candidateId, candidate.id), like(s.hiringOutbox.key, `${candidate.id}:result:%`), inArray(s.hiringOutbox.status, ["pending", "failed", "uncertain"])));
    // The person is decided, so an old-flow booking still ahead must leave the head's calendar.
    const oldFlowAhead = await tx
      .select()
      .from(s.hiringBookings)
      .where(and(eq(s.hiringBookings.candidateId, candidate.id), eq(s.hiringBookings.status, "confirmed"), isNull(s.hiringBookings.visitId), gt(s.hiringBookings.endTime, now)));
    if (oldFlowAhead.length) await endVisit(tx, oldFlowAhead, "cancelled", now);
    const queued = await enqueue(tx, {
      key: outboxKey,
      candidateId: candidate.id,
      kind: "email",
      createdAt: now,
      nextAttemptAt: draft.decision === "reject" ? rejectionSendAt(now) : null,
      // A later change of decision moves the stage, and delivery then cancels this row if it has not left.
      // closeLoop lets the delivery cron send a held rejection at 18:00 without the Mac worker.
      payload: { to: candidate.email!, subject: emailSubject, text: emailBody, workflowStage: stage, closeLoop: true },
    });
    if (!queued) throw new HiringError(409, "This email was already queued.");
    await tx
      .update(s.hiringCandidates)
      .set({ stage, inviteExpiresAt: null, revision: candidate.revision + 1, updatedAt: now })
      .where(eq(s.hiringCandidates.id, candidate.id));
    // Only one decision stands. The earlier email is not recalled.
    await tx.update(d).set({ status: "replaced" }).where(and(eq(d.candidateId, candidate.id), eq(d.status, "sent"), ne(d.id, id)));
    await tx.update(d).set({ status: "sent", emailSubject, emailBody, outboxKey, sentAt: now }).where(eq(d.id, id));
    await audit(tx, actor, "decision-send", candidate.id, { decision: draft.decision, stage, outboxKey });
    return outboxKey;
  });
  return key;
}

export const latestDecision = (db: Database, candidateId: string) =>
  db.select().from(d).where(eq(d.candidateId, candidateId)).orderBy(desc(d.createdAt)).limit(1);
