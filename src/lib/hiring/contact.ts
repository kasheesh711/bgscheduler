import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/lib/db";
import { hiringAudit, hiringBookings, hiringCandidates as c, hiringStaffCandidates as staff, hiringRequests as requests, hiringDecisions } from "@/lib/db/schema";
import { withDatabaseTransaction } from "@/lib/db/transaction";
import { createOutboundEmailSender } from "@/lib/email/outbound";
import { ScheduleEmailRejection } from "@/lib/classrooms/schedule-email";
import { CONTACT_NOTE } from "./email";
import { businessDates, HiringError, MOCK_REQUEST, runtimeWritesAllowed } from "./model";
import { hiringOrigin } from "./onboarding-config";
import { bookingToken, readBookingToken } from "./tokens";
import { settings } from "./service";

export const INBOX_OWNER = "kevhsh7@gmail.com";
export const topics = [MOCK_REQUEST, "Reschedule", "Cancel a booking", "Running late", "Booking problem", "Application update", "Concern or complaint", "Other"] as const;

export const helpUrl = (token: string) => `${hiringOrigin()}/hiring/book/${token}/help`;

// Add the private link at delivery. Drafts and shared candidate histories must not contain it.
export function candidateMail(id: string, text: string, html: string, office = false) {
  const link = helpUrl(bookingToken(id, office ? "staff-contact" : "contact", new Date(Date.now() + 30 * 86400000)));
  const label = "Contact the hiring team";
  // Pending rows can still contain the previous footer and instructions.
  const clean = (value: string) => value
    .replaceAll("Questions? Reply to this email, or message us on LINE.", CONTACT_NOTE)
    .replaceAll("message BeGifted on LINE.", "use the contact link below.")
    .replaceAll("https://line.me/R/ti/p/@699fovgg", link)
    .replaceAll("Message us on LINE", label);
  const plain = clean(text);
  const body = clean(html);
  const action = `<a href="${link}">${label}</a>`;
  return {
    text: plain.includes(link) ? plain : `${plain.replace(CONTACT_NOTE, "").trim()}\n\n${label}\n${link}`,
    html: body.includes(link) ? body : body.includes(CONTACT_NOTE) ? body.replace(CONTACT_NOTE, action) : body.replace("</body>", `<p>${action}</p></body>`),
  };
}

export async function recordProcessing(db: Database, actor: string, id: string, outcome: unknown) {
  if (actor !== INBOX_OWNER || !runtimeWritesAllowed()) throw new HiringError(403, "Inbox access required.");
  const entry = { actor, at: new Date().toISOString(), outcome: z.string().trim().min(1).max(2000).parse(outcome) };
  // Append to the private request only. Shared audit entries can appear on the HR dashboard.
  await db.update(requests).set({
    processingHistory: sql`${JSON.stringify([entry])}::jsonb || ${requests.processingHistory}`,
  }).where(eq(requests.id, id));
}

// Only a current visit or attendance capability may authorise a booking change.
export async function requestVisit(db: Database, cap: ReturnType<typeof readBookingToken>, now: Date) {
  if (!["visit", "paper-visit", "two-day", "attendance"].includes(cap.kind)) return [];
  const b = hiringBookings;
  const attendance = cap.kind === "attendance";
  const [owner] = await db.select({ id: c.id, expires: c.inviteExpiresAt }).from(c)
    .where(and(eq(c.stage, "onsite_booked"), attendance
      ? sql`${c.id} = (select candidate_id from hiring_bookings where id = ${cap.id} and status = 'confirmed')`
      : eq(c.id, cap.id)));
  if (!owner || (!attendance && owner.expires?.getTime() !== cap.exp * 1000)) return [];
  const rows = await db.select().from(b).where(and(eq(b.candidateId, owner.id), eq(b.status, "confirmed"),
    inArray(b.kind, ["paper", "mock"]), gt(b.startTime, now))).orderBy(b.startTime);
  if (!rows[0]?.visitId || rows[0].kind !== "paper" || rows.length > 2 ||
    rows.some(r => r.visitId !== rows[0].visitId) || (rows[1] && rows[1].kind !== "mock") ||
    (attendance && !rows.some(r => r.id === cap.id))) return [];
  return rows;
}

export async function saveRequest(db: Database, token: string, input: unknown, now = new Date()) {
  if (!runtimeWritesAllowed()) throw new HiringError(503, "Requests are temporarily unavailable.");
  const cap = readBookingToken(token, now);
  const { topic, message: note, alternatives, change } = z.object({
    topic: z.enum(topics), message: z.string().trim().max(2000),
    change: z.object({ ids: z.array(z.uuid()).min(1).max(2),
      times: z.array(z.iso.datetime({ local: true, precision: -1 }).refine(t => t.length === 16)).max(2) }).strict().optional(),
    alternatives: z.array(z.object({ date: z.iso.date(), time: z.iso.time({ precision: -1 }) })).max(3).optional(),
  }).parse(input);
  let message = note;
  if (topic === MOCK_REQUEST) {
    const days = businessDates(now, (await settings(db)).config.holidays);
    if (!alternatives?.length || alternatives.some(a => !days.includes(a.date) || a.time > "23:00"))
      throw new HiringError(400, "Choose at least one available weekday and a start time for a one-hour session.");
    const choices = [...new Set(alternatives.map(a => `${a.date} at ${a.time}`))];
    message = ["Possible one-hour sessions (Bangkok time)", ...choices, note].filter(Boolean).join("\n");
  }
  if (!message && !change) throw new HiringError(400, "Enter your message.");
  const invalid = new HiringError(404, "Use the contact link in your latest email.");
  const office = cap.kind === "staff-attendance" || cap.kind === "staff-contact" || cap.kind === "staff-interview";
  return withDatabaseTransaction(db, async (tx) => {
    let id = cap.id;
    if (office) {
      const [row] = await tx.select().from(staff).where(eq(staff.id, id)).for("update");
      if (!row || (cap.kind === "staff-interview" && row.linkExpiresAt?.getTime() !== cap.exp * 1000)) throw invalid;
    } else {
      if (cap.kind === "attendance") {
        const [row] = await tx.select().from(hiringBookings).where(eq(hiringBookings.id, id));
        if (row?.status !== "confirmed") throw invalid;
        id = row.candidateId;
      } else if (cap.kind === "contract") {
        const [decision] = await tx.select().from(hiringDecisions).where(eq(hiringDecisions.id, id));
        if (decision?.decision !== "hire" || decision.status !== "sent") throw invalid;
        id = decision.candidateId;
      } else if (!["contact", "paper", "mock", "visit", "paper-visit", "two-day", "call", "retest"].includes(cap.kind)) throw invalid;
      const [row] = await tx.select().from(c).where(eq(c.id, id)).for("update");
      if (!row || (!["contact", "contract", "call", "attendance"].includes(cap.kind) && Math.floor((row.inviteExpiresAt?.getTime() ?? 0) / 1000) !== cap.exp)) throw invalid;
    }
    let processingHistory;
    if (change) {
      const visit = await requestVisit(tx, cap, now);
      const cancel = topic === "Cancel a booking";
      if (note || (!cancel && topic !== "Reschedule") || change.times.length !== (cancel ? 0 : visit.length)
        || visit.length !== change.ids.length || visit.some((b, i) => change.ids[i] !== b.id))
        throw new HiringError(409, "Check your current appointments and send the request again.");
      message = cancel ? "Please cancel my entire visit and keep my application open."
        : "Please move my visit to these exact start times in Bangkok. " +
          visit.map((b, i) => b.kind + " " + change.times[i].replace("T", " ")).join(", ");
      processingHistory = [{ actor: "Candidate", at: now.toISOString(), outcome: "Confirmed the requested change for the listed appointments.", change }];
    }
    const recent = await tx.select().from(requests).where(and(eq(office ? requests.staffCandidateId : requests.candidateId, id),
      gte(requests.createdAt, new Date(+now - 3600000))));
    if (recent.some(r => r.topic === topic && r.message === message && !r.resolvedAt)) return;
    if (recent.length >= 5) throw new HiringError(429, "You sent five requests in the last hour. Please try again later.");
    await tx.insert(requests).values({ ...(office ? { staffCandidateId: id } : { candidateId: id }), topic, message, createdAt: now, processingHistory });
  });
}

export async function deliverRequestAlerts(db: Database, now = new Date()) {
  if (!runtimeWritesAllowed()) return;
  const { config } = await settings(db);
  if (!config.enabled || !config.deliveryEnabled) return;
  await db.update(requests).set({ alertStatus: "review" }).where(and(eq(requests.alertStatus, "sending"),
    lt(requests.alertAttemptAt, new Date(+now - 900000))));
  const due = and(isNull(requests.resolvedAt), eq(requests.alertStatus, "pending"),
    or(isNull(requests.alertAttemptAt), lt(requests.alertAttemptAt, new Date(+now - 300000))));
  const pending = await db.select({ id: requests.id }).from(requests).where(due).orderBy(asc(requests.createdAt)).limit(10);
  for (const { id } of pending) {
    const [claimed] = await db.update(requests).set({ alertStatus: "sending", alertAttemptAt: now })
      .where(and(eq(requests.id, id), due)).returning();
    if (!claimed) continue;
    const url = `${hiringOrigin()}/hiring/inbox#request-${id}`;
    // Keep the text and candidate identity out of the sender's shared Sent folder.
    try {
      await createOutboundEmailSender("primary", { audience: "staff", strictOutcome: true }).sendEmail({
        to: INBOX_OWNER, cc: [], subject: "New candidate request in Hiring", idempotencyKey: `hiring-request:${id}`,
        text: `Open your private Hiring inbox\n${url}`, html: `<p><a href="${url}">Open your private Hiring inbox</a></p>`,
      });
    } catch (error) {
      await db.update(requests).set({ alertStatus: error instanceof ScheduleEmailRejection ? "pending" : "review" }).where(eq(requests.id, id));
      continue;
    }
    await db.update(requests).set({ alertStatus: "sent" }).where(eq(requests.id, id));
  }
}

// An independent alert if the private connector or the scheduled Dot stops checking in.
export async function inboxHeartbeat(db: Database, checkIn: boolean, now = new Date()) {
  if (!runtimeWritesAllowed()) return;
  const state = await withDatabaseTransaction(db, async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hiring-dots-health'))`);
    const [last] = await tx.select().from(hiringAudit).where(eq(hiringAudit.action, "dots-check")).orderBy(desc(hiringAudit.createdAt)).limit(1);
    if (checkIn) {
      if (last) await tx.update(hiringAudit).set({ createdAt: now, detail: {} }).where(eq(hiringAudit.id, last.id));
      else await tx.insert(hiringAudit).values({ actor: "Dots", action: "dots-check", createdAt: now });
    } else if (last && +now - +last.createdAt > 45 * 60000 && !last.detail.alerted) {
      await tx.update(hiringAudit).set({ detail: { alerted: true } }).where(eq(hiringAudit.id, last.id));
      return last;
    }
  });
  if (!state) return;
  const url = `${hiringOrigin()}/hiring/inbox`;
  try {
    await createOutboundEmailSender("primary", { audience: "staff", strictOutcome: true }).sendEmail({
      to: INBOX_OWNER, cc: [], subject: "Hiring Inbox missed its Dots check", idempotencyKey: `dots-stale:${state.id}:${+state.createdAt}`,
      text: `No Dots check for over 45 minutes. Check the private inbox and connector.\n${url}`,
      html: `<p>No Dots check for over 45 minutes. Check the connector and <a href="${url}">your private inbox</a>.</p>`,
    });
  } catch (error) {
    if (error instanceof ScheduleEmailRejection)
      await db.update(hiringAudit).set({ detail: {} }).where(eq(hiringAudit.id, state.id));
    throw error;
  }
}
