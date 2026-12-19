import type { WeekendReport } from "@/lib/classrooms/weekend-readiness";
import type { TheaQuery } from "@/lib/line/thea-query";
import type { RoomBotEvent, RoomEvidence } from "@/lib/room-booking/model";
import type { CompletionEvidence, CoverageRevision, LeaveInterpretation, WorkStudent } from "@/lib/leave-requests/work-types";
import {
  pgTable,
  bigserial,
  bigint,
  type AnyPgColumn,
  unique,
  primaryKey,
  uuid,
  text,
  boolean,
  timestamp,
  integer,
  date,
  doublePrecision,
  numeric,
  pgEnum,
  jsonb,
  uniqueIndex,
  index,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import type { Week, OfficeNetwork } from "@/lib/tutor-attendance/model";
import type { WiseTeacher } from "@/lib/wise/types";
import type { CaptureConsent, CaptureSession, DraftFields } from "@/lib/class-capture/model";
import type { HiringConfig, PreScreen, Subject, Stage } from "@/lib/hiring/model";
import type { Assessment, PreScreenAssessment } from "@/lib/hiring/scoring";

export const hiringSettings = pgTable("hiring_settings", {
  id: text("id").primaryKey().default("default"),
  config: jsonb("config").$type<HiringConfig>().notNull(),
  revision: integer("revision").notNull().default(0),
  updatedBy: text("updated_by").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  workerAt: timestamp("worker_at", { withTimezone: true }),
  workerSummary:
    jsonb("worker_summary").$type<
      import("@/lib/hiring/model").HiringSourceSummary
    >(),
  workerError: text("worker_error"),
});
export const hiringCandidates = pgTable(
  "hiring_candidates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    seekApplicationId: text("seek_application_id"),
    /** The SEEK job of the first application. Null for a person only in the tracker. */
    seekJobId: text("seek_job_id"),
    sourceIds: jsonb("source_ids").$type<string[]>().notNull().default([]),
    applicantId: text("applicant_id"),
    trackerHash: text("tracker_hash"),
    name: text("name").notNull(),
    email: text("email"),
    // The number HR calls. The candidate types it when booking the pre-screen call; SEEK text never holds one.
    phone: text("phone"),
    stage: text("stage").$type<Stage>().notNull().default("new"),
    previouslyContacted: boolean("previously_contacted")
      .notNull()
      .default(false),
    workRightsConfirmed: boolean("work_rights_confirmed"),
    workRightsAnswer: text("work_rights_answer"),
    visitSubject: text("visit_subject").$type<Subject>(),
    preScreenRepliedAt: timestamp("pre_screen_replied_at", { withTimezone: true }),
    preScreenResubmitted: boolean("pre_screen_resubmitted").notNull().default(false),
    resumePath: text("resume_path"),
    resumeName: text("resume_name"),
    resumeType: text("resume_type"),
    resumeSha256: text("resume_sha256"),
    resumeSize: integer("resume_size"),
    resumeStoredAt: timestamp("resume_stored_at", { withTimezone: true }),
    profileText: text("profile_text").notNull().default(""),
    profileHash: text("profile_hash"),
    profileAssessment: jsonb("profile_assessment").$type<Assessment>(),
    universityAssessment: jsonb("university_assessment").$type<
      import("@/lib/hiring/prestige").Prestige
    >(),
    preScreen: jsonb("pre_screen").$type<PreScreen>(),
    preScreenHash: text("pre_screen_hash"),
    preScreenAssessment: jsonb("pre_screen_assessment").$type<PreScreenAssessment>(),
    /** Set when a person drags this candidate in the pre-screen queue. Null keeps the automatic rank. */
    queueManual: jsonb("queue_manual").$type<import("@/lib/hiring/limits").ManualPlace>(),
    /** When the worker set this candidate aside as soft rejected (under the pass score, never emailed). */
    softRejectedAt: timestamp("soft_rejected_at", { withTimezone: true }),
    /** When a person or the worker brought a soft-rejected candidate back: the pass score no longer holds them. */
    broughtBackAt: timestamp("brought_back_at", { withTimezone: true }),
    /** The stage a soft-rejected row came from (new or review) and its note then: a restore returns it there as it was. */
    softRejectedFrom: text("soft_rejected_from").$type<"new" | "review">(),
    softRejectedNote: text("soft_rejected_note"),
    callReview: jsonb("call_review").$type<import("@/lib/hiring/limits").CallReview>(),
    /** A person's pre-screen score. The AI assessment stays unchanged. */
    preScreenOverride: jsonb("pre_screen_override").$type<import("@/lib/hiring/limits").ScoreOverride>(),
    subjects: jsonb("subjects").$type<Subject[]>().notNull().default([]),
    paperPassedSubjects: jsonb("paper_passed_subjects")
      .$type<Subject[]>()
      .notNull()
      .default([]),
    paperWaiver: jsonb("paper_waiver").$type<{ subject: Subject; by: string; at: string; reason: string }>(),
    paperPassedAt: timestamp("paper_passed_at", { withTimezone: true }),
    paperRecordedBy: text("paper_recorded_by"),
    inviteExpiresAt: timestamp("invite_expires_at", { withTimezone: true }),
    reviewNote: text("review_note"),
    revision: integer("revision").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("hiring_seek_application_unique").on(t.seekApplicationId),
    uniqueIndex("hiring_email_unique").on(t.email),
    uniqueIndex("hiring_applicant_unique").on(t.applicantId),
  ],
);
export const hiringStageEntries = pgTable("hiring_stage_entries", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  candidateId: uuid("candidate_id").notNull().references(() => hiringCandidates.id, { onDelete: "cascade" }),
  stage: text("stage").notNull(),
  enteredAt: timestamp("entered_at", { withTimezone: true }).defaultNow().notNull(),
}, t => [index("hiring_stage_entries_candidate").on(t.candidateId, t.enteredAt)]);

// Staff (non-tutor) hiring, migration 0138. Apart from the tutor tables, so the tutor worker and outbox never reach these rows.
export const hiringStaffRoles = pgTable("hiring_staff_roles", {
  id: uuid("id").primaryKey().defaultRandom(),
  seekJobId: text("seek_job_id").notNull(),
  title: text("title").notNull(),
  active: boolean("active").notNull().default(true),
  mode: text("mode").$type<"meet" | "onsite">().notNull().default("meet"),
  minutes: integer("minutes").notNull().default(30),
  dayStartMinute: integer("day_start_minute").notNull().default(600),
  dayEndMinute: integer("day_end_minute").notNull().default(1020),
  /** Must be free for a time to be offered. */
  calendars: jsonb("calendars").$type<string[]>().notNull(),
  /** Get the Google invite (the candidate is never one). */
  guests: jsonb("guests").$type<string[]>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex("hiring_staff_roles_seek_job").on(t.seekJobId)]);

export const hiringStaffCandidates = pgTable("hiring_staff_candidates", {
  id: uuid("id").primaryKey().defaultRandom(),
  roleId: uuid("role_id").notNull().references(() => hiringStaffRoles.id),
  seekApplicationId: text("seek_application_id"),
  name: text("name").notNull(),
  email: text("email").notNull(),
  phone: text("phone"),
  stage: text("stage").$type<"new" | "invited" | "booked" | "passed" | "not_selected" | "no_show" | "cancelled">().notNull().default("new"),
  invitedAt: timestamp("invited_at", { withTimezone: true }),
  linkExpiresAt: timestamp("link_expires_at", { withTimezone: true }),
  attendanceConfirmedAt: timestamp("attendance_confirmed_at", { withTimezone: true }),
  interviewStart: timestamp("interview_start", { withTimezone: true }),
  interviewEnd: timestamp("interview_end", { withTimezone: true }),
  moved: boolean("moved").notNull().default(false),
  calendarEventId: text("calendar_event_id"),
  meetUrl: text("meet_url"),
  calendarError: text("calendar_error"),
  resultNote: text("result_note"),
  revision: integer("revision").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [
  uniqueIndex("hiring_staff_candidates_application").on(t.seekApplicationId),
  uniqueIndex("hiring_staff_candidates_role_email").on(t.roleId, t.email),
]);

export const hiringStaffMessages = pgTable("hiring_staff_messages", {
  id: uuid("id").primaryKey().defaultRandom(),
  key: text("key").notNull(),
  candidateId: uuid("candidate_id").notNull().references(() => hiringStaffCandidates.id),
  kind: text("kind").$type<"invite" | "confirmed" | "moved" | "cancelled" | "attendance">().notNull(),
  toEmail: text("to_email").notNull(),
  subject: text("subject").notNull(),
  status: text("status").$type<"pending" | "sending" | "sent" | "failed" | "uncertain">().notNull().default("pending"),
  error: text("error"),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex("hiring_staff_messages_key").on(t.key), index("hiring_staff_messages_candidate").on(t.candidateId)]);

export const hiringRequests = pgTable("hiring_requests", {
  processingHistory: jsonb("processing_history")
    .$type<{ at: string; actor: string; outcome: string; change?: { ids: string[]; times: string[] } }[]>().notNull().default([]),
  id: uuid("id").primaryKey().defaultRandom(),
  candidateId: uuid("candidate_id").references(() => hiringCandidates.id),
  staffCandidateId: uuid("staff_candidate_id").references(() => hiringStaffCandidates.id),
  topic: text("topic").notNull(),
  message: text("message").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  alertStatus: text("alert_status").notNull().default("pending"),
  alertAttemptAt: timestamp("alert_attempt_at", { withTimezone: true }),
}, t => [index("hiring_requests_open").on(t.candidateId).where(sql`${t.resolvedAt} is null`)]);

export const hiringBookings = pgTable(
  "hiring_bookings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => hiringCandidates.id),
    // `call` is the HR pre-screen call a candidate books (migration 0129): interviewer key `hr-call`, no visit id.
    kind: text("kind").$type<"paper" | "mock" | "call" | "contract">().notNull(),
    subjects: jsonb("subjects").$type<Subject[]>().notNull(),
    interviewerKey: text("interviewer_key"),
    interviewerEmail: text("interviewer_email"),
    lineGroupId: text("line_group_id"),
    calendarOwner: text("calendar_owner").notNull(),
    startTime: timestamp("start_time", { withTimezone: true }).notNull(),
    endTime: timestamp("end_time", { withTimezone: true }).notNull(),
    status: text("status")
      .$type<"confirmed" | "cancelled" | "no_show">()
      .notNull()
      .default("confirmed"),
    visitId: uuid("visit_id"),
    rescheduleOf: uuid("reschedule_of").references(
      (): AnyPgColumn => hiringBookings.id,
    ),
    evidence: jsonb("evidence").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("hiring_booking_time").on(t.interviewerKey, t.startTime),
    index("hiring_booking_visit").on(t.visitId),
    uniqueIndex("hiring_one_contract_booking").on(t.candidateId).where(sql`${t.kind} = 'contract' AND ${t.status} = 'confirmed'`),
    check("hiring_booking_time_order", sql`${t.endTime}>${t.startTime}`),
  ],
);
export const hiringOutbox = pgTable(
  "hiring_outbox",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    key: text("key").notNull().unique(),
    candidateId: uuid("candidate_id")
      .notNull()
      .references(() => hiringCandidates.id),
    bookingId: uuid("booking_id").references(() => hiringBookings.id),
    kind: text("kind")
      .$type<"email" | "line" | "calendar" | "calendar_cancel">()
      .notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    status: text("status")
      .$type<
        "pending" | "processing" | "sent" | "failed" | "uncertain" | "cancelled"
      >()
      .notNull()
      .default("pending"),
    attempts: integer("attempts").notNull().default(0),
    firstAttemptAt: timestamp("first_attempt_at", { withTimezone: true }),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
    receipt: jsonb("receipt").$type<Record<string, unknown>>(),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
  },
  (t) => [index("hiring_outbox_work").on(t.status, t.nextAttemptAt)],
);
export const hiringRecruitmentDeliveries = pgTable("hiring_recruitment_deliveries", {
  id: uuid("id").primaryKey().defaultRandom(),
  key: text("key").notNull().unique(),
  bookingId: uuid("booking_id").references(() => hiringBookings.id),
  groupId: text("group_id").notNull(),
  notice: text("notice").notNull(),
  message: text("message").notNull(),
  status: text("status").notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  firstAttemptAt: timestamp("first_attempt_at", { withTimezone: true }),
  leaseUntil: timestamp("lease_until", { withTimezone: true }),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
  receipt: jsonb("receipt").$type<Record<string, unknown>>(),
  error: text("error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  sentAt: timestamp("sent_at", { withTimezone: true }),
}, t => [index("hiring_recruitment_work").on(t.status, t.nextAttemptAt)]);

export const hiringAssessmentFiles = pgTable("hiring_assessment_files", {
  id: uuid("id").primaryKey().defaultRandom(),
  kind: text("kind").$type<"question_paper" | "mark_scheme" | "paper_scan" | "mock_rubric">().notNull(),
  candidateId: uuid("candidate_id").references(() => hiringCandidates.id, { onDelete: "cascade" }),
  subject: text("subject").$type<Subject>(),
  name: text("name").notNull(),
  path: text("path").notNull().unique(),
  size: integer("size").notNull(),
  sha256: text("sha256"),
  status: text("status").$type<"pending" | "ready">().notNull().default("pending"),
  // A library file in use. One per subject and kind.
  active: boolean("active").notNull().default(false),
  uploadedBy: text("uploaded_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
type ResultStatus = "uploaded" | "marking" | "done" | "needs_check" | "failed";
export const hiringPaperResults = pgTable("hiring_paper_results", {
  id: uuid("id").primaryKey().defaultRandom(),
  candidateId: uuid("candidate_id").notNull().references(() => hiringCandidates.id, { onDelete: "cascade" }),
  bookingId: uuid("booking_id").references(() => hiringBookings.id, { onDelete: "set null" }),
  subject: text("subject").$type<Subject>().notNull(),
  source: text("source").$type<"ai" | "person" | "tracker">().notNull(),
  status: text("status").$type<ResultStatus>().notNull(),
  fileId: uuid("file_id").references(() => hiringAssessmentFiles.id, { onDelete: "set null" }),
  // As the AI first produced them. Never changed afterwards.
  aiMarks: jsonb("ai_marks").$type<import("@/lib/hiring/marking-sheet").PaperMarks>(),
  marks: jsonb("marks").$type<import("@/lib/hiring/marking-sheet").PaperMarks>(),
  markSchemeUsed: boolean("mark_scheme_used"),
  history: jsonb("history").$type<import("@/lib/hiring/marking-sheet").PaperHistory>(),
  model: text("model"),
  promptVersion: text("prompt_version"),
  costUsd: doublePrecision("cost_usd"),
  costKnown: boolean("cost_known").notNull().default(true),
  error: text("error"),
  checkedBy: text("checked_by"),
  checkedAt: timestamp("checked_at", { withTimezone: true }),
  changedBy: text("changed_by"),
  changedAt: timestamp("changed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [unique("hiring_paper_one_subject").on(t.candidateId, t.subject)]);
export const hiringMockResults = pgTable("hiring_mock_results", {
  id: uuid("id").primaryKey().defaultRandom(),
  candidateId: uuid("candidate_id").notNull().references(() => hiringCandidates.id, { onDelete: "cascade" }),
  bookingId: uuid("booking_id").references(() => hiringBookings.id, { onDelete: "set null" }),
  subject: text("subject").$type<Subject>().notNull(),
  source: text("source").$type<"ai" | "person" | "tracker">().notNull(),
  status: text("status").$type<ResultStatus>().notNull(),
  fileId: uuid("file_id").references(() => hiringAssessmentFiles.id, { onDelete: "set null" }),
  aiRubric: jsonb("ai_rubric").$type<import("@/lib/hiring/marking-sheet").MockRubric>(),
  rubric: jsonb("rubric").$type<import("@/lib/hiring/marking-sheet").MockRubric>(),
  history: jsonb("history").$type<import("@/lib/hiring/marking-sheet").MockHistory>(),
  model: text("model"),
  promptVersion: text("prompt_version"),
  costUsd: doublePrecision("cost_usd"),
  costKnown: boolean("cost_known").notNull().default(true),
  error: text("error"),
  checkedBy: text("checked_by"),
  checkedAt: timestamp("checked_at", { withTimezone: true }),
  changedBy: text("changed_by"),
  changedAt: timestamp("changed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [unique("hiring_mock_one_subject").on(t.candidateId, t.subject)]);
export const hiringDecisions = pgTable("hiring_decisions", {
  id: uuid("id").primaryKey().defaultRandom(),
  candidateId: uuid("candidate_id").notNull().references(() => hiringCandidates.id, { onDelete: "cascade" }),
  decision: text("decision").$type<"hire" | "reject">().notNull(),
  status: text("status").$type<"draft" | "sent" | "replaced">().notNull().default("draft"),
  reason: text("reason").notNull(),
  emailSubject: text("email_subject").notNull(),
  emailBody: text("email_body").notNull(),
  outboxKey: text("outbox_key"),
  decidedBy: text("decided_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  sentAt: timestamp("sent_at", { withTimezone: true }),
});
export const hiringOnboarding = pgTable("hiring_onboarding", {
  candidateId: uuid("candidate_id").primaryKey().references(() => hiringCandidates.id, { onDelete: "cascade" }),
  decisionId: uuid("decision_id").notNull().references(() => hiringDecisions.id, { onDelete: "cascade" }),
  intake: jsonb("intake").notNull().$type<import("@/lib/hiring/onboarding").OnboardingIntake>(),
  submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
  lineUserId: text("line_user_id").unique(),
  lineName: text("line_name"),
  signedAt: timestamp("signed_at", { withTimezone: true }),
  invitedAt: timestamp("invited_at", { withTimezone: true }),
  joinedAt: timestamp("joined_at", { withTimezone: true }),
  tutorKey: text("tutor_key").unique().references(() => tutorContacts.canonicalKey),
  tutorGroupReadyAt: timestamp("tutor_group_ready_at", { withTimezone: true }),
});
export const hiringProfileCards = pgTable("hiring_profile_cards", {
  candidateId: uuid("candidate_id").primaryKey().references(() => hiringCandidates.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("pending").$type<"pending" | "running" | "made" | "failed">(),
  attempts: integer("attempts").notNull().default(0),
  canvaDesignId: text("canva_design_id"),
  canvaEditUrl: text("canva_edit_url"),
  facts: jsonb("facts"),
  error: text("error"),
  alertedAt: timestamp("alerted_at", { withTimezone: true }),
  claimedAt: timestamp("claimed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
export const expertsBaselines = pgTable("experts_baselines", {
  groupId: text("group_id").primaryKey(),
  tutorBot: boolean("tutor_bot").notNull(),
  appCount: integer("app_count").notNull(),
  capturedAt: timestamp("captured_at", { withTimezone: true }).notNull(),
  capturedBy: text("captured_by").notNull(),
});
export const expertsMembers = pgTable("experts_members", {
  id: uuid("id").primaryKey().defaultRandom(),
  groupId: text("group_id").notNull().references(() => expertsBaselines.groupId),
  lineUserId: text("line_user_id"),
  label: text("label"),
  source: text("source").notNull().$type<"baseline" | "hire">(),
  approvedAt: timestamp("approved_at", { withTimezone: true }).notNull(),
  approvedBy: text("approved_by").notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
}, (t) => [unique("experts_members_group_user_unique").on(t.groupId, t.lineUserId)]);
export const expertsCases = pgTable("experts_cases", {
  id: uuid("id").primaryKey().defaultRandom(),
  groupId: text("group_id").notNull().references(() => expertsBaselines.groupId),
  eventKey: text("event_key").notNull().unique(),
  lineUserId: text("line_user_id"),
  reason: text("reason").notNull().$type<"join" | "message" | "identity-missing" | "bot-left" | "revoked">(),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  resolvedBy: text("resolved_by"),
  resolution: text("resolution"),
  alertStatus: text("alert_status").notNull().default("pending").$type<"pending" | "sending" | "sent" | "review">(),
  alertAttemptAt: timestamp("alert_attempt_at", { withTimezone: true }),
}, (t) => [
  uniqueIndex("experts_cases_one_open_user").on(t.groupId, t.lineUserId).where(sql`${t.resolvedAt} IS NULL`),
  index("experts_cases_pending_alert").on(t.groupId, t.occurredAt).where(sql`${t.resolvedAt} IS NULL AND ${t.alertStatus} = 'pending'`),
]);
export const hiringAudit = pgTable("hiring_audit", {
  id: uuid("id").primaryKey().defaultRandom(),
  candidateId: uuid("candidate_id").references(() => hiringCandidates.id),
  actor: text("actor").notNull(),
  action: text("action").notNull(),
  detail: jsonb("detail")
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// Short-lived onsite evidence. No relationship to feedback submission or payroll ledgers.
export const classCaptures = pgTable("class_captures", {
  id: uuid("id").primaryKey(),
  createdByEmail: text("created_by_email").notNull(),
  teacherKey: text("teacher_key").notNull(),
  session: jsonb("session").$type<CaptureSession>().notNull(),
  consent: jsonb("consent").$type<CaptureConsent>().notNull(),
  consentVersion: text("consent_version").notNull().default("2026-10-01-v1"),
  topic: text("topic").notNull(),
  tutorNotes: text("tutor_notes").notNull().default(""),
  draft: jsonb("draft").$type<DraftFields | null>(),
  reviewed: boolean("reviewed").notNull().default(false),
  version: integer("version").notNull().default(0),
  draftLeaseUntil: timestamp("draft_lease_until", { withTimezone: true }),
  draftAttempts: integer("draft_attempts").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  cleanupAttemptedAt: timestamp("cleanup_attempted_at", { withTimezone: true }),
}, (t) => [index("class_captures_expiry_idx").on(t.expiresAt), index("class_captures_owner_idx").on(t.createdByEmail)]);

export const classCaptureAssets = pgTable("class_capture_assets", {
  id: uuid("id").primaryKey(),
  captureId: uuid("capture_id").notNull().references(() => classCaptures.id, { onDelete: "cascade" }),
  kind: text("kind").$type<"recording" | "debrief" | "worksheet">().notNull(),
  worksheetPermission: boolean("worksheet_permission").notNull().default(false),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  pathname: text("pathname").notNull().unique(),
  status: text("status").$type<"pending" | "ready" | "transcribing" | "transcribed" | "failed">().notNull().default("pending"),
  transcript: text("transcript"),
  error: text("error"),
  providerFileId: text("provider_file_id"),
  providerJobId: text("provider_job_id"),
  processingStartedAt: timestamp("processing_started_at", { withTimezone: true }),
  // Unknown network outcomes are never silently retried at a paid provider.
  providerUncertain: boolean("provider_uncertain").notNull().default(false),
  discardedAt: timestamp("discarded_at", { withTimezone: true }),
  cleanupAttemptedAt: timestamp("cleanup_attempted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("class_capture_assets_capture_idx").on(t.captureId),
  check("class_capture_assets_bounds", sql`${t.size} > 0 and ${t.size} <= 104857600`),
  check("class_capture_assets_kind", sql`${t.kind} in ('recording','debrief','worksheet')`),
  check("class_capture_assets_status", sql`${t.status} in ('pending','ready','transcribing','transcribed','failed')`),
]);

// One outstanding browser-bound email challenge per approved-or-requested address.
export const authEmailChallenges = pgTable("auth_email_challenges", {
  email: text("email").primaryKey(),
  id: uuid("id").notNull().unique(),
  codeHash: text("code_hash").notNull(),
  bindingHash: text("binding_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  consumedAt: timestamp("consumed_at", { withTimezone: true }),
  attempts: integer("attempts").notNull().default(0),
  ready: boolean("ready").notNull().default(false),
}, (t) => [index("auth_email_challenge_expiry").on(t.expiresAt)]);

export const authEmailRateLimits = pgTable("auth_email_rate_limits", {
  key: text("key").primaryKey(),
  count: integer("count").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, (t) => [index("auth_email_rate_expiry").on(t.expiresAt)]);

// ── Enums ──────────────────────────────────────────────────────────────

export const syncStatusEnum = pgEnum("sync_status", [
  "running",
  "success",
  "failed",
]);

export const dataIssueTypeEnum = pgEnum("data_issue_type", [
  "alias",
  "modality",
  "tag",
  "completeness",
  "conflict_model",
  "sync",
]);

export const dataIssueSeverityEnum = pgEnum("data_issue_severity", [
  "critical",
  "high",
  "medium",
  "low",
]);

export const modalityEnum = pgEnum("modality", [
  "online",
  "onsite",
  "both",
  "unresolved",
]);

export const classroomRoomCategoryEnum = pgEnum("classroom_room_category", [
  "standard",
  "overflow_only",
  "online_only",
]);

export const classroomAssignmentRunStatusEnum = pgEnum("classroom_assignment_run_status", [
  "completed",
  "published",
  "partial",
  "failed",
]);

export const classroomAssignmentRowStatusEnum = pgEnum("classroom_assignment_row_status", [
  "assigned",
  "needs_review",
  "no_room",
  "remote",
]);

export const classroomPublishStatusEnum = pgEnum("classroom_publish_status", [
  "not_published",
  "skipped",
  "success",
  "failed",
]);

export const classroomPublishJobStatusEnum = pgEnum("classroom_publish_job_status", [
  "pending",
  "running",
  "succeeded",
  "partial",
  "failed",
]);

export const proposalScopeEnum = pgEnum("proposal_scope", [
  "recurring",
  "one_time",
]);

export const proposalStatusEnum = pgEnum("proposal_status", [
  "pending",
  "confirmed",
  "released",
  "expired",
  "auto_resolved",
]);

export const aiSchedulerConversationStatusEnum = pgEnum("ai_scheduler_conversation_status", [
  "active",
  "archived",
]);

export const aiSchedulerMessageRoleEnum = pgEnum("ai_scheduler_message_role", [
  "admin",
  "parent",
  "assistant",
  "system",
]);

export const lineMessageDirectionEnum = pgEnum("line_message_direction", [
  "inbound",
  "outbound",
]);

export const lineSchedulerClassifierCategoryEnum = pgEnum("line_scheduler_classifier_category", [
  "scheduling_request",
  "scheduling_change",
  "non_scheduling",
  "unclear",
]);

export const lineSchedulerReviewStatusEnum = pgEnum("line_scheduler_review_status", [
  "pending_review",
  "approved_sent",
  "accepted_no_send",
  "rejected",
  "dismissed",
]);

export const lineContactStudentLinkStatusEnum = pgEnum("line_contact_student_link_status", [
  "suggested",
  "verified",
  "rejected",
]);

export const studentPromotionRunStatusEnum = pgEnum("student_promotion_run_status", [
  "draft",
  "verified",
  "applying",
  "applied",
  "applied_with_errors",
  "failed",
]);

export const studentPromotionActionStatusEnum = pgEnum("student_promotion_action_status", [
  "pending",
  "skipped",
  "applied",
  "failed",
]);

export const salesDashboardSourceStatusEnum = pgEnum("sales_dashboard_source_status", [
  "active",
  "refreshing",
  "finalized",
  "reopened",
  "archived",
]);

export const payrollReviewStatusEnum = pgEnum("payroll_review_status", [
  "draft",
  "approved",
]);

export const leaveRequestWorkflowStatusEnum = pgEnum("leave_request_workflow_status", [
  "new",
  "needs_review",
  "in_progress",
  "done",
  "ignored",
  "canceled_by_tutor",
]);

export const leaveRequestSheetWriteStatusEnum = pgEnum("leave_request_sheet_write_status", [
  "not_required",
  "pending",
  "success",
  "failed",
]);

export const progressTestStatusEnum = pgEnum("progress_test_status", [
  "accumulating",
  "approaching",
  "due",
  "scheduled",
  "completed",
]);

export const progressTestBookingStatusEnum = pgEnum("progress_test_booking_status", [
  "recorded",
  "dry_run",
  "wise_created",
  "manual_required",
  "manual_confirmed",
  "failed",
]);

export const competitorSyncTriggerEnum = pgEnum("competitor_sync_trigger", [
  "cron",
  "manual",
  "backfill",
]);

export const competitorEntityKindEnum = pgEnum("competitor_entity_kind", [
  "competitor",
  "own_brand",
]);

export const competitorSourceTypeEnum = pgEnum("competitor_source_type", [
  "website",
  "sitemap",
  "instagram",
  "facebook",
  "serp",
  "manual",
]);

export const competitorSourceStatusEnum = pgEnum("competitor_source_status", [
  "active",
  "disabled",
  "needs_review",
  "archived",
]);

export const competitorTaskStatusEnum = pgEnum("competitor_task_status", [
  "todo",
  "in_progress",
  "blocked",
  "done",
  "ignored",
]);

export const postClassSourceStatusEnum = pgEnum("post_class_source_status", [
  "ready",
  "unavailable",
  "form_drift",
  "identity_review",
]);

export const postClassContentStatusEnum = pgEnum("post_class_content_status", [
  "missing",
  "blank",
  "substantive",
]);

export const postClassTimingStatusEnum = pgEnum("post_class_timing_status", [
  "not_due",
  "on_time",
  "late",
  "unknown",
]);

export const postClassDeductionStatusEnum = pgEnum("post_class_deduction_status", [
  "none",
  "pending_review",
  "approved",
  "waived",
  "processed",
  "reversed",
]);

export const postClassEnforcementModeEnum = pgEnum("post_class_enforcement_mode", [
  "shadow",
  "live",
  "paused",
]);

export const postClassCapabilityEnum = pgEnum("post_class_capability", [
  "viewer",
  "reviewer",
  "finance",
  "access_manager",
]);

export const postClassFeedbackProvenanceEnum = pgEnum("post_class_feedback_provenance", [
  "manual",
  "auto",
  "unknown",
]);

export const postClassNotificationKindEnum = pgEnum("post_class_notification_kind", [
  "deduction_report",
  "tutor_day_after",
  "tutor_deadline",
  "tutor_nightly",
  "admin_digest",
  "test",
]);

export const postClassNotificationStatusEnum = pgEnum("post_class_notification_status", [
  "unknown",
  "pending",
  "sending",
  "sent",
  "failed",
  "cancelled",
]);

export const postClassAiStatusEnum = pgEnum("post_class_ai_status", [
  "pending",
  "running",
  "succeeded",
  "failed",
]);

export const postClassConcernDecisionEnum = pgEnum("post_class_concern_decision", [
  "pending",
  "confirmed",
  "dismissed",
]);

export const postClassFinancePeriodStatusEnum = pgEnum("post_class_finance_period_status", [
  "open",
  "closed",
]);

export const postClassPayoutRunStatusEnum = pgEnum("post_class_payout_run_status", [
  "draft",
  "publishing",
  "partial",
  "published",
  "closed",
]);

export const postClassPayoutMatchStatusEnum = pgEnum("post_class_payout_match_status", [
  "pending",
  "matched",
  "unmatched",
  "ambiguous",
  "no_sheet",
]);

export const postClassPayoutWriteStatusEnum = pgEnum("post_class_payout_write_status", [
  "pending",
  "written",
  "failed",
  "skipped",
]);

export const admissionsCaseStatusEnum = pgEnum("admissions_case_status", [
  "active",
  "committed",
  "completed",
  "withdrawn",
  "archived",
]);

export const admissionsMemberRoleEnum = pgEnum("admissions_member_role", [
  "counselor",
  "student",
  "parent",
]);

export const admissionsMemberStatusEnum = pgEnum("admissions_member_status", [
  "invited",
  "active",
  "revoked",
  "bounced",
]);

export const admissionsTaskStatusEnum = pgEnum("admissions_task_status", [
  "not_started",
  "in_progress",
  "done",
]);

export const admissionsTaskOwnerEnum = pgEnum("admissions_task_owner", [
  "student",
  "counselor",
  "parent",
]);

export const admissionsAppRoundEnum = pgEnum("admissions_app_round", [
  "ed",
  "ed2",
  "ea",
  "rea",
  "rd",
  "rolling",
  "priority",
  "other",
]);

export const admissionsAppStatusEnum = pgEnum("admissions_app_status", [
  "researching",
  "applying",
  "submitted",
  "complete",
]);

export const admissionsDecisionEventEnum = pgEnum("admissions_decision_event", [
  "submitted",
  "deferred",
  "waitlisted",
  "accepted",
  "denied",
  "withdrawn",
  "committed",
]);

export const admissionsEssayStatusEnum = pgEnum("admissions_essay_status", [
  "not_started",
  "brainstorming",
  "drafting",
  "feedback",
  "final",
]);

export const admissionsTestTypeEnum = pgEnum("admissions_test_type", [
  "sat",
  "act",
  "ap",
  "ib",
  "toefl",
  "ielts",
  "other",
]);

export const admissionsTestSittingStatusEnum = pgEnum("admissions_test_sitting_status", [
  "planned",
  "registered",
  "taken",
  "score_received",
  "canceled",
]);

export const admissionsNotificationOutboxStatusEnum = pgEnum(
  "admissions_notification_outbox_status",
  ["pending", "processing", "sent", "failed"],
);

export const admissionsNoteVisibilityEnum = pgEnum("admissions_note_visibility", [
  "staff_only",
  "shared_with_family",
]);

export const admissionsRecStatusEnum = pgEnum("admissions_rec_status", [
  "planned",
  "asked",
  "agreed",
  "declined",
]);

export const admissionsSubmissionStateEnum = pgEnum("admissions_submission_state", [
  "draft",
  "submitted",
  "reviewed",
]);

export const admissionsCollegeCategoryEnum = pgEnum("admissions_college_category", [
  "reach",
  "match",
  "safety",
  "unset",
]);

// ── Snapshots & Sync ───────────────────────────────────────────────────

export const snapshots = pgTable("snapshots", {
  id: uuid("id").primaryKey().defaultRandom(),
  active: boolean("active").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const syncRuns = pgTable("sync_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  status: syncStatusEnum("status").notNull().default("running"),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  snapshotId: uuid("snapshot_id").references(() => snapshots.id),
  promotedSnapshotId: uuid("promoted_snapshot_id").references(() => snapshots.id),
  teacherCount: integer("teacher_count"),
  errorSummary: text("error_summary"),
  metadata: jsonb("metadata"),
}, (table) => [
  uniqueIndex("sync_runs_single_running_idx")
    .on(table.status)
    .where(sql`${table.status} = 'running'`),
  index("sync_runs_status_started_idx").on(table.status, table.startedAt),
]);

export const cronInvocations = pgTable("cron_invocations", {
  id: uuid("id").primaryKey().defaultRandom(),
  jobKey: text("job_key").notNull(),
  path: text("path").notNull(),
  schedule: text("schedule"),
  triggerSource: text("trigger_source").notNull().default("cron"),
  actorEmail: text("actor_email"),
  requestMethod: text("request_method").notNull().default("GET"),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  durationMs: integer("duration_ms"),
  responseStatus: integer("response_status"),
  outcome: text("outcome").notNull().default("running"),
  errorSummary: text("error_summary"),
  linkedRunIds: jsonb("linked_run_ids").$type<Record<string, unknown>>().notNull().default({}),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
}, (table) => [
  index("cron_invocations_job_received_idx").on(table.jobKey, table.receivedAt),
  index("cron_invocations_outcome_received_idx").on(table.outcome, table.receivedAt),
  index("cron_invocations_trigger_received_idx").on(table.triggerSource, table.receivedAt),
]);

// Cron watchdog alert dedup — one row per cron job the watchdog has alerted
// on. `episodeKey` identifies the failure episode that was alerted;
// `lastAlertOutcome` flips to "recovered" when the recovery notice goes out,
// which re-arms the next alert for that job.
export const cronAlertState = pgTable("cron_alert_state", {
  jobKey: text("job_key").primaryKey(),
  episodeKey: text("episode_key").notNull(),
  lastStatus: text("last_status").notNull(),
  lastAlertOutcome: text("last_alert_outcome").notNull().default("alerted"),
  lastAlertedAt: timestamp("last_alerted_at", { withTimezone: true }),
  lastRecoveredAt: timestamp("last_recovered_at", { withTimezone: true }),
  errorSummary: text("error_summary"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// ── Wise Activity Audit ────────────────────────────────────────────────

export const wiseActivityEvents = pgTable("wise_activity_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  eventId: text("event_id").notNull(),
  eventType: text("event_type").notNull().default("unknown"),
  eventName: text("event_name").notNull(),
  eventTimestamp: timestamp("event_timestamp", { withTimezone: true }).notNull(),
  actorWiseUserId: text("actor_wise_user_id"),
  actorName: text("actor_name"),
  actorRole: text("actor_role"),
  classroomId: text("classroom_id"),
  classroomName: text("classroom_name"),
  classroomSubject: text("classroom_subject"),
  sessionId: text("session_id"),
  sessionStartTime: timestamp("session_start_time", { withTimezone: true }),
  sessionEndTime: timestamp("session_end_time", { withTimezone: true }),
  transactionId: text("transaction_id"),
  transactionType: text("transaction_type"),
  transactionStatus: text("transaction_status"),
  transactionAmount: doublePrecision("transaction_amount"),
  transactionCurrency: text("transaction_currency"),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
  raw: jsonb("raw").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("wise_activity_events_event_id_idx").on(table.eventId),
  index("wise_activity_events_timestamp_idx").on(table.eventTimestamp),
  index("wise_activity_events_type_timestamp_idx").on(table.eventType, table.eventTimestamp),
  index("wise_activity_events_name_timestamp_idx").on(table.eventName, table.eventTimestamp),
  index("wise_activity_events_actor_idx").on(table.actorWiseUserId, table.eventTimestamp),
  index("wise_activity_events_classroom_idx").on(table.classroomId, table.eventTimestamp),
  index("wise_activity_events_session_idx").on(table.sessionId),
  index("wise_activity_events_transaction_idx").on(table.transactionId),
]);

export const wiseActivitySyncRuns = pgTable("wise_activity_sync_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  status: syncStatusEnum("status").notNull().default("running"),
  triggerType: text("trigger_type").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  pagesFetched: integer("pages_fetched").notNull().default(0),
  eventsFetched: integer("events_fetched").notNull().default(0),
  insertedCount: integer("inserted_count").notNull().default(0),
  oldestEventTimestamp: timestamp("oldest_event_timestamp", { withTimezone: true }),
  newestEventTimestamp: timestamp("newest_event_timestamp", { withTimezone: true }),
  errorSummary: text("error_summary"),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
}, (table) => [
  uniqueIndex("wise_activity_sync_runs_single_running_idx")
    .on(table.status)
    .where(sql`${table.status} = 'running'`),
  index("wise_activity_sync_runs_status_started_idx").on(table.status, table.startedAt),
]);

// ── Auth ────────────────────────────────────────────────────────────────

export const adminUsers = pgTable("admin_users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull(),
  name: text("name"),
  // null = full access (all existing admins unchanged); non-null = restricted
  // to those route prefixes (page-level access control for restricted users).
  allowedPages: jsonb("allowed_pages").$type<string[] | null>(),
  disabled: boolean("disabled").notNull().default(false),
  accessVersion: integer("access_version").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("admin_users_email_idx").on(table.email),
  check("admin_users_access_version_nonnegative_check", sql`${table.accessVersion} >= 0`),
]);

export const hiringInboxGrant = pgTable("hiring_inbox_grant", {
  ownerId: uuid("owner_id").primaryKey().references(() => adminUsers.id, { onDelete: "cascade" }),
  accessVersion: integer("access_version").notNull(),
  clientId: text("client_id").notNull(),
  codeHash: text("code_hash"),
  challenge: text("challenge"),
  codeUntil: timestamp("code_until", { withTimezone: true }),
  accessHash: text("access_hash"),
  accessUntil: timestamp("access_until", { withTimezone: true }),
  refreshHash: text("refresh_hash"),
  refreshUntil: timestamp("refresh_until", { withTimezone: true }),
});

// Append-only account access history. Migration 0078 also rejects UPDATE/DELETE.
export const adminUserAccessAuditLog = pgTable("admin_user_access_audit_log", {
  id: uuid("id").primaryKey().defaultRandom(),
  targetEmail: text("target_email").notNull(),
  actorEmail: text("actor_email").notNull(),
  beforeValue: jsonb("before_value").$type<{ disabled: boolean; accessVersion: number }>().notNull(),
  afterValue: jsonb("after_value").$type<{ disabled: boolean; accessVersion: number }>().notNull(),
  version: integer("version").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("admin_user_access_audit_target_version_idx").on(table.targetEmail, table.version),
  check("admin_user_access_audit_version_positive_check", sql`${table.version} > 0`),
  check("admin_user_access_audit_target_normalized_check", sql`${table.targetEmail} = lower(btrim(${table.targetEmail})) AND ${table.targetEmail} <> ''`),
  check("admin_user_access_audit_actor_normalized_check", sql`${table.actorEmail} = lower(btrim(${table.actorEmail})) AND ${table.actorEmail} <> ''`),
]);

export const googleOAuthTokens = pgTable("google_oauth_tokens", {
  email: text("email").primaryKey(),
  accessTokenCiphertext: text("access_token_ciphertext"),
  refreshTokenCiphertext: text("refresh_token_ciphertext"),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  scope: text("scope"),
  tokenType: text("token_type"),
  lastError: text("last_error"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// ── Learning Plans Access ──────────────────────────────────────────────

export const learningPlanAccessGrants = pgTable("learning_plan_access_grants", {
  email: text("email").primaryKey(),
  grantedByEmail: text("granted_by_email").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check(
    "learning_plan_access_email_normalized_check",
    sql`${table.email} = lower(btrim(${table.email})) AND ${table.email} <> ''`,
  ),
  check(
    "learning_plan_access_granted_by_nonblank_check",
    sql`btrim(${table.grantedByEmail}) <> ''`,
  ),
]);

// ── Sales Dashboard ────────────────────────────────────────────────────

export const salesDashboardSources = pgTable("sales_dashboard_sources", {
  id: uuid("id").primaryKey().defaultRandom(),
  sourceMonth: date("source_month", { mode: "string" }).notNull(),
  label: text("label").notNull(),
  spreadsheetId: text("spreadsheet_id").notNull(),
  spreadsheetUrl: text("spreadsheet_url").notNull(),
  normalSheetName: text("normal_sheet_name"),
  additionalSheetName: text("additional_sheet_name"),
  status: salesDashboardSourceStatusEnum("status").notNull().default("active"),
  lastSuccessfulImportRunId: uuid("last_successful_import_run_id"),
  lastImportedAt: timestamp("last_imported_at", { withTimezone: true }),
  lastImportError: text("last_import_error"),
  lastNormalRowCount: integer("last_normal_row_count").notNull().default(0),
  lastAdditionalRowCount: integer("last_additional_row_count").notNull().default(0),
  finalizedAt: timestamp("finalized_at", { withTimezone: true }),
  reopenedAt: timestamp("reopened_at", { withTimezone: true }),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  archivedByEmail: text("archived_by_email"),
  statusBeforeArchive: salesDashboardSourceStatusEnum("status_before_archive"),
  connectedEmail: text("connected_email").notNull(),
  createdByEmail: text("created_by_email").notNull(),
  updatedByEmail: text("updated_by_email").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("sds_source_month_active_idx")
    .on(table.sourceMonth)
    .where(sql`${table.archivedAt} IS NULL`),
  index("sds_status_month_idx").on(table.status, table.sourceMonth),
  index("sds_connected_email_idx").on(table.connectedEmail),
]);

export const salesDashboardImportRuns = pgTable("sales_dashboard_import_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  sourceId: uuid("source_id").references(() => salesDashboardSources.id),
  status: syncStatusEnum("status").notNull().default("running"),
  triggerType: text("trigger_type").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  sourceCount: integer("source_count").notNull().default(0),
  normalRowCount: integer("normal_row_count").notNull().default(0),
  additionalRowCount: integer("additional_row_count").notNull().default(0),
  errorSummary: text("error_summary"),
  actorEmail: text("actor_email"),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
}, (table) => [
  index("sdir_source_started_idx").on(table.sourceId, table.startedAt),
  index("sdir_status_started_idx").on(table.status, table.startedAt),
  uniqueIndex("sdir_source_single_running_idx")
    .on(table.sourceId)
    .where(sql`${table.status} = 'running' AND ${table.sourceId} IS NOT NULL`),
]);

export const salesDashboardNormalRows = pgTable("sales_dashboard_normal_rows", {
  id: uuid("id").primaryKey().defaultRandom(),
  sourceId: uuid("source_id").notNull().references(() => salesDashboardSources.id),
  importRunId: uuid("import_run_id").notNull().references(() => salesDashboardImportRuns.id),
  sourceMonth: date("source_month", { mode: "string" }).notNull(),
  rowNumber: integer("row_number").notNull(),
  studentNickname: text("student_nickname").notNull(),
  program: text("program").notNull().default(""),
  packageHours: text("package_hours").notNull().default(""),
  numberOfStudents: doublePrecision("number_of_students").notNull().default(0),
  paymentAmount: doublePrecision("payment_amount").notNull().default(0),
  salesRepresentative: text("sales_representative").notNull().default(""),
  paymentDate: date("payment_date", { mode: "string" }).notNull(),
  enrollmentType: text("enrollment_type").notNull().default(""),
  programWiseName: text("program_wise_name").notNull().default(""),
  packageHoursClean: text("package_hours_clean").notNull().default(""),
  validUntil: date("valid_until", { mode: "string" }),
  churnStatus: text("churn_status").notNull().default(""),
  raw: jsonb("raw").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("sdnr_run_row_idx").on(table.importRunId, table.rowNumber),
  index("sdnr_source_run_idx").on(table.sourceId, table.importRunId),
  index("sdnr_payment_date_idx").on(table.paymentDate),
  index("sdnr_source_month_idx").on(table.sourceMonth),
]);

export const salesDashboardAdditionalRows = pgTable("sales_dashboard_additional_rows", {
  id: uuid("id").primaryKey().defaultRandom(),
  sourceId: uuid("source_id").notNull().references(() => salesDashboardSources.id),
  importRunId: uuid("import_run_id").notNull().references(() => salesDashboardImportRuns.id),
  sourceMonth: date("source_month", { mode: "string" }).notNull(),
  rowNumber: integer("row_number").notNull(),
  studentNickname: text("student_nickname").notNull(),
  salesType: text("sales_type").notNull().default(""),
  packageName: text("package_name").notNull().default(""),
  paymentAmount: doublePrecision("payment_amount").notNull().default(0),
  paymentDate: date("payment_date", { mode: "string" }).notNull(),
  raw: jsonb("raw").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("sdar_run_row_idx").on(table.importRunId, table.rowNumber),
  index("sdar_source_run_idx").on(table.sourceId, table.importRunId),
  index("sdar_payment_date_idx").on(table.paymentDate),
  index("sdar_source_month_idx").on(table.sourceMonth),
]);

export const salesDashboardProjectionSources = pgTable("sales_dashboard_projection_sources", {
  id: uuid("id").primaryKey().defaultRandom(),
  spreadsheetId: text("spreadsheet_id").notNull(),
  spreadsheetUrl: text("spreadsheet_url").notNull(),
  summarySheetName: text("summary_sheet_name").notNull().default("Summary"),
  whatIfSheetName: text("what_if_sheet_name").notNull().default("What_If"),
  calcMultiSheetName: text("calc_multi_sheet_name").notNull().default("Calc_Multi"),
  status: text("status").notNull().default("active"),
  lastSuccessfulImportRunId: uuid("last_successful_import_run_id"),
  lastImportedAt: timestamp("last_imported_at", { withTimezone: true }),
  lastImportError: text("last_import_error"),
  lastProjectionMonthCount: integer("last_projection_month_count").notNull().default(0),
  lastTargetMonthlyRevenue: doublePrecision("last_target_monthly_revenue"),
  connectedEmail: text("connected_email").notNull(),
  createdByEmail: text("created_by_email").notNull(),
  updatedByEmail: text("updated_by_email").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("sdps_single_active_idx")
    .on(table.status)
    .where(sql`${table.status} = 'active'`),
  index("sdps_connected_email_idx").on(table.connectedEmail),
]);

export const salesDashboardProjectionImportRuns = pgTable("sales_dashboard_projection_import_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  sourceId: uuid("source_id").references(() => salesDashboardProjectionSources.id),
  status: syncStatusEnum("status").notNull().default("running"),
  triggerType: text("trigger_type").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  monthRowCount: integer("month_row_count").notNull().default(0),
  targetMonthlyRevenue: doublePrecision("target_monthly_revenue"),
  errorSummary: text("error_summary"),
  actorEmail: text("actor_email"),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
}, (table) => [
  index("sdpir_source_started_idx").on(table.sourceId, table.startedAt),
  index("sdpir_status_started_idx").on(table.status, table.startedAt),
  uniqueIndex("sdpir_source_single_running_idx")
    .on(table.sourceId)
    .where(sql`${table.status} = 'running' AND ${table.sourceId} IS NOT NULL`),
]);

export const salesDashboardProjectionMonths = pgTable("sales_dashboard_projection_months", {
  id: uuid("id").primaryKey().defaultRandom(),
  sourceId: uuid("source_id").notNull().references(() => salesDashboardProjectionSources.id),
  importRunId: uuid("import_run_id").notNull().references(() => salesDashboardProjectionImportRuns.id),
  scenario: text("scenario").notNull(),
  projectionMonth: date("projection_month", { mode: "string" }).notNull(),
  monthLabel: text("month_label").notNull(),
  monthKind: text("month_kind").notNull().default("forecast"),
  totalNetRevenue: doublePrecision("total_net_revenue").notNull().default(0),
  renewalRevenue: doublePrecision("renewal_revenue").notNull().default(0),
  newStudentRevenue: doublePrecision("new_student_revenue").notNull().default(0),
  trialRevenue: doublePrecision("trial_revenue").notNull().default(0),
  activeStudents: doublePrecision("active_students").notNull().default(0),
  trialBookings: doublePrecision("trial_bookings").notNull().default(0),
  newStudents: doublePrecision("new_students").notNull().default(0),
  packRenewals: doublePrecision("pack_renewals").notNull().default(0),
  renewalHours: doublePrecision("renewal_hours").notNull().default(0),
  newStudentHours: doublePrecision("new_student_hours").notNull().default(0),
  trialHours: doublePrecision("trial_hours").notNull().default(0),
  totalHours: doublePrecision("total_hours").notNull().default(0),
  roomCapacity: doublePrecision("room_capacity").notNull().default(0),
  roomUtilization: doublePrecision("room_utilization").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("sdpm_run_scenario_month_idx").on(table.importRunId, table.scenario, table.projectionMonth),
  index("sdpm_source_run_idx").on(table.sourceId, table.importRunId),
  index("sdpm_month_idx").on(table.projectionMonth),
  index("sdpm_scenario_month_idx").on(table.scenario, table.projectionMonth),
]);

// ── Competitor Intelligence ────────────────────────────────────────────

export const competitorEntities = pgTable("competitor_entities", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull(),
  displayName: text("display_name").notNull(),
  kind: competitorEntityKindEnum("kind").notNull().default("competitor"),
  categoryTags: jsonb("category_tags").$type<string[]>().notNull().default([]),
  marketPosition: text("market_position"),
  websiteUrl: text("website_url"),
  confidence: doublePrecision("confidence").notNull().default(1),
  discoveredBy: text("discovered_by").notNull().default("seed"),
  discoveryMetadata: jsonb("discovery_metadata").$type<Record<string, unknown>>().notNull().default({}),
  active: boolean("active").notNull().default(true),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("competitor_entities_slug_idx").on(table.slug),
  index("competitor_entities_kind_active_idx").on(table.kind, table.active),
  index("competitor_entities_name_idx").on(table.displayName),
]);

export const competitorSources = pgTable("competitor_sources", {
  id: uuid("id").primaryKey().defaultRandom(),
  entityId: uuid("entity_id").notNull().references(() => competitorEntities.id),
  sourceType: competitorSourceTypeEnum("source_type").notNull(),
  label: text("label").notNull(),
  url: text("url").notNull(),
  handle: text("handle"),
  provider: text("provider").notNull().default("internal"),
  priority: integer("priority").notNull().default(50),
  status: competitorSourceStatusEnum("status").notNull().default("active"),
  reliability: text("reliability").notNull().default("reliable"),
  captureMedia: boolean("capture_media").notNull().default(true),
  bestEffort: boolean("best_effort").notNull().default(false),
  config: jsonb("config").$type<Record<string, unknown>>().notNull().default({}),
  lastRunAt: timestamp("last_run_at", { withTimezone: true }),
  lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
  lastError: text("last_error"),
  createdByEmail: text("created_by_email"),
  updatedByEmail: text("updated_by_email"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("competitor_sources_entity_type_url_idx").on(table.entityId, table.sourceType, table.url),
  index("competitor_sources_entity_idx").on(table.entityId),
  index("competitor_sources_status_type_idx").on(table.status, table.sourceType),
  index("competitor_sources_provider_idx").on(table.provider),
]);

export const competitorSyncRuns = pgTable("competitor_sync_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  status: syncStatusEnum("status").notNull().default("running"),
  triggerType: competitorSyncTriggerEnum("trigger_type").notNull().default("manual"),
  actorEmail: text("actor_email"),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  sourceCount: integer("source_count").notNull().default(0),
  sourceSuccessCount: integer("source_success_count").notNull().default(0),
  sourceFailedCount: integer("source_failed_count").notNull().default(0),
  sourceSkippedCount: integer("source_skipped_count").notNull().default(0),
  itemCount: integer("item_count").notNull().default(0),
  newItemCount: integer("new_item_count").notNull().default(0),
  assetCount: integer("asset_count").notNull().default(0),
  aiRunCount: integer("ai_run_count").notNull().default(0),
  taskSuggestionCount: integer("task_suggestion_count").notNull().default(0),
  budgetSkippedCount: integer("budget_skipped_count").notNull().default(0),
  errorSummary: text("error_summary"),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
}, (table) => [
  uniqueIndex("competitor_sync_runs_single_running_idx")
    .on(table.status)
    .where(sql`${table.status} = 'running'`),
  index("competitor_sync_runs_status_started_idx").on(table.status, table.startedAt),
  index("competitor_sync_runs_trigger_started_idx").on(table.triggerType, table.startedAt),
]);

export const competitorSourceRuns = pgTable("competitor_source_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  syncRunId: uuid("sync_run_id").notNull().references(() => competitorSyncRuns.id),
  sourceId: uuid("source_id").notNull().references(() => competitorSources.id),
  entityId: uuid("entity_id").notNull().references(() => competitorEntities.id),
  provider: text("provider").notNull(),
  sourceType: competitorSourceTypeEnum("source_type").notNull(),
  status: syncStatusEnum("status").notNull().default("running"),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  fetchedCount: integer("fetched_count").notNull().default(0),
  itemCount: integer("item_count").notNull().default(0),
  newItemCount: integer("new_item_count").notNull().default(0),
  assetCount: integer("asset_count").notNull().default(0),
  skippedReason: text("skipped_reason"),
  errorSummary: text("error_summary"),
  usageUnits: doublePrecision("usage_units").notNull().default(0),
  estimatedCostUsd: doublePrecision("estimated_cost_usd").notNull().default(0),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
}, (table) => [
  index("competitor_source_runs_sync_idx").on(table.syncRunId),
  index("competitor_source_runs_source_started_idx").on(table.sourceId, table.startedAt),
  index("competitor_source_runs_status_started_idx").on(table.status, table.startedAt),
]);

export const competitorEvidenceItems = pgTable("competitor_evidence_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  itemKey: text("item_key").notNull(),
  entityId: uuid("entity_id").notNull().references(() => competitorEntities.id),
  sourceId: uuid("source_id").references(() => competitorSources.id),
  sourceRunId: uuid("source_run_id").references(() => competitorSourceRuns.id),
  channel: text("channel").notNull(),
  category: text("category").notNull().default("uncategorized"),
  title: text("title").notNull(),
  summary: text("summary"),
  contentText: text("content_text"),
  canonicalUrl: text("canonical_url"),
  language: text("language"),
  observedAt: timestamp("observed_at", { withTimezone: true }).notNull().defaultNow(),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  impactScore: doublePrecision("impact_score").notNull().default(0),
  confidence: doublePrecision("confidence").notNull().default(0.5),
  evidenceStatus: text("evidence_status").notNull().default("captured"),
  reviewStatus: text("review_status").notNull().default("new"),
  pricingSignal: boolean("pricing_signal").notNull().default(false),
  taskSuggestionStatus: text("task_suggestion_status").notNull().default("none"),
  metrics: jsonb("metrics").$type<Record<string, unknown>>().notNull().default({}),
  raw: jsonb("raw").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("competitor_evidence_items_key_idx").on(table.itemKey),
  index("competitor_evidence_items_entity_observed_idx").on(table.entityId, table.observedAt),
  index("competitor_evidence_items_channel_observed_idx").on(table.channel, table.observedAt),
  index("competitor_evidence_items_category_idx").on(table.category, table.observedAt),
  index("competitor_evidence_items_review_idx").on(table.reviewStatus, table.observedAt),
]);

export const competitorAssets = pgTable("competitor_assets", {
  id: uuid("id").primaryKey().defaultRandom(),
  itemId: uuid("item_id").notNull().references(() => competitorEvidenceItems.id),
  assetType: text("asset_type").notNull(),
  storageProvider: text("storage_provider").notNull().default("vercel_blob"),
  storageKey: text("storage_key").notNull(),
  sourceUrl: text("source_url"),
  mimeType: text("mime_type"),
  sizeBytes: integer("size_bytes"),
  checksum: text("checksum"),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("competitor_assets_storage_key_idx").on(table.storageKey),
  index("competitor_assets_item_idx").on(table.itemId),
  index("competitor_assets_type_idx").on(table.assetType),
]);

export const competitorSerpKeywords = pgTable("competitor_serp_keywords", {
  id: uuid("id").primaryKey().defaultRandom(),
  keyword: text("keyword").notNull(),
  language: text("language").notNull().default("en"),
  location: text("location").notNull().default("Bangkok, Thailand"),
  device: text("device").notNull().default("mobile"),
  status: competitorSourceStatusEnum("status").notNull().default("active"),
  discoveredBy: text("discovered_by").notNull().default("seed"),
  confidence: doublePrecision("confidence").notNull().default(1),
  autoTracked: boolean("auto_tracked").notNull().default(false),
  approvedByEmail: text("approved_by_email"),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("competitor_serp_keywords_unique_idx").on(table.keyword, table.language, table.location, table.device),
  index("competitor_serp_keywords_status_idx").on(table.status),
  index("competitor_serp_keywords_discovered_idx").on(table.discoveredBy, table.confidence),
]);

export const competitorSerpObservations = pgTable("competitor_serp_observations", {
  id: uuid("id").primaryKey().defaultRandom(),
  observationKey: text("observation_key").notNull(),
  keywordId: uuid("keyword_id").notNull().references(() => competitorSerpKeywords.id),
  entityId: uuid("entity_id").references(() => competitorEntities.id),
  sourceRunId: uuid("source_run_id").references(() => competitorSourceRuns.id),
  observedAt: timestamp("observed_at", { withTimezone: true }).notNull().defaultNow(),
  keyword: text("keyword").notNull(),
  language: text("language").notNull(),
  location: text("location").notNull(),
  device: text("device").notNull(),
  resultType: text("result_type").notNull().default("organic"),
  rankAbsolute: integer("rank_absolute"),
  rankGroup: integer("rank_group"),
  title: text("title"),
  url: text("url"),
  displayUrl: text("display_url"),
  snippet: text("snippet"),
  isBeGifted: boolean("is_begifted").notNull().default(false),
  raw: jsonb("raw").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("competitor_serp_observations_key_idx").on(table.observationKey),
  index("competitor_serp_observations_keyword_observed_idx").on(table.keywordId, table.observedAt),
  index("competitor_serp_observations_entity_observed_idx").on(table.entityId, table.observedAt),
  index("competitor_serp_observations_rank_idx").on(table.rankAbsolute),
]);

export const competitorAiRuns = pgTable("competitor_ai_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  syncRunId: uuid("sync_run_id").references(() => competitorSyncRuns.id),
  runType: text("run_type").notNull(),
  status: syncStatusEnum("status").notNull().default("running"),
  model: text("model"),
  promptVersion: text("prompt_version").notNull(),
  inputItemCount: integer("input_item_count").notNull().default(0),
  output: jsonb("output").$type<Record<string, unknown>>().notNull().default({}),
  errorSummary: text("error_summary"),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  latencyMs: integer("latency_ms"),
}, (table) => [
  index("competitor_ai_runs_sync_idx").on(table.syncRunId),
  index("competitor_ai_runs_type_started_idx").on(table.runType, table.startedAt),
  index("competitor_ai_runs_status_idx").on(table.status, table.startedAt),
]);

export const competitorBriefs = pgTable("competitor_briefs", {
  id: uuid("id").primaryKey().defaultRandom(),
  briefDate: date("brief_date", { mode: "string" }).notNull(),
  syncRunId: uuid("sync_run_id").references(() => competitorSyncRuns.id),
  aiRunId: uuid("ai_run_id").references(() => competitorAiRuns.id),
  title: text("title").notNull(),
  executiveSummary: text("executive_summary").notNull(),
  whatChanged: jsonb("what_changed").$type<string[]>().notNull().default([]),
  whyItMatters: jsonb("why_it_matters").$type<string[]>().notNull().default([]),
  recommendedResponses: jsonb("recommended_responses").$type<string[]>().notNull().default([]),
  confidence: doublePrecision("confidence").notNull().default(0.5),
  coverageScore: doublePrecision("coverage_score").notNull().default(0),
  seoVisibilityScore: doublePrecision("seo_visibility_score").notNull().default(0),
  openTaskCount: integer("open_task_count").notNull().default(0),
  budgetUsageRatio: doublePrecision("budget_usage_ratio").notNull().default(0),
  sourceHealth: jsonb("source_health").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("competitor_briefs_date_idx").on(table.briefDate),
  index("competitor_briefs_created_idx").on(table.createdAt),
]);

export const competitorWarRoomSnapshots = pgTable("competitor_war_room_snapshots", {
  id: uuid("id").primaryKey().defaultRandom(),
  weekStart: date("week_start", { mode: "string" }).notNull(),
  weekEnd: date("week_end", { mode: "string" }).notNull(),
  lookbackStart: date("lookback_start", { mode: "string" }).notNull(),
  lookbackEnd: date("lookback_end", { mode: "string" }).notNull(),
  syncRunId: uuid("sync_run_id").references(() => competitorSyncRuns.id),
  aiRunId: uuid("ai_run_id").references(() => competitorAiRuns.id),
  status: text("status").notNull().default("ready"),
  confidence: doublePrecision("confidence").notNull().default(0.5),
  executiveSummary: text("executive_summary").notNull().default(""),
  matrix: jsonb("matrix").$type<Array<Record<string, unknown>>>().notNull().default([]),
  contentAngles: jsonb("content_angles").$type<Array<Record<string, unknown>>>().notNull().default([]),
  scoreDrilldowns: jsonb("score_drilldowns").$type<Record<string, unknown>>().notNull().default({}),
  sourceHealth: jsonb("source_health").$type<Record<string, unknown>>().notNull().default({}),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
  generatedAt: timestamp("generated_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("competitor_war_room_snapshots_week_idx").on(table.weekStart),
  index("competitor_war_room_snapshots_generated_idx").on(table.generatedAt),
  index("competitor_war_room_snapshots_sync_idx").on(table.syncRunId),
]);

export const competitorTaskSuggestions = pgTable("competitor_task_suggestions", {
  id: uuid("id").primaryKey().defaultRandom(),
  briefId: uuid("brief_id").references(() => competitorBriefs.id),
  itemId: uuid("item_id").references(() => competitorEvidenceItems.id),
  aiRunId: uuid("ai_run_id").references(() => competitorAiRuns.id),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  priority: text("priority").notNull().default("medium"),
  dueDate: date("due_date", { mode: "string" }),
  labels: jsonb("labels").$type<string[]>().notNull().default([]),
  suggestedOwnerEmail: text("suggested_owner_email"),
  status: text("status").notNull().default("suggested"),
  confidence: doublePrecision("confidence").notNull().default(0.5),
  acceptedTaskId: uuid("accepted_task_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  acceptedByEmail: text("accepted_by_email"),
}, (table) => [
  index("competitor_task_suggestions_status_idx").on(table.status, table.createdAt),
  index("competitor_task_suggestions_item_idx").on(table.itemId),
  index("competitor_task_suggestions_brief_idx").on(table.briefId),
]);

export const competitorTasks = pgTable("competitor_tasks", {
  id: uuid("id").primaryKey().defaultRandom(),
  itemId: uuid("item_id").references(() => competitorEvidenceItems.id),
  briefId: uuid("brief_id").references(() => competitorBriefs.id),
  suggestionId: uuid("suggestion_id").references(() => competitorTaskSuggestions.id),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  status: competitorTaskStatusEnum("status").notNull().default("todo"),
  priority: text("priority").notNull().default("medium"),
  ownerEmail: text("owner_email"),
  dueDate: date("due_date", { mode: "string" }),
  labels: jsonb("labels").$type<string[]>().notNull().default([]),
  createdByEmail: text("created_by_email").notNull(),
  updatedByEmail: text("updated_by_email"),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("competitor_tasks_status_due_idx").on(table.status, table.dueDate),
  index("competitor_tasks_owner_idx").on(table.ownerEmail, table.status),
  index("competitor_tasks_item_idx").on(table.itemId),
  index("competitor_tasks_brief_idx").on(table.briefId),
]);

export const competitorTaskComments = pgTable("competitor_task_comments", {
  id: uuid("id").primaryKey().defaultRandom(),
  taskId: uuid("task_id").notNull().references(() => competitorTasks.id),
  body: text("body").notNull(),
  attachmentAssetId: uuid("attachment_asset_id").references(() => competitorAssets.id),
  createdByEmail: text("created_by_email").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("competitor_task_comments_task_idx").on(table.taskId, table.createdAt),
]);

export const competitorTaskEvents = pgTable("competitor_task_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  taskId: uuid("task_id").notNull().references(() => competitorTasks.id),
  eventType: text("event_type").notNull(),
  actorEmail: text("actor_email").notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("competitor_task_events_task_idx").on(table.taskId, table.createdAt),
]);

export const competitorVendorUsage = pgTable("competitor_vendor_usage", {
  id: uuid("id").primaryKey().defaultRandom(),
  usageMonth: date("usage_month", { mode: "string" }).notNull(),
  provider: text("provider").notNull(),
  sourceType: competitorSourceTypeEnum("source_type").notNull(),
  usageUnits: doublePrecision("usage_units").notNull().default(0),
  estimatedCostUsd: doublePrecision("estimated_cost_usd").notNull().default(0),
  hardCapUsd: doublePrecision("hard_cap_usd").notNull().default(0),
  capped: boolean("capped").notNull().default(false),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("competitor_vendor_usage_month_provider_idx").on(table.usageMonth, table.provider, table.sourceType),
  index("competitor_vendor_usage_capped_idx").on(table.capped, table.usageMonth),
]);

// ── Credit Control ──────────────────────────────────────────────────────

export const creditControlSnapshots = pgTable("credit_control_snapshots", {
  id: uuid("id").primaryKey().defaultRandom(),
  active: boolean("active").notNull().default(false),
  source: text("source").notNull().default("wise"),
  generatedAt: timestamp("generated_at", { withTimezone: true }).notNull().defaultNow(),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("ccs_active_idx").on(table.active),
  index("ccs_generated_at_idx").on(table.generatedAt),
]);

export const creditControlSyncRuns = pgTable("credit_control_sync_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  status: syncStatusEnum("status").notNull().default("running"),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  snapshotId: uuid("snapshot_id").references(() => creditControlSnapshots.id),
  promotedSnapshotId: uuid("promoted_snapshot_id").references(() => creditControlSnapshots.id),
  studentCount: integer("student_count").notNull().default(0),
  packageCount: integer("package_count").notNull().default(0),
  sessionCount: integer("session_count").notNull().default(0),
  errorSummary: text("error_summary"),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
}, (table) => [
  index("ccsr_status_idx").on(table.status),
  index("ccsr_started_at_idx").on(table.startedAt),
  uniqueIndex("ccsr_single_running_idx")
    .on(table.status)
    .where(sql`${table.status} = 'running'`),
]);

export const creditControlStudents = pgTable("credit_control_students", {
  id: uuid("id").primaryKey().defaultRandom(),
  snapshotId: uuid("snapshot_id").notNull().references(() => creditControlSnapshots.id),
  wiseStudentId: text("wise_student_id").notNull(),
  studentKey: text("student_key").notNull(),
  studentName: text("student_name").notNull(),
  parentName: text("parent_name").notNull().default(""),
  email: text("email"),
  activated: boolean("activated").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("cc_students_snapshot_wise_idx").on(table.snapshotId, table.wiseStudentId),
  index("cc_students_snapshot_key_idx").on(table.snapshotId, table.studentKey),
]);

export const creditControlPackages = pgTable("credit_control_packages", {
  id: uuid("id").primaryKey().defaultRandom(),
  snapshotId: uuid("snapshot_id").notNull().references(() => creditControlSnapshots.id),
  wiseStudentId: text("wise_student_id").notNull(),
  wiseClassId: text("wise_class_id").notNull(),
  studentKey: text("student_key").notNull(),
  packageKey: text("package_key").notNull(),
  studentName: text("student_name").notNull(),
  parentName: text("parent_name").notNull().default(""),
  packageName: text("package_name").notNull(),
  subject: text("subject").notNull().default(""),
  classType: text("class_type"),
  totalCredits: doublePrecision("total_credits").notNull().default(0),
  consumedCredits: doublePrecision("consumed_credits").notNull().default(0),
  remainingCredits: doublePrecision("remaining_credits").notNull().default(0),
  availableCredits: doublePrecision("available_credits").notNull().default(0),
  bookedSessions: doublePrecision("booked_sessions").notNull().default(0),
  excludedReason: text("excluded_reason"),
  // CRED-01 dirty-pair reuse. When a pair's credits are carried forward from the
  // previous snapshot instead of refetched from Wise, this keeps the instant the
  // balance was actually OBSERVED, not the instant the row was written. createdAt
  // is always ~run time and so cannot express staleness. Pairs at or near the
  // alert threshold are never reused, so anything a human is asked about stays
  // fetched every run.
  creditsObservedAt: timestamp("credits_observed_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("cc_packages_snapshot_pair_idx").on(table.snapshotId, table.wiseClassId, table.wiseStudentId),
  index("cc_packages_snapshot_key_idx").on(table.snapshotId, table.packageKey),
  index("cc_packages_student_key_idx").on(table.snapshotId, table.studentKey),
]);

export const creditControlSessions = pgTable("credit_control_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  snapshotId: uuid("snapshot_id").notNull().references(() => creditControlSnapshots.id),
  wiseSessionId: text("wise_session_id").notNull(),
  wiseClassId: text("wise_class_id").notNull(),
  wiseStudentId: text("wise_student_id").notNull(),
  studentKey: text("student_key").notNull(),
  packageKey: text("package_key").notNull(),
  studentName: text("student_name").notNull(),
  packageName: text("package_name").notNull(),
  subject: text("subject").notNull().default(""),
  // Wise session title ("In-Person Session-Biology HL") — the only field that
  // names the class itself; `subject` holds BeGifted's level bands.
  title: text("title").notNull().default(""),
  scheduledStartTime: timestamp("scheduled_start_time", { withTimezone: true }).notNull(),
  scheduledEndTime: timestamp("scheduled_end_time", { withTimezone: true }),
  durationMinutes: integer("duration_minutes").notNull().default(0),
  meetingStatus: text("meeting_status").notNull(),
  sessionKind: text("session_kind").notNull(),
  teacherFeedback: text("teacher_feedback"),
  creditApplied: doublePrecision("credit_applied").notNull().default(0),
  // Teaching identity as Wise reports it on the session feed. Nullable: an
  // unresolved teacher renders "Teacher TBC" on the parent-facing schedule
  // rather than being guessed or dropped.
  wiseTeacherUserId: text("wise_teacher_user_id"),
  wiseTeacherId: text("wise_teacher_id"),
  teacherName: text("teacher_name"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("cc_sessions_snapshot_session_student_idx").on(table.snapshotId, table.wiseSessionId, table.wiseStudentId),
  index("cc_sessions_snapshot_kind_idx").on(table.snapshotId, table.sessionKind),
  index("cc_sessions_package_idx").on(table.snapshotId, table.packageKey),
  index("cc_sessions_start_idx").on(table.snapshotId, table.scheduledStartTime),
  // NOTE: a (snapshot_id, student_key, scheduled_start_time) index was
  // considered for the per-student monthly schedule query and deliberately NOT
  // added. Measured on production (67.8M rows / 39GB across 3,367 retained
  // snapshots): cc_sessions_start_idx narrows to the ~22.8k rows of the active
  // snapshot and the month query runs in 12.9ms. Building another index on a
  // table this size takes a SHARE lock that blocks the credit-control sync for
  // as long as it runs — a real cost for no measurable gain.
]);

export const creditControlCreditHistory = pgTable("credit_control_credit_history", {
  id: uuid("id").primaryKey().defaultRandom(),
  snapshotId: uuid("snapshot_id").notNull().references(() => creditControlSnapshots.id),
  wiseCreditHistoryId: text("wise_credit_history_id").notNull(),
  wiseStudentId: text("wise_student_id").notNull(),
  wiseClassId: text("wise_class_id").notNull(),
  packageKey: text("package_key").notNull(),
  credit: doublePrecision("credit").notNull().default(0),
  type: text("type"),
  meetingStatus: text("meeting_status"),
  durationMinutes: integer("duration_minutes").notNull().default(0),
  createdAtWise: timestamp("created_at_wise", { withTimezone: true }),
  raw: jsonb("raw").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("cc_history_snapshot_history_idx").on(table.snapshotId, table.wiseCreditHistoryId, table.wiseStudentId, table.wiseClassId),
  index("cc_history_package_idx").on(table.snapshotId, table.packageKey),
]);

export const creditControlFollowUpState = pgTable("credit_control_follow_up_state", {
  studentKey: text("student_key").primaryKey(),
  studentName: text("student_name").notNull(),
  parentName: text("parent_name").notNull(),
  status: text("status").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  updatedByEmail: text("updated_by_email").notNull(),
  updatedByName: text("updated_by_name").notNull(),
}, (table) => [
  index("cc_follow_up_state_updated_at_idx").on(table.updatedAt),
]);

export const creditControlFollowUpLog = pgTable("credit_control_follow_up_log", {
  eventId: uuid("event_id").primaryKey().defaultRandom(),
  studentKey: text("student_key").notNull(),
  studentName: text("student_name").notNull(),
  parentName: text("parent_name").notNull(),
  actionType: text("action_type").notNull(),
  status: text("status"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  actorEmail: text("actor_email").notNull(),
  actorName: text("actor_name").notNull(),
}, (table) => [
  index("cc_follow_up_log_student_created_idx").on(table.studentKey, table.createdAt),
  index("cc_follow_up_log_created_idx").on(table.createdAt),
]);

export const creditControlInactiveStudents = pgTable("credit_control_inactive_students", {
  studentKey: text("student_key").primaryKey(),
  studentName: text("student_name").notNull(),
  parentName: text("parent_name").notNull(),
  markedAt: timestamp("marked_at", { withTimezone: true }).notNull().defaultNow(),
  markedByEmail: text("marked_by_email").notNull(),
  // "manual" (admin clicked No Longer Active) or "auto-churn" (45-day zero-credit rule).
  source: text("source").notNull().default("manual"),
  // Total remaining credits when removed; reactivation requires a genuine top-up above max(this, 0).
  removedAtRemaining: doublePrecision("removed_at_remaining"),
});

// Tracks how long each student has continuously held <= 0 remaining credits, so the
// sync can auto-remove them after CHURN_INACTIVITY_DAYS. Keyed by studentKey (survives
// snapshot rotation); the row is cleared the moment a student recovers above zero.
export const creditControlZeroBalanceTracking = pgTable("credit_control_zero_balance_tracking", {
  studentKey: text("student_key").primaryKey(),
  studentName: text("student_name").notNull(),
  parentName: text("parent_name").notNull(),
  zeroSince: timestamp("zero_since", { withTimezone: true }).notNull().defaultNow(),
  lastRemaining: doublePrecision("last_remaining").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const creditControlAdminOwnership = pgTable("credit_control_admin_ownership", {
  studentKey: text("student_key").primaryKey(),
  adminKey: text("admin_key").notNull(),
  assignedAt: timestamp("assigned_at", { withTimezone: true }).notNull().defaultNow(),
  assignedByEmail: text("assigned_by_email").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("cc_admin_ownership_admin_idx").on(table.adminKey),
]);

// ── Student Promotions ─────────────────────────────────────────────────

export const studentPromotionRuns = pgTable("student_promotion_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  targetDate: date("target_date", { mode: "string" }).notNull(),
  status: studentPromotionRunStatusEnum("status").notNull().default("draft"),
  sourceSnapshotId: uuid("source_snapshot_id").references(() => creditControlSnapshots.id),
  wiseAcceptedStudentCount: integer("wise_accepted_student_count").notNull().default(0),
  websiteSnapshotStudentCount: integer("website_snapshot_student_count").notNull().default(0),
  gradeOnlyCount: integer("grade_only_count").notNull().default(0),
  year8CourseMoveCount: integer("year8_course_move_count").notNull().default(0),
  year11CourseMoveCount: integer("year11_course_move_count").notNull().default(0),
  skippedGradeCount: integer("skipped_grade_count").notNull().default(0),
  pendingCourseActionCount: integer("pending_course_action_count").notNull().default(0),
  skippedCourseActionCount: integer("skipped_course_action_count").notNull().default(0),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
  verifiedByEmail: text("verified_by_email"),
  verifiedByName: text("verified_by_name"),
  endpointVerificationNote: text("endpoint_verification_note"),
  applyStartedAt: timestamp("apply_started_at", { withTimezone: true }),
  applyFinishedAt: timestamp("apply_finished_at", { withTimezone: true }),
  appliedByEmail: text("applied_by_email"),
  appliedByName: text("applied_by_name"),
  errorSummary: text("error_summary"),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
  createdByEmail: text("created_by_email"),
  createdByName: text("created_by_name"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("student_promotion_runs_target_status_idx").on(table.targetDate, table.status),
  index("student_promotion_runs_created_at_idx").on(table.createdAt),
  index("student_promotion_runs_verified_idx").on(table.verifiedAt),
]);

export const studentPromotionGradeActions = pgTable("student_promotion_grade_actions", {
  id: uuid("id").primaryKey().defaultRandom(),
  runId: uuid("run_id").notNull().references(() => studentPromotionRuns.id),
  wiseStudentId: text("wise_student_id").notNull(),
  studentName: text("student_name").notNull().default(""),
  studentKey: text("student_key").notNull().default(""),
  currentGradeRaw: text("current_grade_raw").notNull().default(""),
  parsedCurrentYear: integer("parsed_current_year"),
  targetGrade: text("target_grade"),
  actionType: text("action_type").notNull(),
  status: studentPromotionActionStatusEnum("status").notNull().default("pending"),
  skipReason: text("skip_reason"),
  requestPayload: jsonb("request_payload").$type<Record<string, unknown>>(),
  responsePayload: jsonb("response_payload").$type<Record<string, unknown>>(),
  errorMessage: text("error_message"),
  appliedAt: timestamp("applied_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("sp_grade_actions_run_student_idx").on(table.runId, table.wiseStudentId),
  index("sp_grade_actions_run_status_idx").on(table.runId, table.status),
  index("sp_grade_actions_student_idx").on(table.wiseStudentId),
]);

export const studentPromotionCourseActions = pgTable("student_promotion_course_actions", {
  id: uuid("id").primaryKey().defaultRandom(),
  runId: uuid("run_id").notNull().references(() => studentPromotionRuns.id),
  wiseClassId: text("wise_class_id").notNull(),
  currentSubject: text("current_subject").notNull(),
  targetSubject: text("target_subject"),
  transitionType: text("transition_type").notNull(),
  studentIds: jsonb("student_ids").$type<string[]>().notNull().default([]),
  qualifyingStudentIds: jsonb("qualifying_student_ids").$type<string[]>().notNull().default([]),
  status: studentPromotionActionStatusEnum("status").notNull().default("pending"),
  skipReason: text("skip_reason"),
  requestPayload: jsonb("request_payload").$type<Record<string, unknown>>(),
  responsePayload: jsonb("response_payload").$type<Record<string, unknown>>(),
  errorMessage: text("error_message"),
  appliedAt: timestamp("applied_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("sp_course_actions_run_class_idx").on(table.runId, table.wiseClassId),
  index("sp_course_actions_run_status_idx").on(table.runId, table.status),
  index("sp_course_actions_class_idx").on(table.wiseClassId),
]);

export const studentPromotionFutureSessionActions = pgTable("student_promotion_future_session_actions", {
  id: uuid("id").primaryKey().defaultRandom(),
  runId: uuid("run_id").notNull().references(() => studentPromotionRuns.id),
  courseActionId: uuid("course_action_id").references(() => studentPromotionCourseActions.id),
  wiseClassId: text("wise_class_id").notNull(),
  wiseSessionId: text("wise_session_id").notNull(),
  scheduledStartTime: timestamp("scheduled_start_time", { withTimezone: true }).notNull(),
  currentSubject: text("current_subject").notNull().default(""),
  targetSubject: text("target_subject").notNull(),
  currentNormalizedCourseKey: text("current_normalized_course_key"),
  targetNormalizedCourseKey: text("target_normalized_course_key"),
  status: studentPromotionActionStatusEnum("status").notNull().default("pending"),
  skipReason: text("skip_reason"),
  requestPayload: jsonb("request_payload").$type<Record<string, unknown>>(),
  responsePayload: jsonb("response_payload").$type<Record<string, unknown>>(),
  errorMessage: text("error_message"),
  appliedAt: timestamp("applied_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("sp_future_session_actions_run_session_idx").on(table.runId, table.wiseSessionId),
  index("sp_future_session_actions_run_status_idx").on(table.runId, table.status),
  index("sp_future_session_actions_class_idx").on(table.wiseClassId),
  index("sp_future_session_actions_course_action_idx").on(table.courseActionId),
  index("sp_future_session_actions_start_idx").on(table.scheduledStartTime),
]);

export const studentPromotionGraduationActions = pgTable("student_promotion_graduation_actions", {
  id: uuid("id").primaryKey().defaultRandom(),
  runId: uuid("run_id").notNull().references(() => studentPromotionRuns.id),
  wiseStudentId: text("wise_student_id").notNull(),
  studentName: text("student_name").notNull().default(""),
  parentName: text("parent_name").notNull().default(""),
  studentKey: text("student_key").notNull().default(""),
  currentGradeRaw: text("current_grade_raw").notNull().default(""),
  disposition: text("disposition"),
  status: text("status").notNull().default("pending_review"),
  reviewedByEmail: text("reviewed_by_email"),
  reviewedByName: text("reviewed_by_name"),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  appliedAt: timestamp("applied_at", { withTimezone: true }),
  errorMessage: text("error_message"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("sp_graduation_actions_run_student_idx").on(table.runId, table.wiseStudentId),
  index("sp_graduation_actions_run_status_idx").on(table.runId, table.status),
  index("sp_graduation_actions_student_idx").on(table.wiseStudentId),
]);

export const studentPromotionPayRateImpacts = pgTable("student_promotion_pay_rate_impacts", {
  id: uuid("id").primaryKey().defaultRandom(),
  runId: uuid("run_id").notNull().references(() => studentPromotionRuns.id),
  courseActionId: uuid("course_action_id").references(() => studentPromotionCourseActions.id),
  impactKey: text("impact_key").notNull(),
  wiseClassId: text("wise_class_id").notNull(),
  teacherWiseId: text("teacher_wise_id"),
  teacherWiseUserId: text("teacher_wise_user_id"),
  teacherName: text("teacher_name").notNull().default(""),
  rawTier: text("raw_tier"),
  normalizedTier: text("normalized_tier").notNull().default("Unassigned"),
  studentBand: text("student_band").notNull(),
  currentSubject: text("current_subject").notNull(),
  targetSubject: text("target_subject").notNull(),
  currentNormalizedCourseKey: text("current_normalized_course_key"),
  targetNormalizedCourseKey: text("target_normalized_course_key"),
  beforeRateRuleId: uuid("before_rate_rule_id").references(() => payrollRateRules.id),
  afterRateRuleId: uuid("after_rate_rule_id").references(() => payrollRateRules.id),
  beforeExpectedHourlyRate: doublePrecision("before_expected_hourly_rate"),
  afterExpectedHourlyRate: doublePrecision("after_expected_hourly_rate"),
  rateDelta: doublePrecision("rate_delta"),
  futureSessionCount: integer("future_session_count").notNull().default(0),
  firstSessionStartTime: timestamp("first_session_start_time", { withTimezone: true }),
  lastSessionStartTime: timestamp("last_session_start_time", { withTimezone: true }),
  affectedStudentIds: jsonb("affected_student_ids").$type<string[]>().notNull().default([]),
  affectedStudentNames: jsonb("affected_student_names").$type<string[]>().notNull().default([]),
  reviewStatus: text("review_status").notNull().default("pending_review"),
  blockerReason: text("blocker_reason"),
  reviewedByEmail: text("reviewed_by_email"),
  reviewedByName: text("reviewed_by_name"),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  reviewNote: text("review_note"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("sp_pay_rate_impacts_run_key_idx").on(table.runId, table.impactKey),
  index("sp_pay_rate_impacts_run_review_idx").on(table.runId, table.reviewStatus),
  index("sp_pay_rate_impacts_class_idx").on(table.wiseClassId),
  index("sp_pay_rate_impacts_course_action_idx").on(table.courseActionId),
]);

// ── Tutor Identity ──────────────────────────────────────────────────────

export const tutorIdentityGroups = pgTable("tutor_identity_groups", {
  id: uuid("id").primaryKey().defaultRandom(),
  snapshotId: uuid("snapshot_id").notNull().references(() => snapshots.id),
  canonicalKey: text("canonical_key").notNull(),
  displayName: text("display_name").notNull(),
  supportedModality: modalityEnum("supported_modality").notNull().default("unresolved"),
  // AVAIL-01 leave-completeness watermark. Wise leaves are fetched in tiers (near
  // window every run, far window on a slower cadence), so the snapshot can be
  // complete to different dates for different tutors. The search engine treats a
  // MISSING leave row as "no leave" (engine.ts hasOneTimeLeaveConflict uses
  // Array.some), which is fail-OPEN — so any slot after this instant must route to
  // Needs Review rather than Available. Null means "completeness unknown": treated
  // as fail-closed beyond today. A group is only as complete as its least-complete
  // Wise teacher row, so this is the MIN across the group's members.
  leavesCompleteThrough: timestamp("leaves_complete_through", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("tig_snapshot_idx").on(table.snapshotId),
]);

// ── Wise availability fetch cache ────────────────────────────────────────
//
// AVAIL-02. Not snapshot data: a cross-snapshot cache of the FAR leave window
// (days 28-182), which costs 22 of the 26 Wise calls per teacher per run and in
// practice yields almost nothing — the whole institute held 21 leave rows when
// this was built, one of them beyond day 28. Wise rejects any availability span
// wider than 7 days (HTTP 400), so the only lever is fetching the far windows
// LESS OFTEN, not more widely.
//
// Read rule, load-bearing: a miss, a stale row, or a read error is ALWAYS a live
// fetch. Never fall back to an empty leave set — that would silently mark a tutor
// Available during real leave.
export const wiseTeacherAvailabilityCache = pgTable("wise_teacher_availability_cache", {
  teacherUserId: text("teacher_user_id").primaryKey(),
  farLeaves: jsonb("far_leaves").$type<unknown[]>().notNull().default([]),
  farHorizonDays: integer("far_horizon_days").notNull(),
  farWindowStartDay: integer("far_window_start_day").notNull(),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  fetchError: text("fetch_error"),
}, (table) => [
  index("wtac_fetched_at_idx").on(table.fetchedAt),
]);

export const tutorIdentityGroupMembers = pgTable("tutor_identity_group_members", {
  id: uuid("id").primaryKey().defaultRandom(),
  groupId: uuid("group_id").notNull().references(() => tutorIdentityGroups.id),
  snapshotId: uuid("snapshot_id").notNull().references(() => snapshots.id),
  wiseTeacherId: text("wise_teacher_id").notNull(),
  wiseUserId: text("wise_user_id"),
  wiseDisplayName: text("wise_display_name").notNull(),
  isOnlineVariant: boolean("is_online_variant").notNull().default(false),
}, (table) => [
  index("tigm_snapshot_idx").on(table.snapshotId),
  index("tigm_group_idx").on(table.groupId),
]);

export const tutorAliases = pgTable("tutor_aliases", {
  id: uuid("id").primaryKey().defaultRandom(),
  fromKey: text("from_key").notNull(),
  toKey: text("to_key").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("tutor_aliases_from_idx").on(table.fromKey),
]);

export const tutors = pgTable("tutors", {
  id: uuid("id").primaryKey().defaultRandom(),
  snapshotId: uuid("snapshot_id").notNull().references(() => snapshots.id),
  groupId: uuid("group_id").notNull().references(() => tutorIdentityGroups.id),
  displayName: text("display_name").notNull(),
  supportedModes: jsonb("supported_modes").$type<string[]>().notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("tutors_snapshot_idx").on(table.snapshotId),
]);

// ── Tags & Qualifications ───────────────────────────────────────────────

export const rawTeacherTags = pgTable("raw_teacher_tags", {
  id: uuid("id").primaryKey().defaultRandom(),
  snapshotId: uuid("snapshot_id").notNull().references(() => snapshots.id),
  groupId: uuid("group_id").notNull().references(() => tutorIdentityGroups.id),
  wiseTeacherId: text("wise_teacher_id").notNull(),
  tagValue: text("tag_value").notNull(),
  tagRaw: jsonb("tag_raw"),
}, (table) => [
  index("rtt_snapshot_idx").on(table.snapshotId),
]);

export const subjectLevelQualifications = pgTable("subject_level_qualifications", {
  id: uuid("id").primaryKey().defaultRandom(),
  snapshotId: uuid("snapshot_id").notNull().references(() => snapshots.id),
  groupId: uuid("group_id").notNull().references(() => tutorIdentityGroups.id),
  subject: text("subject").notNull(),
  curriculum: text("curriculum").notNull(),
  level: text("level").notNull(),
  examPrep: text("exam_prep"),
  sourceTag: text("source_tag").notNull(),
}, (table) => [
  index("slq_snapshot_idx").on(table.snapshotId),
  index("slq_group_idx").on(table.groupId),
]);

// ── Availability ────────────────────────────────────────────────────────

export const recurringAvailabilityWindows = pgTable("recurring_availability_windows", {
  id: uuid("id").primaryKey().defaultRandom(),
  snapshotId: uuid("snapshot_id").notNull().references(() => snapshots.id),
  groupId: uuid("group_id").notNull().references(() => tutorIdentityGroups.id),
  wiseTeacherId: text("wise_teacher_id").notNull(),
  weekday: integer("weekday").notNull(), // 0=Sunday .. 6=Saturday
  startMinute: integer("start_minute").notNull(), // minutes since midnight Asia/Bangkok
  endMinute: integer("end_minute").notNull(),
  modality: modalityEnum("modality").notNull().default("unresolved"),
}, (table) => [
  index("raw_snapshot_idx").on(table.snapshotId),
  index("raw_weekday_idx").on(table.snapshotId, table.weekday),
]);

export const datedLeaves = pgTable("dated_leaves", {
  id: uuid("id").primaryKey().defaultRandom(),
  snapshotId: uuid("snapshot_id").notNull().references(() => snapshots.id),
  groupId: uuid("group_id").notNull().references(() => tutorIdentityGroups.id),
  wiseTeacherId: text("wise_teacher_id").notNull(),
  startTime: timestamp("start_time", { withTimezone: true }).notNull(),
  endTime: timestamp("end_time", { withTimezone: true }).notNull(),
}, (table) => [
  index("dl_snapshot_idx").on(table.snapshotId),
  index("dl_group_idx").on(table.groupId),
]);

export const futureSessionBlocks = pgTable("future_session_blocks", {
  id: uuid("id").primaryKey().defaultRandom(),
  snapshotId: uuid("snapshot_id").notNull().references(() => snapshots.id),
  groupId: uuid("group_id").notNull().references(() => tutorIdentityGroups.id),
  wiseTeacherId: text("wise_teacher_id").notNull(),
  wiseTeacherUserId: text("wise_teacher_user_id"),
  wiseSessionId: text("wise_session_id").notNull(),
  wiseClassId: text("wise_class_id"),
  startTime: timestamp("start_time", { withTimezone: true }).notNull(),
  endTime: timestamp("end_time", { withTimezone: true }).notNull(),
  weekday: integer("weekday").notNull(),
  startMinute: integer("start_minute").notNull(),
  endMinute: integer("end_minute").notNull(),
  wiseStatus: text("wise_status").notNull(),
  isBlocking: boolean("is_blocking").notNull().default(true),
  title: text("title"),
  sessionType: text("session_type"),
  location: text("location"),
  studentName: text("student_name"),
  studentCount: integer("student_count"),
  // Null means the provider omitted a complete dated roster; [] means known empty.
  studentIds: jsonb("student_ids").$type<string[] | null>(),
  subject: text("subject"),
  classType: text("class_type"),
  recurrenceId: text("recurrence_id"),
}, (table) => [
  index("fsb_snapshot_idx").on(table.snapshotId),
  index("fsb_weekday_idx").on(table.snapshotId, table.weekday),
  index("fsb_group_idx").on(table.groupId),
]);

// ── Classroom Assignment ────────────────────────────────────────────────

export const classroomRooms = pgTable("classroom_rooms", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  hasTv: boolean("has_tv").notNull().default(false),
  capacity: integer("capacity").notNull(),
  category: classroomRoomCategoryEnum("category").notNull().default("standard"),
  active: boolean("active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("classroom_rooms_name_idx").on(table.name),
  index("classroom_rooms_active_idx").on(table.active),
]);

export const classroomTutorRoomProfiles = pgTable("classroom_tutor_room_profiles", {
  canonicalKey: text("canonical_key").primaryKey(),
  tutorDisplayName: text("tutor_display_name").notNull(),
  primaryRoomId: uuid("primary_room_id").notNull().references(() => classroomRooms.id),
  secondaryRoomId: uuid("secondary_room_id").references(() => classroomRooms.id),
  thirdRoomId: uuid("third_room_id").references(() => classroomRooms.id),
  revision: integer("revision").notNull().default(1),
  source: text("source").notNull().default("automatic"),
  provenance: jsonb("provenance").$type<Record<string, unknown>>().notNull().default({}),
  updatedBy: text("updated_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const classroomAssignmentRuns = pgTable("classroom_assignment_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  assignmentDate: date("assignment_date", { mode: "string" }).notNull(),
  snapshotId: uuid("snapshot_id").notNull().references(() => snapshots.id),
  status: classroomAssignmentRunStatusEnum("status").notNull().default("completed"),
  forceReassign: boolean("force_reassign").notNull().default(false),
  sourceRunId: uuid("source_run_id"),
  automationBatchId: uuid("automation_batch_id"),
  reconciliationMode: text("reconciliation_mode"),
  changeSummary: jsonb("change_summary").$type<Record<string, unknown>>().notNull().default({}),
  totalSessions: integer("total_sessions").notNull().default(0),
  assignedCount: integer("assigned_count").notNull().default(0),
  needsReviewCount: integer("needs_review_count").notNull().default(0),
  noRoomCount: integer("no_room_count").notNull().default(0),
  remoteCount: integer("remote_count").notNull().default(0),
  publishedCount: integer("published_count").notNull().default(0),
  failedPublishCount: integer("failed_publish_count").notNull().default(0),
  createdBy: text("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("car_date_idx").on(table.assignmentDate),
  index("car_snapshot_idx").on(table.snapshotId),
  index("car_automation_batch_idx").on(table.automationBatchId),
  uniqueIndex("car_weekend_checkpoint_date_idx").on(table.automationBatchId, table.assignmentDate)
    .where(sql`${table.createdBy} = 'cron@classroom-weekend'`),
]);

export const classroomAssignmentRows = pgTable("classroom_assignment_rows", {
  id: uuid("id").primaryKey().defaultRandom(),
  canonicalKey: text("canonical_key"),
  runId: uuid("run_id").notNull().references(() => classroomAssignmentRuns.id),
  snapshotId: uuid("snapshot_id").notNull().references(() => snapshots.id),
  groupId: uuid("group_id").notNull().references(() => tutorIdentityGroups.id),
  tutorDisplayName: text("tutor_display_name").notNull(),
  wiseTeacherId: text("wise_teacher_id").notNull(),
  wiseTeacherUserId: text("wise_teacher_user_id"),
  wiseSessionId: text("wise_session_id").notNull(),
  wiseClassId: text("wise_class_id"),
  startTime: timestamp("start_time", { withTimezone: true }).notNull(),
  endTime: timestamp("end_time", { withTimezone: true }).notNull(),
  weekday: integer("weekday").notNull(),
  startMinute: integer("start_minute").notNull(),
  endMinute: integer("end_minute").notNull(),
  wiseStatus: text("wise_status").notNull(),
  sessionType: text("session_type"),
  currentWiseLocation: text("current_wise_location"),
  studentName: text("student_name"),
  studentCount: integer("student_count"),
  studentIds: jsonb("student_ids").$type<string[] | null>(),
  overflowReleaseRoom: text("overflow_release_room"),
  subject: text("subject"),
  classType: text("class_type"),
  title: text("title"),
  minCapacity: integer("min_capacity").notNull(),
  needsTv: boolean("needs_tv").notNull().default(false),
  preferredRoom: text("preferred_room"),
  overrideRoom: text("override_room"),
  assignedRoom: text("assigned_room").notNull(),
  status: classroomAssignmentRowStatusEnum("status").notNull().default("assigned"),
  sourceRowId: uuid("source_row_id"),
  changeType: text("change_type").notNull().default("manual"),
  assignmentFingerprint: text("assignment_fingerprint"),
  warnings: jsonb("warnings").$type<string[]>().notNull().default([]),
  ruleTrace: jsonb("rule_trace").$type<string[]>().notNull().default([]),
  publishStatus: classroomPublishStatusEnum("publish_status").notNull().default("not_published"),
  publishError: text("publish_error"),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("car_rows_run_idx").on(table.runId),
  index("car_rows_snapshot_idx").on(table.snapshotId),
  index("car_rows_source_row_idx").on(table.sourceRowId),
  index("car_rows_change_type_idx").on(table.changeType),
  uniqueIndex("car_rows_run_session_idx").on(table.runId, table.wiseSessionId),
]);

/** Durable dated modality/roster evidence, independent of snapshot retention. */
export const classroomModeHistory = pgTable("classroom_mode_history", {
  id: uuid("id").primaryKey().defaultRandom(),
  evidenceKey: text("evidence_key").notNull(),
  wiseSessionId: text("wise_session_id").notNull(),
  studentId: text("student_id").notNull(),
  rosterKey: text("roster_key").notNull(),
  mode: text("mode").notNull(),
  scheduledStartAt: timestamp("scheduled_start_at", { withTimezone: true }).notNull(),
  scheduledEndAt: timestamp("scheduled_end_at", { withTimezone: true }).notNull(),
  observedAt: timestamp("observed_at", { withTimezone: true }).notNull(),
  attended: boolean("attended").notNull(),
  cancelled: boolean("cancelled").notNull(),
  source: text("source").notNull(),
  stateHash: text("state_hash").notNull(),
}, (table) => [
  uniqueIndex("classroom_mode_evidence_key_idx").on(table.evidenceKey),
  index("classroom_mode_student_start_idx").on(table.studentId, table.scheduledStartAt),
  index("classroom_mode_session_observed_idx").on(table.wiseSessionId, table.studentId, table.observedAt),
  check("classroom_mode_history_mode_check", sql`${table.mode} IN ('onsite', 'online', 'unknown')`),
]);

// ── Room Utilization Sessions ──────────────────────────────────────────

export const roomUtilizationSessions = pgTable("room_utilization_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  wiseSessionId: text("wise_session_id").notNull(),
  startTime: timestamp("start_time", { withTimezone: true }).notNull(),
  endTime: timestamp("end_time", { withTimezone: true }).notNull(),
  utilizationDate: date("utilization_date", { mode: "string" }).notNull(),
  weekday: integer("weekday").notNull(),
  startMinute: integer("start_minute").notNull(),
  endMinute: integer("end_minute").notNull(),
  wiseStatus: text("wise_status").notNull(),
  sessionType: text("session_type"),
  rawLocation: text("raw_location"),
  normalizedRoomLabel: text("normalized_room_label"),
  studentCount: integer("student_count"),
  syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("rus_wise_session_id_idx").on(table.wiseSessionId),
  index("rus_date_idx").on(table.utilizationDate),
  index("rus_room_date_idx").on(table.normalizedRoomLabel, table.utilizationDate),
]);

// ── Wise Payroll Review ────────────────────────────────────────────────

export const payrollSyncRuns = pgTable("payroll_sync_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  payrollMonth: date("payroll_month", { mode: "string" }).notNull(),
  status: syncStatusEnum("status").notNull().default("running"),
  triggerType: text("trigger_type").notNull().default("manual"),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  teacherCount: integer("teacher_count").notNull().default(0),
  sessionCount: integer("session_count").notNull().default(0),
  invoiceCount: integer("invoice_count").notNull().default(0),
  errorSummary: text("error_summary"),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
}, (table) => [
  uniqueIndex("payroll_sync_runs_single_running_idx")
    .on(table.status)
    .where(sql`${table.status} = 'running'`),
  index("payroll_sync_runs_month_idx").on(table.payrollMonth, table.startedAt),
  index("payroll_sync_runs_status_idx").on(table.status, table.startedAt),
]);

export const payrollReviews = pgTable("payroll_reviews", {
  id: uuid("id").primaryKey().defaultRandom(),
  payrollMonth: date("payroll_month", { mode: "string" }).notNull(),
  status: payrollReviewStatusEnum("status").notNull().default("draft"),
  notes: text("notes").notNull().default(""),
  approvedByEmail: text("approved_by_email"),
  approvedByName: text("approved_by_name"),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  lastSyncRunId: uuid("last_sync_run_id").references(() => payrollSyncRuns.id),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("payroll_reviews_month_idx").on(table.payrollMonth),
]);

export const payrollTeacherTiers = pgTable("payroll_teacher_tiers", {
  id: uuid("id").primaryKey().defaultRandom(),
  payrollMonth: date("payroll_month", { mode: "string" }).notNull(),
  syncRunId: uuid("sync_run_id").notNull().references(() => payrollSyncRuns.id),
  wiseTeacherId: text("wise_teacher_id").notNull(),
  wiseUserId: text("wise_user_id"),
  wiseDisplayName: text("wise_display_name").notNull(),
  rawTier: text("raw_tier"),
  normalizedTier: text("normalized_tier").notNull().default("Unassigned"),
  tags: jsonb("tags").$type<string[]>().notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("payroll_teacher_tiers_month_teacher_idx").on(table.payrollMonth, table.wiseTeacherId),
  index("payroll_teacher_tiers_month_user_idx").on(table.payrollMonth, table.wiseUserId),
]);

export const payrollPayoutInvoices = pgTable("payroll_payout_invoices", {
  id: uuid("id").primaryKey().defaultRandom(),
  payrollMonth: date("payroll_month", { mode: "string" }).notNull(),
  syncRunId: uuid("sync_run_id").notNull().references(() => payrollSyncRuns.id),
  eventId: text("event_id").notNull(),
  transactionId: text("transaction_id").notNull(),
  eventTimestamp: timestamp("event_timestamp", { withTimezone: true }).notNull(),
  wiseTeacherUserId: text("wise_teacher_user_id"),
  actorWiseUserId: text("actor_wise_user_id"),
  wiseClassId: text("wise_class_id"),
  wiseSessionId: text("wise_session_id"),
  sessionStartTime: timestamp("session_start_time", { withTimezone: true }),
  sessionCredits: doublePrecision("session_credits").notNull().default(0),
  amountMinor: integer("amount_minor"),
  amount: doublePrecision("amount").notNull().default(0),
  currency: text("currency").notNull().default("THB"),
  transactionStatus: text("transaction_status"),
  note: text("note"),
  raw: jsonb("raw").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("payroll_payout_invoices_event_idx").on(table.eventId),
  index("payroll_payout_invoices_transaction_idx").on(table.transactionId),
  index("payroll_payout_invoices_month_idx").on(table.payrollMonth),
  index("payroll_payout_invoices_month_teacher_idx").on(table.payrollMonth, table.wiseTeacherUserId),
  index("payroll_payout_invoices_session_idx").on(table.wiseSessionId),
]);

export const payrollSessionObservations = pgTable("payroll_session_observations", {
  id: uuid("id").primaryKey().defaultRandom(),
  payrollMonth: date("payroll_month", { mode: "string" }).notNull(),
  syncRunId: uuid("sync_run_id").notNull().references(() => payrollSyncRuns.id),
  wiseSessionId: text("wise_session_id").notNull(),
  wiseTeacherUserId: text("wise_teacher_user_id"),
  wiseTeacherId: text("wise_teacher_id"),
  tutorGroupCanonicalKey: text("tutor_group_canonical_key"),
  tutorDisplayName: text("tutor_display_name"),
  wiseClassId: text("wise_class_id"),
  className: text("class_name"),
  subject: text("subject"),
  classType: text("class_type"),
  startTime: timestamp("start_time", { withTimezone: true }).notNull(),
  endTime: timestamp("end_time", { withTimezone: true }),
  durationMinutes: integer("duration_minutes").notNull().default(0),
  meetingStatus: text("meeting_status").notNull(),
  sessionType: text("session_type"),
  studentCount: integer("student_count"),
  raw: jsonb("raw").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("payroll_session_observations_month_session_idx").on(table.payrollMonth, table.wiseSessionId),
  index("payroll_session_observations_month_teacher_idx").on(table.payrollMonth, table.wiseTeacherUserId),
  index("payroll_session_observations_month_group_idx").on(table.payrollMonth, table.tutorGroupCanonicalKey),
]);

export const payrollAdjustments = pgTable("payroll_adjustments", {
  id: uuid("id").primaryKey().defaultRandom(),
  payrollMonth: date("payroll_month", { mode: "string" }).notNull(),
  adjustmentType: text("adjustment_type").notNull().default("manual"),
  tutorCanonicalKey: text("tutor_canonical_key"),
  tutorDisplayName: text("tutor_display_name"),
  hours: doublePrecision("hours").notNull().default(0),
  amount: doublePrecision("amount").notNull().default(0),
  description: text("description").notNull().default(""),
  source: text("source").notNull().default("manual"),
  createdByEmail: text("created_by_email"),
  createdByName: text("created_by_name"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("payroll_adjustments_month_idx").on(table.payrollMonth, table.createdAt),
]);

export const payrollRateCardVersions = pgTable("payroll_rate_card_versions", {
  id: uuid("id").primaryKey().defaultRandom(),
  versionName: text("version_name").notNull(),
  effectiveMonth: date("effective_month", { mode: "string" }).notNull(),
  sourceLabel: text("source_label").notNull(),
  active: boolean("active").notNull().default(false),
  createdByEmail: text("created_by_email"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
}, (table) => [
  uniqueIndex("payroll_rate_card_versions_active_idx")
    .on(table.active)
    .where(sql`${table.active} = true`),
  index("payroll_rate_card_versions_effective_idx").on(table.effectiveMonth),
]);

export const payrollRateRules = pgTable("payroll_rate_rules", {
  id: uuid("id").primaryKey().defaultRandom(),
  versionId: uuid("version_id").notNull().references(() => payrollRateCardVersions.id),
  studentBand: text("student_band").notNull(),
  curriculum: text("curriculum").notNull(),
  course: text("course").notNull(),
  normalizedCourseKey: text("normalized_course_key").notNull(),
  tierKey: text("tier_key").notNull(),
  sourceTierKey: text("source_tier_key").notNull(),
  pricePerHour: doublePrecision("price_per_hour"),
  expectedRevenuePerHour: doublePrecision("expected_revenue_per_hour").notNull(),
  revenueShare: doublePrecision("revenue_share"),
  rawSourceRow: jsonb("raw_source_row").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("payroll_rate_rules_unique_idx").on(table.versionId, table.studentBand, table.normalizedCourseKey, table.tierKey),
  index("payroll_rate_rules_lookup_idx").on(table.versionId, table.studentBand, table.normalizedCourseKey),
]);

export const classroomPublishJobs = pgTable("classroom_publish_jobs", {
  id: uuid("id").primaryKey().defaultRandom(),
  runId: uuid("run_id").notNull().references(() => classroomAssignmentRuns.id),
  status: classroomPublishJobStatusEnum("status").notNull().default("pending"),
  targetRowIds: jsonb("target_row_ids").$type<string[] | null>(),
  totalCount: integer("total_count").notNull().default(0),
  eligibleCount: integer("eligible_count").notNull().default(0),
  completedCount: integer("completed_count").notNull().default(0),
  successCount: integer("success_count").notNull().default(0),
  failedCount: integer("failed_count").notNull().default(0),
  skippedCount: integer("skipped_count").notNull().default(0),
  lastError: text("last_error"),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
  attemptCount: integer("attempt_count").notNull().default(0),
  claimToken: uuid("claim_token"),
  leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
  createdBy: text("created_by"),
  startedAt: timestamp("started_at", { withTimezone: true }),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("classroom_publish_jobs_run_idx").on(table.runId),
  index("classroom_publish_jobs_status_idx").on(table.status),
  index("classroom_publish_jobs_due_idx").on(table.status, table.nextAttemptAt),
]);

// Singleton lease/cooldown shared by manual, cron and automation publishers.
export const classroomPublishWorker = pgTable("classroom_publish_worker", {
  id: text("id").primaryKey(),
  jobId: uuid("job_id").references(() => classroomPublishJobs.id, { onDelete: "set null" }),
  claimToken: uuid("claim_token"),
  leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
  cooldownUntil: timestamp("cooldown_until", { withTimezone: true }),
});

export const classroomAutomationEvents = pgTable("classroom_automation_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  automationBatchId: uuid("automation_batch_id").notNull(),
  assignmentRunId: uuid("assignment_run_id").references(() => classroomAssignmentRuns.id),
  assignmentDate: date("assignment_date", { mode: "string" }).notNull(),
  eventType: text("event_type").notNull(),
  wiseSessionId: text("wise_session_id"),
  sourceRowId: uuid("source_row_id"),
  targetRowId: uuid("target_row_id"),
  message: text("message").notNull(),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("cae_batch_idx").on(table.automationBatchId),
  index("cae_run_idx").on(table.assignmentRunId),
  index("cae_date_idx").on(table.assignmentDate),
  index("cae_type_idx").on(table.eventType),
]);

export const tutorContacts = pgTable("tutor_contacts", {
  id: uuid("id").primaryKey().defaultRandom(),
  canonicalKey: text("canonical_key").notNull(),
  displayName: text("display_name").notNull(),
  // Feature-owned delivery override for post-class feedback reminders. Existing
  // consumers continue to use onsiteEmail/onlineEmail unless they opt into it.
  primaryEmail: text("primary_email"),
  onsiteEmail: text("onsite_email"),
  onlineEmail: text("online_email"),
  onsitePhone: text("onsite_phone"),
  onlinePhone: text("online_phone"),
  sourceNames: jsonb("source_names").$type<string[]>().notNull().default([]),
  wiseEmailState: jsonb("wise_email_state").$type<Partial<Record<"onsiteEmail" | "onlineEmail", {
    mode: "wise" | "manual";
    lastValue: string | null;
    accountIds: string[];
  }>> & { identityBound?: boolean }>().notNull().default({}),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("tutor_contacts_canonical_key_idx").on(table.canonicalKey),
  index("tutor_contacts_active_idx").on(table.active),
]);

// Durable account ownership survives snapshot pruning and display-name changes.
export const tutorWiseAccounts = pgTable("tutor_wise_accounts", {
  wiseTeacherId: text("wise_teacher_id").primaryKey(),
  wiseUserId: text("wise_user_id"),
  canonicalKey: text("canonical_key").notNull(),
  displayName: text("display_name").notNull(),
  isOnlineVariant: boolean("is_online_variant").notNull(),
  email: text("email"),
  status: text("status").notNull(),
  // Tutor Offboarding roster details (OFF-02: null = unknown), written best-effort after each promotion.
  wiseRelation: text("wise_relation"),
  wiseJoinedOn: timestamp("wise_joined_on", { withTimezone: true }),
  wiseCourseCount: integer("wise_course_count"),
  wiseActivated: boolean("wise_activated"),
  lastSnapshotId: uuid("last_snapshot_id").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("tutor_wise_accounts_key_idx").on(table.canonicalKey)]);

export const tutorContactSyncEvents = pgTable("tutor_contact_sync_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  snapshotId: uuid("snapshot_id").notNull(),
  canonicalKey: text("canonical_key").notNull(),
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id").notNull(),
  beforeValue: jsonb("before_value").$type<Record<string, unknown>>(),
  afterValue: jsonb("after_value").$type<Record<string, unknown>>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("tutor_contact_sync_events_key_idx").on(table.canonicalKey)]);

export const tutorBusinessProfiles = pgTable("tutor_business_profiles", {
  canonicalKey: text("canonical_key").primaryKey(),
  displayName: text("display_name").notNull(),
  parentSafeSummary: text("parent_safe_summary").notNull().default(""),
  internalNotes: text("internal_notes").notNull().default(""),
  education: jsonb("education").$type<Array<{
    institution: string;
    country?: string;
    program?: string;
    notes?: string;
  }>>().notNull().default([]),
  languages: jsonb("languages").$type<Array<{
    language: string;
    proficiency: string;
    verificationSource?: string;
  }>>().notNull().default([]),
  englishProficiency: text("english_proficiency").notNull().default("unknown"),
  youngLearnerFit: text("young_learner_fit").notNull().default("unknown"),
  youngestComfortableAge: integer("youngest_comfortable_age"),
  youngLearnerNotes: text("young_learner_notes").notNull().default(""),
  teachingStyleTags: jsonb("teaching_style_tags").$type<string[]>().notNull().default([]),
  teachingStyleNotes: text("teaching_style_notes").notNull().default(""),
  strengthTags: jsonb("strength_tags").$type<string[]>().notNull().default([]),
  curriculumExperience: jsonb("curriculum_experience").$type<string[]>().notNull().default([]),
  studentFitNotes: text("student_fit_notes").notNull().default(""),
  doNotUseForNotes: text("do_not_use_for_notes").notNull().default(""),
  verifiedBy: text("verified_by"),
  lastReviewedAt: timestamp("last_reviewed_at", { withTimezone: true }),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("tutor_business_profiles_display_name_idx").on(table.displayName),
  index("tutor_business_profiles_active_idx").on(table.active),
]);

export const classroomScheduleEmailRuns = pgTable("classroom_schedule_email_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  assignmentRunId: uuid("assignment_run_id").notNull().references(() => classroomAssignmentRuns.id),
  status: text("status").notNull().default("pending"),
  subject: text("subject").notNull(),
  createdBy: text("created_by"),
  attemptedCount: integer("attempted_count").notNull().default(0),
  successCount: integer("success_count").notNull().default(0),
  failedCount: integer("failed_count").notNull().default(0),
  blockedCount: integer("blocked_count").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("cser_assignment_run_idx").on(table.assignmentRunId),
]);

export const classroomScheduleEmailRecipients = pgTable("classroom_schedule_email_recipients", {
  id: uuid("id").primaryKey().defaultRandom(),
  emailRunId: uuid("email_run_id").notNull().references(() => classroomScheduleEmailRuns.id),
  assignmentRunId: uuid("assignment_run_id").notNull().references(() => classroomAssignmentRuns.id),
  groupId: uuid("group_id").notNull().references(() => tutorIdentityGroups.id),
  canonicalKey: text("canonical_key").notNull(),
  tutorDisplayName: text("tutor_display_name").notNull(),
  recipientEmail: text("recipient_email"),
  status: text("status").notNull().default("pending"),
  resendEmailId: text("resend_email_id"),
  error: text("error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("cser_recipients_email_run_idx").on(table.emailRunId),
  index("cser_recipients_assignment_run_idx").on(table.assignmentRunId),
  index("cser_recipients_group_idx").on(table.groupId),
]);

export const classroomAdminEmailRuns = pgTable("classroom_admin_email_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  assignmentDate: date("assignment_date", { mode: "string" }).notNull(),
  assignmentRunId: uuid("assignment_run_id").references(() => classroomAssignmentRuns.id),
  status: text("status").notNull().default("pending"),
  subject: text("subject").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  triggerKind: text("trigger_kind").notNull().default("ready"),
  createdBy: text("created_by"),
  attemptedCount: integer("attempted_count").notNull().default(0),
  successCount: integer("success_count").notNull().default(0),
  failedCount: integer("failed_count").notNull().default(0),
  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("caer_idempotency_idx").on(table.idempotencyKey),
  index("caer_date_idx").on(table.assignmentDate),
  index("caer_assignment_run_idx").on(table.assignmentRunId),
]);

export const classroomAdminEmailRecipients = pgTable("classroom_admin_email_recipients", {
  id: uuid("id").primaryKey().defaultRandom(),
  emailRunId: uuid("email_run_id").notNull().references(() => classroomAdminEmailRuns.id),
  assignmentDate: date("assignment_date", { mode: "string" }).notNull(),
  recipientEmail: text("recipient_email").notNull(),
  status: text("status").notNull().default("pending"),
  providerMessageId: text("provider_message_id"),
  error: text("error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("caer_recipients_email_run_idx").on(table.emailRunId),
  index("caer_recipients_date_idx").on(table.assignmentDate),
  index("caer_recipients_email_idx").on(table.recipientEmail),
]);

// ── Tutor Leave Requests ───────────────────────────────────────────────

// Separate from operational assignment/email runs: one assessment per Bangkok check date.
export const classroomWeekendChecks = pgTable("classroom_weekend_checks", {
  id: uuid("id").primaryKey().defaultRandom(),
  checkDate: date("check_date", { mode: "string" }).notNull(),
  weekendDate: date("weekend_date", { mode: "string" }).notNull(),
  status: text("status").notNull().default("running"),
  claimedAt: timestamp("claimed_at", { withTimezone: true }).notNull(),
  report: jsonb("report").$type<WeekendReport>(),
  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
}, table => [uniqueIndex("cwc_check_date_idx").on(table.checkDate), index("cwc_weekend_idx").on(table.weekendDate)]);

export const classroomWeekendNotifications = pgTable("classroom_weekend_notifications", {
  id: uuid("id").primaryKey().defaultRandom(),
  checkId: uuid("check_id").notNull().references(() => classroomWeekendChecks.id),
  weekendDate: date("weekend_date", { mode: "string" }).notNull(),
  kind: text("kind").notNull(),
  recipient: text("recipient").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  subject: text("subject").notNull(),
  text: text("text").notNull(),
  html: text("html").notNull(),
  status: text("status").notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  providerMessageId: text("provider_message_id"),
  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  sentAt: timestamp("sent_at", { withTimezone: true }),
}, table => [uniqueIndex("cwn_check_idx").on(table.checkId), uniqueIndex("cwn_idempotency_idx").on(table.idempotencyKey),
  index("cwn_weekend_sent_idx").on(table.weekendDate, table.sentAt)]);

export const leaveRequestSyncRuns = pgTable("leave_request_sync_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  status: syncStatusEnum("status").notNull().default("running"),
  triggerType: text("trigger_type").notNull(),
  actorEmail: text("actor_email"),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  scannedRowCount: integer("scanned_row_count").notNull().default(0),
  insertedCount: integer("inserted_count").notNull().default(0),
  updatedCount: integer("updated_count").notNull().default(0),
  notificationCount: integer("notification_count").notNull().default(0),
  errorSummary: text("error_summary"),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
}, (table) => [
  uniqueIndex("leave_request_sync_runs_single_running_idx")
    .on(table.status)
    .where(sql`${table.status} = 'running'`),
  index("leave_request_sync_runs_started_idx").on(table.status, table.startedAt),
]);

export const leaveRequests = pgTable("leave_requests", {
  id: uuid("id").primaryKey().defaultRandom(),
  spreadsheetId: text("spreadsheet_id").notNull(),
  sheetName: text("sheet_name").notNull(),
  sourceRowNumber: integer("source_row_number").notNull(),
  sourceFingerprint: text("source_fingerprint").notNull(),
  currentNormalizationKey: text("current_normalization_key"),
  sourceSubmittedAt: timestamp("source_submitted_at", { withTimezone: true }),
  tutorName: text("tutor_name").notNull(),
  tutorEmail: text("tutor_email"),
  startDate: date("start_date", { mode: "string" }),
  endDate: date("end_date", { mode: "string" }),
  timePeriod: text("time_period"),
  specificTimeText: text("specific_time_text"),
  leaveStartTime: timestamp("leave_start_time", { withTimezone: true }),
  leaveEndTime: timestamp("leave_end_time", { withTimezone: true }),
  startMinute: integer("start_minute"),
  endMinute: integer("end_minute"),
  normalizationStatus: text("normalization_status").notNull().default("ok"),
  normalizationError: text("normalization_error"),
  reportedHasClasses: text("reported_has_classes"),
  reportedAffectedClasses: text("reported_affected_classes"),
  makeupOptions: text("makeup_options"),
  reason: text("reason"),
  certificateUrl: text("certificate_url"),
  situationText: text("situation_text"),
  policyAgreement: text("policy_agreement"),
  daysNotice: integer("days_notice"),
  lateNotice: text("late_notice"),
  adminFee: integer("admin_fee"),
  emergencyUsed: integer("emergency_used"),
  sourceSheetStatus: text("source_sheet_status"),
  workflowStatus: leaveRequestWorkflowStatusEnum("workflow_status").notNull().default("new"),
  staffNote: text("staff_note"),
  unread: boolean("unread").notNull().default(true),
  sheetWriteStatus: leaveRequestSheetWriteStatusEnum("sheet_write_status").notNull().default("not_required"),
  sheetWriteError: text("sheet_write_error"),
  sheetWrittenAt: timestamp("sheet_written_at", { withTimezone: true }),
  tutorGroupId: uuid("tutor_group_id").references(() => tutorIdentityGroups.id),
  tutorCanonicalKey: text("tutor_canonical_key"),
  tutorDisplayName: text("tutor_display_name"),
  matchConfidence: text("match_confidence").notNull().default("unmatched"),
  matchReason: text("match_reason"),
  affectedClassCount: integer("affected_class_count").notNull().default(0),
  cancellationPreviewCount: integer("cancellation_preview_count").notNull().default(0),
  rawValues: jsonb("raw_values").$type<Record<string, unknown>>().notNull().default({}),
  lastSyncRunId: uuid("last_sync_run_id").references(() => leaveRequestSyncRuns.id),
  firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  statusUpdatedAt: timestamp("status_updated_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("leave_requests_source_row_idx").on(table.spreadsheetId, table.sheetName, table.sourceRowNumber),
  index("leave_requests_workflow_idx").on(table.workflowStatus, table.leaveStartTime),
  index("leave_requests_unread_idx").on(table.unread, table.createdAt),
  index("leave_requests_tutor_idx").on(table.tutorCanonicalKey, table.leaveStartTime),
]);

export const leaveRequestAffectedSessions = pgTable("leave_request_affected_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  leaveRequestId: uuid("leave_request_id").notNull().references(() => leaveRequests.id, { onDelete: "cascade" }),
  snapshotId: uuid("snapshot_id").references(() => snapshots.id),
  groupId: uuid("group_id").references(() => tutorIdentityGroups.id),
  wiseTeacherId: text("wise_teacher_id").notNull(),
  wiseTeacherUserId: text("wise_teacher_user_id"),
  wiseClassId: text("wise_class_id"),
  wiseSessionId: text("wise_session_id").notNull(),
  startTime: timestamp("start_time", { withTimezone: true }).notNull(),
  endTime: timestamp("end_time", { withTimezone: true }).notNull(),
  weekday: integer("weekday").notNull(),
  startMinute: integer("start_minute").notNull(),
  endMinute: integer("end_minute").notNull(),
  wiseStatus: text("wise_status").notNull(),
  sessionType: text("session_type"),
  location: text("location"),
  studentName: text("student_name"),
  studentCount: integer("student_count"),
  subject: text("subject"),
  classType: text("class_type"),
  title: text("title"),
  overlapMinutes: integer("overlap_minutes").notNull().default(0),
  cancelPreviewSelected: boolean("cancel_preview_selected").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("leave_request_affected_session_unique_idx").on(table.leaveRequestId, table.wiseSessionId),
  index("leave_request_affected_sessions_request_idx").on(table.leaveRequestId, table.startTime),
  index("leave_request_affected_sessions_wise_idx").on(table.wiseSessionId),
]);

export const leaveRequestActivityLogs = pgTable("leave_request_activity_logs", {
  id: uuid("id").primaryKey().defaultRandom(),
  leaveRequestId: uuid("leave_request_id").references(() => leaveRequests.id, { onDelete: "cascade" }),
  actionType: text("action_type").notNull(),
  status: text("status").notNull().default("success"),
  message: text("message"),
  requestPayload: jsonb("request_payload").$type<Record<string, unknown>>().notNull().default({}),
  responsePayload: jsonb("response_payload").$type<Record<string, unknown> | null>(),
  errorMessage: text("error_message"),
  createdByEmail: text("created_by_email"),
  createdByName: text("created_by_name"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("leave_request_activity_logs_request_idx").on(table.leaveRequestId, table.createdAt),
]);

export const leaveRequestNotifications = pgTable("leave_request_notifications", {
  id: uuid("id").primaryKey().defaultRandom(),
  syncRunId: uuid("sync_run_id").references(() => leaveRequestSyncRuns.id, { onDelete: "set null" }),
  leaveRequestId: uuid("leave_request_id").references(() => leaveRequests.id, { onDelete: "cascade" }),
  notificationType: text("notification_type").notNull().default("new_submission_email"),
  recipientEmail: text("recipient_email").notNull(),
  status: text("status").notNull().default("pending"),
  providerMessageId: text("provider_message_id"),
  error: text("error"),
  idempotencyKey: text("idempotency_key").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  sentAt: timestamp("sent_at", { withTimezone: true }),
}, (table) => [
  uniqueIndex("leave_request_notifications_idempotency_idx").on(table.idempotencyKey),
  index("leave_request_notifications_request_idx").on(table.leaveRequestId),
  index("leave_request_notifications_sync_idx").on(table.syncRunId),
]);

// ── Leave daily work (durable; deliberately independent of snapshots) ──

export const leaveRosterPeople = pgTable("leave_roster_people", {
  key: text("key").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull(),
  aliases: jsonb("aliases").$type<string[]>().notNull().default([]),
}, (t) => [uniqueIndex("leave_roster_people_email_idx").on(t.email)]);

export const leaveRosterShifts = pgTable("leave_roster_shifts", {
  id: uuid("id").primaryKey().defaultRandom(),
  personKey: text("person_key").notNull().references(() => leaveRosterPeople.key),
  date: date("date", { mode: "string" }).notNull(),
  status: text("status").notNull(),
  shift: text("shift"),
  startMinute: integer("start_minute"),
  endMinute: integer("end_minute"),
  sourceTab: text("source_tab").notNull(),
  sourceCell: text("source_cell").notNull(),
  color: text("color"),
  note: text("note"),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("leave_roster_shifts_person_date_idx").on(t.personKey, t.date), index("leave_roster_shifts_date_idx").on(t.date)]);

export const leaveNormalizations = pgTable("leave_normalizations", {
  id: uuid("id").primaryKey().defaultRandom(),
  requestId: uuid("request_id").notNull().references(() => leaveRequests.id),
  inputKey: text("input_key").notNull(),
  model: text("model").notNull(),
  promptVersion: text("prompt_version").notNull(),
  input: jsonb("input").$type<Record<string, unknown>>().notNull(),
  status: text("status").notNull().default("pending"),
  result: jsonb("result").$type<LeaveInterpretation | null>(),
  error: text("error"),
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
  evidenceAppliedAt: timestamp("evidence_applied_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
}, (t) => [uniqueIndex("leave_normalizations_request_key_idx").on(t.requestId, t.inputKey), index("leave_normalizations_retry_idx").on(t.status, t.nextAttemptAt)]);

export const leaveAssignments = pgTable("leave_assignments", {
  id: uuid("id").primaryKey().defaultRandom(),
  teacherKey: text("teacher_key").notNull(),
  teacherName: text("teacher_name").notNull(),
  classDate: date("class_date", { mode: "string" }).notNull(),
  dueDate: date("due_date", { mode: "string" }).notNull(),
  ownerEmail: text("owner_email"),
  ownerName: text("owner_name"),
  assignedDate: date("assigned_date", { mode: "string" }),
  sourceRequestIds: jsonb("source_request_ids").$type<string[]>().notNull().default([]),
  issue: text("issue"),
  done: boolean("done").notNull().default(false),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("leave_assignments_teacher_date_idx").on(t.teacherKey, t.classDate), index("leave_assignments_due_idx").on(t.done, t.dueDate, t.classDate)]);

export const leaveClassTasks = pgTable("leave_class_tasks", {
  id: uuid("id").primaryKey().defaultRandom(),
  assignmentId: uuid("assignment_id").notNull().references(() => leaveAssignments.id),
  wiseSessionId: text("wise_session_id").notNull(),
  wiseClassId: text("wise_class_id").notNull(),
  startTime: timestamp("start_time", { withTimezone: true }).notNull(),
  endTime: timestamp("end_time", { withTimezone: true }).notNull(),
  subject: text("subject").notNull(),
  title: text("title").notNull(),
  students: jsonb("students").$type<WorkStudent[]>().notNull().default([]),
  revision: text("revision").notNull(),
  sourceRequestIds: jsonb("source_request_ids").$type<string[]>().notNull().default([]),
  wiseStatus: text("wise_status").notNull(),
  issue: text("issue"),
  active: boolean("active").notNull().default(true),
  cancelled: jsonb("cancelled").$type<CompletionEvidence | null>(),
  importedNormalizationIds: jsonb("imported_normalization_ids").$type<string[]>().notNull().default([]),
  version: integer("version").notNull().default(1),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("leave_class_tasks_session_idx").on(t.wiseSessionId), index("leave_class_tasks_assignment_idx").on(t.assignmentId)]);

export const leaveFamilyTasks = pgTable("leave_family_tasks", {
  id: uuid("id").primaryKey().defaultRandom(),
  assignmentId: uuid("assignment_id").notNull().references(() => leaveAssignments.id),
  familyKey: text("family_key").notNull(),
  label: text("label").notNull(),
  students: jsonb("students").$type<WorkStudent[]>().notNull().default([]),
  coverage: jsonb("coverage").$type<CoverageRevision[]>().notNull().default([]),
  informedCoverage: jsonb("informed_coverage").$type<CoverageRevision[]>().notNull().default([]),
  informed: jsonb("informed").$type<CompletionEvidence | null>(),
  importedNormalizationIds: jsonb("imported_normalization_ids").$type<string[]>().notNull().default([]),
  active: boolean("active").notNull().default(true),
  version: integer("version").notNull().default(1),
}, (t) => [uniqueIndex("leave_family_tasks_bundle_family_idx").on(t.assignmentId, t.familyKey)]);

export const leaveWorkEvents = pgTable("leave_work_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  assignmentId: uuid("assignment_id").notNull().references(() => leaveAssignments.id),
  mutationKey: text("mutation_key").notNull(),
  actorEmail: text("actor_email"),
  actorName: text("actor_name"),
  action: text("action").notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("leave_work_events_mutation_idx").on(t.mutationKey), index("leave_work_events_assignment_idx").on(t.assignmentId, t.createdAt)]);

export const leaveWorkState = pgTable("leave_work_state", {
  key: text("key").primaryKey(),
  value: jsonb("value").$type<Record<string, unknown>>().notNull().default({}),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// ── Past Sessions (cross-snapshot capture) ──────────────────────────────
//
// PAST-01 (Phase 7): sessions that were FUTURE in the prior snapshot but
// have dropped out of Wise's FUTURE response and whose startTime is in the
// past are captured into this table by the daily-sync diff-hook.
//
// DEVIATION from project convention: this is the ONLY cross-snapshot table
// (all other data tables are snapshot-scoped via `snapshot_id`). Per D-04,
// `group_canonical_key` denormalizes the stable `tutor_identity_groups.canonical_key`
// so rows survive snapshot rotation — THE cross-snapshot identity anchor
// required by PAST-05. `captured_in_snapshot_id` is nullable (non-FK) because
// snapshots may be pruned in principle without cascading.
//
// Retention: unbounded in v1.1 (admin-scale ~40k rows/year is trivial for Neon).
// Pruning policy deferred to v1.2+ if the table ever exceeds ~1M rows.
//
// Edge case (D-03 discretion): if a later sync observes a captured session as
// retroactively cancelled (via `wise_status` change), the past row stays as
// originally captured. First-observation-wins, no drift detection in v1.1.
export const pastSessionBlocks = pgTable("past_session_blocks", {
  id: uuid("id").primaryKey().defaultRandom(),

  // D-04: cross-snapshot identity anchor. Read path resolves tutor via
  // `tutor_identity_groups.canonical_key` lookup against the active snapshot.
  groupCanonicalKey: text("group_canonical_key").notNull(),

  // D-04: provenance — which snapshot first captured this row. Nullable and
  // intentionally NOT a foreign key (snapshots may be pruned independently).
  capturedInSnapshotId: uuid("captured_in_snapshot_id"),

  // First-observation-wins canonical fields (D-03). Columns mirror
  // futureSessionBlocks minus the snapshot-scoped `snapshotId`/`groupId`.
  wiseTeacherId: text("wise_teacher_id").notNull(),
  wiseSessionId: text("wise_session_id").notNull(),
  startTime: timestamp("start_time", { withTimezone: true }).notNull(),
  endTime: timestamp("end_time", { withTimezone: true }).notNull(),
  weekday: integer("weekday").notNull(),
  startMinute: integer("start_minute").notNull(),
  endMinute: integer("end_minute").notNull(),
  wiseStatus: text("wise_status").notNull(),
  isBlocking: boolean("is_blocking").notNull().default(true),
  title: text("title"),
  sessionType: text("session_type"),
  location: text("location"),
  studentName: text("student_name"),
  subject: text("subject"),
  classType: text("class_type"),
  recurrenceId: text("recurrence_id"),

  // First-observation audit timestamp (D-04; foundation for v1.2 drift-detection).
  capturedAt: timestamp("captured_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  // PAST-05 / D-03: idempotency — only one row per Wise session, ever.
  uniqueIndex("psb_wise_session_id_idx").on(table.wiseSessionId),
  // D-06 read-path index: buildCompareTutor queries (group_canonical_key, dateRange).
  index("psb_group_key_start_idx").on(table.groupCanonicalKey, table.startTime),
  // Time-range scans (admin retention queries, v1.2 pruning).
  index("psb_start_time_idx").on(table.startTime),
]);

// ── Admin Proposal Holds ────────────────────────────────────────────────
//
// Local-only admin holds for parent proposals. These rows intentionally do
// not write to Wise; Wise remains the source of truth for actual bookings.
export const proposalBundles = pgTable("proposal_bundles", {
  id: uuid("id").primaryKey().defaultRandom(),
  studentLabel: text("student_label").notNull(),
  notes: text("notes"),
  createdByEmail: text("created_by_email"),
  createdByName: text("created_by_name"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("proposal_bundles_created_at_idx").on(table.createdAt),
]);

export const proposalItems = pgTable("proposal_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  bundleId: uuid("bundle_id").notNull().references(() => proposalBundles.id),
  tutorGroupId: uuid("tutor_group_id"),
  tutorCanonicalKey: text("tutor_canonical_key").notNull(),
  tutorDisplayName: text("tutor_display_name").notNull(),
  scope: proposalScopeEnum("scope").notNull(),
  weekday: integer("weekday").notNull(),
  proposalDate: date("proposal_date", { mode: "string" }),
  startMinute: integer("start_minute").notNull(),
  endMinute: integer("end_minute").notNull(),
  subject: text("subject"),
  curriculum: text("curriculum"),
  level: text("level"),
  status: proposalStatusEnum("status").notNull().default("pending"),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  releasedAt: timestamp("released_at", { withTimezone: true }),
  autoResolvedAt: timestamp("auto_resolved_at", { withTimezone: true }),
  lastActionByEmail: text("last_action_by_email"),
  lastActionByName: text("last_action_by_name"),
  lastActionAt: timestamp("last_action_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("proposal_items_bundle_idx").on(table.bundleId),
  index("proposal_items_active_lookup_idx").on(table.tutorCanonicalKey, table.status, table.weekday),
  index("proposal_items_date_idx").on(table.proposalDate),
]);

// ── AI Scheduler Conversations & Audit ─────────────────────────────────

export const aiSchedulerConversations = pgTable("ai_scheduler_conversations", {
  id: uuid("id").primaryKey().defaultRandom(),
  title: text("title").notNull().default("Untitled scheduler chat"),
  status: aiSchedulerConversationStatusEnum("status").notNull().default("active"),
  customerParentName: text("customer_parent_name"),
  customerStudentName: text("customer_student_name"),
  customerContact: text("customer_contact"),
  notes: text("notes").notNull().default(""),
  extractedState: jsonb("extracted_state").$type<Record<string, unknown>>().notNull().default({}),
  createdByEmail: text("created_by_email"),
  createdByName: text("created_by_name"),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  lastMessageAt: timestamp("last_message_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("ai_scheduler_conversations_status_idx").on(table.status, table.lastMessageAt),
  index("ai_scheduler_conversations_created_by_idx").on(table.createdByEmail, table.lastMessageAt),
  index("ai_scheduler_conversations_last_message_idx").on(table.lastMessageAt),
]);

export const aiSchedulerMessages = pgTable("ai_scheduler_messages", {
  id: uuid("id").primaryKey().defaultRandom(),
  conversationId: uuid("conversation_id")
    .notNull()
    .references(() => aiSchedulerConversations.id, { onDelete: "cascade" }),
  role: aiSchedulerMessageRoleEnum("role").notNull(),
  content: text("content").notNull(),
  structuredPayload: jsonb("structured_payload").$type<Record<string, unknown> | null>(),
  model: text("model"),
  latencyMs: integer("latency_ms"),
  createdByEmail: text("created_by_email"),
  createdByName: text("created_by_name"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("ai_scheduler_messages_conversation_idx").on(table.conversationId, table.createdAt),
  index("ai_scheduler_messages_created_at_idx").on(table.createdAt),
]);

export const aiSchedulerRuns = pgTable("ai_scheduler_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  conversationId: uuid("conversation_id").references(() => aiSchedulerConversations.id, { onDelete: "set null" }),
  messageId: uuid("message_id").references(() => aiSchedulerMessages.id, { onDelete: "set null" }),
  createdByEmail: text("created_by_email"),
  status: text("status").notNull(),
  inputPreviewRedacted: text("input_preview_redacted").notNull(),
  model: text("model"),
  latencyMs: integer("latency_ms"),
  schedulerVersion: text("scheduler_version"),
  promptVersion: text("prompt_version"),
  latencyBreakdown: jsonb("latency_breakdown").$type<Record<string, unknown> | null>(),
  parsedPayload: jsonb("parsed_payload").$type<Record<string, unknown> | null>(),
  solverPayload: jsonb("solver_payload").$type<Record<string, unknown> | null>(),
  warnings: jsonb("warnings").$type<string[]>().notNull().default([]),
  errorMessage: text("error_message"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("ai_scheduler_runs_conversation_idx").on(table.conversationId),
  index("ai_scheduler_runs_message_idx").on(table.messageId),
  index("ai_scheduler_runs_created_at_idx").on(table.createdAt),
  index("ai_scheduler_runs_status_idx").on(table.status),
]);

export const aiSchedulerFeedback = pgTable("ai_scheduler_feedback", {
  id: uuid("id").primaryKey().defaultRandom(),
  conversationId: uuid("conversation_id").references(() => aiSchedulerConversations.id, { onDelete: "set null" }),
  messageId: uuid("message_id").references(() => aiSchedulerMessages.id, { onDelete: "set null" }),
  schedulerRunId: uuid("scheduler_run_id").references(() => aiSchedulerRuns.id, { onDelete: "set null" }),
  action: text("action").notNull(),
  selectedTutorIds: jsonb("selected_tutor_ids").$type<string[]>().notNull().default([]),
  rejectedTutorIds: jsonb("rejected_tutor_ids").$type<string[]>().notNull().default([]),
  editedParentDraft: text("edited_parent_draft"),
  rejectionReason: text("rejection_reason"),
  staffCorrection: text("staff_correction"),
  lineReviewId: uuid("line_review_id").references(() => lineSchedulerReviews.id, { onDelete: "set null" }),
  classifierConfidence: doublePrecision("classifier_confidence"),
  timeToReviewMs: integer("time_to_review_ms"),
  createdByEmail: text("created_by_email"),
  createdByName: text("created_by_name"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("ai_scheduler_feedback_message_idx").on(table.messageId),
  index("ai_scheduler_feedback_run_idx").on(table.schedulerRunId),
  index("ai_scheduler_feedback_created_at_idx").on(table.createdAt),
  index("ai_scheduler_feedback_action_idx").on(table.action),
  index("ai_scheduler_feedback_line_review_idx").on(table.lineReviewId),
]);

// ── LINE Scheduler Review ───────────────────────────────────────────────

export const lineContacts = pgTable("line_contacts", {
  id: uuid("id").primaryKey().defaultRandom(),
  lineUserId: text("line_user_id").notNull(),
  displayName: text("display_name"),
  pictureUrl: text("picture_url"),
  statusMessage: text("status_message"),
  linkedParentLabel: text("linked_parent_label"),
  linkedStudentLabel: text("linked_student_label"),
  profileRaw: jsonb("profile_raw").$type<Record<string, unknown>>().notNull().default({}),
  firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("line_contacts_user_id_idx").on(table.lineUserId),
  index("line_contacts_last_seen_idx").on(table.lastSeenAt),
]);

export const lineThreads = pgTable("line_threads", {
  id: uuid("id").primaryKey().defaultRandom(),
  contactId: uuid("contact_id").notNull().references(() => lineContacts.id, { onDelete: "cascade" }),
  lineUserId: text("line_user_id").notNull(),
  aiSchedulerConversationId: uuid("ai_scheduler_conversation_id")
    .references(() => aiSchedulerConversations.id, { onDelete: "set null" }),
  status: text("status").notNull().default("active"),
  lastMessageAt: timestamp("last_message_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("line_threads_user_id_idx").on(table.lineUserId),
  index("line_threads_conversation_idx").on(table.aiSchedulerConversationId),
  index("line_threads_last_message_idx").on(table.lastMessageAt),
]);

export const lineMessages = pgTable("line_messages", {
  id: uuid("id").primaryKey().defaultRandom(),
  threadId: uuid("thread_id").notNull().references(() => lineThreads.id, { onDelete: "cascade" }),
  contactId: uuid("contact_id").notNull().references(() => lineContacts.id, { onDelete: "cascade" }),
  direction: lineMessageDirectionEnum("direction").notNull(),
  lineMessageId: text("line_message_id"),
  webhookEventId: text("webhook_event_id"),
  sourceType: text("source_type").notNull().default("user"),
  messageType: text("message_type").notNull(),
  text: text("text"),
  replyToken: text("reply_token"),
  eventTimestamp: timestamp("event_timestamp", { withTimezone: true }),
  isRedelivery: boolean("is_redelivery").notNull().default(false),
  isRetracted: boolean("is_retracted").notNull().default(false),
  retractedAt: timestamp("retracted_at", { withTimezone: true }),
  classifierCategory: lineSchedulerClassifierCategoryEnum("classifier_category"),
  classifierConfidence: doublePrecision("classifier_confidence"),
  classifierSummary: text("classifier_summary"),
  classifierPayload: jsonb("classifier_payload").$type<Record<string, unknown> | null>(),
  classifiedAt: timestamp("classified_at", { withTimezone: true }),
  classificationReviewedCategory: lineSchedulerClassifierCategoryEnum("classification_reviewed_category"),
  classificationReviewedCorrect: boolean("classification_reviewed_correct"),
  classificationReviewedByEmail: text("classification_reviewed_by_email"),
  classificationReviewedByName: text("classification_reviewed_by_name"),
  classificationReviewedAt: timestamp("classification_reviewed_at", { withTimezone: true }),
  raw: jsonb("raw").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("line_messages_webhook_event_idx").on(table.webhookEventId),
  uniqueIndex("line_messages_line_message_idx").on(table.lineMessageId),
  index("line_messages_thread_created_idx").on(table.threadId, table.createdAt),
  index("line_messages_classifier_idx").on(table.classifierCategory, table.classifiedAt),
  index("line_messages_classification_review_idx").on(table.classificationReviewedCategory, table.classificationReviewedAt),
]);

export const lineContactStudentLinks = pgTable("line_contact_student_links", {
  id: uuid("id").primaryKey().defaultRandom(),
  contactId: uuid("contact_id").notNull().references(() => lineContacts.id, { onDelete: "cascade" }),
  wiseStudentId: text("wise_student_id").notNull(),
  studentKey: text("student_key").notNull(),
  studentName: text("student_name").notNull(),
  parentName: text("parent_name").notNull().default(""),
  status: lineContactStudentLinkStatusEnum("status").notNull().default("suggested"),
  confidence: doublePrecision("confidence"),
  evidence: jsonb("evidence").$type<Record<string, unknown>>().notNull().default({}),
  sourceKind: text("source_kind"),
  sourceRunId: uuid("source_run_id"),
  isPhantom: boolean("is_phantom").notNull().default(false),
  reviewedByEmail: text("reviewed_by_email"),
  reviewedByName: text("reviewed_by_name"),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  validationAssignedToEmail: text("validation_assigned_to_email"),
  validationAssignedToName: text("validation_assigned_to_name"),
  validationAssignedRunId: uuid("validation_assigned_run_id"),
  validationAssignedAt: timestamp("validation_assigned_at", { withTimezone: true }),
  validationNote: text("validation_note"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("line_contact_student_links_contact_student_idx").on(table.contactId, table.studentKey),
  index("line_contact_student_links_phantom_idx").on(table.isPhantom, table.status),
  index("line_contact_student_links_contact_status_idx").on(table.contactId, table.status),
  index("line_contact_student_links_student_key_idx").on(table.studentKey),
  index("line_contact_student_links_validation_assignee_idx").on(table.validationAssignedToEmail, table.status),
  index("line_contact_student_links_validation_run_idx").on(table.validationAssignedRunId, table.status),
  index("line_contact_student_links_source_run_status_sort_idx")
    .on(table.sourceRunId, table.status, table.parentName, table.studentName, table.studentKey)
    .where(sql`${table.sourceKind} = 'line_oa_resolver'`),
  index("line_contact_student_links_source_assignee_status_sort_idx")
    .on(table.validationAssignedToEmail, table.status, table.sourceRunId, table.parentName, table.studentName, table.studentKey)
    .where(sql`${table.sourceKind} = 'line_oa_resolver'`),
  index("line_contact_student_links_source_reviewed_idx")
    .on(table.sourceRunId, table.status, table.reviewedAt, table.updatedAt)
    .where(sql`${table.sourceKind} = 'line_oa_resolver' AND ${table.status} IN ('verified', 'rejected')`),
]);

export const lineSchedulerReviews = pgTable("line_scheduler_reviews", {
  id: uuid("id").primaryKey().defaultRandom(),
  threadId: uuid("thread_id").notNull().references(() => lineThreads.id, { onDelete: "cascade" }),
  contactId: uuid("contact_id").notNull().references(() => lineContacts.id, { onDelete: "cascade" }),
  inboundMessageId: uuid("inbound_message_id")
    .notNull()
    .references(() => lineMessages.id, { onDelete: "cascade" }),
  conversationId: uuid("conversation_id")
    .references(() => aiSchedulerConversations.id, { onDelete: "set null" }),
  schedulerMessageId: uuid("scheduler_message_id")
    .references(() => aiSchedulerMessages.id, { onDelete: "set null" }),
  schedulerRunId: uuid("scheduler_run_id")
    .references(() => aiSchedulerRuns.id, { onDelete: "set null" }),
  classifierCategory: lineSchedulerClassifierCategoryEnum("classifier_category").notNull(),
  classifierConfidence: doublePrecision("classifier_confidence"),
  classifierSummary: text("classifier_summary"),
  classifierPayload: jsonb("classifier_payload").$type<Record<string, unknown> | null>(),
  status: lineSchedulerReviewStatusEnum("status").notNull().default("pending_review"),
  intentType: text("intent_type").notNull().default("new_request"),
  intentPayload: jsonb("intent_payload").$type<Record<string, unknown>>().notNull().default({}),
  proposedDraft: text("proposed_draft").notNull().default(""),
  selectedSuggestion: jsonb("selected_suggestion").$type<Record<string, unknown> | null>(),
  finalText: text("final_text"),
  rejectionReason: text("rejection_reason"),
  reasonCategory: text("reason_category"),
  staffCorrection: text("staff_correction"),
  selectedTutorIds: jsonb("selected_tutor_ids").$type<string[]>().notNull().default([]),
  studentLinkOverride: boolean("student_link_override").notNull().default(false),
  verifiedStudentKeys: jsonb("verified_student_keys").$type<string[]>().notNull().default([]),
  matchedStudentKeys: jsonb("matched_student_keys").$type<string[]>().notNull().default([]),
  candidateSessions: jsonb("candidate_sessions").$type<Record<string, unknown>[]>().notNull().default([]),
  proposedWiseActions: jsonb("proposed_wise_actions").$type<Record<string, unknown>[]>().notNull().default([]),
  adminSelectedSessionIds: jsonb("admin_selected_session_ids").$type<string[]>().notNull().default([]),
  writebackStatus: text("writeback_status").notNull().default("not_applicable"),
  sendLineMessageId: text("send_line_message_id"),
  sendResponse: jsonb("send_response").$type<Record<string, unknown> | null>(),
  sendError: text("send_error"),
  reviewedByEmail: text("reviewed_by_email"),
  reviewedByName: text("reviewed_by_name"),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("line_scheduler_reviews_inbound_message_idx").on(table.inboundMessageId),
  index("line_scheduler_reviews_status_idx").on(table.status, table.createdAt),
  index("line_scheduler_reviews_conversation_idx").on(table.conversationId),
  index("line_scheduler_reviews_intent_idx").on(table.intentType, table.createdAt),
]);

export const lineWiseActionLogs = pgTable("line_wise_action_logs", {
  id: uuid("id").primaryKey().defaultRandom(),
  lineReviewId: uuid("line_review_id").references(() => lineSchedulerReviews.id, { onDelete: "set null" }),
  actionType: text("action_type").notNull(),
  status: text("status").notNull().default("dry_run"),
  dryRun: boolean("dry_run").notNull().default(true),
  wiseSessionIds: jsonb("wise_session_ids").$type<string[]>().notNull().default([]),
  requestPayload: jsonb("request_payload").$type<Record<string, unknown>>().notNull().default({}),
  responsePayload: jsonb("response_payload").$type<Record<string, unknown> | null>(),
  errorMessage: text("error_message"),
  createdByEmail: text("created_by_email"),
  createdByName: text("created_by_name"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("line_wise_action_logs_review_idx").on(table.lineReviewId, table.createdAt),
]);

export const lineOaResolverRuns = pgTable("line_oa_resolver_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  tokenHash: text("token_hash").notNull(),
  tokenPrefix: text("token_prefix").notNull(),
  status: text("status").notNull().default("active"),
  worklistSource: text("worklist_source").notNull().default("current_credit_control_snapshot"),
  totalRows: integer("total_rows").notNull().default(0),
  pendingRows: integer("pending_rows").notNull().default(0),
  matchedRows: integer("matched_rows").notNull().default(0),
  ambiguousRows: integer("ambiguous_rows").notNull().default(0),
  noMatchRows: integer("no_match_rows").notNull().default(0),
  errorRows: integer("error_rows").notNull().default(0),
  needsManualCodeRows: integer("needs_manual_code_rows").notNull().default(0),
  committedRows: integer("committed_rows").notNull().default(0),
  createdByEmail: text("created_by_email"),
  createdByName: text("created_by_name"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  committedAt: timestamp("committed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("line_oa_resolver_runs_token_hash_idx").on(table.tokenHash),
  index("line_oa_resolver_runs_status_idx").on(table.status, table.createdAt),
  index("line_oa_resolver_runs_created_by_idx").on(table.createdByEmail, table.createdAt),
]);

export const lineOaResolverRows = pgTable("line_oa_resolver_rows", {
  id: uuid("id").primaryKey().defaultRandom(),
  runId: uuid("run_id").notNull().references(() => lineOaResolverRuns.id, { onDelete: "cascade" }),
  wiseStudentId: text("wise_student_id").notNull(),
  studentKey: text("student_key").notNull(),
  studentName: text("student_name").notNull(),
  parentName: text("parent_name").notNull().default(""),
  searchCode: text("search_code"),
  status: text("status").notNull().default("pending"),
  lineOaAccountId: text("line_oa_account_id"),
  lineUserId: text("line_user_id"),
  lineChatUrl: text("line_chat_url"),
  chatTitle: text("chat_title"),
  matchMode: text("match_mode"),
  captureMode: text("capture_mode"),
  errorMessage: text("error_message"),
  evidence: jsonb("evidence").$type<Record<string, unknown>>().notNull().default({}),
  committedContactId: uuid("committed_contact_id").references(() => lineContacts.id, { onDelete: "set null" }),
  committedLinkId: uuid("committed_link_id").references(() => lineContactStudentLinks.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("line_oa_resolver_rows_run_student_code_idx").on(table.runId, table.studentKey, table.searchCode),
  index("line_oa_resolver_rows_run_status_idx").on(table.runId, table.status),
  index("line_oa_resolver_rows_line_user_idx").on(table.lineUserId),
]);

export const lineBacklogRecoverySyncRuns = pgTable("line_backlog_recovery_sync_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  status: syncStatusEnum("status").notNull().default("running"),
  triggerType: text("trigger_type").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  followerCount: integer("follower_count").notNull().default(0),
  targetsCount: integer("targets_count").notNull().default(0),
  matchedCount: integer("matched_count").notNull().default(0),
  insertedCount: integer("inserted_count").notNull().default(0),
  dryRun: boolean("dry_run").notNull().default(false),
  errorSummary: text("error_summary"),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
}, (table) => [
  uniqueIndex("line_backlog_recovery_sync_runs_single_running_idx")
    .on(table.status)
    .where(sql`${table.status} = 'running'`),
  index("line_backlog_recovery_sync_runs_status_started_idx").on(table.status, table.startedAt),
]);

// ── Data Issues ─────────────────────────────────────────────────────────

export const dataIssues = pgTable("data_issues", {
  id: uuid("id").primaryKey().defaultRandom(),
  snapshotId: uuid("snapshot_id").notNull().references(() => snapshots.id),
  type: dataIssueTypeEnum("type").notNull(),
  severity: dataIssueSeverityEnum("severity").notNull().default("high"),
  entityType: text("entity_type"),
  entityId: text("entity_id"),
  entityName: text("entity_name"),
  message: text("message").notNull(),
  metadata: jsonb("metadata"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("di_snapshot_idx").on(table.snapshotId),
  index("di_type_idx").on(table.snapshotId, table.type),
]);

// ── Snapshot Stats ──────────────────────────────────────────────────────

export const snapshotStats = pgTable("snapshot_stats", {
  id: uuid("id").primaryKey().defaultRandom(),
  snapshotId: uuid("snapshot_id").notNull().references(() => snapshots.id),
  totalWiseTeachers: integer("total_wise_teachers").notNull().default(0),
  totalIdentityGroups: integer("total_identity_groups").notNull().default(0),
  resolvedGroups: integer("resolved_groups").notNull().default(0),
  unresolvedGroups: integer("unresolved_groups").notNull().default(0),
  totalQualifications: integer("total_qualifications").notNull().default(0),
  totalAvailabilityWindows: integer("total_availability_windows").notNull().default(0),
  totalLeaves: integer("total_leaves").notNull().default(0),
  totalFutureSessions: integer("total_future_sessions").notNull().default(0),
  totalDataIssues: integer("total_data_issues").notNull().default(0),
  issuesByType: jsonb("issues_by_type").$type<Record<string, number>>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("ss_snapshot_idx").on(table.snapshotId),
]);

// ── Room Capacity Forecast Aggregates ──────────────────────────────────
//
// These tables intentionally store only aggregate forecast/model inputs from
// the private BeGifted datasets workspace. Vercel runtime must not read local
// workbook paths such as /Users/kevinhsieh/Developer/BeGifted Datasets.
export const roomCapacityModelRuns = pgTable("room_capacity_model_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  sourceLabel: text("source_label").notNull(),
  sourceFingerprint: text("source_fingerprint").notNull(),
  forecastStart: date("forecast_start", { mode: "string" }).notNull(),
  forecastEnd: date("forecast_end", { mode: "string" }).notNull(),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
  createdBy: text("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("rcmr_created_at_idx").on(table.createdAt),
  uniqueIndex("rcmr_source_fingerprint_idx").on(table.sourceFingerprint),
]);

export const roomCapacityForecastDrivers = pgTable("room_capacity_forecast_drivers", {
  id: uuid("id").primaryKey().defaultRandom(),
  modelRunId: uuid("model_run_id").notNull().references(() => roomCapacityModelRuns.id),
  scenario: text("scenario").notNull(),
  month: date("month", { mode: "string" }).notNull(),
  leads: doublePrecision("leads").notNull().default(0),
  leadToPaidConversion: doublePrecision("lead_to_paid_conversion").notNull().default(0),
  newPaidStudents: doublePrecision("new_paid_students").notNull().default(0),
  activeBasePriorMonth: doublePrecision("active_base_prior_month").notNull().default(0),
  projectedRevenueThb: doublePrecision("projected_revenue_thb").notNull().default(0),
  uncappedRevenueThb: doublePrecision("uncapped_revenue_thb").notNull().default(0),
  forecastConsumedHours: doublePrecision("forecast_consumed_hours").notNull().default(0),
  scheduledHours: doublePrecision("scheduled_hours").notNull().default(0),
  teacherCapacityHours: doublePrecision("teacher_capacity_hours").notNull().default(0),
  capacityUtilizationPct: doublePrecision("capacity_utilization_pct").notNull().default(0),
  capacityExceeded: boolean("capacity_exceeded").notNull().default(false),
  seasonalityIndex: doublePrecision("seasonality_index").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("rcfd_model_run_idx").on(table.modelRunId),
  index("rcfd_scenario_month_idx").on(table.modelRunId, table.scenario, table.month),
]);

export const roomCapacityDemandMix = pgTable("room_capacity_demand_mix", {
  id: uuid("id").primaryKey().defaultRandom(),
  modelRunId: uuid("model_run_id").notNull().references(() => roomCapacityModelRuns.id),
  weekday: integer("weekday").notNull(),
  startMinute: integer("start_minute").notNull(),
  durationMinutes: integer("duration_minutes").notNull(),
  mode: text("mode").notNull(),
  studentCount: integer("student_count").notNull().default(1),
  subject: text("subject"),
  classType: text("class_type"),
  share: doublePrecision("share").notNull(),
  observedSessions: integer("observed_sessions").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("rcdm_model_run_idx").on(table.modelRunId),
  index("rcdm_weekday_idx").on(table.modelRunId, table.weekday),
]);

export const roomCapacityPackageMix = pgTable("room_capacity_package_mix", {
  id: uuid("id").primaryKey().defaultRandom(),
  modelRunId: uuid("model_run_id").notNull().references(() => roomCapacityModelRuns.id),
  packageHourBucket: text("package_hour_bucket").notNull(),
  packageHours: doublePrecision("package_hours").notNull(),
  averageRevenueThb: doublePrecision("average_revenue_thb").notNull(),
  share: doublePrecision("share").notNull(),
  observedSaleCount: integer("observed_sale_count").notNull().default(0),
  observedStudentCount: doublePrecision("observed_student_count").notNull().default(0),
  sourceLabel: text("source_label").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("rcpm_model_run_idx").on(table.modelRunId),
  index("rcpm_bucket_idx").on(table.modelRunId, table.packageHourBucket),
]);

// ── Progress Tests ──────────────────────────────────────────────────────
//
// Per-student-per-subject progress-test tracking. A student is "due" for a
// progress test after 8 attended-with-credit classes since 2026-03-01 (the
// post-migration counting start); their most-frequent teacher is notified at 6.
//
// DEVIATION from project convention: the attendance ledger and cycle-state
// tables are CROSS-SNAPSHOT (no `snapshot_id` FK) — they must accumulate counts
// durably across credit-control snapshot rotations. Precedent:
// `room_utilization_sessions` (same 2026-03-01 history start) and
// `past_session_blocks` (survives snapshot rotation). `first_observed_snapshot_id`
// denormalizes the source credit-control snapshot for provenance and, like
// `past_session_blocks.captured_in_snapshot_id`, is a nullable non-FK uuid so
// snapshots may be pruned without cascading.

export const progressTestAttendanceLedger = pgTable("progress_test_attendance_ledger", {
  id: uuid("id").primaryKey().defaultRandom(),
  enrollmentKey: text("enrollment_key").notNull(),
  wiseSessionId: text("wise_session_id").notNull(),
  wiseClassId: text("wise_class_id").notNull(),
  wiseStudentId: text("wise_student_id").notNull(),
  studentKey: text("student_key").notNull(),
  studentName: text("student_name").notNull(),
  subject: text("subject").notNull().default(""),
  scheduledStartTime: timestamp("scheduled_start_time", { withTimezone: true }).notNull(),
  creditApplied: doublePrecision("credit_applied").notNull().default(0),
  meetingStatus: text("meeting_status").notNull(),
  wiseTeacherUserId: text("wise_teacher_user_id"),
  wiseTeacherId: text("wise_teacher_id"),
  tutorCanonicalKey: text("tutor_canonical_key"),
  tutorDisplayName: text("tutor_display_name"),
  isProgressTest: boolean("is_progress_test").notNull().default(false),
  countsTowardCycle: boolean("counts_toward_cycle").notNull().default(true),
  firstObservedSnapshotId: uuid("first_observed_snapshot_id"),
  capturedAt: timestamp("captured_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("ptal_session_student_idx").on(table.wiseSessionId, table.wiseStudentId),
  index("ptal_enrollment_start_idx").on(table.enrollmentKey, table.scheduledStartTime),
]);

export const progressTestCycleState = pgTable("progress_test_cycle_state", {
  enrollmentKey: text("enrollment_key").primaryKey(),
  wiseStudentId: text("wise_student_id").notNull(),
  wiseClassId: text("wise_class_id").notNull(),
  studentKey: text("student_key").notNull(),
  studentName: text("student_name").notNull(),
  subject: text("subject").notNull().default(""),
  currentCount: integer("current_count").notNull().default(0),
  currentCycleStart: timestamp("current_cycle_start", { withTimezone: true }),
  cycleIndex: integer("cycle_index").notNull().default(0),
  status: progressTestStatusEnum("status").notNull().default("accumulating"),
  bookedTestWiseSessionId: text("booked_test_wise_session_id"),
  bookedTestDate: timestamp("booked_test_date", { withTimezone: true }),
  bookedTestBookingMode: text("booked_test_booking_mode"),
  // How the test was scheduled: 'after_class' | 'parent_pick' | 'at_home' (null = not yet scheduled).
  scheduleMethod: text("schedule_method"),
  // The room the booked test is in (display only; the booking audit holds full detail).
  bookedTestLocation: text("booked_test_location"),
  // At-home option lifecycle: selected (admin logged the choice) -> submitted (student returned it; rolls the cycle).
  atHomeSelectedAt: timestamp("at_home_selected_at", { withTimezone: true }),
  atHomeSubmittedAt: timestamp("at_home_submitted_at", { withTimezone: true }),
  teacherNotifiedAt: timestamp("teacher_notified_at", { withTimezone: true }),
  teacherNotifiedForCycle: integer("teacher_notified_for_cycle"),
  mostFrequentTutorCanonicalKey: text("most_frequent_tutor_canonical_key"),
  mostFrequentTutorDisplayName: text("most_frequent_tutor_display_name"),
  lastAiSummary: jsonb("last_ai_summary").$type<Record<string, unknown> | null>(),
  lastAiSummaryAt: timestamp("last_ai_summary_at", { withTimezone: true }),
  lastClassDate: timestamp("last_class_date", { withTimezone: true }),
  updatedByEmail: text("updated_by_email"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("ptcs_status_idx").on(table.status),
  index("ptcs_student_key_idx").on(table.studentKey),
  index("ptcs_updated_at_idx").on(table.updatedAt),
]);

export const progressTestBookings = pgTable("progress_test_bookings", {
  id: uuid("id").primaryKey().defaultRandom(),
  enrollmentKey: text("enrollment_key").notNull(),
  cycleIndex: integer("cycle_index").notNull().default(0),
  status: progressTestBookingStatusEnum("status").notNull().default("recorded"),
  dryRun: boolean("dry_run").notNull().default(true),
  scheduledTestDate: timestamp("scheduled_test_date", { withTimezone: true }),
  wiseClassId: text("wise_class_id"),
  wiseStudentId: text("wise_student_id"),
  wiseSessionId: text("wise_session_id"),
  wiseTeacherUserId: text("wise_teacher_user_id"),
  location: text("location"),
  requestPayload: jsonb("request_payload").$type<Record<string, unknown>>().notNull().default({}),
  responsePayload: jsonb("response_payload").$type<Record<string, unknown> | null>(),
  errorMessage: text("error_message"),
  createdByEmail: text("created_by_email"),
  createdByName: text("created_by_name"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("pt_bookings_enrollment_idx").on(table.enrollmentKey, table.createdAt),
  index("pt_bookings_status_idx").on(table.status),
]);

export const progressTestEmailRuns = pgTable("progress_test_email_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  enrollmentKey: text("enrollment_key").notNull(),
  cycleIndex: integer("cycle_index").notNull().default(0),
  status: text("status").notNull().default("pending"),
  subject: text("subject").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  triggerKind: text("trigger_kind").notNull().default("approaching"),
  createdBy: text("created_by"),
  attemptedCount: integer("attempted_count").notNull().default(0),
  successCount: integer("success_count").notNull().default(0),
  failedCount: integer("failed_count").notNull().default(0),
  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("pt_email_runs_idempotency_idx").on(table.idempotencyKey),
  index("pt_email_runs_enrollment_idx").on(table.enrollmentKey),
]);

export const progressTestNotifications = pgTable("progress_test_notifications", {
  id: uuid("id").primaryKey().defaultRandom(),
  emailRunId: uuid("email_run_id").references(() => progressTestEmailRuns.id, { onDelete: "set null" }),
  enrollmentKey: text("enrollment_key").notNull(),
  cycleIndex: integer("cycle_index").notNull().default(0),
  notificationType: text("notification_type").notNull().default("teacher_heads_up_email"),
  recipientEmail: text("recipient_email").notNull(),
  status: text("status").notNull().default("pending"),
  providerMessageId: text("provider_message_id"),
  error: text("error"),
  idempotencyKey: text("idempotency_key").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  sentAt: timestamp("sent_at", { withTimezone: true }),
}, (table) => [
  uniqueIndex("pt_notifications_idempotency_idx").on(table.idempotencyKey),
  index("pt_notifications_enrollment_idx").on(table.enrollmentKey),
  index("pt_notifications_email_run_idx").on(table.emailRunId),
]);

export const progressTestAdminDigestRuns = pgTable("progress_test_admin_digest_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  digestDate: date("digest_date", { mode: "string" }).notNull(),
  status: text("status").notNull().default("pending"),
  subject: text("subject").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  triggerKind: text("trigger_kind").notNull().default("daily"),
  createdBy: text("created_by"),
  approachingCount: integer("approaching_count").notNull().default(0),
  dueCount: integer("due_count").notNull().default(0),
  attemptedCount: integer("attempted_count").notNull().default(0),
  successCount: integer("success_count").notNull().default(0),
  failedCount: integer("failed_count").notNull().default(0),
  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("pt_admin_digest_runs_idempotency_idx").on(table.idempotencyKey),
  uniqueIndex("pt_admin_digest_runs_date_idx").on(table.digestDate),
]);

export const progressTestAdminDigestRecipients = pgTable("progress_test_admin_digest_recipients", {
  id: uuid("id").primaryKey().defaultRandom(),
  digestRunId: uuid("digest_run_id").notNull().references(() => progressTestAdminDigestRuns.id),
  digestDate: date("digest_date", { mode: "string" }).notNull(),
  recipientEmail: text("recipient_email").notNull(),
  status: text("status").notNull().default("pending"),
  providerMessageId: text("provider_message_id"),
  error: text("error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("pt_admin_digest_recipients_run_idx").on(table.digestRunId),
  index("pt_admin_digest_recipients_date_idx").on(table.digestDate),
  index("pt_admin_digest_recipients_email_idx").on(table.recipientEmail),
]);

export const progressTestSyncRuns = pgTable("progress_test_sync_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  status: syncStatusEnum("status").notNull().default("running"),
  triggerType: text("trigger_type").notNull().default("manual"),
  actorEmail: text("actor_email"),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  ledgerRowCount: integer("ledger_row_count").notNull().default(0),
  enrollmentCount: integer("enrollment_count").notNull().default(0),
  approachingCount: integer("approaching_count").notNull().default(0),
  dueCount: integer("due_count").notNull().default(0),
  notificationCount: integer("notification_count").notNull().default(0),
  errorSummary: text("error_summary"),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
}, (table) => [
  index("pt_sync_runs_status_idx").on(table.status),
  index("pt_sync_runs_started_at_idx").on(table.startedAt),
  uniqueIndex("pt_sync_runs_single_running_idx")
    .on(table.status)
    .where(sql`${table.status} = 'running'`),
]);

// ── US Universities (IPEDS) ────────────────────────────────────────────
// Curated slice of the IPEDS 2024-25 Provisional release for the admin
// "US Universities" college-counseling tab. All rows are keyed by
// (dataYear, unitId) so a future IPEDS year drops in without a migration.
// Populated by the local one-time import (scripts/ipeds-import.ts); the
// runtime only ever reads these tables, never the source .accdb/CSV.

export const ipedsImportRuns = pgTable("ipeds_import_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  dataYear: text("data_year").notNull(),
  status: syncStatusEnum("status").notNull().default("running"),
  institutionCount: integer("institution_count").notNull().default(0),
  completionCount: integer("completion_count").notNull().default(0),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  errorSummary: text("error_summary"),
  triggeredByEmail: text("triggered_by_email"),
}, (table) => [
  index("ipeds_runs_year_started_idx").on(table.dataYear, table.startedAt),
  uniqueIndex("ipeds_runs_single_running_idx")
    .on(table.dataYear)
    .where(sql`${table.status} = 'running'`),
]);

export const ipedsInstitutions = pgTable("ipeds_institutions", {
  id: uuid("id").primaryKey().defaultRandom(),
  dataYear: text("data_year").notNull(),
  unitId: integer("unit_id").notNull(),
  importRunId: uuid("import_run_id").references(() => ipedsImportRuns.id),
  // Directory (HD2024)
  instName: text("inst_name").notNull(),
  alias: text("alias"),
  city: text("city"),
  stateAbbr: text("state_abbr"),
  zip: text("zip"),
  region: integer("region"),
  website: text("website"),
  admissionsUrl: text("admissions_url"),
  netPriceCalcUrl: text("net_price_calc_url"),
  control: integer("control"),
  sector: integer("sector"),
  iclevel: integer("iclevel"),
  locale: integer("locale"),
  instSize: integer("inst_size"),
  hbcu: boolean("hbcu"),
  landGrant: boolean("land_grant"),
  carnegieBasic: integer("carnegie_basic"),
  latitude: doublePrecision("latitude"),
  longitude: doublePrecision("longitude"),
  countyName: text("county_name"),
  // Admissions + test scores (ADM2024 + DRVADM2024)
  applicantsTotal: integer("applicants_total"),
  admitsTotal: integer("admits_total"),
  enrolledTotal: integer("enrolled_total"),
  acceptanceRate: doublePrecision("acceptance_rate"),
  yieldRate: doublePrecision("yield_rate"),
  admConsiderations: jsonb("adm_considerations").$type<Record<string, number | null>>(),
  satSubmitPct: doublePrecision("sat_submit_pct"),
  actSubmitPct: doublePrecision("act_submit_pct"),
  satReadingP25: integer("sat_reading_p25"),
  satReadingP75: integer("sat_reading_p75"),
  satMathP25: integer("sat_math_p25"),
  satMathP75: integer("sat_math_p75"),
  actCompositeP25: integer("act_composite_p25"),
  actCompositeP75: integer("act_composite_p75"),
  // Enrollment + demographics (DRVEF2024)
  enrollmentTotal: integer("enrollment_total"),
  enrollmentUg: integer("enrollment_ug"),
  enrollmentGrad: integer("enrollment_grad"),
  fte: doublePrecision("fte"),
  pctWomen: doublePrecision("pct_women"),
  pctFullTimeFirstTime: doublePrecision("pct_full_time_first_time"),
  pctWhite: doublePrecision("pct_white"),
  pctBlack: doublePrecision("pct_black"),
  pctHispanic: doublePrecision("pct_hispanic"),
  pctAsianPacIsl: doublePrecision("pct_asian_pac_isl"),
  pctAmInd: doublePrecision("pct_am_ind"),
  pctTwoOrMore: doublePrecision("pct_two_or_more"),
  pctUnknown: doublePrecision("pct_unknown"),
  pctNonresident: doublePrecision("pct_nonresident"),
  pctInState: doublePrecision("pct_in_state"),
  pctOutOfState: doublePrecision("pct_out_of_state"),
  // Retention + outcomes (EF2024D + DRVGR2024 + DRVOM2024)
  retentionFt: doublePrecision("retention_ft"),
  retentionPt: doublePrecision("retention_pt"),
  studentFacultyRatio: doublePrecision("student_faculty_ratio"),
  gradRateTotal: doublePrecision("grad_rate_total"),
  gradRateBach6yr: doublePrecision("grad_rate_bach_6yr"),
  transferOutRate: doublePrecision("transfer_out_rate"),
  omAward8yr: doublePrecision("om_award_8yr"),
  omStillEnrolled8yr: doublePrecision("om_still_enrolled_8yr"),
  // Cost (DRVCOST2024 + Cost1_2024 + COST2_2024_NetPrice + Cost2_2024_FinancialAid)
  appFeeUg: integer("app_fee_ug"),
  tuitionInState: integer("tuition_in_state"),
  tuitionOutState: integer("tuition_out_state"),
  totalPriceInState: integer("total_price_in_state"),
  totalPriceOutState: integer("total_price_out_state"),
  roomBoardAmt: integer("room_board_amt"),
  avgNetPrice: integer("avg_net_price"),
  pctAwardedAid: doublePrecision("pct_awarded_aid"),
  avgGrantAid: integer("avg_grant_aid"),
  // Degree mix (DRVC2024)
  degBachelors: integer("deg_bachelors"),
  degMasters: integer("deg_masters"),
  degDoctoral: integer("deg_doctoral"),
  degAssociate: integer("deg_associate"),
  // Meta
  raw: jsonb("raw").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("ipeds_inst_year_unit_idx").on(table.dataYear, table.unitId),
  index("ipeds_inst_year_state_idx").on(table.dataYear, table.stateAbbr),
  index("ipeds_inst_year_control_idx").on(table.dataYear, table.control),
  index("ipeds_inst_year_acceptance_idx").on(table.dataYear, table.acceptanceRate),
  // Per-institution cross-year fetch for admissions trends (Milestone 2).
  index("ipeds_inst_unit_year_idx").on(table.unitId, table.dataYear),
]);

export const ipedsCompletions = pgTable("ipeds_completions", {
  id: uuid("id").primaryKey().defaultRandom(),
  dataYear: text("data_year").notNull(),
  unitId: integer("unit_id").notNull(),
  importRunId: uuid("import_run_id").references(() => ipedsImportRuns.id),
  cipCode: text("cip_code").notNull(),
  cipTitle: text("cip_title"),
  cip2: text("cip2").notNull(),
  awardLevel: integer("award_level"),
  awardLevelLabel: text("award_level_label"),
  count: integer("count").notNull().default(0),
}, (table) => [
  index("ipeds_compl_year_unit_idx").on(table.dataYear, table.unitId),
  index("ipeds_compl_year_cip2_idx").on(table.dataYear, table.cip2),
  index("ipeds_compl_year_unit_count_idx").on(table.dataYear, table.unitId, table.count),
]);

// ── Admissions Case Management ─────────────────────────────────────────
// ── Post-Class Feedback ───────────────────────────────────────────────
// Wise remains read-only for this feature. Source evidence, compliance state,
// and financial workflow state intentionally live in separate columns/tables so
// a provider outage or AI opinion can never create a financial decision.

export const postClassEnforcementWindows = pgTable("post_class_enforcement_windows", {
  id: uuid("id").primaryKey().defaultRandom(),
  mode: postClassEnforcementModeEnum("mode").notNull(),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull().defaultNow(),
  endsAt: timestamp("ends_at", { withTimezone: true }),
  policyEffectiveAt: timestamp("policy_effective_at", { withTimezone: true }),
  actorEmail: text("actor_email").notNull(),
  reason: text("reason"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("pc_enforcement_mode_start_idx").on(table.mode, table.startsAt),
  index("pc_enforcement_open_idx").on(table.endsAt),
]);

export const postClassSettings = pgTable("post_class_settings", {
  reminderMode: text("reminder_mode").$type<"off" | "shadow" | "live">().notNull().default("off"),
  reminderStartedAt: timestamp("reminder_started_at", { withTimezone: true }),
  reminderActivatedAt: timestamp("reminder_activated_at", { withTimezone: true }),
  legacyReminderDisabledAt: timestamp("legacy_reminder_disabled_at", { withTimezone: true }),
  id: text("id").primaryKey().default("default"),
  enforcementMode: postClassEnforcementModeEnum("enforcement_mode").notNull().default("shadow"),
  currentWindowId: uuid("current_window_id").references(() => postClassEnforcementWindows.id),
  policyEffectiveAt: timestamp("policy_effective_at", { withTimezone: true }),
  policyVersion: integer("policy_version").notNull().default(1),
  formMappingVersion: integer("form_mapping_version").notNull().default(1),
  formMappingValid: boolean("form_mapping_valid").notNull().default(true),
  emailDeliveryVerifiedAt: timestamp("email_delivery_verified_at", { withTimezone: true }),
  shadowReviewedAt: timestamp("shadow_reviewed_at", { withTimezone: true }),
  version: integer("version").notNull().default(1),
  updatedByEmail: text("updated_by_email"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const postClassFieldMappings = pgTable("post_class_field_mappings", {
  id: uuid("id").primaryKey().defaultRandom(),
  mappingVersion: integer("mapping_version").notNull().default(1),
  fieldKey: text("field_key").notNull(),
  wiseQuestionText: text("wise_question_text").notNull(),
  normalizedQuestionText: text("normalized_question_text").notNull(),
  requiredForCompliance: boolean("required_for_compliance").notNull().default(true),
  active: boolean("active").notNull().default(true),
  updatedByEmail: text("updated_by_email"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("pc_field_mapping_version_key_idx").on(table.mappingVersion, table.fieldKey),
  index("pc_field_mapping_active_idx").on(table.active, table.mappingVersion),
]);

export const postClassAccessGrants = pgTable("post_class_access_grants", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull(),
  capability: postClassCapabilityEnum("capability").notNull(),
  grantedByEmail: text("granted_by_email").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("pc_access_email_capability_idx").on(table.email, table.capability),
  index("pc_access_capability_idx").on(table.capability, table.email),
]);

export const postClassConfigAuditLog = pgTable("post_class_config_audit_log", {
  id: uuid("id").primaryKey().defaultRandom(),
  entityType: text("entity_type").notNull(),
  entityKey: text("entity_key").notNull(),
  action: text("action").notNull(),
  actorEmail: text("actor_email").notNull(),
  beforeValue: jsonb("before_value").$type<Record<string, unknown> | null>(),
  afterValue: jsonb("after_value").$type<Record<string, unknown> | null>(),
  note: text("note"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("pc_config_audit_entity_idx").on(table.entityType, table.entityKey, table.createdAt),
  index("pc_config_audit_actor_idx").on(table.actorEmail, table.createdAt),
]);

export const postClassDigestRecipients = pgTable("post_class_digest_recipients", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull(),
  enabled: boolean("enabled").notNull().default(true),
  updatedByEmail: text("updated_by_email"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("pc_digest_recipient_email_idx").on(table.email),
  index("pc_digest_recipient_enabled_idx").on(table.enabled, table.email),
]);

export const postClassSyncRuns = pgTable("post_class_sync_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  status: syncStatusEnum("status").notNull().default("running"),
  triggerType: text("trigger_type").notNull().default("cron"),
  actorEmail: text("actor_email"),
  windowStart: date("window_start", { mode: "string" }).notNull(),
  windowEnd: date("window_end", { mode: "string" }).notNull(),
  detailCap: integer("detail_cap").notNull().default(50),
  discoveredCount: integer("discovered_count").notNull().default(0),
  sessionCount: integer("session_count").notNull().default(0),
  detailFetchedCount: integer("detail_fetched_count").notNull().default(0),
  versionInsertedCount: integer("version_inserted_count").notNull().default(0),
  assessedCount: integer("assessed_count").notNull().default(0),
  sourceIssueCount: integer("source_issue_count").notNull().default(0),
  cursor: jsonb("cursor").$type<Record<string, unknown>>().notNull().default({}),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
  errorSummary: text("error_summary"),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
}, (table) => [
  uniqueIndex("pc_sync_single_running_idx")
    .on(table.status)
    .where(sql`${table.status} = 'running'`),
  index("pc_sync_status_started_idx").on(table.status, table.startedAt),
  index("pc_sync_window_idx").on(table.windowStart, table.windowEnd),
]);

export const postClassSessions = pgTable("post_class_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  wiseSessionId: text("wise_session_id").notNull(),
  wiseClassId: text("wise_class_id").notNull(),
  recurrenceId: text("recurrence_id"),
  className: text("class_name"),
  canonicalTutorKey: text("canonical_tutor_key"),
  canonicalTutorName: text("canonical_tutor_name"),
  wiseTeacherUserId: text("wise_teacher_user_id"),
  scheduledStartAt: timestamp("scheduled_start_at", { withTimezone: true }).notNull(),
  scheduledEndAt: timestamp("scheduled_end_at", { withTimezone: true }).notNull(),
  deadlineAt: timestamp("deadline_at", { withTimezone: true }).notNull(),
  finalStatus: text("final_status").notNull(),
  creditsConsumed: doublePrecision("credits_consumed").notNull().default(0),
  payableEligible: boolean("payable_eligible").notNull().default(false),
  eligible: boolean("eligible").notNull().default(false),
  eligibilityReason: text("eligibility_reason"),
  sourceStatus: postClassSourceStatusEnum("source_status").notNull().default("unavailable"),
  // Set only by the run-wide fail-closed demotion (REC-01), holding the status
  // the row carried before source health became unprovable. A later healthy
  // sync restores from it in one statement, so demotion and recovery are the
  // same shape. Null means the row's `sourceStatus` is its own observation.
  sourceStatusBefore: postClassSourceStatusEnum("source_status_before"),
  // When we learned Wise deleted this session, proven by a `SessionDeletedEvent`
  // in the activity mirror (REC-03). Deliberately a fact of its own rather than
  // a `sourceStatus` value: deletion is a legitimate Wise lifecycle transition,
  // not a source-health defect, and every `sourceStatus <> 'ready'` reader
  // treats its subject as blocking — which would keep a deleted session in the
  // payout coverage denominator forever, the exact drag this removes.
  wiseDeletedAt: timestamp("wise_deleted_at", { withTimezone: true }),
  contentStatus: postClassContentStatusEnum("content_status").notNull().default("missing"),
  timingStatus: postClassTimingStatusEnum("timing_status").notNull().default("not_due"),
  deductionStatus: postClassDeductionStatusEnum("deduction_status").notNull().default("none"),
  latestFeedbackVersionId: uuid("latest_feedback_version_id"),
  firstOnTimeCompliantVersionId: uuid("first_on_time_compliant_version_id"),
  enforcementMode: postClassEnforcementModeEnum("enforcement_mode").notNull().default("shadow"),
  policyVersion: integer("policy_version").notNull().default(1),
  lastObservedAt: timestamp("last_observed_at", { withTimezone: true }),
  lastAssessedAt: timestamp("last_assessed_at", { withTimezone: true }),
  sourceMetadata: jsonb("source_metadata").$type<Record<string, unknown>>().notNull().default({}),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("pc_sessions_wise_session_idx").on(table.wiseSessionId),
  index("pc_sessions_tutor_end_idx").on(table.canonicalTutorKey, table.scheduledEndAt),
  index("pc_sessions_deadline_idx").on(table.deadlineAt),
  index("pc_sessions_ops_idx").on(table.eligible, table.sourceStatus, table.timingStatus),
  index("pc_sessions_deduction_idx").on(table.deductionStatus, table.deadlineAt),
  index("pc_sessions_source_restore_idx")
    .on(table.sourceStatusBefore)
    .where(sql`${table.sourceStatusBefore} IS NOT NULL`),
  index("pc_sessions_wise_deleted_idx")
    .on(table.wiseDeletedAt)
    .where(sql`${table.wiseDeletedAt} IS NOT NULL`),
]);

export const postClassSessionParticipants = pgTable("post_class_session_participants", {
  id: uuid("id").primaryKey().defaultRandom(),
  sessionId: uuid("session_id").notNull().references(() => postClassSessions.id, { onDelete: "cascade" }),
  participantKey: text("participant_key").notNull(),
  wiseStudentId: text("wise_student_id"),
  studentName: text("student_name").notNull(),
  creditsConsumed: doublePrecision("credits_consumed").notNull().default(0),
  billable: boolean("billable").notNull().default(false),
  raw: jsonb("raw").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("pc_participants_session_key_idx").on(table.sessionId, table.participantKey),
  index("pc_participants_student_idx").on(table.wiseStudentId),
]);

export const postClassFeedbackVersions = pgTable("post_class_feedback_versions", {
  id: uuid("id").primaryKey().defaultRandom(),
  sessionId: uuid("session_id").notNull().references(() => postClassSessions.id, { onDelete: "cascade" }),
  versionKey: text("version_key").notNull(),
  wiseSubmissionId: text("wise_submission_id"),
  contentHash: text("content_hash").notNull(),
  profile: text("profile").notNull().default("teacher"),
  provenance: postClassFeedbackProvenanceEnum("provenance").notNull().default("unknown"),
  sourceCreatedAt: timestamp("source_created_at", { withTimezone: true }),
  sourceTimestampTrustworthy: boolean("source_timestamp_trustworthy").notNull().default(false),
  sourceTimestampKind: text("source_timestamp_kind"),
  observedAt: timestamp("observed_at", { withTimezone: true }).notNull(),
  actorWiseUserId: text("actor_wise_user_id"),
  actorName: text("actor_name"),
  topics: text("topics").notNull().default(""),
  performance: text("performance").notNull().default(""),
  improvement: text("improvement").notNull().default(""),
  homework: text("homework").notNull().default(""),
  answers: jsonb("answers").$type<unknown[]>().notNull().default([]),
  rawCharCount: integer("raw_char_count").notNull().default(0),
  substantive: boolean("substantive").notNull().default(false),
  compliant: boolean("compliant").notNull().default(false),
  fieldFailures: jsonb("field_failures").$type<string[]>().notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("pc_feedback_session_version_idx").on(table.sessionId, table.versionKey),
  index("pc_feedback_session_observed_idx").on(table.sessionId, table.observedAt),
  index("pc_feedback_submission_idx").on(table.wiseSubmissionId),
  index("pc_feedback_hash_idx").on(table.contentHash),
]);

export const postClassFeedbackEventLinks = pgTable("post_class_feedback_event_links", {
  id: uuid("id").primaryKey().defaultRandom(),
  sessionId: uuid("session_id").notNull().references(() => postClassSessions.id, { onDelete: "cascade" }),
  feedbackVersionId: uuid("feedback_version_id").references(() => postClassFeedbackVersions.id, { onDelete: "set null" }),
  wiseActivityEventId: uuid("wise_activity_event_id").references(() => wiseActivityEvents.id, { onDelete: "set null" }),
  wiseEventId: text("wise_event_id").notNull(),
  eventTimestamp: timestamp("event_timestamp", { withTimezone: true }).notNull(),
  autoSubmitted: boolean("auto_submitted"),
  linkConfidence: doublePrecision("link_confidence"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("pc_event_links_session_event_idx").on(table.sessionId, table.wiseEventId),
  index("pc_event_links_feedback_idx").on(table.feedbackVersionId),
]);

export const postClassAssessments = pgTable("post_class_assessments", {
  id: uuid("id").primaryKey().defaultRandom(),
  sessionId: uuid("session_id").notNull().references(() => postClassSessions.id, { onDelete: "cascade" }),
  feedbackVersionId: uuid("feedback_version_id").references(() => postClassFeedbackVersions.id, { onDelete: "set null" }),
  assessmentKey: text("assessment_key").notNull(),
  policyVersion: integer("policy_version").notNull(),
  mappingVersion: integer("mapping_version").notNull(),
  sourceStatus: postClassSourceStatusEnum("source_status").notNull(),
  contentStatus: postClassContentStatusEnum("content_status").notNull(),
  timingStatus: postClassTimingStatusEnum("timing_status").notNull(),
  deductionStatus: postClassDeductionStatusEnum("deduction_status").notNull().default("none"),
  enforcementMode: postClassEnforcementModeEnum("enforcement_mode").notNull(),
  assessedAt: timestamp("assessed_at", { withTimezone: true }).notNull().defaultNow(),
  requiredFieldsPassed: boolean("required_fields_passed").notNull().default(false),
  combinedRawCharCount: integer("combined_raw_char_count").notNull().default(0),
  fieldFailures: jsonb("field_failures").$type<string[]>().notNull().default([]),
  objectiveViolation: boolean("objective_violation").notNull().default(false),
  rawOnTime: boolean("raw_on_time").notNull().default(false),
  adjustedCompliant: boolean("adjusted_compliant").notNull().default(false),
  remediatedLate: boolean("remediated_late").notNull().default(false),
  timingUnknown: boolean("timing_unknown").notNull().default(false),
  timingEvidence: text("timing_evidence"),
  sourceReady: boolean("source_ready").notNull().default(false),
  details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("pc_assessments_key_idx").on(table.assessmentKey),
  index("pc_assessments_session_time_idx").on(table.sessionId, table.assessedAt),
  index("pc_assessments_metrics_idx").on(table.sourceReady, table.adjustedCompliant, table.assessedAt),
]);

export const postClassSourceIssues = pgTable("post_class_source_issues", {
  id: uuid("id").primaryKey().defaultRandom(),
  syncRunId: uuid("sync_run_id").references(() => postClassSyncRuns.id, { onDelete: "set null" }),
  sessionId: uuid("session_id").references(() => postClassSessions.id, { onDelete: "cascade" }),
  scope: text("scope").notNull(),
  issueType: text("issue_type").notNull(),
  severity: text("severity").notNull().default("warning"),
  status: text("status").notNull().default("open"),
  fingerprint: text("fingerprint").notNull(),
  blocksEnforcement: boolean("blocks_enforcement").notNull().default(true),
  message: text("message").notNull(),
  details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
  firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  resolvedByEmail: text("resolved_by_email"),
}, (table) => [
  uniqueIndex("pc_source_issues_fingerprint_idx").on(table.fingerprint),
  index("pc_source_issues_status_idx").on(table.status, table.severity, table.lastSeenAt),
  index("pc_source_issues_session_idx").on(table.sessionId),
]);

export interface FeedbackReceiptEvidence {
  hash: string;
  actor: string;
  binding: string;
  expiresAt: string;
  attempts: number;
  acceptedAt?: string;
  receipt?: string;
  confirmedAt?: string;
}

/** Separate send-only grant: ordinary Google login never touches this row. */
export const postClassEmailConnection = pgTable("post_class_email_connection", {
  id: text("id").primaryKey().default("gmail"),
  clientId: text("client_id").notNull(),
  mailbox: text("mailbox").notNull(),
  googleSubject: text("google_subject").notNull(),
  revision: integer("revision").notNull().default(1),
  accessTokenCiphertext: text("access_token_ciphertext").notNull(),
  refreshTokenCiphertext: text("refresh_token_ciphertext").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  scope: text("scope").notNull(),
  connectedBy: text("connected_by").notNull(),
  connectedAt: timestamp("connected_at", { withTimezone: true }).notNull().defaultNow(),
  refreshedAt: timestamp("refreshed_at", { withTimezone: true }),
  checkedAt: timestamp("checked_at", { withTimezone: true }),
  lastError: text("last_error"),
  testEvidence: jsonb("test_evidence").$type<FeedbackReceiptEvidence>(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const postClassReminderLineChannel = pgTable("post_class_reminder_line_channel", {
  id: text("id").primaryKey().default("private"),
  recipientId: text("recipient_id").notNull(),
  binding: text("binding").notNull(),
  testEvidence: jsonb("test_evidence").$type<FeedbackReceiptEvidence>(),
  health: text("health").notNull().default("unknown"),
  episodeId: uuid("episode_id"),
  checkedAt: timestamp("checked_at", { withTimezone: true }),
  detail: text("detail"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Frozen private alerts; id is also LINE's 24-hour retry key. */
export const postClassReminderAlerts = pgTable("post_class_reminder_alerts", {
  id: uuid("id").primaryKey().defaultRandom(),
  episodeId: uuid("episode_id").notNull(),
  kind: text("kind").notNull(),
  recipientId: text("recipient_id").notNull(),
  binding: text("binding").notNull(),
  message: text("message").notNull(),
  status: text("status").notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  firstAttemptAt: timestamp("first_attempt_at", { withTimezone: true }),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
  leaseToken: uuid("lease_token"),
  leaseUntil: timestamp("lease_until", { withTimezone: true }),
  lastError: text("last_error"),
  receipt: text("receipt"),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [uniqueIndex("pc_reminder_alert_episode_idx").on(table.episodeId, table.kind)]);

export const postClassNotificationRuns = pgTable("post_class_notification_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  kind: postClassNotificationKindEnum("kind").notNull(),
  status: postClassNotificationStatusEnum("status").notNull().default("pending"),
  scheduledFor: timestamp("scheduled_for", { withTimezone: true }).notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  triggerType: text("trigger_type").notNull().default("cron"),
  actorEmail: text("actor_email"),
  eligibleCount: integer("eligible_count").notNull().default(0),
  deliveryCount: integer("delivery_count").notNull().default(0),
  sentCount: integer("sent_count").notNull().default(0),
  failedCount: integer("failed_count").notNull().default(0),
  cancelledCount: integer("cancelled_count").notNull().default(0),
  errorSummary: text("error_summary"),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
  startedAt: timestamp("started_at", { withTimezone: true }),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("pc_notification_runs_idempotency_idx").on(table.idempotencyKey),
  index("pc_notification_runs_kind_time_idx").on(table.kind, table.scheduledFor),
  index("pc_notification_runs_status_idx").on(table.status, table.createdAt),
]);

export const postClassNotificationDeliveries = pgTable("post_class_notification_deliveries", {
  frozenContent: jsonb("frozen_content").$type<{ text: string; html: string; sessionIds: string[]; frozenAt: string }>(),
  id: uuid("id").primaryKey().defaultRandom(),
  runId: uuid("run_id").notNull().references(() => postClassNotificationRuns.id, { onDelete: "cascade" }),
  canonicalTutorKey: text("canonical_tutor_key"),
  recipientEmail: text("recipient_email").notNull(),
  subject: text("subject").notNull(),
  status: postClassNotificationStatusEnum("status").notNull().default("pending"),
  idempotencyKey: text("idempotency_key").notNull(),
  provider: text("provider"),
  providerMessageId: text("provider_message_id"),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
  attemptCount: integer("attempt_count").notNull().default(0),
  finalError: text("final_error"),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("pc_notification_delivery_idempotency_idx").on(table.idempotencyKey),
  index("pc_notification_delivery_run_idx").on(table.runId),
  index("pc_notification_delivery_retry_idx").on(table.status, table.nextAttemptAt),
  index("pc_notification_delivery_tutor_idx").on(table.canonicalTutorKey, table.createdAt),
]);

export const postClassNotificationItems = pgTable("post_class_notification_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  deliveryId: uuid("delivery_id").notNull().references(() => postClassNotificationDeliveries.id, { onDelete: "cascade" }),
  sessionId: uuid("session_id").notNull().references(() => postClassSessions.id, { onDelete: "cascade" }),
  failureReasons: jsonb("failure_reasons").$type<string[]>().notNull().default([]),
  rawCharCount: integer("raw_char_count").notNull().default(0),
  deadlineAt: timestamp("deadline_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("pc_notification_item_delivery_session_idx").on(table.deliveryId, table.sessionId),
  index("pc_notification_item_session_idx").on(table.sessionId),
]);

export const postClassNotificationAttempts = pgTable("post_class_notification_attempts", {
  id: uuid("id").primaryKey().defaultRandom(),
  deliveryId: uuid("delivery_id").notNull().references(() => postClassNotificationDeliveries.id, { onDelete: "cascade" }),
  attemptNumber: integer("attempt_number").notNull(),
  provider: text("provider").notNull(),
  status: postClassNotificationStatusEnum("status").notNull(),
  providerMessageId: text("provider_message_id"),
  errorCode: text("error_code"),
  errorMessage: text("error_message"),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
}, (table) => [
  uniqueIndex("pc_notification_attempt_number_idx").on(table.deliveryId, table.attemptNumber),
  index("pc_notification_attempt_status_idx").on(table.status, table.startedAt),
]);

/** One expected class per night, including classes not yet imported or resolved. */
export const postClassReminderLedger = pgTable("post_class_reminder_ledger", {
  id: uuid("id").primaryKey().defaultRandom(),
  runId: uuid("run_id").notNull().references(() => postClassNotificationRuns.id),
  reminderDate: date("reminder_date", { mode: "string" }).notNull(),
  mode: text("mode").$type<"shadow" | "live">().notNull(),
  wiseSessionId: text("wise_session_id").notNull(),
  wiseClassId: text("wise_class_id").notNull(),
  sessionId: uuid("session_id").references(() => postClassSessions.id),
  canonicalTutorKey: text("canonical_tutor_key"),
  scheduledEndAt: timestamp("scheduled_end_at", { withTimezone: true }).notNull(),
  deadlineAt: timestamp("deadline_at", { withTimezone: true }).notNull(),
  status: text("status").notNull().default("pending"),
  reason: text("reason"),
  deliveryId: uuid("delivery_id").references(() => postClassNotificationDeliveries.id),
  lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
  sourceObservedAt: timestamp("source_observed_at", { withTimezone: true }),
  inventoryChangedAt: timestamp("inventory_changed_at", { withTimezone: true }),
  rawSession: jsonb("raw_session").$type<Record<string, unknown>>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("pc_reminder_ledger_night_session_idx").on(table.mode, table.reminderDate, table.wiseSessionId),
  index("pc_reminder_ledger_run_status_idx").on(table.runId, table.status),
  index("pc_reminder_ledger_session_idx").on(table.sessionId, table.reminderDate),
]);

/** A fenced worker lease; external sends stop before its expiry. */
export const postClassReminderWorker = pgTable("post_class_reminder_worker", {
  id: text("id").primaryKey().default("nightly"),
  leaseToken: uuid("lease_token").notNull(),
  leaseUntil: timestamp("lease_until", { withTimezone: true }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const postClassAiRuns = pgTable("post_class_ai_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  sessionId: uuid("session_id").notNull().references(() => postClassSessions.id, { onDelete: "cascade" }),
  feedbackVersionId: uuid("feedback_version_id").notNull().references(() => postClassFeedbackVersions.id, { onDelete: "cascade" }),
  status: postClassAiStatusEnum("status").notNull().default("pending"),
  triggerReasons: jsonb("trigger_reasons").$type<string[]>().notNull().default([]),
  model: text("model").notNull(),
  requestHash: text("request_hash").notNull(),
  redactionVersion: integer("redaction_version").notNull().default(1),
  startedAt: timestamp("started_at", { withTimezone: true }),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  errorMessage: text("error_message"),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("pc_ai_runs_request_hash_idx").on(table.requestHash),
  index("pc_ai_runs_session_idx").on(table.sessionId, table.createdAt),
  index("pc_ai_runs_status_idx").on(table.status, table.createdAt),
]);

export const postClassAiConcerns = pgTable("post_class_ai_concerns", {
  id: uuid("id").primaryKey().defaultRandom(),
  runId: uuid("run_id").notNull().references(() => postClassAiRuns.id, { onDelete: "cascade" }),
  dimension: text("dimension").notNull(),
  summary: text("summary").notNull(),
  confidence: doublePrecision("confidence"),
  decision: postClassConcernDecisionEnum("decision").notNull().default("pending"),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("pc_ai_concern_run_dimension_idx").on(table.runId, table.dimension),
  index("pc_ai_concern_decision_idx").on(table.decision, table.updatedAt),
]);

export const postClassAiReviews = pgTable("post_class_ai_reviews", {
  id: uuid("id").primaryKey().defaultRandom(),
  concernId: uuid("concern_id").notNull().references(() => postClassAiConcerns.id, { onDelete: "cascade" }),
  decision: postClassConcernDecisionEnum("decision").notNull(),
  note: text("note").notNull(),
  actorEmail: text("actor_email").notNull(),
  expectedVersion: integer("expected_version").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("pc_ai_reviews_concern_idx").on(table.concernId, table.createdAt),
  index("pc_ai_reviews_actor_idx").on(table.actorEmail, table.createdAt),
]);

export const postClassFinancePeriods = pgTable("post_class_finance_periods", {
  id: uuid("id").primaryKey().defaultRandom(),
  month: date("month", { mode: "string" }).notNull(),
  status: postClassFinancePeriodStatusEnum("status").notNull().default("open"),
  openedByEmail: text("opened_by_email").notNull(),
  openedAt: timestamp("opened_at", { withTimezone: true }).notNull().defaultNow(),
  closedByEmail: text("closed_by_email"),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  closeReason: text("close_reason"),
  reopenReason: text("reopen_reason"),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("pc_finance_period_month_idx").on(table.month),
  index("pc_finance_period_status_idx").on(table.status, table.month),
]);

export const postClassDeductions = pgTable("post_class_deductions", {
  id: uuid("id").primaryKey().defaultRandom(),
  sessionId: uuid("session_id").notNull().references(() => postClassSessions.id, { onDelete: "restrict" }),
  status: postClassDeductionStatusEnum("status").notNull().default("pending_review"),
  amountMinor: integer("amount_minor").notNull().default(10000),
  currency: text("currency").notNull().default("THB"),
  defaultFinanceMonth: date("default_finance_month", { mode: "string" }).notNull(),
  financePeriodId: uuid("finance_period_id").references(() => postClassFinancePeriods.id, { onDelete: "restrict" }),
  waiverCategory: text("waiver_category"),
  waiverNote: text("waiver_note"),
  decisionByEmail: text("decision_by_email"),
  decisionAt: timestamp("decision_at", { withTimezone: true }),
  processingReference: text("processing_reference"),
  processedByEmail: text("processed_by_email"),
  processedAt: timestamp("processed_at", { withTimezone: true }),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("pc_deductions_session_idx").on(table.sessionId),
  index("pc_deductions_status_idx").on(table.status, table.createdAt),
  index("pc_deductions_period_idx").on(table.financePeriodId, table.status),
]);

export const postClassDeductionActions = pgTable("post_class_deduction_actions", {
  id: uuid("id").primaryKey().defaultRandom(),
  deductionId: uuid("deduction_id").notNull().references(() => postClassDeductions.id, { onDelete: "restrict" }),
  action: text("action").notNull(),
  fromStatus: postClassDeductionStatusEnum("from_status"),
  toStatus: postClassDeductionStatusEnum("to_status").notNull(),
  amountMinor: integer("amount_minor").notNull(),
  financePeriodId: uuid("finance_period_id").references(() => postClassFinancePeriods.id, { onDelete: "restrict" }),
  waiverCategory: text("waiver_category"),
  note: text("note"),
  reference: text("reference"),
  actorEmail: text("actor_email").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
}, (table) => [
  uniqueIndex("pc_deduction_actions_idempotency_idx").on(table.idempotencyKey),
  index("pc_deduction_actions_deduction_idx").on(table.deductionId, table.occurredAt),
  index("pc_deduction_actions_actor_idx").on(table.actorEmail, table.occurredAt),
]);

export const postClassDeductionOffsets = pgTable("post_class_deduction_offsets", {
  id: uuid("id").primaryKey().defaultRandom(),
  deductionId: uuid("deduction_id").notNull().references(() => postClassDeductions.id, { onDelete: "restrict" }),
  financePeriodId: uuid("finance_period_id").notNull().references(() => postClassFinancePeriods.id, { onDelete: "restrict" }),
  amountMinor: integer("amount_minor").notNull().default(-10_000),
  currency: text("currency").notNull().default("THB"),
  reason: text("reason").notNull(),
  reference: text("reference").notNull(),
  actorEmail: text("actor_email").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("pc_deduction_offsets_deduction_idx").on(table.deductionId),
  uniqueIndex("pc_deduction_offsets_idempotency_idx").on(table.idempotencyKey),
  index("pc_deduction_offsets_period_idx").on(table.financePeriodId, table.createdAt),
]);

// ── Post-Class Feedback payout runs ─────────────────────────────────────
//
// A payout run is the 26th→25th window the tutor payout workbooks display. It is a
// selection and export window only: finance periods stay calendar-month and
// keep gating approval and month close, so one run legitimately spans two
// finance months.

export const postClassPayoutRuns = pgTable("post_class_payout_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Anchor month, `YYYY-MM-01`. The run ends on the 25th of this month. */
  anchorMonth: date("anchor_month", { mode: "string" }).notNull(),
  windowStart: date("window_start", { mode: "string" }).notNull(),
  windowEnd: date("window_end", { mode: "string" }).notNull(),
  status: postClassPayoutRunStatusEnum("status").notNull().default("draft"),
  /** A publish owns this token until it finalizes or its 15-minute lease expires. */
  leaseToken: uuid("lease_token"),
  leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
  publishingByEmail: text("publishing_by_email"),
  publishStartedAt: timestamp("publish_started_at", { withTimezone: true }),
  publishedByEmail: text("published_by_email"),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  publishAcknowledgements: jsonb("publish_acknowledgements").$type<{
    confirmed: true;
    pendingReviewDeductions: number;
    nonReadySessions: number;
    reason: string;
    actorEmail: string;
    recordedAt: string;
    policyVersion: number;
    coverage: {
      eligibleSessions: number;
      readySessions: number;
      nonReadySessions: number;
      unavailableSessions: number;
      formDriftSessions: number;
      identityReviewSessions: number;
      pendingReviewDeductions: number;
      unprovenApprovedDeductions: number;
      approvedDeductions: number;
      unmappedTutorKeys: string[];
      nullTutorKeyLines: number;
      blockingGlobalSourceIssues: number;
    };
    previewToken: string;
    sourceFingerprint: string;
    tutorFilter: string | null;
  }>(),
  /** Drive file id and link for the summary CSV, once uploaded. */
  csvFileId: text("csv_file_id"),
  csvUrl: text("csv_url"),
  csvStatus: text("csv_status").$type<"pending" | "uploaded" | "failed">().notNull().default("pending"),
  csvError: text("csv_error"),
  csvAttemptedAt: timestamp("csv_attempted_at", { withTimezone: true }),
  closedByEmail: text("closed_by_email"),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  closeReason: text("close_reason"),
  dateRollStatus: text("date_roll_status")
    .$type<"not_started" | "running" | "partial" | "completed">()
    .notNull()
    .default("not_started"),
  dateRollStartedAt: timestamp("date_roll_started_at", { withTimezone: true }),
  dateRolledAt: timestamp("date_rolled_at", { withTimezone: true }),
  dateRolledByEmail: text("date_rolled_by_email"),
  rolledToAnchorMonth: date("rolled_to_anchor_month", { mode: "string" }),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("pc_payout_runs_window_idx").on(table.windowStart, table.windowEnd),
  uniqueIndex("pc_payout_runs_anchor_idx").on(table.anchorMonth),
  index("pc_payout_runs_status_idx").on(table.status, table.windowEnd),
  index("pc_payout_runs_lease_idx").on(table.status, table.leaseExpiresAt),
  check(
    "pc_payout_runs_csv_status_check",
    sql`${table.csvStatus} in ('pending', 'uploaded', 'failed')`,
  ),
  check(
    "pc_payout_runs_date_roll_status_check",
    sql`${table.dateRollStatus} in ('not_started', 'running', 'partial', 'completed')`,
  ),
]);

/**
 * Tutor → the exact identity strings the master payout ledger uses.
 *
 * A tutor's own workbook is a `QUERY(IMPORTRANGE(...))` view filtered on these
 * strings, so a deduction only reaches them if its ledger row carries one
 * verbatim. They are copied from the ledger, never constructed — an
 * approximation produces a row that belongs to nobody.
 */
export const postClassPayoutTutorNames = pgTable("post_class_payout_tutor_names", {
  id: uuid("id").primaryKey().defaultRandom(),
  canonicalKey: text("canonical_key").notNull(),
  primaryLedgerName: text("primary_ledger_name").notNull(),
  /** A second exact ledger identity, when the tutor has one. */
  alternateLedgerName: text("alternate_ledger_name"),
  active: boolean("active").notNull().default(true),
  updatedByEmail: text("updated_by_email").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  /** Removal/replacement/activation guard; adding an alias only advances updatedAt. */
  identityChangedAt: timestamp("identity_changed_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("pc_payout_tutor_names_key_idx").on(table.canonicalKey),
  uniqueIndex("pc_payout_tutor_names_primary_idx").on(table.primaryLedgerName),
  uniqueIndex("pc_payout_tutor_names_alternate_idx")
    .on(table.alternateLedgerName)
    .where(sql`${table.alternateLedgerName} is not null`),
]);

/**
 * Superseded by `postClassPayoutTutorNames`. Deductions append to the shared
 * master ledger, so there is no per-tutor spreadsheet to address. Retained only
 * because migration 0057 created it; nothing reads or writes it.
 */
export const postClassTutorPayoutSheets = pgTable("post_class_tutor_payout_sheets", {
  id: uuid("id").primaryKey().defaultRandom(),
  canonicalKey: text("canonical_key").notNull(),
  spreadsheetId: text("spreadsheet_id").notNull(),
  sheetName: text("sheet_name").notNull(),
  /** Numeric gid, required by the insertDimension batch request. */
  sheetGid: integer("sheet_gid").notNull(),
  active: boolean("active").notNull().default(true),
  updatedByEmail: text("updated_by_email").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("pc_tutor_payout_sheets_key_idx").on(table.canonicalKey),
  index("pc_tutor_payout_sheets_active_idx").on(table.active, table.canonicalKey),
]);

/**
 * One line per deduction per run. `writeStatus` is what makes re-pressing
 * Publish safe: a line already `written` is skipped rather than inserted
 * into the tutor's sheet a second time.
 */
export const postClassPayoutRunLines = pgTable("post_class_payout_run_lines", {
  id: uuid("id").primaryKey().defaultRandom(),
  runId: uuid("run_id").notNull().references(() => postClassPayoutRuns.id, { onDelete: "cascade" }),
  deductionId: uuid("deduction_id").notNull().references(() => postClassDeductions.id, { onDelete: "restrict" }),
  sessionId: uuid("session_id").notNull().references(() => postClassSessions.id, { onDelete: "restrict" }),
  lineKind: text("line_kind").$type<"deduction">().notNull().default("deduction"),
  /** Stable business identity, e.g. `deduction:<deduction uuid>`. */
  sourceIdentity: text("source_identity").notNull(),
  /** Stable signature written into the dedicated tab's Session name cell. */
  rowSignature: text("row_signature").notNull(),
  canonicalTutorKey: text("canonical_tutor_key"),
  tutorName: text("tutor_name"),
  wiseSessionId: text("wise_session_id").notNull(),
  className: text("class_name"),
  studentNames: jsonb("student_names").$type<string[]>().notNull().default([]),
  scheduledStartAt: timestamp("scheduled_start_at", { withTimezone: true }).notNull(),
  scheduledEndAt: timestamp("scheduled_end_at", { withTimezone: true }).notNull(),
  deadlineAt: timestamp("deadline_at", { withTimezone: true }).notNull(),
  tutorSubmittedAt: timestamp("tutor_submitted_at", { withTimezone: true }),
  /** 1 = historical non-auto events; 2 = non-auto TEACHER/ADMIN events. */
  submissionEvidenceVersion: integer("submission_evidence_version").notNull().default(2),
  /** Signed minor units: deductions are negative; corrections are separate positive rows. */
  amountMinor: integer("amount_minor").notNull(),
  currency: text("currency").notNull().default("THB"),
  financeMonth: date("finance_month", { mode: "string" }),
  reason: text("reason").notNull().default(""),
  matchStatus: postClassPayoutMatchStatusEnum("match_status").notNull().default("pending"),
  spreadsheetId: text("spreadsheet_id"),
  sheetName: text("sheet_name"),
  matchedRowNumber: integer("matched_row_number"),
  insertedRowNumber: integer("inserted_row_number"),
  /**
   * Durable hash of the raw anchor's A:H cells (`computeSourceAnchorFingerprint`).
   * Row numbers move whenever Finance re-pastes the source export; this
   * survives that, giving `planDedicatedAppends` an O(1) claim lookup instead
   * of a re-match search. Null for rows written before this column existed.
   */
  sourceAnchorFingerprint: text("source_anchor_fingerprint"),
  writeStatus: postClassPayoutWriteStatusEnum("write_status").notNull().default("pending"),
  /** The publish lease which most recently claimed this line. */
  passToken: uuid("pass_token"),
  writeError: text("write_error"),
  writtenAt: timestamp("written_at", { withTimezone: true }),
  /** A no-longer-approved line is retained for audit but is not a close blocker. */
  retiredAt: timestamp("retired_at", { withTimezone: true }),
  retiredReason: text("retired_reason"),
  idempotencyKey: text("idempotency_key").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("pc_payout_run_lines_idempotency_idx").on(table.idempotencyKey),
  uniqueIndex("pc_payout_run_lines_source_identity_idx").on(table.sourceIdentity),
  uniqueIndex("pc_payout_run_lines_row_signature_idx").on(table.rowSignature),
  index("pc_payout_run_lines_run_status_idx").on(table.runId, table.writeStatus),
  index("pc_payout_run_lines_tutor_idx").on(table.runId, table.canonicalTutorKey),
  check("pc_payout_run_lines_kind_check", sql`${table.lineKind} = 'deduction'`),
  check("pc_payout_run_lines_signed_check", sql`${table.amountMinor} < 0`),
  check("pc_payout_run_lines_evidence_check", sql`${table.submissionEvidenceVersion} in (1, 2)`),
]);

/**
 * Append-only positive correction obligations created when finance waives or
 * reverses a deduction after its negative row has already landed.
 */
export const postClassPayoutAdjustments = pgTable("post_class_payout_adjustments", {
  id: uuid("id").primaryKey().defaultRandom(),
  deductionId: uuid("deduction_id").notNull().references(() => postClassDeductions.id, { onDelete: "restrict" }),
  sourceLineId: uuid("source_line_id").references(() => postClassPayoutRunLines.id, { onDelete: "restrict" }),
  runId: uuid("run_id").references(() => postClassPayoutRuns.id, { onDelete: "set null" }),
  kind: text("kind").$type<"waiver" | "reversal">().notNull(),
  /**
   * `superseded` is terminal: the correction was applied to the ledger
   * outside the system (INC-260829 manual sheet fix), so no pass may ever
   * append it, and it does not block run close.
   */
  status: text("status").$type<"pending" | "written" | "failed" | "exception" | "superseded">().notNull().default("pending"),
  /** Positive signed minor units which compensate the original negative row. */
  amountMinor: integer("amount_minor").notNull().default(10_000),
  currency: text("currency").notNull().default("THB"),
  reason: text("reason").notNull(),
  actorEmail: text("actor_email").notNull(),
  sourceIdentity: text("source_identity").notNull(),
  rowSignature: text("row_signature").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  passToken: uuid("pass_token"),
  sheetRowNumber: integer("sheet_row_number"),
  writeError: text("write_error"),
  writtenAt: timestamp("written_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("pc_payout_adjustments_idempotency_idx").on(table.idempotencyKey),
  uniqueIndex("pc_payout_adjustments_source_identity_idx").on(table.sourceIdentity),
  uniqueIndex("pc_payout_adjustments_row_signature_idx").on(table.rowSignature),
  index("pc_payout_adjustments_deduction_idx").on(table.deductionId, table.status),
  index("pc_payout_adjustments_run_idx").on(table.runId, table.status),
  check("pc_payout_adjustments_kind_check", sql`${table.kind} in ('waiver', 'reversal')`),
  check(
    "pc_payout_adjustments_status_check",
    sql`${table.status} in ('pending', 'written', 'failed', 'exception', 'superseded')`,
  ),
  check("pc_payout_adjustments_amount_check", sql`${table.amountMinor} > 0`),
]);

/** Durable, finance-owned blockers raised while a run is prepared or written. */
export const postClassPayoutExceptions = pgTable("post_class_payout_exceptions", {
  id: uuid("id").primaryKey().defaultRandom(),
  runId: uuid("run_id").notNull().references(() => postClassPayoutRuns.id, { onDelete: "cascade" }),
  deductionId: uuid("deduction_id").references(() => postClassDeductions.id, { onDelete: "restrict" }),
  adjustmentId: uuid("adjustment_id").references(() => postClassPayoutAdjustments.id, { onDelete: "restrict" }),
  kind: text("kind").notNull(),
  status: text("status").$type<"open" | "resolved">().notNull().default("open"),
  sourceIdentity: text("source_identity").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  reason: text("reason").notNull(),
  resolutionNote: text("resolution_note"),
  resolutionReference: text("resolution_reference"),
  resolvedByEmail: text("resolved_by_email"),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("pc_payout_exceptions_run_idx").on(table.runId, table.status),
  index("pc_payout_exceptions_deduction_idx").on(table.deductionId, table.status),
  index("pc_payout_exceptions_adjustment_idx").on(table.adjustmentId, table.status),
  uniqueIndex("pc_payout_exceptions_source_identity_idx").on(table.sourceIdentity),
  uniqueIndex("pc_payout_exceptions_idempotency_idx").on(table.idempotencyKey),
  check("pc_payout_exceptions_status_check", sql`${table.status} in ('open', 'resolved')`),
]);

/** One audited attempt to roll every tutor workbook to the next 26→25 window. */
export const postClassPayoutRollRuns = pgTable("post_class_payout_roll_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  payoutRunId: uuid("payout_run_id").notNull().references(() => postClassPayoutRuns.id, { onDelete: "restrict" }),
  targetAnchorMonth: date("target_anchor_month", { mode: "string" }).notNull(),
  targetWindowStart: date("target_window_start", { mode: "string" }).notNull(),
  targetWindowEnd: date("target_window_end", { mode: "string" }).notNull(),
  manifestHash: text("manifest_hash").notNull(),
  status: text("status")
    .$type<"running" | "partial" | "completed" | "failed">()
    .notNull()
    .default("running"),
  leaseToken: uuid("lease_token").notNull(),
  leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }).notNull(),
  startedByEmail: text("started_by_email").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  totalWorkbooks: integer("total_workbooks").notNull().default(0),
  succeededWorkbooks: integer("succeeded_workbooks").notNull().default(0),
  failedWorkbooks: integer("failed_workbooks").notNull().default(0),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("pc_payout_roll_runs_source_idx").on(table.payoutRunId),
  index("pc_payout_roll_runs_status_idx").on(table.status, table.leaseExpiresAt),
  check(
    "pc_payout_roll_runs_status_check",
    sql`${table.status} in ('running', 'partial', 'completed', 'failed')`,
  ),
]);

/** One CAS-fenced workbook outcome inside a date-roll attempt. */
export const postClassPayoutRollOutcomes = pgTable("post_class_payout_roll_outcomes", {
  id: uuid("id").primaryKey().defaultRandom(),
  rollRunId: uuid("roll_run_id").notNull().references(() => postClassPayoutRollRuns.id, { onDelete: "cascade" }),
  workbookId: text("workbook_id").notNull(),
  workbookName: text("workbook_name").notNull(),
  canonicalTutorKey: text("canonical_tutor_key"),
  status: text("status")
    .$type<"pending" | "already_target" | "verified" | "failed">()
    .notNull()
    .default("pending"),
  beforeStartSerial: doublePrecision("before_start_serial"),
  beforeEndSerial: doublePrecision("before_end_serial"),
  afterStartSerial: doublePrecision("after_start_serial"),
  afterEndSerial: doublePrecision("after_end_serial"),
  previousWindowStart: date("previous_window_start", { mode: "string" }),
  previousWindowEnd: date("previous_window_end", { mode: "string" }),
  appliedWindowStart: date("applied_window_start", { mode: "string" }),
  appliedWindowEnd: date("applied_window_end", { mode: "string" }),
  error: text("error"),
  attemptedAt: timestamp("attempted_at", { withTimezone: true }),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("pc_payout_roll_outcomes_workbook_idx").on(table.rollRunId, table.workbookId),
  index("pc_payout_roll_outcomes_status_idx").on(table.rollRunId, table.status),
  check(
    "pc_payout_roll_outcomes_status_check",
    sql`${table.status} in ('pending', 'already_target', 'verified', 'failed')`,
  ),
]);

// University admissions case management (design: docs/casemanagementsystem_design.md §3).
// 25 tables, prefix admissions_. `wiseStudentKey` and `unitId` are plain
// soft-reference columns — never FKs to Wise/snapshot or ipeds_* tables.
// User-facing tables carry a soft-delete `deletedAt`; admissions_audit_log
// is append-only (createdAt only, no UPDATE/DELETE code path).

export const admissionsCohorts = pgTable("admissions_cohorts", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  graduationYear: integer("graduation_year").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("admissions_cohorts_name_idx").on(table.name),
  index("admissions_cohorts_grad_year_idx").on(table.graduationYear),
]);

export const admissionsStudents = pgTable("admissions_students", {
  id: uuid("id").primaryKey().defaultRandom(),
  fullName: text("full_name").notNull(),
  preferredName: text("preferred_name"),
  studentEmail: text("student_email").notNull(),
  phone: text("phone"),
  school: text("school"),
  schoolCounselor: text("school_counselor"),
  cohortId: uuid("cohort_id").notNull().references(() => admissionsCohorts.id),
  wiseStudentKey: text("wise_student_key"),
  externalLinks: jsonb("external_links").$type<Record<string, unknown>>().notNull().default({}),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("admissions_students_cohort_idx").on(table.cohortId),
  index("admissions_students_email_idx").on(table.studentEmail),
]);

export const admissionsCases = pgTable("admissions_cases", {
  id: uuid("id").primaryKey().defaultRandom(),
  studentId: uuid("student_id").notNull().references(() => admissionsStudents.id),
  cohortId: uuid("cohort_id").notNull().references(() => admissionsCohorts.id),
  status: admissionsCaseStatusEnum("status").notNull().default("active"),
  statusChangedAt: timestamp("status_changed_at", { withTimezone: true }).notNull().defaultNow(),
  committedListItemId: uuid("committed_list_item_id"),
  driveFolder: text("drive_folder"),
  // Family access is opt-in per case. Opening/closing is an audited staff
  // action in the admissions domain; these columns preserve who opened it.
  familyPortalOpen: boolean("family_portal_open").notNull().default(false),
  familyPortalOpenedAt: timestamp("family_portal_opened_at", { withTimezone: true }),
  familyPortalOpenedByEmail: text("family_portal_opened_by_email"),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  // One live case per student (design §3: partial unique on studentId).
  uniqueIndex("admissions_cases_live_student_idx")
    .on(table.studentId)
    .where(sql`${table.status} IN ('active', 'committed')`),
  index("admissions_cases_cohort_status_idx").on(table.cohortId, table.status),
  index("admissions_cases_student_idx").on(table.studentId),
]);

export const admissionsCaseMembers = pgTable("admissions_case_members", {
  id: uuid("id").primaryKey().defaultRandom(),
  caseId: uuid("case_id").notNull().references(() => admissionsCases.id),
  email: text("email").notNull(),
  role: admissionsMemberRoleEnum("role").notNull(),
  status: admissionsMemberStatusEnum("status").notNull().default("invited"),
  invitedAt: timestamp("invited_at", { withTimezone: true }),
  activatedAt: timestamp("activated_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  addedByEmail: text("added_by_email"),
  // Per-category notification downgrades (null = all defaults). Absent key =
  // default tier; deadline reminders are never downgradable (CM-112), so they
  // have no key here.
  notificationPrefs: jsonb("notification_prefs").$type<{
    announcements?: "digest" | "off";
    tasks?: "digest" | "off";
    comments?: "digest" | "off";
  }>(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("admissions_case_members_case_email_idx").on(table.caseId, table.email),
  index("admissions_case_members_email_status_idx").on(table.email, table.status),
  index("admissions_case_members_case_status_idx").on(table.caseId, table.status),
]);

export const admissionsCounselors = pgTable("admissions_counselors", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull(),
  name: text("name").notNull(),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("admissions_counselors_email_idx").on(table.email),
]);

export const admissionsChecklistTemplates = pgTable("admissions_checklist_templates", {
  id: uuid("id").primaryKey().defaultRandom(),
  cohortId: uuid("cohort_id").notNull().references(() => admissionsCohorts.id),
  version: integer("version").notNull(),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  name: text("name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("admissions_checklist_templates_cohort_version_idx").on(table.cohortId, table.version),
]);

export const admissionsTemplateItems = pgTable("admissions_template_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  templateId: uuid("template_id").notNull().references(() => admissionsChecklistTemplates.id),
  itemKey: text("item_key").notNull(),
  phase: text("phase").notNull(),
  title: text("title").notNull(),
  description: text("description"),
  defaultOwner: admissionsTaskOwnerEnum("default_owner").notNull().default("student"),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("admissions_template_items_template_sort_idx").on(table.templateId, table.sortOrder),
  index("admissions_template_items_template_key_idx").on(table.templateId, table.itemKey),
]);

export const admissionsCaseTasks = pgTable("admissions_case_tasks", {
  id: uuid("id").primaryKey().defaultRandom(),
  caseId: uuid("case_id").notNull().references(() => admissionsCases.id),
  templateId: uuid("template_id"),
  templateVersion: integer("template_version"),
  itemKey: text("item_key"),
  phase: text("phase").notNull(),
  title: text("title").notNull(),
  description: text("description"),
  owner: admissionsTaskOwnerEnum("owner").notNull(),
  status: admissionsTaskStatusEnum("status").notNull().default("not_started"),
  dueDate: date("due_date", { mode: "string" }),
  verifiedByEmail: text("verified_by_email"),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
  recurrence: jsonb("recurrence").$type<Record<string, unknown>>(),
  sortOrder: integer("sort_order").notNull().default(0),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("admissions_case_tasks_case_status_idx").on(table.caseId, table.status),
  index("admissions_case_tasks_case_due_idx").on(table.caseId, table.dueDate),
]);

export const admissionsCaseMeetings = pgTable("admissions_case_meetings", {
  id: uuid("id").primaryKey().defaultRandom(),
  caseId: uuid("case_id").notNull().references(() => admissionsCases.id),
  meetingDate: date("meeting_date", { mode: "string" }).notNull(),
  mode: text("mode"),
  attendees: jsonb("attendees").$type<string[]>().notNull().default([]),
  notes: text("notes"),
  nextMeetingDate: date("next_meeting_date", { mode: "string" }),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("admissions_case_meetings_case_date_idx").on(table.caseId, table.meetingDate),
]);

export const admissionsCollegeListItems = pgTable("admissions_college_list_items", {
  id: uuid("id").primaryKey().defaultRandom(),
  caseId: uuid("case_id").notNull().references(() => admissionsCases.id),
  // Soft reference into ipeds_institutions (dataYear, unitId) — never an FK.
  unitId: integer("unit_id"),
  instName: text("inst_name").notNull(),
  city: text("city"),
  stateAbbr: text("state_abbr"),
  country: text("country").notNull(),
  isManual: boolean("is_manual").notNull().default(false),
  round: admissionsAppRoundEnum("round").notNull(),
  deadline: date("deadline", { mode: "string" }),
  appStatus: admissionsAppStatusEnum("app_status").notNull().default("researching"),
  category: admissionsCollegeCategoryEnum("category").notNull().default("unset"),
  firstChoiceMajor: text("first_choice_major"),
  secondChoiceMajor: text("second_choice_major"),
  admissionsUrl: text("admissions_url"),
  portalUrl: text("portal_url"),
  aidOffered: numeric("aid_offered"),
  aidNotes: text("aid_notes"),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("admissions_college_list_items_case_idx").on(table.caseId),
  index("admissions_college_list_items_case_deadline_idx").on(table.caseId, table.deadline),
  index("admissions_college_list_items_unit_idx").on(table.unitId),
]);

export const admissionsCollegeResearch = pgTable("admissions_college_research", {
  id: uuid("id").primaryKey().defaultRandom(),
  listItemId: uuid("list_item_id").notNull().references(() => admissionsCollegeListItems.id),
  fitRating: integer("fit_rating"),
  sources: jsonb("sources").$type<Array<Record<string, unknown>>>().notNull().default([]),
  campusVisitDate: date("campus_visit_date", { mode: "string" }),
  campusVisitNotes: text("campus_visit_notes"),
  academicNotes: text("academic_notes"),
  opportunities: text("opportunities"),
  questions: text("questions"),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check(
    "admissions_college_research_fit_rating_check",
    sql`${table.fitRating} IS NULL OR (${table.fitRating} >= 1 AND ${table.fitRating} <= 5)`,
  ),
  uniqueIndex("admissions_college_research_list_item_idx").on(table.listItemId),
]);

export const admissionsInterestEvents = pgTable("admissions_interest_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  listItemId: uuid("list_item_id").notNull().references(() => admissionsCollegeListItems.id),
  type: text("type").notNull(),
  eventDate: date("event_date", { mode: "string" }).notNull(),
  notes: text("notes"),
  actorEmail: text("actor_email").notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("admissions_interest_events_item_date_idx").on(table.listItemId, table.eventDate),
]);

export const admissionsCollegeRequirements = pgTable("admissions_college_requirements", {
  id: uuid("id").primaryKey().defaultRandom(),
  listItemId: uuid("list_item_id").notNull().references(() => admissionsCollegeListItems.id),
  kind: text("kind").notNull(),
  title: text("title").notNull(),
  status: admissionsTaskStatusEnum("status").notNull().default("not_started"),
  owner: admissionsTaskOwnerEnum("owner").notNull().default("student"),
  dueDate: date("due_date", { mode: "string" }),
  required: boolean("required").notNull().default(true),
  sourceUrl: text("source_url"),
  notes: text("notes"),
  sortOrder: integer("sort_order").notNull().default(0),
  verifiedByEmail: text("verified_by_email"),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("admissions_college_requirements_item_sort_idx").on(table.listItemId, table.sortOrder),
  index("admissions_college_requirements_item_due_idx").on(table.listItemId, table.dueDate),
]);

export const admissionsFinancialAidOffers = pgTable("admissions_financial_aid_offers", {
  id: uuid("id").primaryKey().defaultRandom(),
  listItemId: uuid("list_item_id").notNull().references(() => admissionsCollegeListItems.id),
  currency: text("currency").notNull().default("USD"),
  awardYear: integer("award_year").notNull(),
  costBreakdown: jsonb("cost_breakdown").$type<Record<string, number | null>>().notNull().default({}),
  giftAidBreakdown: jsonb("gift_aid_breakdown").$type<Record<string, number | null>>().notNull().default({}),
  loanBreakdown: jsonb("loan_breakdown").$type<Record<string, number | null>>().notNull().default({}),
  workStudyAmount: numeric("work_study_amount"),
  netCost: numeric("net_cost"),
  remainingBalance: numeric("remaining_balance"),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("admissions_financial_aid_offers_list_item_idx").on(table.listItemId),
]);

export const admissionsScholarships = pgTable("admissions_scholarships", {
  id: uuid("id").primaryKey().defaultRandom(),
  caseId: uuid("case_id").notNull().references(() => admissionsCases.id),
  listItemId: uuid("list_item_id").references(() => admissionsCollegeListItems.id),
  name: text("name").notNull(),
  provider: text("provider"),
  url: text("url"),
  requirements: text("requirements"),
  deadline: date("deadline", { mode: "string" }),
  status: text("status").notNull().default("researching"),
  outcome: text("outcome"),
  offeredAmount: numeric("offered_amount"),
  notes: text("notes"),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("admissions_scholarships_case_deadline_idx").on(table.caseId, table.deadline),
  index("admissions_scholarships_list_item_idx").on(table.listItemId),
]);

export const admissionsApplicationEvents = pgTable("admissions_application_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  listItemId: uuid("list_item_id").notNull().references(() => admissionsCollegeListItems.id),
  event: admissionsDecisionEventEnum("event").notNull(),
  eventDate: date("event_date", { mode: "string" }).notNull(),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("admissions_application_events_item_date_idx").on(table.listItemId, table.eventDate),
]);

export const admissionsRecommenders = pgTable("admissions_recommenders", {
  id: uuid("id").primaryKey().defaultRandom(),
  caseId: uuid("case_id").notNull().references(() => admissionsCases.id),
  name: text("name").notNull(),
  roleSubject: text("role_subject"),
  contact: text("contact"),
  askStatus: admissionsRecStatusEnum("ask_status").notNull().default("planned"),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("admissions_recommenders_case_idx").on(table.caseId),
]);

export const admissionsRecommenderColleges = pgTable("admissions_recommender_colleges", {
  id: uuid("id").primaryKey().defaultRandom(),
  recommenderId: uuid("recommender_id").notNull().references(() => admissionsRecommenders.id),
  listItemId: uuid("list_item_id").notNull().references(() => admissionsCollegeListItems.id),
  submitted: boolean("submitted").notNull().default(false),
  submittedAt: timestamp("submitted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("admissions_recommender_colleges_rec_item_idx").on(table.recommenderId, table.listItemId),
  index("admissions_recommender_colleges_item_idx").on(table.listItemId),
]);

export const admissionsCollegeDocs = pgTable("admissions_college_docs", {
  id: uuid("id").primaryKey().defaultRandom(),
  listItemId: uuid("list_item_id").notNull().references(() => admissionsCollegeListItems.id),
  docType: text("doc_type").notNull(),
  testSittingId: uuid("test_sitting_id"),
  sent: boolean("sent").notNull().default(false),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("admissions_college_docs_item_type_idx").on(table.listItemId, table.docType),
]);

export const admissionsEssays = pgTable("admissions_essays", {
  id: uuid("id").primaryKey().defaultRandom(),
  caseId: uuid("case_id").notNull().references(() => admissionsCases.id),
  listItemId: uuid("list_item_id"),
  prompt: text("prompt").notNull(),
  status: admissionsEssayStatusEnum("status").notNull().default("not_started"),
  counselorStage: admissionsEssayStatusEnum("counselor_stage"),
  deadline: date("deadline", { mode: "string" }),
  driveUrl: text("drive_url"),
  sharedWithFamily: boolean("shared_with_family").notNull().default(false),
  lastStudentUpdateAt: timestamp("last_student_update_at", { withTimezone: true }),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("admissions_essays_case_status_idx").on(table.caseId, table.status),
]);

export const admissionsEssayPromptCatalog = pgTable("admissions_essay_prompt_catalog", {
  id: uuid("id").primaryKey().defaultRandom(),
  unitId: integer("unit_id"),
  institution: text("institution").notNull(),
  program: text("program").notNull().default(""),
  cycle: text("cycle").notNull(),
  promptKey: text("prompt_key").notNull(),
  prompt: text("prompt").notNull(),
  wordLimit: integer("word_limit"),
  required: boolean("required").notNull().default(true),
  sourceUrl: text("source_url"),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
  verifiedByEmail: text("verified_by_email"),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check(
    "admissions_essay_prompt_catalog_word_limit_check",
    sql`${table.wordLimit} IS NULL OR ${table.wordLimit} > 0`,
  ),
  uniqueIndex("admissions_essay_prompt_catalog_identity_idx")
    .on(table.institution, table.program, table.cycle, table.promptKey),
  index("admissions_essay_prompt_catalog_unit_cycle_idx").on(table.unitId, table.cycle),
]);

export const admissionsActivities = pgTable("admissions_activities", {
  id: uuid("id").primaryKey().defaultRandom(),
  caseId: uuid("case_id").notNull().references(() => admissionsCases.id),
  name: text("name").notNull(),
  fullDescription: text("full_description"),
  commonApp: jsonb("common_app").$type<Record<string, unknown>>(),
  uc: jsonb("uc").$type<Record<string, unknown>>(),
  commonAppRank: integer("common_app_rank"),
  sortOrder: integer("sort_order").notNull().default(0),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("admissions_activities_case_sort_idx").on(table.caseId, table.sortOrder),
]);

export const admissionsAwards = pgTable("admissions_awards", {
  id: uuid("id").primaryKey().defaultRandom(),
  caseId: uuid("case_id").notNull().references(() => admissionsCases.id),
  title: text("title").notNull(),
  organization: text("organization"),
  gradeLevels: jsonb("grade_levels").$type<string[]>().notNull().default([]),
  recognitionLevels: jsonb("recognition_levels").$type<string[]>().notNull().default([]),
  awardDate: date("award_date", { mode: "string" }),
  commonAppRank: integer("common_app_rank"),
  ucEligibilityNarrative: text("uc_eligibility_narrative"),
  ucAchievementNarrative: text("uc_achievement_narrative"),
  internalNotes: text("internal_notes"),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check(
    "admissions_awards_common_app_rank_check",
    sql`${table.commonAppRank} IS NULL OR (${table.commonAppRank} >= 1 AND ${table.commonAppRank} <= 5)`,
  ),
  check(
    "admissions_awards_uc_eligibility_length_check",
    sql`${table.ucEligibilityNarrative} IS NULL OR char_length(${table.ucEligibilityNarrative}) <= 250`,
  ),
  check(
    "admissions_awards_uc_achievement_length_check",
    sql`${table.ucAchievementNarrative} IS NULL OR char_length(${table.ucAchievementNarrative}) <= 350`,
  ),
  uniqueIndex("admissions_awards_case_common_app_rank_idx")
    .on(table.caseId, table.commonAppRank)
    .where(sql`${table.deletedAt} IS NULL AND ${table.commonAppRank} IS NOT NULL`),
  index("admissions_awards_case_date_idx").on(table.caseId, table.awardDate),
]);

export const admissionsTestSittings = pgTable("admissions_test_sittings", {
  id: uuid("id").primaryKey().defaultRandom(),
  caseId: uuid("case_id").notNull().references(() => admissionsCases.id),
  testType: admissionsTestTypeEnum("test_type").notNull(),
  testDate: date("test_date", { mode: "string" }).notNull(),
  registrationDeadline: date("registration_deadline", { mode: "string" }),
  lateRegistrationDeadline: date("late_registration_deadline", { mode: "string" }),
  status: admissionsTestSittingStatusEnum("status").notNull().default("planned"),
  subject: text("subject"),
  targetScore: text("target_score").notNull().default(""),
  actualScore: text("actual_score"),
  scoreDetails: jsonb("score_details").$type<Record<string, unknown>>(),
  scoreReleasedToParent: boolean("score_released_to_parent").notNull().default(false),
  accommodations: text("accommodations"),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("admissions_test_sittings_case_date_idx").on(table.caseId, table.testDate),
]);

export const admissionsAcademicRecords = pgTable("admissions_academic_records", {
  id: uuid("id").primaryKey().defaultRandom(),
  caseId: uuid("case_id").notNull().references(() => admissionsCases.id),
  system: text("system").notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
  effectiveDate: date("effective_date", { mode: "string" }).notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("admissions_academic_records_case_system_idx").on(table.caseId, table.system),
  uniqueIndex("admissions_academic_records_case_system_date_idx")
    .on(table.caseId, table.system, table.effectiveDate)
    .where(sql`${table.deletedAt} IS NULL`),
]);

export const admissionsNotes = pgTable("admissions_notes", {
  id: uuid("id").primaryKey().defaultRandom(),
  caseId: uuid("case_id").notNull().references(() => admissionsCases.id),
  authorEmail: text("author_email").notNull(),
  body: text("body").notNull(),
  // NOT NULL with no default — the UI must force an explicit visibility choice.
  visibility: admissionsNoteVisibilityEnum("visibility").notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("admissions_notes_case_created_idx").on(table.caseId, table.createdAt),
  index("admissions_notes_case_visibility_idx").on(table.caseId, table.visibility),
]);

export const admissionsAnnouncements = pgTable("admissions_announcements", {
  id: uuid("id").primaryKey().defaultRandom(),
  cohortId: uuid("cohort_id"),
  caseId: uuid("case_id"),
  title: text("title").notNull(),
  body: text("body").notNull(),
  authorEmail: text("author_email").notNull(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  // Exactly one target: cohort broadcast XOR case-scoped announcement.
  check(
    "admissions_announcements_target_check",
    sql`(${table.cohortId} IS NULL) <> (${table.caseId} IS NULL)`,
  ),
  index("admissions_announcements_cohort_idx").on(table.cohortId),
  index("admissions_announcements_case_idx").on(table.caseId),
]);

export const admissionsResources = pgTable("admissions_resources", {
  id: uuid("id").primaryKey().defaultRandom(),
  topic: text("topic").notNull(),
  title: text("title").notNull(),
  url: text("url").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("admissions_resources_topic_sort_idx").on(table.topic, table.sortOrder),
]);

export const admissionsSelfReportSections = pgTable("admissions_self_report_sections", {
  id: uuid("id").primaryKey().defaultRandom(),
  caseId: uuid("case_id").notNull().references(() => admissionsCases.id),
  sectionKey: text("section_key").notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
  state: admissionsSubmissionStateEnum("state").notNull().default("draft"),
  sharedWithFamily: boolean("shared_with_family").notNull().default(false),
  submittedAt: timestamp("submitted_at", { withTimezone: true }),
  reviewedByEmail: text("reviewed_by_email"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  // One row per section per case — autosave upserts against this key.
  uniqueIndex("admissions_self_report_sections_case_key_idx").on(table.caseId, table.sectionKey),
]);

export const admissionsAuditLog = pgTable("admissions_audit_log", {
  id: uuid("id").primaryKey().defaultRandom(),
  caseId: uuid("case_id").references(() => admissionsCases.id),
  actorEmail: text("actor_email").notNull(),
  actorRole: text("actor_role").notNull(),
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id").notNull(),
  action: text("action").notNull(),
  diff: jsonb("diff").$type<Record<string, { old: unknown; new: unknown }>>(),
  // Append-only: no updatedAt, no UPDATE/DELETE code path.
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("admissions_audit_log_case_created_idx").on(table.caseId, table.createdAt),
  index("admissions_audit_log_entity_idx").on(table.entityType, table.entityId),
]);

export const admissionsNotificationLog = pgTable("admissions_notification_log", {
  id: uuid("id").primaryKey().defaultRandom(),
  caseId: uuid("case_id").references(() => admissionsCases.id),
  recipientEmail: text("recipient_email").notNull(),
  // deadline_reminder | direct_message | digest | invite | announcement
  category: text("category").notNull(),
  // interrupt | batch
  tier: text("tier").notNull(),
  subject: text("subject").notNull(),
  resendEmailId: text("resend_email_id"),
  dedupeKey: text("dedupe_key"),
  sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("admissions_notification_log_recipient_sent_idx").on(table.recipientEmail, table.sentAt),
  // Partial unique: dedupe keyed sends exactly once; keyless rows unconstrained.
  uniqueIndex("admissions_notification_log_dedupe_key_idx")
    .on(table.dedupeKey)
    .where(sql`${table.dedupeKey} IS NOT NULL`),
]);

export const admissionsNotificationOutbox = pgTable("admissions_notification_outbox", {
  id: uuid("id").primaryKey().defaultRandom(),
  caseId: uuid("case_id").references(() => admissionsCases.id),
  memberId: uuid("member_id").references(() => admissionsCaseMembers.id),
  recipientEmail: text("recipient_email").notNull(),
  category: text("category").notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
  dedupeKey: text("dedupe_key").notNull(),
  status: admissionsNotificationOutboxStatusEnum("status").notNull().default("pending"),
  attemptCount: integer("attempt_count").notNull().default(0),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
  lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  providerMessageId: text("provider_message_id"),
  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("admissions_notification_outbox_dedupe_key_idx").on(table.dedupeKey),
  index("admissions_notification_outbox_delivery_idx")
    .on(table.status, table.nextAttemptAt),
  index("admissions_notification_outbox_case_idx").on(table.caseId),
]);

export const admissionsNotificationRuns = pgTable("admissions_notification_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  status: syncStatusEnum("status").notNull().default("running"),
  // daily | weekly
  runType: text("run_type").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  sentCount: integer("sent_count").notNull().default(0),
  skippedCount: integer("skipped_count").notNull().default(0),
  errorSummary: text("error_summary"),
}, (table) => [
  uniqueIndex("admissions_notification_runs_single_running_idx")
    .on(table.status)
    .where(sql`${table.status} = 'running'`),
  index("admissions_notification_runs_status_started_idx").on(table.status, table.startedAt),
]);

export const admissionsImportRuns = pgTable("admissions_import_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  caseId: uuid("case_id").notNull().references(() => admissionsCases.id),
  spreadsheetId: text("spreadsheet_id").notNull(),
  spreadsheetUrl: text("spreadsheet_url").notNull(),
  sourceFingerprint: text("source_fingerprint").notNull(),
  status: text("status").notNull().default("preview"),
  conflictPolicy: text("conflict_policy"),
  sourceMetadata: jsonb("source_metadata").$type<Record<string, unknown>>().notNull().default({}),
  summary: jsonb("summary").$type<Record<string, unknown>>().notNull().default({}),
  createdByEmail: text("created_by_email").notNull(),
  committedAt: timestamp("committed_at", { withTimezone: true }),
  failedAt: timestamp("failed_at", { withTimezone: true }),
  errorSummary: text("error_summary"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("admissions_import_runs_source_fingerprint_idx")
    .on(table.caseId, table.spreadsheetId, table.sourceFingerprint),
  index("admissions_import_runs_case_created_idx").on(table.caseId, table.createdAt),
]);

export const admissionsImportIssues = pgTable("admissions_import_issues", {
  id: uuid("id").primaryKey().defaultRandom(),
  runId: uuid("run_id").notNull().references(() => admissionsImportRuns.id),
  severity: text("severity").notNull(),
  code: text("code").notNull(),
  sheetName: text("sheet_name"),
  sourceRef: text("source_ref"),
  message: text("message").notNull(),
  details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
  resolution: text("resolution"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("admissions_import_issues_run_severity_idx").on(table.runId, table.severity),
]);

export const admissionsImportMappings = pgTable("admissions_import_mappings", {
  id: uuid("id").primaryKey().defaultRandom(),
  runId: uuid("run_id").notNull().references(() => admissionsImportRuns.id),
  sourceType: text("source_type").notNull(),
  sourceKey: text("source_key").notNull(),
  targetType: text("target_type").notNull(),
  targetId: text("target_id").notNull(),
  sourceValueFingerprint: text("source_value_fingerprint"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("admissions_import_mappings_source_idx")
    .on(table.runId, table.sourceType, table.sourceKey),
  index("admissions_import_mappings_target_idx").on(table.targetType, table.targetId),
]);

// ── Student monthly schedule (parent-facing) ────────────────────────────

/**
 * Capability tokens for the public `/schedule/{token}` parent view. Only the
 * SHA-256 hash is stored (same discipline as `line_oa_resolver_runs`), so a
 * database read cannot reconstruct a live link. A row grants read access to
 * exactly one (studentKey, monthKey) pair and is expiring + revocable.
 */
export const studentScheduleLinks = pgTable("student_schedule_links", {
  id: uuid("id").primaryKey().defaultRandom(),
  tokenHash: text("token_hash").notNull(),
  studentKey: text("student_key").notNull(),
  wiseStudentId: text("wise_student_id").notNull(),
  studentName: text("student_name").notNull(),
  monthKey: text("month_key").notNull(),
  createdByEmail: text("created_by_email"),
  createdByLineUserId: text("created_by_line_user_id"),
  sentToLineUserId: text("sent_to_line_user_id"),
  // Set instead of sentToLineUserId when the link was delivered into a LINE
  // group chat rather than a 1:1 conversation.
  sentToGroupId: text("sent_to_group_id"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  viewCount: integer("view_count").notNull().default(0),
  lastViewedAt: timestamp("last_viewed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("student_schedule_links_token_hash_idx").on(table.tokenHash),
  index("student_schedule_links_student_idx").on(table.studentKey, table.createdAt),
]);

/**
 * Short-lived confirm state for the LINE schedule bot. The row is the ONLY
 * thing a "yes" acts on, so an expired or missing row means nothing is sent
 * (SCHED-BOT-03 fail-closed confirm gate).
 *
 * Scoped per conversation, not per user: `scopeKey` is the group ID for a group
 * command and the literal "dm" for a direct message, so one admin can have a
 * group confirm and a DM confirm alive at the same time without either
 * clobbering the other.
 */
export const lineScheduleBotPending = pgTable("line_schedule_bot_pending", {
  id: uuid("id").primaryKey().defaultRandom(),
  lineUserId: text("line_user_id").notNull(),
  scopeKey: text("scope_key").notNull().default("dm"),
  groupId: text("group_id"),
  studentKey: text("student_key").notNull(),
  wiseStudentId: text("wise_student_id").notNull(),
  studentName: text("student_name").notNull(),
  parentName: text("parent_name").notNull().default(""),
  // Empty for a group command — the destination is the group, not a person.
  targetLineUserId: text("target_line_user_id").notNull().default(""),
  targetDisplayName: text("target_display_name").notNull().default(""),
  monthKey: text("month_key").notNull(),
  sessionCount: integer("session_count").notNull().default(0),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("line_schedule_bot_pending_scope_idx").on(table.lineUserId, table.scopeKey),
]);

/**
 * Per-group audience for the schedule bot, set once by an admin the first time
 * the bot is used in that chat.
 *
 * The bot cannot tell a family group (a parent reads whatever it posts) from a
 * staff coordination group, and the two need different wording. Rather than
 * guess, it asks once and remembers. `audience` selects the template only — it
 * grants nothing and relaxes no gate. `skipConfirm` is the one setting that
 * DOES relax a gate (GRP-BOT-07): while set, the per-student YES confirmation
 * is skipped for this chat. It can only be flipped by an allowlisted admin via
 * the in-chat `setup instant` / `setup confirm` commands.
 */
export const lineGroupSettings = pgTable("line_group_settings", {
  groupId: text("group_id").primaryKey(),
  /** "family" → Thai parent template · "staff" → English admin template. */
  audience: text("audience").notNull(),
  /**
   * Instant mode (GRP-BOT-07): when true, /schedule posts into this chat
   * immediately — no first-time-per-student YES, and the `send` verb no longer
   * forces a confirm. The toggle refuses until the chat has a registered
   * audience, so a true value implies a valid template choice.
   */
  skipConfirm: boolean("skip_confirm").notNull().default(false),
  /**
   * Daily credit-runout digest target (CRED-BOT). Set by `/credit setup` in the
   * chat; the digest sender re-checks `audience = 'staff'` at send time, so a
   * chat later flipped to family silently stops receiving it.
   */
  creditDigestEnabled: boolean("credit_digest_enabled").notNull().default(false),
  creditDigestSetByLineUserId: text("credit_digest_set_by_line_user_id"),
  creditDigestUpdatedAt: timestamp("credit_digest_updated_at", { withTimezone: true }),
  setByLineUserId: text("set_by_line_user_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Browser observations are evidence only; they never change a financial decision. */
export const postClassFeedbackCaptures = pgTable("post_class_feedback_captures", {
  id: uuid("id").primaryKey().defaultRandom(),
  sessionId: uuid("session_id").notNull().references(() => postClassSessions.id, { onDelete: "restrict" }),
  binding: jsonb("binding").$type<{ wiseSessionId: string; tutorKey: string; tutorName: string; students: string[]; subject: string; deadlineAt: string }>().notNull(),
  deadlineAt: timestamp("deadline_at", { withTimezone: true }).notNull(),
  observedAt: timestamp("observed_at", { withTimezone: true }).notNull(),
  capturedAt: timestamp("captured_at", { withTimezone: true }).notNull(),
  mode: text("mode").$type<"deadline" | "current">().notNull(),
  state: text("state").$type<"missing" | "present" | "uncheckable">().notNull(),
  timing: text("timing").$type<"within_window" | "late" | "later_check">().notNull(),
  note: text("note").notNull().default(""),
  pathname: text("pathname"),
  mime: text("mime"),
  sha256: text("sha256"),
  size: integer("size"),
  uploadStatus: text("upload_status").$type<"pending" | "ready" | "failed" | "no_image">().notNull(),
  uploadError: text("upload_error"),
  uploadedBy: text("uploaded_by").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [
  uniqueIndex("pc_capture_key_idx").on(table.idempotencyKey),
  index("pc_capture_session_deadline_idx").on(table.sessionId, table.deadlineAt),
  check("pc_capture_mode_check", sql`${table.mode} in ('deadline', 'current')`),
  check("pc_capture_state_check", sql`${table.state} in ('missing', 'present', 'uncheckable')`),
  check("pc_capture_timing_check", sql`${table.timing} in ('within_window', 'late', 'later_check')`),
  check("pc_capture_upload_check", sql`${table.uploadStatus} in ('pending', 'ready', 'failed', 'no_image')`),
]);

/**
 * Every schedule link delivered into a LINE group.
 *
 * Doubles as the audit log and as the "has this group already received this
 * student?" lookup that decides whether a confirm step is required. Exact-code
 * matching prevents sending the wrong student; this table is what catches the
 * other half — the right code typed in the wrong family's group — by forcing a
 * confirmation the first time any student appears in a given group.
 */
/**
 * One row per Bangkok calendar day for the LINE credit-runout digest. The
 * unique digest_date index is the single-flight guard: any existing row (sent,
 * partial, failed, or skipped) is terminal for that day, so a same-day re-run
 * short-circuits rather than posting twice. Mirrors
 * progress_test_admin_digest_runs.
 */
export const lineCreditDigestRuns = pgTable("line_credit_digest_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  digestDate: date("digest_date", { mode: "string" }).notNull(),
  status: text("status").notNull().default("pending"),
  idempotencyKey: text("idempotency_key").notNull(),
  runsOutCount: integer("runs_out_count").notNull().default(0),
  alreadyOutCount: integer("already_out_count").notNull().default(0),
  groupCount: integer("group_count").notNull().default(0),
  attemptedCount: integer("attempted_count").notNull().default(0),
  successCount: integer("success_count").notNull().default(0),
  failedCount: integer("failed_count").notNull().default(0),
  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("line_credit_digest_runs_date_idx").on(table.digestDate),
  uniqueIndex("line_credit_digest_runs_idempotency_idx").on(table.idempotencyKey),
]);

export const lineGroupScheduleSends = pgTable("line_group_schedule_sends", {
  id: uuid("id").primaryKey().defaultRandom(),
  groupId: text("group_id").notNull(),
  studentKey: text("student_key").notNull(),
  studentName: text("student_name").notNull(),
  monthKey: text("month_key").notNull(),
  requestedByLineUserId: text("requested_by_line_user_id").notNull(),
  linkId: uuid("link_id").references(() => studentScheduleLinks.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("line_group_schedule_sends_group_student_idx").on(table.groupId, table.studentKey),
  index("line_group_schedule_sends_created_idx").on(table.createdAt),
]);

// ── Unearned Revenue ─────────────────────────────────────────────────

/** Fresh, feature-local capabilities. These grants supersede legacy page scope only here. */
export const unearnedRevenueAccessGrants = pgTable("unearned_revenue_access_grants", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull(),
  capability: text("capability").notNull(),
  grantedByEmail: text("granted_by_email").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("ur_access_email_capability_idx").on(table.email, table.capability),
  index("ur_access_capability_idx").on(table.capability, table.email),
  check("ur_access_capability_check", sql`${table.capability} in ('viewer', 'access_manager')`),
]);

/** Immutable access-matrix history, including optimistic-lock versions. */
export const unearnedRevenueAccessAuditLog = pgTable("unearned_revenue_access_audit_log", {
  id: uuid("id").primaryKey().defaultRandom(),
  targetEmail: text("target_email").notNull(),
  action: text("action").notNull(),
  actorEmail: text("actor_email").notNull(),
  beforeValue: jsonb("before_value").$type<Record<string, unknown> | null>(),
  afterValue: jsonb("after_value").$type<Record<string, unknown> | null>(),
  version: integer("version").notNull(),
  note: text("note"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("ur_access_audit_target_idx").on(table.targetEmail, table.createdAt),
  index("ur_access_audit_actor_idx").on(table.actorEmail, table.createdAt),
]);

/** Import attempts. The partial unique index is the Postgres single-flight guard. */
export const unearnedRevenueSyncRuns = pgTable("unearned_revenue_sync_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  status: syncStatusEnum("status").notNull().default("running"),
  triggerType: text("trigger_type").notNull().default("cron"),
  actorEmail: text("actor_email"),
  spreadsheetId: text("spreadsheet_id").notNull(),
  sourceRunId: text("source_run_id"),
  sourceFingerprint: text("source_fingerprint"),
  sourceRevision: text("source_revision"),
  cutoff: date("cutoff", { mode: "string" }),
  importedSnapshotId: uuid("imported_snapshot_id"),
  periodCount: integer("period_count").notNull().default(0),
  studentRowCount: integer("student_row_count").notNull().default(0),
  accountRowCount: integer("account_row_count").notNull().default(0),
  lotRowCount: integer("lot_row_count").notNull().default(0),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
  errorSummary: text("error_summary"),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
}, (table) => [
  uniqueIndex("ur_sync_single_running_idx")
    .on(table.status)
    .where(sql`${table.status} = 'running'`),
  index("ur_sync_status_started_idx").on(table.status, table.startedAt),
]);

/** Immutable imported workbook header. At most one snapshot is active. */
export const unearnedRevenueSnapshots = pgTable("unearned_revenue_snapshots", {
  publicationManifest: jsonb("publication_manifest").$type<import("../unearned-revenue/publication").PublicationMetadata>(),
  id: uuid("id").primaryKey().defaultRandom(),
  syncRunId: uuid("sync_run_id").notNull().references(() => unearnedRevenueSyncRuns.id),
  active: boolean("active").notNull().default(false),
  spreadsheetId: text("spreadsheet_id").notNull(),
  sourceRunId: text("source_run_id").notNull(),
  sourceFingerprint: text("source_fingerprint").notNull(),
  sourceRevision: text("source_revision").notNull(),
  cutoff: date("cutoff", { mode: "string" }).notNull(),
  generatedAtBangkok: timestamp("generated_at_bangkok", { withTimezone: true }).notNull(),
  importedAt: timestamp("imported_at", { withTimezone: true }).notNull().defaultNow(),
  workbookSchemaVersion: integer("workbook_schema_version").notNull(),
  canonicalModel: text("canonical_model").notNull(),
  modelVersion: text("model_version").notNull(),
  modelMode: text("model_mode").notNull(),
  reviewConditions: text("review_conditions").array().notNull().default(sql`'{}'::text[]`),
  sheetIds: jsonb("sheet_ids").$type<Record<string, number>>().notNull().default({}),
  rowCounts: jsonb("row_counts").$type<Record<string, number>>().notNull().default({}),
}, (table) => [
  uniqueIndex("ur_snapshot_source_contract_idx").on(
    table.sourceRunId,
    table.sourceFingerprint,
    table.sourceRevision,
    table.cutoff,
  ),
  uniqueIndex("ur_snapshot_one_active_idx")
    .on(table.active)
    .where(sql`${table.active} = true`),
  index("ur_snapshot_cutoff_idx").on(table.cutoff, table.importedAt),
]);

/** One formula-backed finance total per reporting period. */
export const unearnedRevenuePeriods = pgTable("unearned_revenue_periods", {
  id: uuid("id").primaryKey().defaultRandom(),
  snapshotId: uuid("snapshot_id").notNull().references(() => unearnedRevenueSnapshots.id, { onDelete: "cascade" }),
  periodEnd: date("period_end", { mode: "string" }).notNull(),
  periodKind: text("period_kind").notNull(),
  isLatest: boolean("is_latest").notNull().default(false),
  openingLiabilityThb: numeric("opening_liability_thb", { precision: 20, scale: 8 }).notNull(),
  deferredNewLiabilityThb: numeric("deferred_new_liability_thb", { precision: 20, scale: 8 }).notNull(),
  recognizedRevenueThb: numeric("recognized_revenue_thb", { precision: 20, scale: 8 }).notNull(),
  closingLiabilityThb: numeric("closing_liability_thb", { precision: 20, scale: 8 }).notNull(),
  legacyClosingLiabilityThb: numeric("legacy_closing_liability_thb", { precision: 20, scale: 8 }).notNull(),
  fifoClosingLiabilityThb: numeric("fifo_closing_liability_thb", { precision: 20, scale: 8 }).notNull(),
  fifoVsLegacyDifferenceThb: numeric("fifo_vs_legacy_difference_thb", { precision: 20, scale: 8 }).notNull(),
  remainingPaidCredits: numeric("remaining_paid_credits", { precision: 20, scale: 8 }).notNull(),
  attributedLiabilityThb: numeric("attributed_liability_thb", { precision: 20, scale: 8 }).notNull(),
  residualLiabilityThb: numeric("residual_liability_thb", { precision: 20, scale: 8 }).notNull(),
  attributionPercent: numeric("attribution_percent", { precision: 20, scale: 8 }).notNull(),
  studentCount: integer("student_count").notNull(),
  accountCount: integer("account_count").notNull(),
  ambiguousCount: integer("ambiguous_count").notNull().default(0),
  unattributedCount: integer("unattributed_count").notNull().default(0),
  fallbackValuedCount: integer("fallback_valued_count").notNull().default(0),
  negativeBalanceCount: integer("negative_balance_count").notNull().default(0),
  apiVarianceCount: integer("api_variance_count").notNull().default(0),
  compositeVerifiedCount: integer("composite_verified_count").notNull().default(0),
  receiptCandidateCount: integer("receipt_candidate_count").notNull().default(0),
  reversalConflictCount: integer("reversal_conflict_count").notNull().default(0),
  missingReceiptEvidenceCount: integer("missing_receipt_evidence_count").notNull().default(0),
  traceSpreadsheetId: text("trace_spreadsheet_id").notNull(),
  traceSheetId: integer("trace_sheet_id").notNull(),
  traceRow: integer("trace_row").notNull(),
  traceA1: text("trace_a1").notNull(),
}, (table) => [
  uniqueIndex("ur_period_snapshot_end_idx").on(table.snapshotId, table.periodEnd),
  index("ur_period_latest_idx").on(table.snapshotId, table.isLatest),
]);

/** Formula-backed exact-package liability by reporting period and literal sales package name. */
export const unearnedRevenuePackagePeriods = pgTable("unearned_revenue_package_periods", {
  id: uuid("id").primaryKey().defaultRandom(),
  snapshotId: uuid("snapshot_id").notNull().references(() => unearnedRevenueSnapshots.id, { onDelete: "cascade" }),
  periodEnd: date("period_end", { mode: "string" }).notNull(),
  periodKind: text("period_kind").notNull(),
  isLatest: boolean("is_latest").notNull().default(false),
  packageName: text("package_name").notNull(),
  openingLiabilityThb: numeric("opening_liability_thb", { precision: 20, scale: 8 }).notNull(),
  deferredNewLiabilityThb: numeric("deferred_new_liability_thb", { precision: 20, scale: 8 }).notNull(),
  recognizedRevenueThb: numeric("recognized_revenue_thb", { precision: 20, scale: 8 }).notNull(),
  automaticExactLiabilityThb: numeric("automatic_exact_liability_thb", { precision: 20, scale: 8 }).notNull(),
  financeReviewedLiabilityThb: numeric("finance_reviewed_liability_thb", { precision: 20, scale: 8 }).notNull(),
  closingExactLiabilityThb: numeric("closing_exact_liability_thb", { precision: 20, scale: 8 }).notNull(),
  remainingCredits: numeric("remaining_credits", { precision: 20, scale: 8 }).notNull(),
  studentCount: integer("student_count").notNull(),
  accountCount: integer("account_count").notNull(),
  activeLotCount: integer("active_lot_count").notNull(),
  shareOfExactLiability: numeric("share_of_exact_liability", { precision: 20, scale: 8 }).notNull(),
  traceSpreadsheetId: text("trace_spreadsheet_id").notNull(),
  traceSheetId: integer("trace_sheet_id").notNull(),
  traceRow: integer("trace_row").notNull(),
  traceA1: text("trace_a1").notNull(),
}, (table) => [
  uniqueIndex("ur_package_snapshot_period_name_idx").on(
    table.snapshotId,
    table.periodEnd,
    table.packageName,
  ),
  index("ur_package_period_liability_idx").on(
    table.snapshotId,
    table.periodEnd,
    table.closingExactLiabilityThb,
  ),
]);

/** Student totals aggregate every class account by stable WISE student ID. */
export const unearnedRevenueStudentPeriods = pgTable("unearned_revenue_student_periods", {
  id: uuid("id").primaryKey().defaultRandom(),
  snapshotId: uuid("snapshot_id").notNull().references(() => unearnedRevenueSnapshots.id, { onDelete: "cascade" }),
  periodEnd: date("period_end", { mode: "string" }).notNull(),
  periodKind: text("period_kind").notNull(),
  isLatest: boolean("is_latest").notNull().default(false),
  studentId: text("student_id").notNull(),
  studentName: text("student_name").notNull(),
  parentName: text("parent_name").notNull().default(""),
  accountCount: integer("account_count").notNull(),
  ledgerRemainingCredits: numeric("ledger_remaining_credits", { precision: 20, scale: 8 }).notNull(),
  remainingPaidCredits: numeric("remaining_paid_credits", { precision: 20, scale: 8 }).notNull(),
  legacyClosingLiabilityThb: numeric("legacy_closing_liability_thb", { precision: 20, scale: 8 }).notNull(),
  fifoOpeningLiabilityThb: numeric("fifo_opening_liability_thb", { precision: 20, scale: 8 }).notNull(),
  fifoDeferredNewLiabilityThb: numeric("fifo_deferred_new_liability_thb", { precision: 20, scale: 8 }).notNull(),
  fifoRecognizedRevenueThb: numeric("fifo_recognized_revenue_thb", { precision: 20, scale: 8 }).notNull(),
  fifoClosingLiabilityThb: numeric("fifo_closing_liability_thb", { precision: 20, scale: 8 }).notNull(),
  canonicalClosingLiabilityThb: numeric("canonical_closing_liability_thb", { precision: 20, scale: 8 }).notNull(),
  attributedLiabilityThb: numeric("attributed_liability_thb", { precision: 20, scale: 8 }).notNull(),
  residualLiabilityThb: numeric("residual_liability_thb", { precision: 20, scale: 8 }).notNull(),
  attributionPercent: numeric("attribution_percent", { precision: 20, scale: 8 }).notNull(),
  reviewState: text("review_state").notNull(),
  traceSpreadsheetId: text("trace_spreadsheet_id").notNull(),
  traceSheetId: integer("trace_sheet_id").notNull(),
  traceRow: integer("trace_row").notNull(),
  traceA1: text("trace_a1").notNull(),
}, (table) => [
  uniqueIndex("ur_student_snapshot_period_idx").on(table.snapshotId, table.periodEnd, table.studentId),
  index("ur_student_period_liability_idx").on(table.snapshotId, table.periodEnd, table.canonicalClosingLiabilityThb),
  index("ur_student_name_idx").on(table.snapshotId, table.studentName),
]);

/** Student/class reconciliation rows. */
export const unearnedRevenueAccountPeriods = pgTable("unearned_revenue_account_periods", {
  id: uuid("id").primaryKey().defaultRandom(),
  snapshotId: uuid("snapshot_id").notNull().references(() => unearnedRevenueSnapshots.id, { onDelete: "cascade" }),
  periodEnd: date("period_end", { mode: "string" }).notNull(),
  accountId: text("account_id").notNull(),
  studentId: text("student_id").notNull(),
  classId: text("class_id").notNull(),
  studentName: text("student_name").notNull(),
  className: text("class_name").notNull(),
  classSubject: text("class_subject").notNull().default(""),
  ledgerRemainingCredits: numeric("ledger_remaining_credits", { precision: 20, scale: 8 }).notNull(),
  openingPaidCredits: numeric("opening_paid_credits", { precision: 20, scale: 8 }).notNull(),
  deferredPaidCredits: numeric("deferred_paid_credits", { precision: 20, scale: 8 }).notNull(),
  recognizedPaidCredits: numeric("recognized_paid_credits", { precision: 20, scale: 8 }).notNull(),
  closingPaidCredits: numeric("closing_paid_credits", { precision: 20, scale: 8 }).notNull(),
  legacyClosingLiabilityThb: numeric("legacy_closing_liability_thb", { precision: 20, scale: 8 }).notNull(),
  fifoOpeningLiabilityThb: numeric("fifo_opening_liability_thb", { precision: 20, scale: 8 }).notNull(),
  fifoDeferredNewLiabilityThb: numeric("fifo_deferred_new_liability_thb", { precision: 20, scale: 8 }).notNull(),
  fifoRecognizedRevenueThb: numeric("fifo_recognized_revenue_thb", { precision: 20, scale: 8 }).notNull(),
  fifoClosingLiabilityThb: numeric("fifo_closing_liability_thb", { precision: 20, scale: 8 }).notNull(),
  canonicalClosingLiabilityThb: numeric("canonical_closing_liability_thb", { precision: 20, scale: 8 }).notNull(),
  attributedLiabilityThb: numeric("attributed_liability_thb", { precision: 20, scale: 8 }).notNull(),
  residualLiabilityThb: numeric("residual_liability_thb", { precision: 20, scale: 8 }).notNull(),
  reviewState: text("review_state").notNull(),
  traceSpreadsheetId: text("trace_spreadsheet_id").notNull(),
  traceSheetId: integer("trace_sheet_id").notNull(),
  traceRow: integer("trace_row").notNull(),
  traceA1: text("trace_a1").notNull(),
}, (table) => [
  uniqueIndex("ur_account_snapshot_period_idx").on(table.snapshotId, table.periodEnd, table.accountId),
  index("ur_account_student_period_idx").on(table.snapshotId, table.periodEnd, table.studentId),
]);

/** Package-lot detail. Formula and source anchors are kept separately. */
export const unearnedRevenueLotPeriods = pgTable("unearned_revenue_lot_periods", {
  id: uuid("id").primaryKey().defaultRandom(),
  snapshotId: uuid("snapshot_id").notNull().references(() => unearnedRevenueSnapshots.id, { onDelete: "cascade" }),
  periodEnd: date("period_end", { mode: "string" }).notNull(),
  lotId: text("lot_id").notNull(),
  accountId: text("account_id").notNull(),
  studentId: text("student_id").notNull(),
  classId: text("class_id").notNull(),
  studentName: text("student_name").notNull(),
  className: text("class_name").notNull(),
  lotKind: text("lot_kind").notNull(),
  matchStatus: text("match_status").notNull(),
  matchConfidence: text("match_confidence").notNull().default("RESIDUAL"),
  matchRuleId: text("match_rule_id").notNull().default(""),
  matchEvidence: jsonb("match_evidence").$type<Record<string, unknown>>().notNull().default({}),
  reviewState: text("review_state").notNull(),
  packageName: text("package_name").notNull(),
  transactionNumber: text("transaction_number").notNull().default(""),
  salesKey: text("sales_key").notNull().default(""),
  transactionDate: date("transaction_date", { mode: "string" }),
  creditEventKey: text("credit_event_key").notNull().default(""),
  originalCredits: numeric("original_credits", { precision: 20, scale: 8 }).notNull(),
  packageCredits: numeric("package_credits", { precision: 20, scale: 8 }).notNull(),
  negativeRecoveryCredits: numeric("negative_recovery_credits", { precision: 20, scale: 8 }).notNull(),
  openingCredits: numeric("opening_credits", { precision: 20, scale: 8 }).notNull(),
  deferredCredits: numeric("deferred_credits", { precision: 20, scale: 8 }).notNull(),
  recognizedCredits: numeric("recognized_credits", { precision: 20, scale: 8 }).notNull(),
  remainingCredits: numeric("remaining_credits", { precision: 20, scale: 8 }).notNull(),
  unitRateThb: numeric("unit_rate_thb", { precision: 20, scale: 8 }).notNull(),
  netPaymentThb: numeric("net_payment_thb", { precision: 20, scale: 8 }).notNull(),
  openingLiabilityThb: numeric("opening_liability_thb", { precision: 20, scale: 8 }).notNull(),
  deferredNewLiabilityThb: numeric("deferred_new_liability_thb", { precision: 20, scale: 8 }).notNull(),
  recognizedRevenueThb: numeric("recognized_revenue_thb", { precision: 20, scale: 8 }).notNull(),
  closingLiabilityThb: numeric("closing_liability_thb", { precision: 20, scale: 8 }).notNull(),
  candidateSalesKeys: text("candidate_sales_keys").notNull().default(""),
  candidateReceiptIds: text("candidate_receipt_ids").notNull().default(""),
  formulaSpreadsheetId: text("formula_spreadsheet_id").notNull(),
  formulaSheetId: integer("formula_sheet_id").notNull(),
  formulaRow: integer("formula_row").notNull(),
  formulaA1: text("formula_a1").notNull(),
  sourceSpreadsheetId: text("source_spreadsheet_id"),
  sourceSheetId: integer("source_sheet_id"),
  sourceRow: integer("source_row"),
  sourceA1: text("source_a1"),
  creditEventSpreadsheetId: text("credit_event_spreadsheet_id"),
  creditEventSheetId: integer("credit_event_sheet_id"),
  creditEventRow: integer("credit_event_row"),
  creditEventA1: text("credit_event_a1"),
  receiptSpreadsheetId: text("receipt_spreadsheet_id"),
  receiptSheetId: integer("receipt_sheet_id"),
  receiptRow: integer("receipt_row"),
  receiptA1: text("receipt_a1"),
  receiptId: text("receipt_id").notNull().default(""),
  receiptType: text("receipt_type").notNull().default(""),
  receiptStatus: text("receipt_status").notNull().default(""),
  receiptChargedAt: timestamp("receipt_charged_at", { withTimezone: true }),
  receiptAmountThb: numeric("receipt_amount_thb", { precision: 20, scale: 8 }).notNull().default("0"),
  receiptCurrency: text("receipt_currency").notNull().default(""),
  receiptNote: text("receipt_note").notNull().default(""),
  receiptStudentId: text("receipt_student_id").notNull().default(""),
  receiptClassId: text("receipt_class_id").notNull().default(""),
}, (table) => [
  uniqueIndex("ur_lot_snapshot_period_idx").on(table.snapshotId, table.periodEnd, table.lotId),
  index("ur_lot_student_period_idx").on(table.snapshotId, table.periodEnd, table.studentId),
  index("ur_lot_account_period_idx").on(table.snapshotId, table.periodEnd, table.accountId),
]);

// ── Onsite foot traffic ───────────────────────────────────────────────

/** Wise PAST-session reconciliation attempts. The partial unique index is the single-flight guard. */
export const onsiteFootTrafficSyncRuns = pgTable("onsite_foot_traffic_sync_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  status: syncStatusEnum("status").notNull().default("running"),
  triggerType: text("trigger_type").notNull().default("cron"),
  actorEmail: text("actor_email"),
  mode: text("mode").notNull().default("rolling"),
  requestedStartDate: date("requested_start_date", { mode: "string" }).notNull(),
  requestedEndDate: date("requested_end_date", { mode: "string" }).notNull(),
  fetchedSessionCount: integer("fetched_session_count").notNull().default(0),
  storedSessionCount: integer("stored_session_count").notNull().default(0),
  visitCount: integer("visit_count").notNull().default(0),
  unknownRoomCount: integer("unknown_room_count").notNull().default(0),
  missingAttendanceEvidenceCount: integer("missing_attendance_evidence_count").notNull().default(0),
  missingStableIdCount: integer("missing_stable_id_count").notNull().default(0),
  errorSummary: text("error_summary"),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
}, (table) => [
  uniqueIndex("oft_sync_single_running_idx")
    .on(table.status)
    .where(sql`${table.status} = 'running'`),
  index("oft_sync_status_started_idx").on(table.status, table.startedAt),
  index("oft_sync_range_idx").on(table.requestedStartDate, table.requestedEndDate),
]);

/** Current canonical representation of every PAST session seen in a reconciled date window. */
export const onsiteFootTrafficSessions = pgTable("onsite_foot_traffic_sessions", {
  wiseSessionId: text("wise_session_id").primaryKey(),
  attendanceDate: date("attendance_date", { mode: "string" }).notNull(),
  scheduledStartAt: timestamp("scheduled_start_at", { withTimezone: true }).notNull(),
  scheduledEndAt: timestamp("scheduled_end_at", { withTimezone: true }).notNull(),
  wiseStatus: text("wise_status").notNull(),
  sessionType: text("session_type"),
  normalizedLocation: text("normalized_location"),
  roomName: text("room_name"),
  roomCategory: text("room_category"),
  subject: text("subject"),
  tutorName: text("tutor_name"),
  scheduledStudentCount: integer("scheduled_student_count"),
  participantCount: integer("participant_count").notNull().default(0),
  countedVisitCount: integer("counted_visit_count").notNull().default(0),
  missingAttendanceEvidenceCount: integer("missing_attendance_evidence_count").notNull().default(0),
  missingStableIdCount: integer("missing_stable_id_count").notNull().default(0),
  isCountedOnsite: boolean("is_counted_onsite").notNull().default(false),
  exclusionReason: text("exclusion_reason"),
  lastSyncRunId: uuid("last_sync_run_id").notNull().references(() => onsiteFootTrafficSyncRuns.id),
  syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("oft_session_date_idx").on(table.attendanceDate),
  index("oft_session_room_date_idx").on(table.roomName, table.attendanceDate),
  index("oft_session_counted_date_idx").on(table.isCountedOnsite, table.attendanceDate),
]);

/** One qualifying attended onsite class occurrence per student. No raw student identity is stored. */
export const onsiteFootTrafficVisits = pgTable("onsite_foot_traffic_visits", {
  id: uuid("id").primaryKey().defaultRandom(),
  wiseSessionId: text("wise_session_id").notNull().references(() => onsiteFootTrafficSessions.wiseSessionId, { onDelete: "cascade" }),
  participantKey: text("participant_key").notNull(),
  studentFingerprint: text("student_fingerprint"),
  attendanceDate: date("attendance_date", { mode: "string" }).notNull(),
  consumedCredits: doublePrecision("consumed_credits").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("oft_visit_session_participant_idx").on(table.wiseSessionId, table.participantKey),
  index("oft_visit_date_idx").on(table.attendanceDate),
  index("oft_visit_student_date_idx").on(table.studentFingerprint, table.attendanceDate),
]);

/** Immutable aggregate payload shared by the standalone HTML and PDF downloads. */
export const onsiteFootTrafficReportSnapshots = pgTable("onsite_foot_traffic_report_snapshots", {
  id: uuid("id").primaryKey().defaultRandom(),
  createdByEmail: text("created_by_email").notNull(),
  startDate: date("start_date", { mode: "string" }).notNull(),
  endDate: date("end_date", { mode: "string" }).notNull(),
  filters: jsonb("filters").$type<Record<string, unknown>>().notNull().default({}),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  sourceSyncRunId: uuid("source_sync_run_id").references(() => onsiteFootTrafficSyncRuns.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, (table) => [
  index("oft_report_expiry_idx").on(table.expiresAt),
  index("oft_report_creator_idx").on(table.createdByEmail, table.createdAt),
]);

// Tutor self-service room bookings are independent of Wise snapshot rotation.
export const roomTutorLinks = pgTable("room_tutor_links", {
  lineUserId: text("line_user_id").primaryKey(),
  canonicalKey: text("canonical_key"),
  displayName: text("display_name").notNull(),
  status: text("status").$type<"pending" | "approved" | "rejected" | "revoked">().notNull().default("pending"),
  reviewedBy: text("reviewed_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex("room_tutor_active_key_idx").on(t.canonicalKey).where(sql`${t.status} = 'approved'`),
  check("room_tutor_approved_key", sql`${t.status} <> 'approved' or ${t.canonicalKey} is not null`)]);

export const roomBookingGroups = pgTable("room_booking_groups", {
  groupId: text("group_id").primaryKey(), enabled: boolean("enabled").notNull().default(false),
  updatedBy: text("updated_by").notNull(), updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const roomDayStates = pgTable("room_day_states", {
  date: date("date", { mode: "string" }).primaryKey(), revision: integer("revision").notNull().default(0),
  refreshOwner: text("refresh_owner"), refreshUntil: timestamp("refresh_until", { withTimezone: true }),
  leaseOwner: text("lease_owner"), leaseUntil: timestamp("lease_until", { withTimezone: true }),
  checkedAt: timestamp("checked_at", { withTimezone: true }),
  evidence: jsonb("evidence").$type<RoomEvidence>().notNull().default({ blocks: [], uncertain: [] }),
  lastError: text("last_error"),
});

export const roomReservations = pgTable("room_reservations", {
  id: uuid("id").primaryKey().defaultRandom(),
  date: date("date", { mode: "string" }).notNull(),
  roomId: uuid("room_id").notNull().references(() => classroomRooms.id),
  lineUserId: text("line_user_id").notNull().references(() => roomTutorLinks.lineUserId),
  canonicalKey: text("canonical_key").notNull(),
  startMinute: integer("start_minute").notNull(), endMinute: integer("end_minute").notNull(),
  status: text("status").$type<"confirmed" | "cancelled" | "preempted">().notNull().default("confirmed"),
  idempotencyKey: text("idempotency_key").notNull(), source: text("source").notNull(),
  reason: text("reason"), changedBy: text("changed_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex("room_reservation_request_idx").on(t.lineUserId, t.idempotencyKey),
  index("room_reservation_day_idx").on(t.date, t.status),
  check("room_reservation_interval", sql`${t.startMinute} >= 420 and ${t.endMinute} <= 1260 and ${t.endMinute} - ${t.startMinute} >= 15`)]);

export const roomAccessGrants = pgTable("room_access_grants", {
  tokenHash: text("token_hash").primaryKey(), lineUserId: text("line_user_id").notNull().references(() => roomTutorLinks.lineUserId),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
export const roomActions = pgTable("room_actions", {
  id: uuid("id").primaryKey().defaultRandom(), lineUserId: text("line_user_id").notNull(),
  scope: text("scope").notNull(), command: text("command").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});
export const roomCommandEvents = pgTable("room_command_events", {
  eventId: text("event_id").primaryKey(), payload: jsonb("payload").$type<RoomBotEvent>().notNull(),
  status: text("status").$type<"pending" | "processing" | "done">().notNull().default("pending"),
  claimedUntil: timestamp("claimed_until", { withTimezone: true }),
  attempts: integer("attempts").notNull().default(0), lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [index("room_event_pending_idx").on(t.status, t.claimedUntil)]);
export const roomNotifications = pgTable("room_notifications", {
  id: uuid("id").primaryKey().defaultRandom(), reservationId: uuid("reservation_id").notNull().references(() => roomReservations.id),
  lineUserId: text("line_user_id").notNull(), text: text("text").notNull(),
  sentAt: timestamp("sent_at", { withTimezone: true }), attempts: integer("attempts").notNull().default(0), lastError: text("last_error"),
}, t => [uniqueIndex("room_notification_reservation_idx").on(t.reservationId)]);

// Cross-instance schedule reads; nullable sessions distinguish missing data from a verified empty month.
export const studentScheduleLiveCache = pgTable("student_schedule_live_cache", {
  cacheKey: text("cache_key").primaryKey(),
  sessions: jsonb("sessions"),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  leaseToken: uuid("lease_token"),
  leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
  retryAfter: timestamp("retry_after", { withTimezone: true }),
});

// Tutor Progress Tests: additive workspace. Legacy state remains historical.
export const ptWorkspaceConfig = pgTable("pt_workspace_config", {
  id: text("id").primaryKey(), activatedAt: timestamp("activated_at", { withTimezone: true }).notNull(),
  activatedBy: text("activated_by").notNull(),
});
export const ptSeries = pgTable("pt_series", {
  id: uuid("id").primaryKey().defaultRandom(), ownerKey: text("owner_key").notNull(),
  wiseClassId: text("wise_class_id").notNull(), wiseStudentId: text("wise_student_id").notNull(),
  studentName: text("student_name").notNull(), courseName: text("course_name").notNull(),
  tutorName: text("tutor_name").notNull(), classType: text("class_type"),
  count: integer("count").notNull().default(0), sessionIds: jsonb("session_ids").$type<string[]>().notNull().default([]),
  upcomingSessions: jsonb("upcoming_sessions").$type<{ id: string; date: string }[]>().notNull().default([]),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex("pt_series_owner_course_student_idx").on(t.ownerKey, t.wiseClassId, t.wiseStudentId)]);
export const ptFiles = pgTable("pt_files", {
  id: uuid("id").primaryKey().defaultRandom(), ownerKey: text("owner_key").notNull(),
  assessmentId: uuid("assessment_id").references(() => ptAssessments.id),
  name: text("name").notNull(), mime: text("mime").notNull(), size: integer("size").notNull(),
  pageCount: integer("page_count"),
  pathname: text("pathname").notNull(), sha256: text("sha256"), status: text("status").notNull().default("pending"),
  purpose: text("purpose").notNull(), createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex("pt_files_path_idx").on(t.pathname), index("pt_files_owner_idx").on(t.ownerKey)]);
export const ptPapers = pgTable("pt_papers", {
  id: uuid("id").primaryKey().defaultRandom(), ownerKey: text("owner_key").notNull(), title: text("title").notNull(),
  assessmentId: uuid("assessment_id").references(() => ptAssessments.id),
  revision: integer("revision").notNull().default(0), createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [index("pt_papers_owner_idx").on(t.ownerKey)]);
export const ptPaperVersions = pgTable("pt_paper_versions", {
  id: uuid("id").primaryKey().defaultRandom(), paperId: uuid("paper_id").notNull().references(() => ptPapers.id),
  revision: integer("revision").notNull(), sourceFileId: uuid("source_file_id").references(() => ptFiles.id),
  keyFileId: uuid("key_file_id").references(() => ptFiles.id),
  paper: jsonb("paper").$type<import("../progress-tests/workspace/model").PaperContent>().notNull(),
  sourceVersionId: uuid("source_version_id"),
  approved: boolean("approved").notNull().default(false), createdBy: text("created_by").notNull(),
  model: text("model"), createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex("pt_paper_version_idx").on(t.paperId, t.revision)]);
export const ptPaperArtifacts = pgTable("pt_paper_artifacts", {
  id: uuid("id").primaryKey().defaultRandom(),
  versionId: uuid("version_id").notNull().references(() => ptPaperVersions.id),
  kind: text("kind").notNull(), fileId: uuid("file_id").notNull().references(() => ptFiles.id),
  rendererVersion: text("renderer_version").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex("pt_paper_artifact_kind_idx").on(t.versionId, t.kind)]);
export const ptPaperApprovals = pgTable("pt_paper_approvals", {
  versionId: uuid("version_id").primaryKey().references(() => ptPaperVersions.id),
  createdBy: text("created_by").notNull(), createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
export const ptRubricApprovals = pgTable("pt_rubric_approvals", {
  versionId: uuid("version_id").primaryKey().references(() => ptPaperVersions.id),
  createdBy: text("created_by").notNull(), createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
export const ptAssessments = pgTable("pt_assessments", {
  id: uuid("id").primaryKey().defaultRandom(), seriesId: uuid("series_id").notNull().references(() => ptSeries.id),
  cycle: integer("cycle").notNull(), revision: integer("revision").notNull().default(0),
  preparation: jsonb("preparation").$type<import("../progress-tests/workspace/model").Preparation>().notNull().default({ paperVersionId: null, topics: "", studentInformed: false }),
  notifiedAt: timestamp("notified_at", { withTimezone: true }), notificationError: text("notification_error"),
  currentSubmissionId: uuid("current_submission_id"), currentReviewId: uuid("current_review_id"),
  approvedReviewId: uuid("approved_review_id"), publicationStatus: text("publication_status").notNull().default("not_ready"),
  publicationError: text("publication_error"), updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex("pt_assessment_series_cycle_idx").on(t.seriesId, t.cycle)]);
export const ptSubmissions = pgTable("pt_submissions", {
  id: uuid("id").primaryKey().defaultRandom(), assessmentId: uuid("assessment_id").notNull().references(() => ptAssessments.id),
  data: jsonb("data").$type<import("../progress-tests/workspace/model").Submission>().notNull(),
  createdBy: text("created_by").notNull(), createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
export const ptReviews = pgTable("pt_reviews", {
  id: uuid("id").primaryKey().defaultRandom(), assessmentId: uuid("assessment_id").notNull().references(() => ptAssessments.id),
  data: jsonb("data").$type<import("../progress-tests/workspace/model").ReviewData>().notNull(),
  approved: boolean("approved").notNull().default(false), createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
export const ptJobs = pgTable("pt_jobs", {
  id: uuid("id").primaryKey().defaultRandom(), ownerKey: text("owner_key").notNull(), kind: text("kind").notNull(),
  targetId: uuid("target_id").notNull(), expectedRevision: integer("expected_revision").notNull(),
  input: jsonb("input").$type<Record<string, unknown>>().notNull().default({}),
  result: jsonb("result").$type<Record<string, unknown>>(), status: text("status").notNull().default("queued"),
  attempts: integer("attempts").notNull().default(0), leaseToken: uuid("lease_token"),
  leaseUntil: timestamp("lease_until", { withTimezone: true }), availableAt: timestamp("available_at", { withTimezone: true }).notNull().defaultNow(),
  error: text("error"), createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  stage: text("stage").notNull().default("queued"),
  stageStartedAt: timestamp("stage_started_at", { withTimezone: true }),
  checkpoint: jsonb("checkpoint").$type<Record<string, unknown>>().notNull().default({}),
  timings: jsonb("timings").$type<Record<string, number>>().notNull().default({}),
}, t => [index("pt_jobs_due_idx").on(t.status, t.availableAt), uniqueIndex("pt_jobs_active_target_idx").on(t.kind, t.targetId).where(sql`${t.status} in ('queued','running')`)]);
export const ptArtifacts = pgTable("pt_artifacts", {
  id: uuid("id").primaryKey().defaultRandom(), reviewId: uuid("review_id").notNull().references(() => ptReviews.id),
  kind: text("kind").notNull(), fileId: uuid("file_id").notNull().references(() => ptFiles.id),
}, t => [uniqueIndex("pt_artifact_review_kind_idx").on(t.reviewId, t.kind)]);

export const ptJobAttempts = pgTable("pt_job_attempts", {
  id: uuid("id").primaryKey().defaultRandom(), jobId: uuid("job_id").notNull().references(() => ptJobs.id),
  attempt: integer("attempt").notNull(), model: text("model"), prompt: text("prompt"),
  input: jsonb("input").$type<Record<string, unknown>>().notNull().default({}),
  result: jsonb("result").$type<Record<string, unknown>>(), status: text("status").notNull().default("running"),
  error: text("error"), startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
}, t => [uniqueIndex("pt_job_attempt_number_idx").on(t.jobId,t.attempt)]);
export const ptPublications = pgTable("pt_publications", {
  version: integer("version").notNull().default(1), sectionId: text("section_id"), updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  id: uuid("id").primaryKey().defaultRandom(), reviewId: uuid("review_id").notNull().references(() => ptReviews.id),
  status: text("status").notNull(), remoteIds: jsonb("remote_ids").$type<string[]>().notNull().default([]),
  error: text("error"), createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex("pt_publication_review_idx").on(t.reviewId)]);

export const ptAttendanceEvidence = pgTable("pt_attendance_evidence", {
  id: uuid("id").primaryKey().defaultRandom(), wiseSessionId: text("wise_session_id").notNull(),
  wiseStudentId: text("wise_student_id").notNull(), contentHash: text("content_hash").notNull(),
  data: jsonb("data").$type<Record<string, unknown>>().notNull(),
  observedAt: timestamp("observed_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex("pt_attendance_evidence_version_idx").on(t.wiseSessionId, t.wiseStudentId, t.contentHash)]);

export const ptWorkspaceSettings = pgTable("pt_workspace_settings", {
  id: text("id").primaryKey().default("workspace"), revision: integer("revision").notNull().default(0),
  formattingEnabled: boolean("formatting_enabled").notNull().default(true),
  publishingEnabled: boolean("publishing_enabled").notNull().default(false), verifiedAt: timestamp("verified_at", { withTimezone: true }),
  updatedBy: text("updated_by"), updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
export const ptWiseDestinations = pgTable("pt_wise_destinations", {
  wiseClassId: text("wise_class_id").primaryKey(), wiseStudentId: text("wise_student_id").notNull(),
  sectionId: text("section_id"), status: text("status").notNull().default("new"), updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
export const ptPublicationFiles = pgTable("pt_publication_files", {
  id: uuid("id").primaryKey().defaultRandom(), publicationId: uuid("publication_id").notNull().references(() => ptPublications.id),
  kind: text("kind").$type<"graded" | "report">().notNull(), fileId: uuid("file_id").notNull().references(() => ptFiles.id),
  name: text("name").notNull(), sha256: text("sha256").notNull(), status: text("status").notNull().default("pending"),
  resourceId: text("resource_id"), wiseFileId: text("wise_file_id"), attempts: integer("attempts").notNull().default(0),
  error: text("error"), verifiedAt: timestamp("verified_at", { withTimezone: true }), updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex("pt_publication_files_publication_id_kind_key").on(t.publicationId,t.kind),uniqueIndex("pt_publication_files_name_key").on(t.name)]);
export const ptGuideProgress = pgTable("pt_guide_progress", {
  email: text("email").notNull(), guideVersion: integer("guide_version").notNull(), status: text("status").$type<"new" | "started" | "skipped" | "completed">().notNull(),
  step: integer("step").notNull().default(0), revision: integer("revision").notNull().default(0), updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [primaryKey({columns:[t.email,t.guideVersion]})]);
export const ptSourceIssues = pgTable("pt_source_issues", {
  sourceKey: text("source_key").primaryKey(), studentName: text("student_name").notNull(), courseName: text("course_name").notNull(),
  reason: text("reason").notNull(), observedAt: timestamp("observed_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Exact student-facing paper per preparation operation; final results use ptPublications. */
export const ptPreparationPublications = pgTable("pt_preparation_publications", {
  id: uuid("id").primaryKey().defaultRandom(),
  assessmentId: uuid("assessment_id").notNull().references(() => ptAssessments.id),
  assessmentRevision: integer("assessment_revision").notNull(),
  operation: text("operation").$type<"upload" | "remove">().notNull(),
  paperVersionId: uuid("paper_version_id").references(() => ptPaperVersions.id),
  fileId: uuid("file_id").references(() => ptFiles.id),
  sha256: text("sha256"), name: text("name"), previousId: uuid("previous_id").references((): AnyPgColumn => ptPreparationPublications.id),
  status: text("status").notNull().default("queued"), phase: text("phase").notNull().default("pending"),
  sectionId: text("section_id"), resourceId: text("resource_id"), wiseFileId: text("wise_file_id"),
  error: text("error"), verifiedAt: timestamp("verified_at", { withTimezone: true }),
  createdBy: text("created_by").notNull(), createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [
  uniqueIndex("pt_preparation_assessment_revision_idx").on(t.assessmentId, t.assessmentRevision), uniqueIndex("pt_preparation_name_idx").on(t.name),
  check("pt_preparation_publications_operation_check", sql`${t.operation} in ('upload', 'remove')`),
  check("pt_preparation_file_shape", sql`(${t.operation} = 'upload' and ${t.paperVersionId} is not null and ${t.fileId} is not null and ${t.sha256} is not null and ${t.name} is not null) or (${t.operation} = 'remove' and ${t.paperVersionId} is null and ${t.fileId} is null and ${t.sha256} is null and ${t.name} is null)`),
]);

// ── Tutor Office Attendance ─────────────────────────────────────────────

// Office attendance is independent of Wise snapshots and payroll.
export const tutorAttendanceEnrollments = pgTable("tutor_attendance_enrollments", {
  canonicalKey: text("canonical_key").primaryKey(),
  loginEmail: text("login_email").notNull(),
  startDate: date("start_date").notNull(),
  endDate: date("end_date"),
  active: boolean("active").notNull().default(true),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex("ta_enrollment_email_idx").on(sql`lower(btrim(${t.loginEmail}))`).where(sql`${t.active} = true`), check("ta_enrollment_dates", sql`${t.endDate} IS NULL OR ${t.endDate} >= ${t.startDate}`)]);

export const tutorAttendanceSchedules = pgTable("tutor_attendance_schedules", {
  id: uuid("id").primaryKey().defaultRandom(),
  canonicalKey: text("canonical_key").notNull().references(() => tutorAttendanceEnrollments.canonicalKey),
  effectiveFrom: date("effective_from").notNull(),
  week: jsonb("week").$type<Week>().notNull(),
  revision: integer("revision").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [index("ta_schedule_key_date_idx").on(t.canonicalKey, t.effectiveFrom)]);

export const tutorAttendanceExceptions = pgTable("tutor_attendance_exceptions", {
  id: uuid("id").primaryKey().defaultRandom(),
  canonicalKey: text("canonical_key").references(() => tutorAttendanceEnrollments.canonicalKey),
  date: date("date").notNull(),
  kind: text("kind").notNull(),
  start: text("start"),
  end: text("end"),
  reason: text("reason").notNull(),
  revision: integer("revision").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [index("ta_exception_date_idx").on(t.date), check("ta_exception_kind", sql`${t.kind} IN ('hours', 'excused', 'reset')`)]);

export const tutorAttendanceConfig = pgTable("tutor_attendance_config", {
  id: text("id").primaryKey().default("office"),
  networks: jsonb("networks").$type<OfficeNetwork[]>().notNull().default([]),
  revision: integer("revision").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const tutorAttendanceDays = pgTable("tutor_attendance_days", {
  canonicalKey: text("canonical_key").notNull().references(() => tutorAttendanceEnrollments.canonicalKey),
  date: date("date").notNull(),
  recordedIn: timestamp("recorded_in", { withTimezone: true }),
  recordedOut: timestamp("recorded_out", { withTimezone: true }),
  effectiveIn: timestamp("effective_in", { withTimezone: true }),
  effectiveOut: timestamp("effective_out", { withTimezone: true }),
  corrected: boolean("corrected").notNull().default(false),
  revision: integer("revision").notNull().default(0),
}, t => [primaryKey({ columns: [t.canonicalKey, t.date] }), check("ta_effective_order", sql`${t.effectiveOut} IS NULL OR ${t.effectiveIn} IS NULL OR ${t.effectiveOut} >= ${t.effectiveIn}`)]);

export const tutorAttendanceCorrections = pgTable("tutor_attendance_corrections", {
  id: uuid("id").primaryKey().defaultRandom(),
  canonicalKey: text("canonical_key").notNull().references(() => tutorAttendanceEnrollments.canonicalKey),
  date: date("date").notNull(),
  proposedIn: timestamp("proposed_in", { withTimezone: true }),
  proposedOut: timestamp("proposed_out", { withTimezone: true }),
  reason: text("reason").notNull(),
  expectedRevision: integer("expected_revision").notNull(),
  status: text("status").notNull().default("pending"),
  requestedBy: text("requested_by").notNull(),
  requestKey: uuid("request_key").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  reviewedBy: text("reviewed_by"),
  reviewReason: text("review_reason"),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
}, t => [uniqueIndex("ta_correction_request_idx").on(t.requestedBy, t.requestKey), index("ta_correction_status_idx").on(t.status, t.date), check("ta_correction_status", sql`${t.status} IN ('pending', 'approved', 'rejected')`)]);

export const tutorAttendanceAudit = pgTable("tutor_attendance_audit", {
  id: uuid("id").primaryKey().defaultRandom(),
  actor: text("actor").notNull(),
  action: text("action").notNull(),
  canonicalKey: text("canonical_key"),
  date: date("date"),
  data: jsonb("data").$type<Record<string, unknown>>().notNull(),
  requestKey: uuid("request_key"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex("ta_audit_request_idx").on(t.actor, t.requestKey).where(sql`${t.requestKey} IS NOT NULL`), index("ta_audit_key_date_idx").on(t.canonicalKey, t.date)]);
// Quarterly QA records are independent of rotating Wise snapshots.
export const tutorSitInGrants = pgTable(
  "tutor_sit_in_grants",
  {
    email: text("email").primaryKey(),
    role: text("role").notNull().default("observer"),
    departments: jsonb("departments").$type<string[]>().notNull().default([]),
    scopes: jsonb("scopes").$type<string[] | null>(),
    canonicalKey: text("canonical_key"),
    active: boolean("active").notNull().default(true),
    revision: integer("revision").notNull().default(0),
    operationOwner: text("operation_owner"),
    operationUntil: timestamp("operation_until", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "sit_in_grant_role",
      sql`${t.role} in ('observer', 'coordinator', 'manager')`,
    ),
  ],
);

export const tutorSitInMappings = pgTable("tutor_sit_in_mappings", {
  classId: text("class_id").primaryKey(),
  departments: jsonb("departments").$type<string[]>().notNull().default([]),
  scopes: jsonb("scopes").$type<string[] | null>(),
  revision: integer("revision").notNull().default(0),
  updatedBy: text("updated_by").notNull(),
  reason: text("reason").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const tutorSitInAssignments = pgTable(
  "tutor_sit_in_assignments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    quarter: text("quarter").notNull(),
    department: text("department").notNull(),
    coverageScope: text("coverage_scope"),
    allocationMode: text("allocation_mode").notNull().default("automatic"),
    canonicalKey: text("canonical_key").notNull(),
    tutorName: text("tutor_name").notNull(),
    observerEmail: text("observer_email"),
    status: text("status").notNull().default("pending"),
    reason: text("reason"),
    revision: integer("revision").notNull().default(0),
    suggestions: jsonb("suggestions")
      .$type<import("../tutor-sit-ins/model").Suggestion[]>()
      .notNull()
      .default([]),
    suggestionError: text("suggestion_error"),
    readinessIssues: jsonb("readiness_issues").$type<import("../tutor-sit-ins/model").ReadinessIssue[]>().notNull().default([]),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("sit_in_quarter_tutor_scope").on(
      t.quarter,
      t.canonicalKey,
      sql`coalesce(${t.coverageScope}, case when ${t.department} = 'iseb' then 'iseb_other' else ${t.department} end)`,
    ).where(sql`${t.status} <> 'superseded'`),
    index("sit_in_assignment_observer").on(t.observerEmail, t.quarter),
    check(
      "sit_in_assignment_status",
      sql`${t.status} in ('pending','scheduled','needs_rescheduling','completed','exempt','superseded')`,
    ),
    check(
      "sit_in_quarter_check",
      sql`${t.quarter} ~ '^[0-9]{4}-Q[1-4]$' AND ${t.quarter} >= '2026-Q4' AND ${t.quarter} <= '2100-Q4'`,
    ),
    check(
      "sit_in_department_check",
      sql`${t.department} IN ('physics','maths','english','chemistry','iseb','science')`,
    ),
    check("sit_in_scope_check", sql`${t.coverageScope} IS NULL OR (${t.department} <> 'iseb' AND ${t.coverageScope} = ${t.department}) OR (${t.department} = 'iseb' AND ${t.coverageScope} IN ('iseb_english_vr','iseb_maths_vr','iseb_other'))`),
    check("sit_in_allocation_mode", sql`${t.allocationMode} IN ('automatic','manual')`),
  ],
);

export const tutorSitInObservations = pgTable(
  "tutor_sit_in_observations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    assignmentId: uuid("assignment_id")
      .notNull()
      .references(() => tutorSitInAssignments.id),
    observerEmail: text("observer_email").notNull(),
    observerCanonicalKey: text("observer_canonical_key").notNull(),
    lesson: jsonb("lesson")
      .$type<import("../tutor-sit-ins/model").Lesson>()
      .notNull(),
    startTime: timestamp("start_time", { withTimezone: true }).notNull(),
    endTime: timestamp("end_time", { withTimezone: true }).notNull(),
    current: boolean("current").notNull().default(true),
    invalidReason: text("invalid_reason"),
    calendarId: text("calendar_id"),
    calendarProvider: text("calendar_provider").$type<"google" | "microsoft">(),
    calendarAccountId: text("calendar_account_id"),
    eventId: text("event_id"),
    calendarSyncedAt: timestamp("calendar_synced_at", { withTimezone: true }),
    calendarAttemptedAt: timestamp("calendar_attempted_at", { withTimezone: true }),
    eventEtag: text("event_etag"),
    eventUrl: text("event_url"),
    calendarStatus: text("calendar_status").notNull().default("pending"),
    calendarError: text("calendar_error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("sit_in_one_current_observation")
      .on(t.assignmentId)
      .where(sql`${t.current} = true`),
    uniqueIndex("sit_in_calendar_event").on(
      t.observerEmail,
      t.calendarProvider,
      t.calendarId,
      t.eventId,
    ),
    index("sit_in_observer_times").on(t.observerEmail, t.startTime),
    check("sit_in_time_order", sql`${t.endTime} > ${t.startTime}`),
    check("sit_in_observation_provider", sql`${t.calendarProvider} IN ('google','microsoft')`),
  ],
);

export const tutorSitInReports = pgTable(
  "tutor_sit_in_reports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    assignmentId: uuid("assignment_id")
      .notNull()
      .references(() => tutorSitInAssignments.id),
    observationId: uuid("observation_id")
      .notNull()
      .references(() => tutorSitInObservations.id),
    authorEmail: text("author_email").notNull(),
    reportVersion: integer("report_version").notNull(),
    revision: integer("revision").notNull().default(0),
    rubric: jsonb("rubric")
      .$type<import("../tutor-sit-ins/rubric").Rubric>()
      .notNull(),
    data: jsonb("data")
      .$type<import("../tutor-sit-ins/rubric").ReportData>()
      .notNull(),
    score: integer("score"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    late: boolean("late").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("sit_in_report_version").on(t.assignmentId, t.reportVersion),
    check(
      "sit_in_score_check",
      sql`${t.score} IS NULL OR ${t.score} BETWEEN 10 AND 100`,
    ),
  ],
);

export const tutorSitInCalendarConnections = pgTable(
  "tutor_sit_in_calendar_connections",
  {
    email: text("email").primaryKey(),
    provider: text("provider").$type<"google" | "microsoft">().notNull().default("google"),
    providerAccountId: text("provider_account_id"),
    accountEmail: text("account_email"),
    // Retained for rolling Google releases; Microsoft connections leave these null.
    googleEmail: text("google_email"),
    googleSubject: text("google_subject"),
    accessTokenCiphertext: text("access_token_ciphertext").notNull(),
    refreshTokenCiphertext: text("refresh_token_ciphertext"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    scope: text("scope").notNull(),
    calendarId: text("calendar_id").notNull().default("primary"),
    busyCalendarIds: jsonb("busy_calendar_ids")
      .$type<string[]>()
      .notNull()
      .default(["primary"]),
    revision: integer("revision").notNull().default(0),
    lastError: text("last_error"),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [check("sit_in_calendar_provider", sql`${t.provider} IN ('google','microsoft')`)],
);

export const tutorSitInCommunications = pgTable(
  "tutor_sit_in_communications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    observationId: uuid("observation_id")
      .notNull()
      .references(() => tutorSitInObservations.id),
    familyKey: text("family_key").notNull(),
    kind: text("kind").notNull(),
    participants: jsonb("participants")
      .$type<import("../tutor-sit-ins/model").Participant[]>()
      .notNull(),
    unresolved: boolean("unresolved").notNull().default(false),
    parentInformedAt: timestamp("parent_informed_at", { withTimezone: true }),
    parentInformedBy: text("parent_informed_by"),
    studentInformedAt: timestamp("student_informed_at", { withTimezone: true }),
    studentInformedBy: text("student_informed_by"),
    supersededAt: timestamp("superseded_at", { withTimezone: true }),
    revision: integer("revision").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("sit_in_communication_family").on(
      t.observationId,
      t.familyKey,
      t.kind,
    ),
  ],
);

export const tutorSitInJobs = pgTable(
  "tutor_sit_in_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    key: text("key").notNull(),
    kind: text("kind").notNull(),
    observationId: uuid("observation_id").references(
      () => tutorSitInObservations.id,
    ),
    recipient: text("recipient"),
    payload: jsonb("payload")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    status: text("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    retryAt: timestamp("retry_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    leaseOwner: text("lease_owner"),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("sit_in_job_key").on(t.key),
    index("sit_in_job_pending").on(t.status, t.retryAt),
  ],
);

export const tutorSitInAudit = pgTable("tutor_sit_in_audit", {
  id: uuid("id").primaryKey().defaultRandom(),
  actor: text("actor").notNull(),
  action: text("action").notNull(),
  entityId: text("entity_id").notNull(),
  detail: jsonb("detail")
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const tutorSitInWorkerState = pgTable("tutor_sit_in_worker_state", {
  key: text("key").primaryKey(),
  owner: text("owner"),
  leaseUntil: timestamp("lease_until", { withTimezone: true }),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
});

// ---------------------------------------------------------------------------
// Feedback autowriter (migration 0097). Drafts tutors' post-class feedback
// from Wise's AI meeting summary and completes Wise's blank auto-submission.
// ---------------------------------------------------------------------------

/** The single control row: mode, global halt, per-tutor switches and the sweep lease. */
export const feedbackAutowriterControl = pgTable("feedback_autowriter_control", {
  id: text("id").primaryKey().default("default"),
  mode: text("mode").$type<"off" | "shadow" | "live">().notNull().default("shadow"),
  disabledTutors: jsonb("disabled_tutors").$type<string[]>().notNull().default([]),
  haltedAt: timestamp("halted_at", { withTimezone: true }),
  haltReason: text("halt_reason"),
  leaseToken: uuid("lease_token"),
  leaseUntil: timestamp("lease_until", { withTimezone: true }),
  updatedBy: text("updated_by"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** One row per Wise session the autowriter has looked at; the exactly-once POST ledger. */
export const feedbackAutowriterSessions = pgTable("feedback_autowriter_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  wiseSessionId: text("wise_session_id").notNull(),
  wiseClassId: text("wise_class_id"),
  wiseTeacherUserId: text("wise_teacher_user_id"),
  scheduledEndAt: timestamp("scheduled_end_at", { withTimezone: true }),
  deadlineAt: timestamp("deadline_at", { withTimezone: true }),
  state: text("state").$type<
    | "pending" | "generating" | "would_submit" | "posting" | "awaiting_event" | "verified" | "held"
    | "skipped_human" | "skipped_scope" | "expired" | "rejected" | "unknown_outcome" | "verify_failed"
    | "awaiting_recording" | "transcribing"
  >().notNull().default("pending"),
  /** What the draft is written from: Wise's AI summary, or the Soniox transcript (second pass, 0098). */
  evidence: text("evidence").$type<"summary" | "transcript">().notNull().default("summary"),
  sonioxTranscriptionId: text("soniox_transcription_id"),
  reason: text("reason"),
  attempts: integer("attempts").notNull().default(0),
  retryCount: integer("retry_count").notNull().default(0),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
  leaseToken: uuid("lease_token"),
  leaseUntil: timestamp("lease_until", { withTimezone: true }),
  arm: text("arm").$type<"glm" | "luna" | "sol" | "terra">(),
  fields: jsonb("fields").$type<Record<string, string>>(),
  fieldsSha256: text("fields_sha256"),
  billing: jsonb("billing").$type<Record<string, unknown>>(),
  bodyHash: text("body_hash"),
  postStartedAt: timestamp("post_started_at", { withTimezone: true }),
  verifiedEvent: jsonb("verified_event").$type<Record<string, unknown>>(),
  alertsSent: jsonb("alerts_sent").$type<Record<string, string>>().notNull().default({}),
  lastTrigger: text("last_trigger"),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("feedback_autowriter_sessions_wise_session_idx").on(table.wiseSessionId),
  index("feedback_autowriter_sessions_state_idx").on(table.state, table.nextAttemptAt),
  // At most one feedback POST in flight at a time (see migration 0097).
  uniqueIndex("feedback_autowriter_sessions_single_posting_idx")
    .on(table.state)
    .where(sql`${table.state} = 'posting'`),
]);

/** One row per billed model call: OpenRouter writer/judge, or a Soniox transcription. */
export const feedbackAutowriterCalls = pgTable("feedback_autowriter_calls", {
  id: uuid("id").primaryKey().defaultRandom(),
  wiseSessionId: text("wise_session_id").notNull(),
  role: text("role").$type<"writer" | "judge" | "transcriber">().notNull(),
  arm: text("arm").$type<"glm" | "luna" | "sol" | "terra" | "soniox">().notNull(),
  requestedModel: text("requested_model").notNull(),
  resolvedModel: text("resolved_model"),
  provider: text("provider"),
  ok: boolean("ok").notNull(),
  error: text("error"),
  finishReason: text("finish_reason"),
  promptTokens: integer("prompt_tokens"),
  completionTokens: integer("completion_tokens"),
  reasoningTokens: integer("reasoning_tokens"),
  cachedTokens: integer("cached_tokens"),
  costUsd: numeric("cost_usd", { precision: 12, scale: 8 }),
  latencyMs: integer("latency_ms"),
  result: jsonb("result").$type<Record<string, unknown>>(),
  promptVersion: integer("prompt_version").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("feedback_autowriter_calls_session_idx").on(table.wiseSessionId, table.createdAt),
  index("feedback_autowriter_calls_created_idx").on(table.createdAt),
]);

/** Raw Wise webhook deliveries (Wise sends no event id; `dedupe_key` is synthesized). */
export const wiseWebhookEvents = pgTable("wise_webhook_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  dedupeKey: text("dedupe_key").notNull(),
  eventName: text("event_name"),
  wiseSessionId: text("wise_session_id"),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  processedAt: timestamp("processed_at", { withTimezone: true }),
  outcome: text("outcome"),
}, (table) => [
  uniqueIndex("wise_webhook_events_dedupe_idx").on(table.dedupeKey),
  index("wise_webhook_events_session_idx").on(table.wiseSessionId, table.receivedAt),
]);

/**
 * Resend delivery webhooks (email.sent / delivered / bounced / complained /
 * delivery_delayed / failed). One row per Svix message id; recipient and
 * content are deliberately not stored — join on provider_message_id to the
 * sending feature's own log when an address is needed.
 */
export const emailDeliveryEvents = pgTable("email_delivery_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  svixId: text("svix_id").notNull(),
  provider: text("provider").notNull().default("resend"),
  providerMessageId: text("provider_message_id"),
  eventType: text("event_type").notNull(),
  bounceType: text("bounce_type"),
  occurredAt: timestamp("occurred_at", { withTimezone: true }),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("email_delivery_events_svix_idx").on(table.svixId),
  index("email_delivery_events_message_idx").on(table.providerMessageId),
  index("email_delivery_events_type_idx").on(table.eventType, table.receivedAt),
]);

// ---------------------------------------------------------------------------
// Feedback autowriter operating loop, Phase 1 (migration 0101): measurement.
// Immutable post log, owner verdicts, fixes measured from Wise activity events,
// quality metrics and the expansion gate. Nothing here writes to Wise.
// ---------------------------------------------------------------------------

export type AutowriterVerdictSeverity = "cosmetic" | "factual" | "critical";
export type AutowriterCriticalCategory = "wrong_person" | "billing_status" | "invented_content" | "should_not_have_posted";

/** Every text put in Wise for a class: the first shot and each re-post. Content immutable (trigger, 55000). */
export const feedbackAutowriterPosts = pgTable("feedback_autowriter_posts", {
  id: uuid("id").primaryKey().defaultRandom(),
  wiseSessionId: text("wise_session_id").notNull(),
  wiseClassId: text("wise_class_id"),
  wiseTeacherUserId: text("wise_teacher_user_id"),
  /** `policy`: a one-time re-post for an owner policy change (the 29 Sep nickname rule), never counted as a fix. */
  kind: text("kind").$type<"first_shot" | "correction" | "policy">().notNull(),
  correctionId: uuid("correction_id"),
  fields: jsonb("fields").$type<Record<string, string>>().notNull(),
  fieldsSha256: text("fields_sha256").notNull(),
  bodyHash: text("body_hash"),
  billing: jsonb("billing").$type<Record<string, unknown>>().notNull(),
  arm: text("arm"),
  evidence: text("evidence"),
  pipeline: jsonb("pipeline").$type<Record<string, unknown>>(),
  actorKind: text("actor_kind").$type<"autowriter" | "owner" | "agent" | "script">().notNull(),
  actor: text("actor").notNull(),
  reason: text("reason"),
  postStartedAt: timestamp("post_started_at", { withTimezone: true }),
  postFinishedAt: timestamp("post_finished_at", { withTimezone: true }),
  outcome: text("outcome").$type<
    "posting" | "awaiting_event" | "verified" | "not_sent" | "rejected" | "unknown_outcome" | "verify_failed"
  >().notNull(),
  verification: jsonb("verification").$type<Record<string, unknown>>().notNull().default({}),
  provenance: text("provenance").$type<"snapshot" | "live" | "backfill">().notNull(),
  reconstruction: jsonb("reconstruction").$type<Record<string, unknown>>(),
  /** A writer's own idempotency key (e.g. `nickname-fix:<session>`): the same re-post is never recorded twice. */
  dedupeKey: text("dedupe_key"),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  settledAt: timestamp("settled_at", { withTimezone: true }),
}, (table) => [
  uniqueIndex("feedback_autowriter_posts_first_shot_idx").on(table.wiseSessionId).where(sql`${table.kind} = 'first_shot'`),
  uniqueIndex("feedback_autowriter_posts_dedupe_idx").on(table.dedupeKey).where(sql`${table.dedupeKey} IS NOT NULL`),
  index("feedback_autowriter_posts_session_idx").on(table.wiseSessionId, table.recordedAt),
]);

/** Owner verdicts, append-only, pinned to the fields_sha256 of the text judged. */
export const feedbackAutowriterVerdicts = pgTable("feedback_autowriter_verdicts", {
  id: uuid("id").primaryKey().defaultRandom(),
  wiseSessionId: text("wise_session_id").notNull(),
  targetKind: text("target_kind").$type<"post" | "dry_run">().notNull().default("post"),
  postId: uuid("post_id").references(() => feedbackAutowriterPosts.id),
  dryRunId: uuid("dry_run_id"),
  fieldsSha256: text("fields_sha256").notNull(),
  verdict: text("verdict").$type<"approve" | "needs_fix">().notNull(),
  severity: text("severity").$type<AutowriterVerdictSeverity>(),
  criticalCategory: text("critical_category").$type<AutowriterCriticalCategory>(),
  note: text("note"),
  reviewer: text("reviewer").notNull(),
  source: text("source").$type<"dashboard" | "backfill">().notNull(),
  supersedesId: uuid("supersedes_id").references((): AnyPgColumn => feedbackAutowriterVerdicts.id),
  /** This verdict replaced a harsher judgement (critical verdict or flag, or a major verdict) with a milder one, with a note. */
  downgradedFrom: text("downgraded_from").$type<"critical" | "factual">(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("feedback_autowriter_verdicts_session_idx").on(table.wiseSessionId, table.createdAt),
  check("feedback_autowriter_verdicts_downgrade_check", sql`${table.downgradedFrom} IS NULL OR (btrim(coalesce(${table.note}, '')) <> '' AND (
    (${table.downgradedFrom} = 'critical' AND coalesce(${table.severity}, '') <> 'critical')
    OR (${table.downgradedFrom} = 'factual' AND coalesce(${table.severity}, '') NOT IN ('critical', 'factual'))))`),
]);

/** One per posted class: review inclusion (drawn once, before any flag) and the current verdict. */
export const feedbackAutowriterReviews = pgTable("feedback_autowriter_reviews", {
  wiseSessionId: text("wise_session_id").primaryKey(),
  firstPostId: uuid("first_post_id").notNull().unique().references(() => feedbackAutowriterPosts.id),
  tutorKey: text("tutor_key").notNull(),
  wiseTeacherUserId: text("wise_teacher_user_id"),
  classEndedAt: timestamp("class_ended_at", { withTimezone: true }),
  bangkokDate: date("bangkok_date", { mode: "string" }).notNull(),
  inclusionReason: text("inclusion_reason").$type<"new_tutor" | "random_sample" | "not_sampled">().notNull(),
  inclusionProbability: numeric("inclusion_probability", { precision: 4, scale: 3 }).notNull(),
  sampleDraw: doublePrecision("sample_draw").notNull(),
  samplingPolicy: text("sampling_policy").notNull(),
  flaggedAt: timestamp("flagged_at", { withTimezone: true }),
  flagSources: text("flag_sources").array().notNull().default(sql`'{}'::text[]`),
  currentVerdictId: uuid("current_verdict_id").references(() => feedbackAutowriterVerdicts.id),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  /** Saves after our first post, up to the current Approve (all of them while there is none) … */
  measuredFixCount: integer("measured_fix_count").notNull().default(0),
  /** … and the same saves per actor kind. */
  measuredFixesByActor: jsonb("measured_fixes_by_actor").$type<Record<string, number>>().notNull().default({}),
  correctionsVerified: integer("corrections_verified").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("feedback_autowriter_reviews_date_idx").on(table.bangkokDate, table.tutorKey),
]);

/** Reasons a post needs the owner's eyes; resolved by the next verdict on the class. */
export const feedbackAutowriterFlags = pgTable("feedback_autowriter_flags", {
  id: uuid("id").primaryKey().defaultRandom(),
  wiseSessionId: text("wise_session_id").notNull(),
  source: text("source").$type<"measured_fix" | "agent" | "owner" | "api_unmatched" | "system">().notNull(),
  suggestedSeverity: text("suggested_severity").$type<AutowriterVerdictSeverity>(),
  suggestedCategory: text("suggested_category").$type<AutowriterCriticalCategory>(),
  note: text("note"),
  createdBy: text("created_by").notNull(),
  idempotencyKey: text("idempotency_key").notNull().unique(),
  resolvedByVerdictId: uuid("resolved_by_verdict_id").references(() => feedbackAutowriterVerdicts.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("feedback_autowriter_flags_open_idx").on(table.wiseSessionId).where(sql`${table.resolvedByVerdictId} IS NULL`),
]);

/** Feedback saves on autowriter classes, derived from `wise_activity_events` (re-derivable). */
export const feedbackAutowriterFixEvents = pgTable("feedback_autowriter_fix_events", {
  wiseEventId: text("wise_event_id").primaryKey(),
  wiseActivityEventId: uuid("wise_activity_event_id").references(() => wiseActivityEvents.id, { onDelete: "set null" }),
  wiseSessionId: text("wise_session_id").notNull(),
  eventAt: timestamp("event_at", { withTimezone: true }).notNull(),
  actorWiseUserId: text("actor_wise_user_id"),
  actorRole: text("actor_role"),
  autoSubmitted: boolean("auto_submitted"),
  actorKind: text("actor_kind").$type<
    | "autowriter_first" | "autowriter_correction" | "autowriter_policy" | "api_actor_unmatched" | "owner_web" | "tutor"
    | "other_staff" | "student" | "auto"
  >().notNull(),
  postId: uuid("post_id").references(() => feedbackAutowriterPosts.id),
  countsAsFix: boolean("counts_as_fix").notNull(),
  classifierVersion: integer("classifier_version").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("feedback_autowriter_fix_events_session_idx").on(table.wiseSessionId, table.eventAt),
]);

/** Outbox of things a person must know; critical ones are pushed (email, optional LINE) and retried. */
export const feedbackAutowriterIncidents = pgTable("feedback_autowriter_incidents", {
  id: uuid("id").primaryKey().defaultRandom(),
  dedupeKey: text("dedupe_key").notNull().unique(),
  kind: text("kind").$type<
    | "halt" | "correction_failed" | "critical_verdict" | "critical_flag" | "credit_entries_changed"
    | "api_actor_unmatched" | "first_shot_unverified" | "scan_failed"
    | "atom_collection_failed" | "style_review_flagged" | "style_review_unavailable" | "style_review_source_missing"
    | "atom_record_skipped" | "style_problem_recurring" | "model_credit"
  >().notNull(),
  severity: text("severity").$type<"critical" | "info">().notNull(),
  wiseSessionId: text("wise_session_id"),
  summary: text("summary").notNull(),
  detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default({}),
  pushStatus: text("push_status").$type<"pending" | "sent" | "failed" | "not_required">().notNull(),
  pushAttempts: integer("push_attempts").notNull().default(0),
  pushedChannels: text("pushed_channels").array().notNull().default(sql`'{}'::text[]`),
  pushedAt: timestamp("pushed_at", { withTimezone: true }),
  lastPushError: text("last_push_error"),
  nextPushAt: timestamp("next_push_at", { withTimezone: true }),
  acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
  acknowledgedBy: text("acknowledged_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("feedback_autowriter_incidents_pending_idx").on(table.nextPushAt).where(sql`${table.pushStatus} = 'pending'`),
]);

/** Quality metrics per Bangkok date and tutor (`*` = all); recomputed by the review job. */
export const feedbackAutowriterDailyMetrics = pgTable("feedback_autowriter_daily_metrics", {
  metricDate: date("metric_date", { mode: "string" }).notNull(),
  tutorKey: text("tutor_key").notNull(),
  liveMode: boolean("live_mode").notNull().default(false),
  posted: integer("posted").notNull().default(0),
  required: integer("required").notNull().default(0),
  reviewed: integer("reviewed").notNull().default(0),
  requiredPending: integer("required_pending").notNull().default(0),
  accurate: integer("accurate").notNull().default(0),
  cosmetic: integer("cosmetic").notNull().default(0),
  factual: integer("factual").notNull().default(0),
  critical: integer("critical").notNull().default(0),
  eligible: integer("eligible").notNull().default(0),
  excludedScope: integer("excluded_scope").notNull().default(0),
  excludedTutorFirst: integer("excluded_tutor_first").notNull().default(0),
  /** Held for the class's own data (D-03: recording, speakers, transcript, absence, not a Wise user): left out. */
  excludedDataQuality: integer("excluded_data_quality").notNull().default(0),
  excludedTutorOff: integer("excluded_tutor_off").notNull().default(0),
  excludedNotLive: integer("excluded_not_live").notNull().default(0),
  pending: integer("pending").notNull().default(0),
  unseen: integer("unseen").notNull().default(0),
  /** Any other hold (our drafts rejected, form or billing drift, errors): a miss. */
  held: integer("held").notNull().default(0),
  expired: integer("expired").notNull().default(0),
  failed: integer("failed").notNull().default(0),
  /** A person wrote the class after we started writing it (our first writer call). */
  late: integer("late").notNull().default(0),
  measuredFixClasses: integer("measured_fix_classes").notNull().default(0),
  correctionsVerified: integer("corrections_verified").notNull().default(0),
  policyVersion: integer("policy_version").notNull(),
  computedAt: timestamp("computed_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.metricDate, table.tutorKey] }),
]);

/** Expansion-gate evaluations, append-only; one `daily` row per Bangkok date. */
export const feedbackAutowriterGateEvaluations = pgTable("feedback_autowriter_gate_evaluations", {
  id: uuid("id").primaryKey().defaultRandom(),
  evalKind: text("eval_kind").$type<"daily" | "on_demand" | "expansion_confirm">().notNull(),
  bangkokDate: date("bangkok_date", { mode: "string" }).notNull(),
  windowStart: date("window_start", { mode: "string" }).notNull(),
  windowEnd: date("window_end", { mode: "string" }).notNull(),
  rosterTutors: text("roster_tutors").array().notNull(),
  reviewed: integer("reviewed").notNull(),
  accurate: integer("accurate").notNull(),
  /** Unrounded (a rounded bound could read as meeting a threshold the status says it missed). */
  wilsonLower: doublePrecision("wilson_lower").notNull(),
  critical: integer("critical").notNull(),
  pendingCriticalFlags: integer("pending_critical_flags").notNull(),
  pendingFlaggedReviews: integer("pending_flagged_reviews").notNull(),
  requiredPending: integer("required_pending").notNull(),
  unrecordedPosts: integer("unrecorded_posts").notNull(),
  unexplainedApiWrites: integer("unexplained_api_writes").notNull(),
  coverageNum: integer("coverage_num").notNull(),
  coverageDen: integer("coverage_den").notNull(),
  status: text("status").$type<"insufficient_data" | "below_head_start" | "head_start" | "pass" | "blocked_critical">().notNull(),
  reasons: text("reasons").array().notNull().default(sql`'{}'::text[]`),
  thresholds: jsonb("thresholds").$type<Record<string, unknown>>().notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("feedback_autowriter_gate_evaluations_daily_idx").on(table.bangkokDate).where(sql`${table.evalKind} = 'daily'`),
  check("feedback_autowriter_gate_evaluations_wilson_lower_check", sql`${table.wilsonLower} >= 0 AND ${table.wilsonLower} <= 1`),
]);

/** Run ledger of the hourly review job; single-flight through the partial unique index on `running`. */
export const feedbackAutowriterReviewRuns = pgTable("feedback_autowriter_review_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  status: text("status").$type<"running" | "succeeded" | "failed">().notNull().default("running"),
  triggerSource: text("trigger_source").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  counts: jsonb("counts").$type<Record<string, unknown>>().notNull().default({}),
  errorSummary: text("error_summary"),
}, (table) => [
  uniqueIndex("feedback_autowriter_review_runs_single_running_idx").on(table.status).where(sql`${table.status} = 'running'`),
  index("feedback_autowriter_review_runs_started_idx").on(table.startedAt),
]);

/**
 * Every change of the control row's mode or tutor switches (trigger on `feedback_autowriter_control`), append-only.
 * Coverage judges each class by the switches during its own posting window.
 */
export const feedbackAutowriterControlHistory = pgTable("feedback_autowriter_control_history", {
  id: uuid("id").primaryKey().defaultRandom(),
  changedAt: timestamp("changed_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  mode: text("mode").$type<"off" | "shadow" | "live">().notNull(),
  disabledTutors: jsonb("disabled_tutors").$type<string[]>().notNull(),
  source: text("source").$type<"seed" | "change">().notNull(),
  updatedBy: text("updated_by"),
}, (table) => [
  index("feedback_autowriter_control_history_changed_idx").on(table.changedAt),
]);

/** Roster accounts as the review job saw them (a class the autowriter never saw is judged only while on the roster). */
export const feedbackAutowriterRosterAccounts = pgTable("feedback_autowriter_roster_accounts", {
  wiseTeacherUserId: text("wise_teacher_user_id").primaryKey(),
  tutorKey: text("tutor_key").notNull(),
  firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull(),
}, (table) => [
  check("feedback_autowriter_roster_accounts_seen_check", sql`${table.lastSeenAt} >= ${table.firstSeenAt}`),
]);

/** Owner overrides of a tutor–student pair's lesson language (wise_class_id + tutor_key); clearing deletes the row. Display only until routing reads it (0116). */
export const feedbackAutowriterPairLanguages = pgTable("feedback_autowriter_pair_languages", {
  wiseClassId: text("wise_class_id").notNull(),
  tutorKey: text("tutor_key").notNull(),
  language: text("language").$type<"english" | "bilingual" | "thai">().notNull(),
  setBy: text("set_by").notNull(),
  setAt: timestamp("set_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.wiseClassId, table.tutorKey] }),
  check("feedback_autowriter_pair_languages_language_check", sql`${table.language} IN ('english', 'bilingual', 'thai')`),
]);

// ── Tutor Offboarding ────────────────────────────────────────────────

/** "Still with us" decisions on the departed-tutor detector; each keeps the score it overrode (future labels). */
// OFF-15: last complete read of the owner's termination sheet, plus latest source health.
export const tutorOffboardingSheetSource = pgTable("tutor_offboarding_sheet_source", {
  sourceKey: text("source_key").primaryKey(),
  rows: jsonb("rows").$type<Array<{
    sourceRow: number; fullName: string; wiseName: string; nickname: string;
    emails: string[]; terminated: boolean;
  }>>().notNull().default([]),
  checkedAt: timestamp("checked_at", { withTimezone: true }),
  attemptedAt: timestamp("attempted_at", { withTimezone: true }).notNull().defaultNow(),
  lastError: text("last_error"),
});

export const tutorOffboardingDecisions = pgTable("tutor_offboarding_decisions", {
  id: uuid("id").primaryKey().defaultRandom(),
  canonicalKey: text("canonical_key").notNull(),
  kind: text("kind").notNull().default("still_with_us"),
  note: text("note"),
  snoozeUntil: timestamp("snooze_until", { withTimezone: true }).notNull(),
  likelihoodAtDecision: integer("likelihood_at_decision").notNull(),
  bandAtDecision: text("band_at_decision").notNull(),
  reasons: jsonb("reasons").$type<string[]>().notNull().default([]),
  decidedByEmail: text("decided_by_email").notNull(),
  decidedAt: timestamp("decided_at", { withTimezone: true }).notNull().defaultNow(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  revokedByEmail: text("revoked_by_email"),
}, (table) => [
  index("tod_open_key_idx").on(table.canonicalKey).where(sql`${table.revokedAt} is null`),
  index("tod_decided_at_idx").on(table.decidedAt),
  check("tod_kind_check", sql`${table.kind} in ('still_with_us')`),
  check("tod_band_check", sql`${table.bandAtDecision} in ('very_likely_gone', 'likely_gone', 'unclear', 'active')`),
]);

/** OFF-11: who may remove departed tutors from Wise. Managed by the owner; read fresh on every request. */
export const tutorOffboardingAccessGrants = pgTable("tutor_offboarding_access_grants", {
  email: text("email").primaryKey(),
  grantedByEmail: text("granted_by_email").notNull(),
  grantedAt: timestamp("granted_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Grant-change history: the application only appends; no database immutability trigger. */
export const tutorOffboardingAccessAuditLog = pgTable("tutor_offboarding_access_audit_log", {
  id: uuid("id").primaryKey().defaultRandom(),
  action: text("action").notNull(),
  email: text("email").notNull(),
  actorEmail: text("actor_email").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("toaal_created_at_idx").on(table.createdAt),
  check("toaal_action_check", sql`${table.action} in ('grant', 'revoke')`),
]);

/** A preview/apply lifecycle for an explicitly selected person-level removal. */
export const tutorOffboardingRuns = pgTable("tutor_offboarding_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  status: text("status").notNull(),
  mode: text("mode").notNull(),
  reason: text("reason"),
  previewToken: text("preview_token").notNull(),
  previewExpiresAt: timestamp("preview_expires_at", { withTimezone: true }).notNull(),
  tutorCount: integer("tutor_count").notNull(),
  accountCount: integer("account_count").notNull(),
  createdByEmail: text("created_by_email").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  appliedByEmail: text("applied_by_email"),
  appliedAt: timestamp("applied_at", { withTimezone: true }),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
}, (table) => [
  uniqueIndex("tutor_offboarding_one_applying_uidx").on(table.status).where(sql`${table.status} = 'applying'`),
  index("tutor_offboarding_runs_created_at_idx").on(table.createdAt),
  check("tutor_offboarding_run_status_check", sql`${table.status} in ('previewed', 'applying', 'applied', 'applied_with_errors', 'expired')`),
  check("tutor_offboarding_run_mode_check", sql`${table.mode} in ('live', 'manual')`),
]);

/** Immutable per-account snapshot and result log for each removal run. */
export const tutorOffboardingRunAccounts = pgTable("tutor_offboarding_run_accounts", {
  id: uuid("id").primaryKey().defaultRandom(),
  runId: uuid("run_id").notNull().references(() => tutorOffboardingRuns.id, { onDelete: "cascade" }),
  canonicalKey: text("canonical_key").notNull(),
  displayName: text("display_name").notNull(),
  wiseTeacherId: text("wise_teacher_id").notNull(),
  wiseUserId: text("wise_user_id"),
  isOnlineVariant: boolean("is_online_variant").notNull(),
  accountSnapshot: jsonb("account_snapshot").$type<WiseTeacher>().notNull(),
  likelihoodAtPreview: integer("likelihood_at_preview").notNull(),
  reasons: jsonb("reasons").$type<string[]>().notNull().default([]),
  plan: text("plan").notNull(),
  skipReason: text("skip_reason"),
  status: text("status").notNull().default("planned"),
  requestPayload: jsonb("request_payload").$type<Record<string, unknown> | null>(),
  responsePayload: jsonb("response_payload").$type<Record<string, unknown> | null>(),
  errorMessage: text("error_message"),
  localStateBefore: jsonb("local_state_before").$type<{ contactActive: boolean | null; profileActive: boolean | null } | null>(),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  verifiedAt: timestamp("verified_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("tutor_offboarding_run_account_teacher_uidx").on(table.runId, table.wiseTeacherId),
  index("tutor_offboarding_run_accounts_run_idx").on(table.runId),
  check("tutor_offboarding_run_account_plan_check", sql`${table.plan} in ('remove', 'skip')`),
  check("tutor_offboarding_run_account_status_check", sql`${table.status} in ('planned', 'skipped', 'sending', 'sent', 'rejected', 'unknown', 'verified', 'not_removed', 'manual_required', 'removed_manually', 'restored')`),
]);


// ISEB feedback enrichment. Stable student links are approved by staff; activity evidence is append-only.
export const feedbackAtomLinks = pgTable("feedback_atom_links", {
  id: uuid("id").primaryKey().defaultRandom(),
  wiseStudentId: text("wise_student_id").notNull(),
  atomStudentId: text("atom_student_id").notNull(),
  wiseName: text("wise_name").notNull(),
  atomName: text("atom_name").notNull(),
  revision: integer("revision").notNull(),
  active: boolean("active").notNull().default(true),
  approvedBy: text("approved_by").notNull(),
  approvedAt: timestamp("approved_at", { withTimezone: true }).notNull().defaultNow(),
  note: text("note").notNull(),
}, table => [
  uniqueIndex("feedback_atom_link_revision_idx").on(table.wiseStudentId, table.revision),
  uniqueIndex("feedback_atom_link_wise_active_idx").on(table.wiseStudentId).where(sql`${table.active}`),
  uniqueIndex("feedback_atom_link_atom_active_idx").on(table.atomStudentId).where(sql`${table.active}`),
]);

export const feedbackAtomSyncRuns = pgTable("feedback_atom_sync_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  status: text("status").$type<"running" | "succeeded" | "failed">().notNull().default("running"),
  triggerSource: text("trigger_source").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  deploymentId: text("deployment_id"),
  counts: jsonb("counts").$type<Record<string, unknown>>().notNull().default({}),
  errorCode: text("error_code"),
}, table => [uniqueIndex("feedback_atom_single_sync_idx").on(table.status).where(sql`${table.status} = 'running'`)]);

export const feedbackAtomSnapshots = pgTable("feedback_atom_snapshots", {
  id: uuid("id").primaryKey().defaultRandom(),
  runId: uuid("run_id").notNull().references(() => feedbackAtomSyncRuns.id),
  atomStudentId: text("atom_student_id").notNull(),
  sourceHash: text("source_hash").notNull(),
  schemaVersion: integer("schema_version").notNull().default(1),
  collectedAt: timestamp("collected_at", { withTimezone: true }).notNull().defaultNow(),
  activities: jsonb("activities").$type<import("../feedback-autowriter/atom/types").AtomActivity[]>().notNull(),
}, table => [index("feedback_atom_snapshot_student_idx").on(table.atomStudentId, table.collectedAt)]);

/** One complete Wise day, shared by every student in that collection run. */
export const feedbackAtomTimetables = pgTable("feedback_atom_timetables", {
  id: uuid("id").primaryKey().defaultRandom(),
  runId: uuid("run_id").notNull().references(() => feedbackAtomSyncRuns.id),
  bangkokDate: text("bangkok_date").notNull(),
  observedAt: timestamp("observed_at", { withTimezone: true }).notNull().defaultNow(),
  lessons: jsonb("lessons").$type<import("../feedback-autowriter/atom/types").AtomLesson[]>().notNull(),
}, table => [index("feedback_atom_timetable_date_idx").on(table.bangkokDate, table.observedAt)]);

/** Exact inputs retained even after the external transcript's review window expires. */
export const feedbackIsebEvidence = pgTable("feedback_iseb_evidence", {
  id: uuid("id").primaryKey().defaultRandom(),
  wiseSessionId: text("wise_session_id").notNull(),
  evidenceHash: text("evidence_hash").notNull(),
  atom: jsonb("atom").$type<import("../feedback-autowriter/atom/types").AtomLessonEvidence>(),
  lessonRecord: text("lesson_record").notNull(),
  evidenceKind: text("evidence_kind").$type<"summary" | "transcript">().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [uniqueIndex("feedback_iseb_evidence_hash_idx").on(table.wiseSessionId, table.evidenceHash)]);

export const feedbackIsebStyleReviews = pgTable("feedback_iseb_style_reviews", {
  id: uuid("id").primaryKey().defaultRandom(),
  postId: uuid("post_id").notNull().references(() => feedbackAutowriterPosts.id),
  fieldsSha256: text("fields_sha256").notNull(),
  status: text("status").$type<"passed" | "flagged" | "unavailable">().notNull(),
  reviewVersion: integer("review_version").notNull().default(1),
  result: jsonb("result").$type<Record<string, unknown>>().notNull(),
  model: text("model"),
  costUsd: numeric("cost_usd", { precision: 12, scale: 8 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [index("feedback_iseb_style_post_idx").on(table.postId, table.createdAt)]);

/** Owner-approved rollout receipt. No automatic approval and no inferred laptop-off claim. */
export const feedbackIsebRollouts = pgTable("feedback_iseb_rollouts", {
  id: text("id").primaryKey(),
  approvedBy: text("approved_by"),
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  comparisonHash: text("comparison_hash"),
  cloudProofRunId: uuid("cloud_proof_run_id").references(() => feedbackAtomSyncRuns.id),
  unattendedConfirmedBy: text("unattended_confirmed_by"),
  cloudProofReview: jsonb("cloud_proof_review").$type<import("../feedback-autowriter/atom/types").AtomCloudProofReview>(),
  activatedAt: timestamp("activated_at", { withTimezone: true }),
  receipt: jsonb("receipt").$type<Record<string, unknown>>().notNull().default({}),
});


// Workforce history deliberately has no foreign keys to rotating snapshots.
export const workforceCaptureRuns = pgTable("workforce_capture_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  sourceKey: text("source_key").notNull(),
  kind: text("kind").notNull(),
  sourceSnapshotId: text("source_snapshot_id"),
  observedAt: timestamp("observed_at", { withTimezone: true }).notNull(),
  complete: boolean("complete").notNull(),
  coverage: jsonb("coverage").$type<Record<string, unknown>>().notNull(),
}, t => [uniqueIndex("workforce_capture_source_idx").on(t.sourceKey), index("workforce_capture_time_idx").on(t.observedAt), check("workforce_capture_kind", sql`${t.kind} in ('roster', 'history')`)]);

export const workforcePersonVersions = pgTable("workforce_person_versions", {
  id: uuid("id").primaryKey().defaultRandom(), versionOrder: bigserial("version_order", { mode: "number" }).notNull(),
  canonicalKey: text("canonical_key").notNull(), contentHash: text("content_hash").notNull(),
  observedAt: timestamp("observed_at", { withTimezone: true }).notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
}, t => [index("workforce_person_version_key_idx").on(t.canonicalKey, t.observedAt)]);

export const workforcePersonObservations = pgTable("workforce_person_observations", {
  id: uuid("id").primaryKey().defaultRandom(), runId: uuid("run_id").notNull().references(() => workforceCaptureRuns.id),
  canonicalKey: text("canonical_key").notNull(),
  versionId: uuid("version_id").references(() => workforcePersonVersions.id),
  observedAt: timestamp("observed_at", { withTimezone: true }).notNull(),
  quality: jsonb("quality").$type<Record<string, unknown>>().notNull(),
}, t => [uniqueIndex("workforce_person_observation_run_idx").on(t.runId, t.canonicalKey), index("workforce_person_observation_time_idx").on(t.canonicalKey, t.observedAt)]);

export const workforceSessionVersions = pgTable("workforce_session_versions", {
  id: uuid("id").primaryKey().defaultRandom(), versionOrder: bigserial("version_order", { mode: "number" }).notNull(),
  wiseSessionId: text("wise_session_id").notNull(), contentHash: text("content_hash").notNull(),
  observedAt: timestamp("observed_at", { withTimezone: true }).notNull(),
  startAt: timestamp("start_at", { withTimezone: true }).notNull(),
  runId: uuid("run_id").notNull().references(() => workforceCaptureRuns.id),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
}, t => [index("workforce_session_version_key_idx").on(t.wiseSessionId, t.observedAt), index("workforce_session_version_start_idx").on(t.startAt)]);

export const workforceCreditVersions = pgTable("workforce_credit_versions", {
  id: uuid("id").primaryKey().defaultRandom(), versionOrder: bigserial("version_order", { mode: "number" }).notNull(),
  wiseSessionId: text("wise_session_id").notNull(), wiseStudentId: text("wise_student_id").notNull(),
  contentHash: text("content_hash").notNull(), observedAt: timestamp("observed_at", { withTimezone: true }).notNull(),
  runId: uuid("run_id").notNull().references(() => workforceCaptureRuns.id),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
}, t => [index("workforce_credit_version_key_idx").on(t.wiseSessionId, t.wiseStudentId, t.observedAt)]);

export const workforceSubjectMappings = pgTable("workforce_subject_mappings", {
  id: uuid("id").primaryKey().defaultRandom(), classId: text("class_id"), sourceValue: text("source_value").notNull(),
  subject: text("subject").notNull(), curriculum: text("curriculum"), level: text("level"),
  revision: integer("revision").notNull(), reviewedBy: text("reviewed_by"),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
}, t => [index("workforce_subject_mapping_class_idx").on(t.classId), check("workforce_mapping_revision", sql`${t.revision} > 0`)]);

export const workforceBookingClassifications = pgTable("workforce_booking_classifications", {
  id: uuid("id").primaryKey().defaultRandom(),
  wiseSessionId: text("wise_session_id").notNull(),
  revision: integer("revision").notNull(),
  contentHash: text("content_hash").notNull(),
  observedAt: timestamp("observed_at", { withTimezone: true }).notNull(),
  isCurrent: boolean("is_current").notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
}, t => [
  uniqueIndex("workforce_booking_classification_revision_idx").on(t.wiseSessionId, t.revision),
  uniqueIndex("workforce_booking_classification_current_idx").on(t.wiseSessionId).where(sql`${t.isCurrent}`),
  check("workforce_booking_classification_revision", sql`${t.revision} > 0`),
]);

export const workforceCourseLifecycleEvents = pgTable("workforce_course_lifecycle_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  eventKey: text("event_key").notNull(),
  revision: integer("revision").notNull(),
  studentId: text("student_id").notNull(),
  subject: text("subject").notNull(),
  effectiveMonth: text("effective_month").notNull(),
  contentHash: text("content_hash").notNull(),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  isCurrent: boolean("is_current").notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
}, t => [
  uniqueIndex("workforce_lifecycle_revision_idx").on(t.eventKey, t.revision),
  uniqueIndex("workforce_lifecycle_current_idx").on(t.eventKey).where(sql`${t.isCurrent}`),
  index("workforce_lifecycle_student_subject_idx").on(t.studentId, t.subject, t.effectiveMonth),
  check("workforce_lifecycle_revision", sql`${t.revision} > 0`),
]);

// LINE preparation reminders are separate from email and the moved Progress writer.
export const progressLineGroups = pgTable("progress_line_groups", {
 canonicalKey: text("canonical_key").primaryKey().references(()=>tutorContacts.canonicalKey),
 groupId: text("group_id").notNull().unique(), groupName: text("group_name").notNull(),
 tutorBot: boolean("tutor_bot"),
 enabled: boolean("enabled").notNull().default(false), registeredBy: text("registered_by").notNull(),
 updatedAt: timestamp("updated_at", {withTimezone:true}).notNull().defaultNow(),
});
export const progressLineDeliveries = pgTable("progress_line_deliveries", {
 id: uuid("id").primaryKey().defaultRandom(), canonicalKey: text("canonical_key").notNull().references(()=>progressLineGroups.canonicalKey),
 seriesId: uuid("series_id").notNull(), cycle: integer("cycle").notNull(), stage: text("stage").notNull(),
 lessonId: text("lesson_id").notNull(), scheduledAt: timestamp("scheduled_at",{withTimezone:true}).notNull(),
 reminderDate: date("reminder_date",{mode:"string"}).notNull(), groupId: text("group_id").notNull(),
 text: text("text").notNull(), candidate: jsonb("candidate").notNull().$type<import("../line/progress-reminders").ReminderCandidate>(),
 retryKey: uuid("retry_key").notNull().defaultRandom(), status: text("status").notNull().default("pending"),
 attempts: integer("attempts").notNull().default(0), firstAttemptAt: timestamp("first_attempt_at",{withTimezone:true}),
 leaseUntil: timestamp("lease_until",{withTimezone:true}), nextAttemptAt: timestamp("next_attempt_at",{withTimezone:true}),
 providerMessageId: text("provider_message_id"), providerReceipt: jsonb("provider_receipt"), error: text("error"),
 sentAt: timestamp("sent_at",{withTimezone:true}), createdAt: timestamp("created_at",{withTimezone:true}).notNull().defaultNow(),
 updatedAt: timestamp("updated_at",{withTimezone:true}).notNull().defaultNow(),
},t=>[uniqueIndex("progress_line_delivery_occurrence_idx").on(t.seriesId,t.cycle,t.stage,t.lessonId,t.scheduledAt,t.groupId),
 index("progress_line_delivery_work_idx").on(t.status,t.reminderDate)]);


// Explicit staff requests; this queue never creates work without a signed group command.
export const theaWeekendJobs = pgTable("thea_weekend_jobs", {
  id: uuid("id").primaryKey().defaultRandom(),
  weekendDate: date("weekend_date", { mode: "string" }).notNull(),
  groupId: text("group_id").notNull(),
  status: text("status").notNull().default("pending"),
  stage: integer("stage").notNull().default(0),
  runIds: jsonb("run_ids").$type<string[]>().notNull().default([]),
  warnings: jsonb("warnings").$type<string[]>().notNull().default([]),
  attempts: integer("attempts").notNull().default(0),
  claimToken: uuid("claim_token"),
  leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [uniqueIndex("thea_weekend_date_idx").on(table.weekendDate)]);

export const theaWeekendRequests = pgTable("thea_weekend_requests", {
  id: uuid("id").primaryKey().defaultRandom(),
  eventId: text("event_id").notNull(),
  jobId: uuid("job_id").notNull().references(() => theaWeekendJobs.id),
  groupId: text("group_id").notNull(),
  lineUserId: text("line_user_id").notNull(),
  tokenHash: text("token_hash").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  runIds: jsonb("run_ids").$type<string[]>().notNull().default([]),
  deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, table => [uniqueIndex("thea_event_idx").on(table.eventId), uniqueIndex("thea_token_idx").on(table.tokenHash),
  index("thea_request_job_idx").on(table.jobId)]);

/** Mentioned staff questions, paid-call reservations and retry-safe replies. */
export const theaTeacherQueries = pgTable("thea_teacher_queries", {
  id: uuid("id").primaryKey().defaultRandom(), eventId: text("event_id").notNull().unique(),
  groupId: text("group_id").notNull(), userId: text("user_id").notNull(), question: text("question").notNull(),
  status: text("status").notNull().default("pending"), criteria: jsonb("criteria").$type<TheaQuery | null>(),
  answer: text("answer"), reservedUsd: doublePrecision("reserved_usd").notNull().default(0), costUsd: doublePrecision("cost_usd"),
  claimToken: uuid("claim_token"), leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
  deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex("thea_teacher_single_worker_idx").on(t.status).where(sql`${t.status} = 'running'`),
  index("thea_teacher_created_idx").on(t.createdAt)]);

/** Shared read cache. Special rows hold session invalidation and Wise cooldown timestamps. */
export const theaQueryCache = pgTable("thea_query_cache", {
  key: text("key").primaryKey(), payload: jsonb("payload").$type<unknown>().notNull(),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});
