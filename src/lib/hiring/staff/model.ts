import { z } from "zod";

/** Staff (non-tutor) hiring rules. Design: docs/superpowers/specs/2026-11-30-staff-hiring-design.md (Kevin, 30 Nov 2026). */
export const STAFF_STAGES = ["new", "invited", "booked", "passed", "not_selected", "no_show", "cancelled"] as const;
export type StaffStage = (typeof STAFF_STAGES)[number];
export type StaffMessageKind = "invite" | "confirmed" | "moved" | "cancelled" | "attendance";
export type StaffAction = "invite" | "newLink" | "rebook" | "cancel" | "result";

export const STAFF_LINK_DAYS = 14;
export const STAFF_BOOKING_DAYS = 10;
export const STAFF_STEP = 30;
export const STAFF_LUNCH = { start: 12 * 60, end: 13 * 60 };
export const STAFF_MOVE_HOURS = 24;

type Row = { stage: StaffStage; interviewStart: Date | null };

/** The actions the tab offers for one candidate. The server checks the same list before it acts. */
export function staffActions(row: Row, now: Date): StaffAction[] {
  switch (row.stage) {
    case "new":
      return ["invite", "cancel"];
    case "invited":
      return ["newLink", "cancel"];
    case "booked":
      return row.interviewStart && row.interviewStart <= now ? ["rebook", "cancel", "result"] : ["rebook", "cancel"];
    case "cancelled":
    case "no_show":
      return ["newLink"];
    default:
      return [];
  }
}

/** One move, up to 24 hours before the start. */
export function canMove(row: { stage: StaffStage; moved: boolean; interviewStart: Date | null }, now: Date) {
  return row.stage === "booked" && !row.moved && !!row.interviewStart &&
    row.interviewStart.getTime() - now.getTime() > STAFF_MOVE_HOURS * 3600_000;
}

/**
 * The single-send key: one email per candidate, kind and moment. An invite is keyed by its link's end; the others by the
 * link (each new link starts a new booking) and the interview time, so a cancelled time booked again still gets its email.
 */
export const messageKey = (candidateId: string, kind: StaffMessageKind, ...at: Date[]) =>
  `staff:${candidateId}:${kind}:${at.map((d) => d.getTime()).join(":")}`;

const email = z.email().trim().toLowerCase();
// Kevin, 30 Nov 2026: no "Add a role" for now; the four seeded roles are edited only.
export const roleInputSchema = z.object({
  id: z.uuid(),
  seekJobId: z.string().trim().regex(/^\d{5,12}$/, "The SEEK job id is a number."),
  title: z.string().trim().min(2).max(120),
  active: z.boolean(),
  mode: z.enum(["meet", "onsite"]),
  minutes: z.number().int().min(15).max(120),
  dayStartMinute: z.number().int().min(0).max(1440),
  dayEndMinute: z.number().int().min(0).max(1440),
  calendars: z.array(email).min(1).max(5),
  guests: z.array(email).min(1).max(5),
}).refine((r) => r.dayStartMinute + r.minutes <= r.dayEndMinute, "The day must be long enough for one interview.");

export const candidateInputSchema = z.object({
  roleId: z.uuid(),
  name: z.string().trim().min(2).max(120),
  email,
  phone: z.string().trim().max(40).optional(),
});

const id = z.uuid();
export const staffActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("invite"), candidateId: id }),
  z.object({ action: z.literal("inviteAll"), roleId: id }),
  z.object({ action: z.literal("newLink"), candidateId: id }),
  z.object({ action: z.literal("rebook"), candidateId: id }),
  z.object({ action: z.literal("cancel"), candidateId: id }),
  z.object({ action: z.literal("result"), candidateId: id, result: z.enum(["passed", "not_selected", "no_show"]), note: z.string().trim().max(1000).optional() }),
  z.object({ action: z.literal("retry"), candidateId: id }),
  z.object({ action: z.literal("saveRole"), role: roleInputSchema }),
  z.object({ action: z.literal("addCandidate"), candidate: candidateInputSchema }),
]);
export type StaffActionInput = z.infer<typeof staffActionSchema>;
