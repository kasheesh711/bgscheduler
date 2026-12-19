import { and, desc, eq, inArray, lte, ne, sql } from "drizzle-orm";
import { getDb, type Database } from "@/lib/db";
import { withDatabaseTransaction } from "@/lib/db/transaction";
import * as s from "@/lib/db/schema";
import { headRecommendation, queueFinalResult } from "./decisions";
import { paperPassEmail, paperResultEmail } from "./email";
import { bestPassMark, bestPercent, passRulesFor, REQUIRED_LEVELS, sheetFor, type PaperSheet } from "./marking-sheet";
import { DEFAULT_PAPER_CHECKERS, HiringError, PAPER_CHECK_FROM_PERCENT, ZONE, type Subject } from "./model";
import { enqueueRecruitmentLine, lineWhen, lineWho } from "./recruitment";
import { audit, cancelFailedMock, candidateById, countedFail, enqueue, lockCandidate, settings } from "./service";
import { bookingToken, readBookingToken } from "./tokens";
import { deliverOutbox } from "./worker";

// Near misses use the Heads queue. The same two audit events also serve older check links.
export const PAPER_CHECK_REQUESTED = "paper-check-requested";
export const PAPER_CHECK_DONE = "paper-check-done";
const LINK_DAYS = 14;

const p = s.hiringPaperResults;
const when = (date: Date) => date.toLocaleString("en-GB", { timeZone: ZONE, dateStyle: "medium", timeStyle: "short" });
const round = (value: number) => Math.round(value * 10) / 10;


export const paperCheckPath = (resultId: string, now: Date) =>
  `/hiring/paper-check/${bookingToken(resultId, "paper-check", new Date(now.getTime() + LINK_DAYS * 86400000))}`;

async function checkRows(db: Database, resultIds: string[]) {
  if (!resultIds.length) return [];
  return db.select().from(s.hiringAudit)
    .where(and(inArray(s.hiringAudit.action, [PAPER_CHECK_REQUESTED, PAPER_CHECK_DONE]), inArray(sql`${s.hiringAudit.detail}->>'resultId'`, resultIds)))
    .orderBy(desc(s.hiringAudit.createdAt));
}
/*
 * Kevin, 25 Nov 2026: after the check, a head may still pass a paper from the review threshold up to the pass mark,
 * with a written reason. The reason sits on the check's own audit row, and it stands while the marks are the ones the head
 * checked (`marksAt`): a later change of marks lets the marks decide again.
 */
type AuditRow = typeof s.hiringAudit.$inferSelect;
export const overrideStands = (done: AuditRow | undefined, result: { updatedAt: Date }) =>
  typeof done?.detail.override === "string" && done.detail.marksAt === result.updatedAt.toISOString();
/** A head's override that still stands on this result. */
export async function headOverride(db: Database, result: { id: string; updatedAt: Date }) {
  return overrideStands(stateOf(await checkRows(db, [result.id]), result.id).done, result);
}
const englishPaper = (subject: Subject) => subject === "English Language" || subject === "English Literature" || subject === "EFL/ESL";
const overrideFrom = (subject: Subject) => englishPaper(subject) ? 65 : PAPER_CHECK_FROM_PERCENT;
function needsPaperCheck(subject: Subject, sheet: PaperSheet) {
  const pass = bestPassMark(sheet);
  if (sheet.result !== "not_passed" || pass === null) return false;
  const percent = bestPercent(sheet);
  return englishPaper(subject) ? percent >= 65 && percent < 70 : percent >= pass - 10 && percent < pass;
}

/** The refusal for an override outside the near-miss band, or null. */
export const overrideRefusal = (sheet: PaperSheet, subject: Subject) =>
  sheet.result === "not_passed" && bestPercent(sheet) >= overrideFrom(subject)
    ? null
    : `A head can pass a paper only from ${overrideFrom(subject)}% up to the pass mark. Your marks do not need it.`;

// A replacement scan keeps its result ID. A later request supersedes the previous answer.
function stateOf(rows: AuditRow[], resultId: string) {
  const latest = rows.find(row => row.detail.resultId === resultId);
  return {
    requested: rows.find(row => row.action === PAPER_CHECK_REQUESTED && row.detail.resultId === resultId),
    done: latest?.action === PAPER_CHECK_DONE ? latest : undefined,
  };
}

const reviewed = (done: AuditRow | undefined, updatedAt: Date) => done && (done.detail.marksAt
  ? done.detail.marksAt === updatedAt.toISOString()
  : done.createdAt >= updatedAt);

const subjectMocks = async (tx: Database, candidateId: string, subject: Subject) =>
  (await tx.select().from(s.hiringBookings).where(and(eq(s.hiringBookings.candidateId, candidateId), eq(s.hiringBookings.kind, "mock"),
    eq(s.hiringBookings.status, "confirmed")))).filter((b) => b.subjects.includes(subject));
/** Results made before this date never get the candidate's pass email: a late re-save must not send old news. */
const PASS_EMAIL_FROM = new Date("2026-12-12T00:00:00+07:00");

/**
 * One notice per result, the first time it counts as a pass: an email to the candidate and a LINE notice to the
 * recruitment group. A missing recruitment group is not an error. Returns the key of a newly queued email.
 */
async function noticePass(tx: Database, candidateId: string, subject: Subject, now: Date) {
  const { config } = await settings(tx);
  const [result] = await tx.select().from(p).where(and(eq(p.candidateId, candidateId), eq(p.subject, subject)));
  if (result?.status !== "done" || !result.marks) return null;
  const sheet = sheetFor(result.marks, config, subject);
  if (sheet.result !== "passed" && !(await headOverride(tx, result))) return null;
  const [candidate, mocks] = [await candidateById(tx, candidateId), await subjectMocks(tx, candidateId, subject)];
  const mock = mocks.find((b) => b.startTime > now);
  if (config.recruitmentLineGroupId)
    await enqueueRecruitmentLine(tx, `paper-passed:${result.id}`, config.recruitmentLineGroupId,
      `✅ Paper PASSED · ${round(bestPercent(sheet))}%\n${lineWho(candidate.name, subject)}\nMock teaching: ${mock ? lineWhen(mock.startTime) : "not booked yet"}`, null, "paper_passed");
  const key = `paper-passed:${result.id}:email`;
  // A mock that has started means the candidate was told in person. The stage in the payload cancels a late send
  // after the candidate moves on (worker.ts).
  const queued = !!candidate.email && result.createdAt >= PASS_EMAIL_FROM && !mocks.some((b) => b.startTime <= now) && await enqueue(tx, {
    key, candidateId, kind: "email",
    payload: { workflowStage: candidate.stage, to: candidate.email, ...paperPassEmail({ name: candidate.name, subject, mock: mock ? `${when(mock.startTime)} (Bangkok)` : null, location: config.location }) },
  });
  return queued ? key : null;
}

/**
 * Runs after a paper result counts or its marks change (AI marking, a person's check or change, a head's check).
 * Never throws for a result that is not a counted fail. `checkedBy` records a head's check before the decision.
 * Returns what happened, for tests and the head's page.
 */
export async function afterPaperCounted(db: Database, candidateId: string, subject: Subject, actor: string, now = new Date(), checkedBy?: string, override?: string) {
  let outboxKey: string | null = null;
  const outcome = await withDatabaseTransaction(db, async (tx): Promise<"none" | "rejected" | "held" | "passed"> => {
    await lockCandidate(tx, candidateId);
    // The same row lock as sendDecision and saveBriefDecision take first.
    await tx.select({ id: s.hiringCandidates.id }).from(s.hiringCandidates).where(eq(s.hiringCandidates.id, candidateId)).for("update");
    const candidate = await candidateById(tx, candidateId);
    if (["stopped", "hired", "rejected"].includes(candidate.stage)) return "none";
    let check: { resultId: string; percent: number; passed: boolean; override?: string; marksAt?: string } | null = null;
    if (checkedBy) {
      const { config } = await settings(tx);
      const [result] = await tx.select().from(p).where(and(eq(p.candidateId, candidateId), eq(p.subject, subject)));
      if (!result?.marks) throw new HiringError(409, "This paper has no marks. Refresh the page.");
      const sheet = sheetFor(result.marks, config, subject);
      const refused = override ? overrideRefusal(sheet, subject) : null;
      if (refused) throw new HiringError(400, refused);
      check = {
        resultId: result.id, percent: round(bestPercent(sheet)), passed: sheet.result === "passed" || !!override,
        marksAt: result.updatedAt.toISOString(), ...(override ? { override } : {}),
      };
      await audit(tx, actor, PAPER_CHECK_DONE, candidateId, { ...check, subject, head: checkedBy });
    }
    const decide = async () => {
      if (check?.passed) return "passed" as const;
      const fail = await countedFail(tx, candidateId, subject);
      if (!fail) return "none" as const;
      const { result, sheet, config } = fail;
      const state = stateOf(await checkRows(tx, [result.id]), result.id);
      // Request once under the candidate lock, before cancelling a mock or queuing any rejection.
      if (state.requested && !state.done) return "none" as const;
      if (needsPaperCheck(subject, sheet) && !reviewed(state.done, result.updatedAt)) {
        const head = (config.paperCheckers ?? DEFAULT_PAPER_CHECKERS).find((row) => row.subject === subject)?.canonicalKey
          ?? (await futureMock(tx, candidateId, subject, now))?.interviewerKey
          ?? config.interviewers.find((row) => row.subjects.includes(subject))?.canonicalKey ?? null;
        await audit(tx, actor, PAPER_CHECK_REQUESTED, candidateId, {
          resultId: result.id, subject, head, percent: Math.floor(bestPercent(sheet) * 10) / 10, line: false,
        });
        return "held" as const;
      }
      const cancelled = await cancelFailedMock(tx, result, actor, now);
      const hold = async (message: string) => {
        await audit(tx, actor, "paper-reject-held", candidateId, { subject, resultId: result.id, message });
        return "held" as const;
      };
      // Another subject that is not a clear, counted fail keeps the application open: a check that waits, a pass, a
      // blank scan or a result that is not counted yet. A person decides.
      const others = await tx.select().from(p).where(and(eq(p.candidateId, candidateId), ne(p.id, result.id)));
      const otherChecks = await checkRows(tx, others.map((o) => o.id));
      const open = others.find((o) => {
        const waiting = stateOf(otherChecks, o.id);
        if (o.status !== "done" || !o.marks?.questions.some((q) => q.attempted) || (waiting.requested && !waiting.done) || overrideStands(waiting.done, o)) return true;
        // The marks may have committed before the other paper's follow-up obtained this lock.
        const other = sheetFor(o.marks, config, o.subject);
        return other.result !== "not_passed" || (needsPaperCheck(o.subject, other) && !reviewed(waiting.done, o.updatedAt));
      });
      if (open) return hold(`The ${open.subject} paper is not a clear fail, so a person sends the result.`);
      // A head who has seen a mock lesson has a say: an unattended email must not overrule it.
      const mocks = await tx.select({ id: s.hiringBookings.id }).from(s.hiringBookings).where(and(eq(s.hiringBookings.candidateId, candidateId),
        eq(s.hiringBookings.kind, "mock"), eq(s.hiringBookings.status, "confirmed"), lte(s.hiringBookings.startTime, now)));
      if (mocks.length || (await headRecommendation(tx, candidateId))) return hold("A mock lesson has taken place, so a person sends the result.");
      // The paper that was just marked may still be booked until its end time.
      const papers = await tx.select({ id: s.hiringBookings.id }).from(s.hiringBookings).where(and(eq(s.hiringBookings.candidateId, candidateId),
        eq(s.hiringBookings.kind, "paper"), eq(s.hiringBookings.status, "confirmed"), lte(s.hiringBookings.startTime, now)));
      const reason = `Paper below the pass mark: ${round(bestPercent(sheet))}%${state.done ? ` after ${String(state.done.detail.head)}'s check` : ""}.`;
      try {
        outboxKey = await queueFinalResult(tx, candidate, "reject", reason, actor, null, now, {
          styled: paperResultEmail({ name: candidate.name, subject, checkedByHead: !!state.done, mockCancelled: !!cancelled }),
          ignore: papers.map((b) => b.id),
        });
      } catch (error) {
        if (error instanceof HiringError) return hold(error.message);
        throw error;
      }
      return "rejected" as const;
    };
    const outcome = await decide();
    if (outcome === "passed" || outcome === "none") outboxKey = await noticePass(tx, candidateId, subject, now);
    return outcome;
  });
  return { outcome, outboxKey };
}

/** Kevin chose "at once": the email leaves now, not at the Mac worker's next run. A failed send stays queued for it. */
export async function deliverNow(db: Database, outboxKey: string | null) {
  if (!outboxKey) return;
  const { config } = await settings(db);
  await deliverOutbox(db, config, 1, false, outboxKey);
}

/** For the AI run and a person's change: saved marks must not be lost to an error here, so this never throws. */
export const afterPaperCountedQuietly = (db: Database, candidateId: string, subject: Subject, actor: string, now: Date) =>
  afterPaperCounted(db, candidateId, subject, actor, now)
    .then(({ outboxKey }) => deliverNow(db, outboxKey))
    .catch((error) => console.error("Hiring paper follow-up failed", error instanceof Error ? error.name : "UnknownError"));

/** The checks for the dashboard: open ones first. The path is the head's link, so an admin can open it too. */
export async function paperChecks(db: Database, now: Date) {
  const rows = await db.select().from(s.hiringAudit).where(inArray(s.hiringAudit.action, [PAPER_CHECK_REQUESTED, PAPER_CHECK_DONE]))
    .orderBy(desc(s.hiringAudit.createdAt));
  const requested = new Set<string>();
  const completed = new Map<string, AuditRow>();
  return rows.flatMap((row) => {
    const resultId = String(row.detail.resultId);
    if (requested.has(resultId)) return [];
    if (row.action === PAPER_CHECK_DONE) {
      if (!completed.has(resultId)) completed.set(resultId, row);
      return [];
    }
    requested.add(resultId);
    const done = completed.get(resultId);
    let path: string | null = null;
    try {
      path = done ? null : paperCheckPath(resultId, now);
    } catch (error) {
      // No link secret: the dashboard must still load.
      if (!(error instanceof HiringError)) throw error;
    }
    return [{
      candidateId: row.candidateId!,
      resultId,
      subject: String(row.detail.subject) as Subject,
      head: typeof row.detail.head === "string" ? row.detail.head : null,
      percent: Number(row.detail.percent),
      line: row.detail.line === true,
      requestedAt: row.createdAt.toISOString(),
      path,
      done: done ? {
        passed: done.detail.passed === true,
        percent: Number(done.detail.percent),
        head: String(done.detail.head),
        at: done.createdAt.toISOString(),
        override: typeof done.detail.override === "string" ? done.detail.override : null,
        marksAt: typeof done.detail.marksAt === "string" ? done.detail.marksAt : null,
      } : null,
    }];
  });
}

export async function assignedPaperReviews(db: Database, keys: string[], now: Date) {
  if (!keys.length) return [];
  const checks = (await paperChecks(db, now)).filter(check => !check.done && check.head && keys.includes(check.head));
  if (!checks.length) return [];
  const { config } = await settings(db);
  const candidates = s.hiringCandidates;
  const rows = await db.select({ result: p, name: candidates.name, stage: candidates.stage })
    .from(p).innerJoin(candidates, eq(p.candidateId, candidates.id))
    .where(inArray(p.id, checks.map(check => check.resultId)));
  return checks.flatMap(check => {
    const row = rows.find(row => row.result.id === check.resultId);
    if (!row || ["stopped", "hired", "rejected"].includes(row.stage) || row.result.status !== "done" || !row.result.marks) return [];
    const sheet = sheetFor(row.result.marks, config, row.result.subject);
    if (sheet.result !== "not_passed") return [];
    return [{ name: row.name, subject: row.result.subject, resultId: check.resultId, path: check.path,
      percent: Math.floor(bestPercent(sheet) * 10) / 10, passMark: bestPassMark(sheet) }];
  });
}

/** The head's page. Access is the token and nothing else. */
export async function paperCheckView(token: string, db: Database = getDb(), now = new Date()) {
  const cap = readBookingToken(token, now);
  if (cap.kind !== "paper-check") throw new HiringError(404, "This link is invalid or has expired.");
  const [result] = await db.select().from(p).where(eq(p.id, cap.id));
  const state = result && stateOf(await checkRows(db, [result.id]), result.id);
  if (!result?.marks || !state?.requested) throw new HiringError(404, "This link is invalid or has expired.");
  const { config } = await settings(db);
  const candidate = await candidateById(db, result.candidateId);
  // A stopped or decided candidate's paper must not stay readable from the link (as briefMock). A head who has just
  // checked sees the answer on the page from the submit response.
  if (["stopped", "hired", "rejected"].includes(candidate.stage)) throw new HiringError(404, "This link is invalid or has expired.");
  const sheet = sheetFor(result.marks, config, result.subject);
  const mock = (await subjectMocks(db, result.candidateId, result.subject)).find((b) => b.startTime > now);
  return {
    id: result.id,
    name: candidate.name,
    subject: result.subject,
    head: typeof state.requested.detail.head === "string" ? state.requested.detail.head : null,
    aiPercent: Number(state.requested.detail.percent),
    passMark: bestPassMark(sheet),
    // The page works out the head's score with the same rule.
    rules: [...passRulesFor(config, result.subject)],
    required: REQUIRED_LEVELS[result.subject] ?? [],
    overrideFrom: overrideFrom(result.subject),
    mock: mock ? `${when(mock.startTime)} (Bangkok)` : null,
    updatedAt: result.updatedAt.toISOString(),
    questions: result.marks.questions.map((q) => ({ id: q.id, level: q.level, max: q.max, marks: q.marks, reason: q.reason })),
    comment: result.marks.comment,
    done: state.done ? { passed: state.done.detail.passed === true, percent: Number(state.done.detail.percent), head: String(state.done.detail.head), override: typeof state.done.detail.override === "string" ? state.done.detail.override : null } : null,
    // A person's change since the request can already pass the paper, or the application can close.
    open: !state.done && result.status === "done" && sheet.result === "not_passed",
  };
}
