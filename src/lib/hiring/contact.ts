import { and, asc, eq, gte, isNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/lib/db";
import { hiringBookings, hiringCandidates as c, hiringStaffCandidates as staff, hiringRequests as requests, hiringDecisions } from "@/lib/db/schema";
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

export async function saveRequest(db: Database, token: string, input: unknown, now = new Date()) {
  if (!runtimeWritesAllowed()) throw new HiringError(503, "Requests are temporarily unavailable.");
  const cap = readBookingToken(token, now);
  const { topic, message: note, alternatives } = z.object({
    topic: z.enum(topics), message: z.string().trim().max(2000),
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
  if (!message) throw new HiringError(400, "Enter your message.");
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
    const recent = await tx.select().from(requests).where(and(eq(office ? requests.staffCandidateId : requests.candidateId, id),
      gte(requests.createdAt, new Date(+now - 3600000))));
    if (recent.some(r => r.topic === topic && r.message === message && !r.resolvedAt)) return;
    if (recent.length >= 5) throw new HiringError(429, "You sent five requests in the last hour. Please try again later.");
    await tx.insert(requests).values({ ...(office ? { staffCandidateId: id } : { candidateId: id }), topic, message, createdAt: now });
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
