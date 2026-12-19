import { candidateMail } from "./contact";
import { localDate, shiftDate } from "./model";
import {
  and,
  asc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lte,
  or,
  sql,
} from "drizzle-orm";
import { getDb, type Database } from "@/lib/db";
import { withDatabaseTransaction } from "@/lib/db/transaction";
import * as s from "@/lib/db/schema";
import { createOutboundEmailSender } from "@/lib/email/outbound";
import { ScheduleEmailRejection } from "@/lib/classrooms/schedule-email";
import { pushLineTextMessage, LinePushError } from "@/lib/line/client";
import { progressUsesTutorBot } from "@/lib/line/progress-reminders";
import {
  contractTestAllowed, HR_CALENDAR, isDecided, runtimeWritesAllowed, type HiringConfig, type Stage } from "./model";
import {
  askForBriefs,
  assessWithEvidence,
  availabilityFraction,
  preScreenPoints,
  highSchoolFraction,
  profileScore,
  workRightsPenalty,
  validateAssessment,
  validateBriefs,
  validatePreScreenAssessment,
  type Assessment,
  type CriterionId,
  type PreScreenAssessment,
} from "./scoring";
import { AWAITING_CALL, profileGate } from "./insights";
import { audit, briefLink, candidateById, hasBookedCall, RESUME_ATTACHED, RESUME_NOT_ATTACHED, prestigeCatalogHash, settings, sourceHash } from "./service";
import { callInviteSentAt, cancelOrphanCalls, formSentAt, releaseCallInvites, releaseQueues, remindCallInvites, replyCheck, runFollowUps } from "./queue";
import { contactLine, deliverRecruitment, lineSlot, lineWhen, lineWho } from "./recruitment";
import { deliverCalendar, type VisitHead } from "./google";
import { hiringEmailHtmlFromText } from "./email";
import { resumeAttachment } from "./resume-files";
import { syncTracker, mirrorTracker } from "./sources";
import { redactProfile } from "./seek-text";
import { assessPrestige } from "./prestige";

/** `kind` tells the runner which prompt and JSON schema to use. */
export type Assess = (
  source: string,
  key: string,
  kind?: "profile" | "pre-screen",
  /** Pre-screen only: the two written answers as they appear in `source`. */
  written?: string,
) => Promise<unknown>;
type PreScreenRow = NonNullable<typeof s.hiringCandidates.$inferSelect.preScreen>;
// The candidate's own words. Names and contact details in them are redacted like SEEK text before a model sees them.
const FREE_TEXT = ["motivation", "teachingApproach", "englishEvidence", "portfolio"];
export function preScreenText(pre: PreScreenRow, name: string) {
  return Object.entries(pre)
    .filter(([key]) => !["sourceRow", "submittedAt"].includes(key))
    .map(([key, value]) => `${key}: ${FREE_TEXT.includes(key) ? redactProfile(String(value), name) : value}`)
    .join("\n");
}
/** The two written answers, redacted the same way, for the `written` evidence check. */
export const writtenText = (pre: PreScreenRow, name: string) =>
  `${redactProfile(pre.motivation, name)}\n${redactProfile(pre.teachingApproach, name)}`;
const preScreenSource = (c: typeof s.hiringCandidates.$inferSelect) =>
  preScreenText(c.preScreen!, c.name) +
  "\n\nApplication education and experience:\n" +
  c.profileText;

const SELF_SERVED: Stage[] = ["onsite_invited", "onsite_booked"];
export async function assessCandidates(
  db: Database,
  config: HiringConfig,
  assess: Assess,
  max = 10,
  scoreOnly = false,
  candidateId?: string,
  retryInvalid = false,
  // Called when a finished model answer could not be stored because the row or the settings changed meanwhile.
  onVoided?: () => void,
  // No new assessment starts after this time. Rows left over wait for the next cycle.
  stopAt = Infinity,
) {
  const rows = await db
    .select()
    .from(s.hiringCandidates)
    .where(
      scoreOnly
        ? (candidateId ? eq(s.hiringCandidates.id, candidateId) : undefined)
        : or(
            // Soft rejected is scored again too, so a new résumé can restore it (Kevin, 25 Nov 2026).
            inArray(s.hiringCandidates.stage, ["new", "review", "pre_screen", "no_reply", "soft_rejected"]),
            // Answers from the booking page can open booking before the AI reads them. They are scored once, for staff.
            and(
              inArray(s.hiringCandidates.stage, SELF_SERVED),
              isNotNull(s.hiringCandidates.preScreen),
              isNull(s.hiringCandidates.preScreenHash),
            ),
          ),
    )
    .orderBy(asc(s.hiringCandidates.createdAt));
  let calls = 0;
  for (const candidate of rows) {
    if (calls >= max || Date.now() >= stopAt) break;
    // Kevin, 9 Nov 2026: the cycle scores and moves only a reply to a form this app sent. Any other response stays as it is for a person.
    if (!scoreOnly && candidate.preScreen) {
      const sentAt = await formSentAt(db, candidate.id);
      if (!sentAt || !candidate.preScreenRepliedAt || candidate.preScreenRepliedAt < sentAt) continue;
    }
    const phase = !scoreOnly && candidate.preScreen ? "pre" : "profile";
    const source =
      phase === "pre" ? preScreenSource(candidate) : candidate.profileText;
    if (!source.trim()) continue;
    const hash = sourceHash(source);
    const oldHash =
      phase === "pre" ? candidate.preScreenHash : candidate.profileHash;
    let assessment: Assessment | PreScreenAssessment | null =
      phase === "pre"
        ? candidate.preScreenAssessment
        : candidate.profileAssessment;
    if (scoreOnly && assessment && oldHash === hash &&
      candidate.universityAssessment?.catalogHash === prestigeCatalogHash(config.universities)) continue;
    if (!assessment && oldHash === hash && !(scoreOnly && retryInvalid)) continue;
    if (!assessment || oldHash !== hash) {
      const validate = (value: unknown) => phase === "pre"
        ? validatePreScreenAssessment(value, source, writtenText(candidate.preScreen!, candidate.name))
        : validateAssessment(value, source);
      const ask = (feedback: string, attempt: number) => assess(
        source + feedback,
        `${candidate.id}:${phase}:${hash}${attempt > 1 ? `:evidence:${attempt}` : ""}`,
        phase === "pre" ? "pre-screen" : "profile",
        phase === "pre" ? writtenText(candidate.preScreen!, candidate.name) : undefined,
      );
      // The score-only CLI already retries and logs its own invalid answers.
      const value = scoreOnly ? await ask("", 1) : await assessWithEvidence(ask, validate,
        async (error, value, attempt) => {
          await audit(db, "subscription-assessment", "assessment-validation-failed", candidate.id,
            { phase, sourceHash: hash, attempt, error: error.message, assessment: value });
        });
      calls++;
      try {
        assessment = validate(value);
      } catch (error) {
        await withDatabaseTransaction(db, async (tx) => {
          const [held] = await tx
            .update(s.hiringCandidates)
            .set({
              // An invited or booked candidate keeps the visit: the score is for staff to read, not a gate.
              ...(scoreOnly || SELF_SERVED.includes(candidate.stage) || candidate.stage === "soft_rejected" ? {} : { stage: "review" as const }),
              ...(phase === "pre"
                ? { preScreenHash: hash, preScreenAssessment: null }
                : { profileHash: hash, profileAssessment: null }),
              // A row already in review keeps its note (a hard stop from the booking page, for example).
              ...(SELF_SERVED.includes(candidate.stage) || candidate.stage === "soft_rejected" || (candidate.stage === "review" && candidate.reviewNote) ? {} : { reviewNote:
                "AI evidence could not be verified. Review this application before advancing it." }),
              // The visit reminder is tied to the row's revision, so an invited row keeps it.
              revision: candidate.revision + (SELF_SERVED.includes(candidate.stage) ? 0 : 1),
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(s.hiringCandidates.id, candidate.id),
                eq(s.hiringCandidates.revision, candidate.revision),
              ),
            )
            .returning();
          if (held)
            await audit(
              tx,
              "subscription-assessment",
              "invalid-evidence",
              candidate.id,
              { sourceHash: hash, phase, validationError: error instanceof Error ? error.message : String(error) },
            );
          else onVoided?.();
        });
        continue;
      }
    }
    const catalogHash = prestigeCatalogHash(config.universities);
    // Only the profile's universities count, so a reply keeps the stored result, as in scorePreScreens. A missing or
    // old-catalog result is recomputed from the profile. A changed profile is recomputed from its new assessment.
    const recomputed =
      candidate.universityAssessment?.catalogHash !== catalogHash || (phase === "profile" && oldHash !== hash)
        ? await assessPrestige(
            (phase === "pre" ? (candidate.profileAssessment ?? assessment) : assessment).universities,
            config,
            catalogHash,
          )
        : null;
    await withDatabaseTransaction(db, async (tx) => {
      await tx.execute(
        sql`select id from hiring_candidates where id=${candidate.id} for update`,
      );
      const fresh = await candidateById(tx, candidate.id),
        current = await settings(tx),
        prestige = recomputed ?? fresh.universityAssessment!;
      if (
        fresh.revision !== candidate.revision ||
        prestigeCatalogHash(current.config.universities) !== catalogHash ||
        (scoreOnly ? current.config.enabled || current.config.deliveryEnabled : !current.config.enabled) ||
        !current.config.rubricApproved ||
        !runtimeWritesAllowed()
      ) {
        onVoided?.();
        return;
      }
      const update =
        phase === "pre"
          ? { preScreenHash: hash, preScreenAssessment: assessment as PreScreenAssessment }
          : { profileHash: hash, profileAssessment: assessment as Assessment };
      await tx
        .update(s.hiringCandidates)
        .set({
          ...update,
          ...(recomputed ? { universityAssessment: recomputed } : {}),
          ...(scoreOnly && fresh.reviewNote === "AI evidence could not be verified. Review this application before advancing it."
            ? { reviewNote: null } : {}),
        })
        .where(eq(s.hiringCandidates.id, candidate.id));
      if (scoreOnly) {
        await audit(tx, "subscription-assessment", "profile-score-only", candidate.id, { sourceHash: hash });
        return;
      }
      // This step only stores results and moves a row to review. Sends leave through the queue.
      const toReview = async (reasons: string[]) => {
        await tx
          .update(s.hiringCandidates)
          .set({ stage: "review", reviewNote: reasons.join(" "), revision: fresh.revision + 1, updatedAt: new Date() })
          .where(eq(s.hiringCandidates.id, candidate.id));
        await audit(tx, "hiring-worker", "move-to-review", candidate.id, { phase, reasons });
      };
      if (phase === "pre") {
        // A person's review stays as it is. A response at `new` has no matching send, so it goes to review too.
        if (["new", "pre_screen", "no_reply"].includes(fresh.stage)) {
          const check = replyCheck(
            {
              ...fresh,
              preScreenAssessment: assessment as PreScreenAssessment,
              universityAssessment: prestige,
            },
            await formSentAt(tx, candidate.id),
            current.config,
          );
          // A changed score is held by the queue. A person's change must not also move the stage.
          if (check.kind === "hold" && !fresh.preScreenOverride) await toReview([check.reason]);
        }
      } else if (fresh.stage === "new") {
        const gate = profileGate(
          {
            ...fresh,
            profileAssessment: assessment as Assessment,
            universityAssessment: prestige,
            // A candidate who holds the app's call link stays on the Calls tab when HR writes to them on SEEK.
            callInvited: !!(await callInviteSentAt(tx, candidate.id)),
            // The note must agree with the Calls tab while a booked call keeps the candidate there.
            callBooked: await hasBookedCall(tx, candidate.id),
          },
          current.config,
        );
        // A failure a setting can cure stays at `new`: this sweep runs on every row each cycle, and review has no way back.
        // A row going to review leaves the Calls tab, so the note does not tell staff to call.
        if (gate.review.length) await toReview(gate.reasons.filter((reason) => reason !== AWAITING_CALL));
      }
      if (oldHash !== hash)
        await audit(
          tx,
          "subscription-assessment",
          `${phase}-assessment`,
          candidate.id,
          {
            sourceHash: hash,
            score:
              phase === "pre"
                ? preScreenPoints(
                    assessment!,
                    current.config.preScreenWeights,
                    prestige.fraction,
                    availabilityFraction(candidate.preScreen!),
                  ).total
                : profileScore(
                    assessment!,
                    current.config.profileWeights,
                    prestige.fraction,
                    workRightsPenalty(fresh.workRightsAnswer, current.config),
                    highSchoolFraction(assessment, current.config),
                  ),
            university: prestige,
          },
        );
    });
  }
  return calls;
}

/**
 * Score every held pre-screen response, at any stage, with no stage change and no message.
 * It refuses to run while hiring or delivery is on, and it writes one audit row per scored response.
 */
export async function scorePreScreens(
  db: Database,
  config: HiringConfig,
  assess: Assess,
  opts: {
    candidateId?: string;
    retryInvalid?: boolean;
    /** Called when a finished model answer could not be stored because the row or the settings changed meanwhile. */
    onVoided?: () => void;
  } = {},
) {
  if (config.enabled || config.deliveryEnabled)
    throw new Error("Pause live hiring and messages before pre-screen scoring.");
  if (!config.rubricApproved)
    throw new Error("Approve the rubric before pre-screen scoring.");
  const rows = await db
    .select()
    .from(s.hiringCandidates)
    .where(
      and(
        isNotNull(s.hiringCandidates.preScreen),
        opts.candidateId ? eq(s.hiringCandidates.id, opts.candidateId) : undefined,
      ),
    )
    .orderBy(asc(s.hiringCandidates.createdAt));
  const catalogHash = prestigeCatalogHash(config.universities);
  let calls = 0;
  for (const candidate of rows) {
    const source = preScreenSource(candidate);
    const written = writtenText(candidate.preScreen!, candidate.name);
    const hash = sourceHash(source);
    // An unchanged response is not scored again. One whose answer failed validation is retried only on request.
    if (
      candidate.preScreenHash === hash &&
      (candidate.preScreenAssessment || !opts.retryInvalid)
    )
      continue;
    const value = await assess(source, `${candidate.id}:pre:${hash}`, "pre-screen", written);
    calls++;
    let assessment: PreScreenAssessment | null = null;
    let validationError: string | undefined;
    try {
      assessment = validatePreScreenAssessment(value, source, written);
    } catch (error) {
      validationError = error instanceof Error ? error.message : String(error);
      // The hash is saved so a bad answer is not paid for twice. The note and the stage stay as they are.
    }
    // Leave the stored university result alone: a person may correct it while the model runs, and a stale copy would
    // overwrite that. Only a missing or old-catalog result is recomputed, from the profile's universities, because the
    // profile pass skips a row whose catalog hash is current.
    const recomputed =
      assessment && candidate.universityAssessment?.catalogHash !== catalogHash
        ? await assessPrestige(
            (candidate.profileAssessment ?? assessment).universities,
            config,
            catalogHash,
          )
        : null;
    await withDatabaseTransaction(db, async (tx) => {
      await tx.execute(
        sql`select id from hiring_candidates where id=${candidate.id} for update`,
      );
      const fresh = await candidateById(tx, candidate.id),
        current = await settings(tx);
      if (
        fresh.revision !== candidate.revision ||
        prestigeCatalogHash(current.config.universities) !== catalogHash ||
        current.config.enabled ||
        current.config.deliveryEnabled ||
        !current.config.rubricApproved ||
        !runtimeWritesAllowed()
      ) {
        opts.onVoided?.();
        return;
      }
      await tx
        .update(s.hiringCandidates)
        .set({
          preScreenHash: hash,
          preScreenAssessment: assessment,
          ...(recomputed ? { universityAssessment: recomputed } : {}),
        })
        .where(eq(s.hiringCandidates.id, candidate.id));
      await audit(
        tx,
        "subscription-assessment",
        assessment ? "pre-screen-score-only" : "pre-screen-invalid-evidence",
        candidate.id,
        {
          sourceHash: hash,
          ...(validationError ? { validationError } : {}),
          ...(assessment
            ? {
                score: preScreenPoints(
                  assessment,
                  current.config.preScreenWeights,
                  (recomputed ?? candidate.universityAssessment)?.fraction ?? 0,
                  availabilityFraction(candidate.preScreen!),
                ).total,
              }
            : {}),
        },
      );
    });
  }
  return calls;
}

/** One model call for the brief rewrite: the user text and an audit key in, the raw answer out. */
export type Rewrite = (user: string, key: string) => Promise<unknown>;
const withBriefs = <T extends Assessment | PreScreenAssessment>(
  a: T,
  out: ReturnType<typeof validateBriefs>,
): T => ({
  ...a,
  briefSummary: out.briefSummary,
  criteria: a.criteria.map((c) => ({ ...c, brief: out.briefs[c.id as CriterionId] })),
});
/**
 * Fill the short display lines of stored assessments that have none. It writes only `briefSummary` and each criterion's
 * `brief` into the assessment column: result, evidence, reason, stage, revision, `updatedAt` and the outbox stay as they
 * are. The model sees the summary and reasons, never the source. A line that still breaks its limit after three retries
 * leaves the row as it is. It refuses to run while hiring or messages are on. `max` limits assessments, not retries, and
 * the return value counts the assessments sent to the model.
 */
export async function rewriteBriefs(
  db: Database,
  rewrite: Rewrite,
  opts: {
    max: number;
    candidateId?: string;
    /** Called when a finished rewrite could not be stored because the row or the settings changed meanwhile. */
    onVoided?: () => void;
  },
) {
  const paused = (c: HiringConfig) => !c.enabled && !c.deliveryEnabled;
  if (!paused((await settings(db)).config))
    throw new Error("Pause live hiring and messages before the brief rewrite.");
  const lacks = (column: typeof s.hiringCandidates.profileAssessment | typeof s.hiringCandidates.preScreenAssessment) =>
    and(isNotNull(column), sql`${column}->>'briefSummary' is null`);
  const rows = await db
    .select()
    .from(s.hiringCandidates)
    .where(
      and(
        or(lacks(s.hiringCandidates.profileAssessment), lacks(s.hiringCandidates.preScreenAssessment)),
        opts.candidateId ? eq(s.hiringCandidates.id, opts.candidateId) : undefined,
      ),
    )
    .orderBy(asc(s.hiringCandidates.createdAt))
    .limit(opts.max);
  let calls = 0;
  for (const candidate of rows)
    for (const field of ["profileAssessment", "preScreenAssessment"] as const) {
      const assessment = candidate[field];
      if (!assessment || assessment.briefSummary || calls >= opts.max) continue;
      calls++;
      const user = JSON.stringify({
        summary: assessment.summary,
        criteria: assessment.criteria.map(({ id, result, reason }) => ({ id, result, reason })),
      });
      let attempt = 0;
      const { value, problem } = await askForBriefs(
        (feedback) => rewrite(user + feedback, `${candidate.id}:${field}:briefs:${++attempt}`),
        (answer) => {
          try {
            const out = validateBriefs(answer);
            const missing = assessment.criteria.filter((c) => !out.briefs[c.id as CriterionId]);
            return missing.length
              ? `The brief for ${missing.map((c) => c.id).join(", ")} is missing.`
              : null;
          } catch (error) {
            return error instanceof Error ? error.message : "The answer does not fit the schema.";
          }
        },
      );
      if (problem) {
        await audit(db, "subscription-assessment", "brief-rewrite-skipped", candidate.id, {
          field,
          problem: problem.slice(0, 300),
        });
        continue;
      }
      const out = validateBriefs(value);
      await withDatabaseTransaction(db, async (tx) => {
        await tx.execute(
          sql`select id from hiring_candidates where id=${candidate.id} for update`,
        );
        const fresh = await candidateById(tx, candidate.id),
          current = await settings(tx);
        // A rescored assessment or a switched-on pipeline voids the briefs, which were written for the old text.
        if (
          !paused(current.config) ||
          !runtimeWritesAllowed() ||
          JSON.stringify(fresh[field]) !== JSON.stringify(assessment)
        ) {
          opts.onVoided?.();
          return;
        }
        await tx
          .update(s.hiringCandidates)
          .set(
            field === "profileAssessment"
              ? { profileAssessment: withBriefs(assessment as Assessment, out) }
              : { preScreenAssessment: withBriefs(assessment as PreScreenAssessment, out) },
          )
          .where(eq(s.hiringCandidates.id, candidate.id));
        await audit(tx, "subscription-assessment", "brief-rewrite", candidate.id, { field });
      });
    }
  return calls;
}

/**
 * Why `--send-one` must not send this candidate's form, or null. It sends one form that a click already queued.
 * `otherSendable` is every other row that could leave now: while Messages is on, the delivery cron, a dashboard action
 * or a booking can send a waiting booking row, so the switch must find none.
 */
export function sendOneRefusal(stage: string | undefined, formStatus: string | undefined, otherSendable: string[] = []) {
  if (otherSendable.length)
    return `Other messages could leave while Messages is on (${otherSendable.join(", ")}). Cancel or send them first. Nothing was sent.`;
  if (!stage) return "No candidate has that ID.";
  if (stage !== "pre_screen") return `The candidate is at ${stage}, not pre_screen. Click Invite to pre-screen first.`;
  if (!formStatus) return "The candidate has no pre-screen form. Click Invite to pre-screen first.";
  if (formStatus !== "pending") return `The form is ${formStatus}, not pending. Nothing was sent.`;
  return null;
}

export async function deliverOutbox(
  db: Database,
  config: HiringConfig,
  max = 50,
  scheduledDeliveryOnly = false,
  // A result email leaves at Send. Without this it would wait for the Mac worker, as a row with no booking does.
  onlyKey?: string,
) {
  if (!runtimeWritesAllowed()) return 0;
  const testId = config.bookingTestCandidateId;
  const testOnly = testId !== null && contractTestAllowed(config, testId);
  if (!testOnly && (!config.enabled || !config.deliveryEnabled)) return 0;
  const testScope = testOnly ? and(
    eq(s.hiringOutbox.candidateId, testId),
    sql`${s.hiringOutbox.payload}->'closeLoop' = 'true'::jsonb and ${s.hiringOutbox.payload}->>'workflowStage' = 'hired'`,
  ) : undefined;
  const now = new Date();
  // A process may have died after provider acceptance. Preserve the original retry key.
  await db
    .update(s.hiringOutbox)
    .set({
      status: "uncertain",
      error: "The previous worker stopped before recording a receipt.",
    })
    .where(
      and(
        testScope,
        eq(s.hiringOutbox.status, "processing"),
        lte(s.hiringOutbox.leaseUntil, now),
      ),
    );
  const jobs = await db
    .select()
    .from(s.hiringOutbox)
    .where(
      and(
        testScope,
        inArray(s.hiringOutbox.status, ["pending", "failed", "uncertain"]),
        scheduledDeliveryOnly ? or(isNotNull(s.hiringOutbox.bookingId), sql`${s.hiringOutbox.payload}->'closeLoop' = 'true'::jsonb`) : undefined,
        onlyKey ? eq(s.hiringOutbox.key, onlyKey) : undefined,
        // A queued decision is not delivery. Ignore previous rejections before a retest.
        sql`(${s.hiringOutbox.payload}->>'waitForRejection' is distinct from 'true' or exists (
          select 1 from hiring_outbox result
          where result.candidate_id = ${s.hiringOutbox.candidateId}
            and result.created_at >= ${s.hiringOutbox.createdAt}
            and result.kind = 'email' and result.status = 'sent'
            and result.key like result.candidate_id::text || ':result:%'
            and result.payload->>'workflowStage' = 'rejected'
        ))`,
        or(
          isNull(s.hiringOutbox.nextAttemptAt),
          lte(s.hiringOutbox.nextAttemptAt, now),
        ),
      ),
    )
    .orderBy(asc(s.hiringOutbox.createdAt))
    .limit(max);
  let sent = 0;
  for (const job of jobs) {
    const current = await settings(db);
    if (
      !runtimeWritesAllowed() ||
      (testOnly ? !contractTestAllowed(current.config, job.candidateId) : !current.config.enabled || !current.config.deliveryEnabled)
    )
      break;
    if (
      job.status === "uncertain" &&
      // Gmail has no idempotency key, so an email whose acceptance is unknown waits for a person: a retry could send it twice.
      (job.kind === "email" ||
        (!["calendar", "calendar_cancel"].includes(job.kind) &&
          job.firstAttemptAt &&
          now.getTime() - job.firstAttemptAt.getTime() > 23 * 3600000))
    )
      continue;
    const [claimed] = await db
      .update(s.hiringOutbox)
      .set({
        status: "processing",
        attempts: job.attempts + 1,
        firstAttemptAt: job.firstAttemptAt ?? now,
        leaseUntil: new Date(Date.now() + 120000),
      })
      .where(
        and(
          eq(s.hiringOutbox.id, job.id),
          eq(s.hiringOutbox.status, job.status),
        ),
      )
      .returning();
    if (!claimed) continue;
    // An email error before the Gmail call cannot have sent anything, so it retries instead of waiting for a person.
    let submitted = false;
    try {
      const candidate = await candidateById(db, job.candidateId);
      const [booking] = job.bookingId
        ? await db
            .select()
            .from(s.hiringBookings)
            .where(eq(s.hiringBookings.id, job.bookingId))
        : [];
      const notice = job.payload.notice as "moved" | "cancelled" | undefined;
      // These report that a visit ended, so they still leave after a cancel, a no-show or a stop.
      const closing = job.kind === "calendar_cancel" || notice === "cancelled";
      if (
        (candidate.stage === "stopped" && !closing) ||
        (job.payload.attendance && (!booking || booking.evidence.attendanceConfirmedAt ||
          localDate(booking.startTime) !== shiftDate(localDate(now), 1) || job.payload.to !== candidate.email)) ||
        // A booking row has no stage of its own. A retried visit email must not reach someone already decided.
        (isDecided(candidate.stage) && !job.payload.workflowStage && !closing) ||
        (job.payload.workflowStage &&
          candidate.stage !== job.payload.workflowStage) ||
        (booking && booking.status !== "confirmed" && !closing) ||
        (booking &&
          booking.endTime <= now &&
          !job.firstAttemptAt &&
          job.kind !== "calendar_cancel")
      ) {
        await db
          .update(s.hiringOutbox)
          .set({ status: "cancelled", leaseUntil: null })
          .where(eq(s.hiringOutbox.id, job.id));
        continue;
      }
      let receipt: Record<string, unknown>;
      if (job.kind === "email") {
        const payload = job.payload as {
          to: string;
          subject: string;
          text: string;
          html?: string;
          cc?: string[];
          attachResume?: boolean;
        };
        // Result emails (edited by a person) and rows queued before the styled builders carry text only.
        const html = payload.html ?? hiringEmailHtmlFromText(payload.subject, payload.text);
        // Only HR's own email carries the file, never a candidate's. Read before `submitted`: a storage error retries
        // the email. From the third try HR gets it without the file, as the time and phone matter more.
        const forHr = payload.attachResume === true && payload.to === HR_CALENDAR && !payload.cc?.length;
        const resume = forHr
          ? await resumeAttachment(candidate.id, db).catch((error) => {
              if (claimed.attempts < 3) throw error;
              return null;
            })
          : null;
        const fileNote = (value: string) => (forHr && !resume ? value.replaceAll(RESUME_ATTACHED, RESUME_NOT_ATTACHED) : value);
        const content = payload.to === candidate.email
          ? candidateMail(candidate.id, payload.text, html) : { text: fileNote(payload.text), html: fileNote(html) };
        submitted = true;
        receipt = await createOutboundEmailSender("primary", {
          strictOutcome: true,
          audience: "candidate",
        }).sendEmail({
          to: payload.to,
          cc: testOnly ? [] : payload.cc ?? ["people@begiftededucation.com"],
          subject: payload.subject,
          ...content,
          idempotencyKey: job.id,
          ...(resume ? { attachments: [resume] } : {}),
        });
      } else {
        if (!booking) throw new Error("Booking record is missing.");
        if (job.kind === "line") {
          // A test-only visit has no head on its row. The job names one roster head, and the group is read now.
          const paperHead = booking.kind === "paper" ? (job.payload.head as string | undefined) : undefined;
          const headKey = paperHead ?? booking.interviewerKey;
          if (!headKey || (!paperHead && !booking.lineGroupId))
            throw new Error("Interviewer LINE group is missing.");
          const active = await db
            .select()
            .from(s.progressLineGroups)
            .where(
              and(
                eq(s.progressLineGroups.canonicalKey, headKey),
                ...(paperHead ? [] : [eq(s.progressLineGroups.groupId, booking.lineGroupId!)]),
                eq(s.progressLineGroups.enabled, true),
              ),
            );
          if (!active.length)
            throw new Error(
              paperHead ? "The head has no enabled LINE group. Review delivery." :
              "The interviewer group registration changed. Review delivery.",
            );
          const movedFrom = job.payload.movedFrom as string | undefined;
          const title = paperHead
            ? notice === "cancelled" ? "❌ Paper test cancelled (test only)" : `📝 Paper test ${notice === "moved" ? "moved" : "booked"} (test only, no mock booked)`
            : notice === "cancelled" ? "❌ Mock teaching cancelled" : `🧑‍🏫 Mock teaching ${notice === "moved" ? "moved" : "booked"}`;
          const message = [
            title,
            lineWho(candidate.name, booking.subjects.join(", ")),
            `${lineSlot(booking.startTime, booking.endTime)} · ${current.config.location} · Head: ${headKey}`,
            ...(notice === "moved" && movedFrom ? [`Old time (cancelled): ${lineWhen(new Date(movedFrom))}`] : []),
            contactLine(candidate),
            ...(booking.kind === "mock" && notice !== "cancelled" ? [`\nCandidate page (answers, résumé):\n${briefLink(booking)}`] : []),
          ].join("\n");
          receipt = {
            ...(await pushLineTextMessage({
              to: paperHead ? active[0].groupId : booking.lineGroupId!,
              text: message,
              retryKey: job.id,
              tutorBot: progressUsesTutorBot(headKey),
            })),
          };
        } else {
          receipt = await deliverCalendar(
            booking,
            candidate,
            current.config.location,
            db,
            job.kind === "calendar_cancel",
            await visitHead(db, booking, current.config.interviewers),
          );
          // Another delivery can run the cancel while this event is being created, and find nothing to cancel yet.
          if (job.kind === "calendar") {
            const [latest] = await db
              .select({ status: s.hiringBookings.status })
              .from(s.hiringBookings)
              .where(eq(s.hiringBookings.id, booking.id));
            if (latest?.status !== "confirmed") {
              // A failed paper can commit while Google creates the event. Leave that cancellation to its queued job.
              const [cancel] = await db.select({ payload: s.hiringOutbox.payload }).from(s.hiringOutbox)
                .where(eq(s.hiringOutbox.key, `booking:${booking.id}:calendar-cancel`));
              if (!cancel?.payload.waitForRejection)
                receipt = await deliverCalendar(booking, candidate, current.config.location, db, true);
            }
          }
        }
      }
      await db.update(s.hiringOutbox).set({ status: "sent", receipt, sentAt: new Date(), leaseUntil: null, error: null })
        .where(eq(s.hiringOutbox.id, job.id));
      sent++;
    } catch (error) {
      const rejected =
        error instanceof ScheduleEmailRejection ||
        (error instanceof LinePushError &&
          error.status >= 400 &&
          error.status < 500 &&
          error.status !== 408);
      await db
        .update(s.hiringOutbox)
        .set({
          status: rejected || (job.kind === "email" && !submitted) ? "failed" : "uncertain",
          error:
            error instanceof Error
              ? error.message.slice(0, 300)
              : "Delivery needs review.",
          leaseUntil: null,
          nextAttemptAt: new Date(
            Date.now() +
              Math.min(3600, 60 * 2 ** Math.min(job.attempts, 6)) * 1000,
          ),
        })
        .where(eq(s.hiringOutbox.id, job.id));
    }
  }
  return sent;
}

/**
 * The head named on a visit's events (Kevin, 23 Nov 2026: only the relevant head; 25 Nov: a guest on the mock only). A paired
 * visit names its mock's head. A test-only visit has no head yet, so it goes to the roster heads of its subject. A mock
 * names its own head (already its guest), for the title and the color.
 */
/** Google event colors, most different first: Tomato, Basil, Banana, Grape, Tangerine, Flamingo, Sage, Lavender, Peacock, Blueberry. No Graphite (looks like a declined event). */
export const HEAD_COLORS = ["11", "10", "5", "3", "6", "4", "2", "1", "7", "9"];
export async function visitHead(
  db: Database,
  booking: typeof s.hiringBookings.$inferSelect,
  interviewers: { canonicalKey: string; email: string; subjects: string[] }[],
): Promise<VisitHead[]> {
  const head = (key: string | null, email: string): VisitHead => {
    const at = interviewers.findIndex((h) => h.canonicalKey === key);
    // Kevin, 25 Nov 2026: each head has their own color, given in roster order.
    // shortcut: a head's color moves if the roster is reordered or a head before them is removed; add a color setting then.
    return { key, email, ...(at >= 0 && { colorId: HEAD_COLORS[at % HEAD_COLORS.length] }) };
  };
  if (booking.kind === "mock") return booking.interviewerEmail ? [head(booking.interviewerKey, booking.interviewerEmail)] : [];
  if (booking.kind !== "paper" || !booking.visitId) return [];
  const [mock] = await db.select({ key: s.hiringBookings.interviewerKey, email: s.hiringBookings.interviewerEmail }).from(s.hiringBookings)
    .where(and(eq(s.hiringBookings.visitId, booking.visitId), eq(s.hiringBookings.kind, "mock")));
  if (mock?.email) return [head(mock.key, mock.email)];
  return interviewers.filter((h) => booking.subjects.some((subject) => h.subjects.includes(subject))).map((h) => head(h.canonicalKey, h.email));
}

/** Booking and final review messages can leave without the Mac. The cron retries failures. */
export async function deliverBookingMessages(db: Database = getDb()) {
  try {
    const { config } = await settings(db);
    const sent = await deliverOutbox(db, config, 20, true);
    return sent + await deliverRecruitment(db);
  } catch (error) {
    console.error("Hiring booking delivery failed", error instanceof Error ? error.name : "UnknownError");
    return 0;
  }
}

// Stop starting assessments after 10 minutes. An in-flight assessment keeps the subscription runner timeout
// and bounded brief retries, as the review scorer does.
const ASSESS_BUDGET_MS = 10 * 60000;
export async function runHiringCycle(db: Database, assess: Assess) {
  const { config } = await settings(db);
  if (!config.enabled || !runtimeWritesAllowed())
    throw new Error(
      "Hiring is not enabled. No source writes or messages were made.",
    );
  try {
    const imported = await syncTracker(db, config);
    const calls = await assessCandidates(
      db,
      config,
      assess,
      10,
      false,
      undefined,
      false,
      undefined,
      Date.now() + ASSESS_BUDGET_MS,
    );
    const followUps = await runFollowUps(db);
    const released = await releaseQueues(db);
    await cancelOrphanCalls(db);
    const callInvites = await releaseCallInvites(db);
    const callReminders = await remindCallInvites(db);
    await mirrorTracker(db, config);
    await db
      .update(s.hiringSettings)
      .set({ workerAt: new Date(), workerError: null })
      .where(eq(s.hiringSettings.id, "default"));
    return { ...imported, calls, ...followUps, ...released, callInvites, callReminders };
  } catch (error) {
    await db
      .update(s.hiringSettings)
      .set({
        workerError:
          error instanceof Error
            ? error.message.slice(0, 300)
            : "Hiring worker failed.",
      })
      .where(eq(s.hiringSettings.id, "default"));
    throw error;
  }
}
