import { createHash } from "node:crypto";
import { and, asc, eq, gt, inArray, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/lib/db";
import { hiringBookings as b, hiringCandidates as candidates, hiringOutbox as mail, hiringRequests as requests } from "@/lib/db/schema";
import { withDatabaseTransaction } from "@/lib/db/transaction";
import { hiringEmail } from "./email";
import { HiringError, localDate, MOCK_REQUEST, normalizeEmail, runtimeWritesAllowed } from "./model";
import { lockQueue } from "./queue";
import { bookVisit, enqueue, reviewCandidate, settings, visitLink, visitView, type Candidate } from "./service";
import { bookingToken } from "./tokens";

const actions = ["move", "cancel", "send_link", "move_link", "status", "late", "location", "acknowledge", "verify", "escalate"] as const;
type Action = typeof actions[number];
const reasons = ["unclear", "policy", "complaint", "delivery", "technical", "prior_action", "urgent"] as const;
export const inboxCommand = z.object({
  id: z.uuid(), action: z.enum(["inspect", ...actions]), version: z.string().length(64).optional(),
  reason: z.enum(reasons).optional(),
}).strict();

type Ticket = typeof requests.$inferSelect;
type Appointment = typeof b.$inferSelect;
type Job = { action: Action; keys: string[]; revision: number; active: string[]; cancelled: string[] };
type Entry = Ticket["processingHistory"][number] & {
  job?: Job;
  state?: "In progress" | "Needs Kevin" | "Resolved" | "Waiting for candidate";
};
const refuse = (message: string): never => { throw new HiringError(409, message); };
const ids = (rows: Appointment[]) => rows.map(row => row.id);
const future = (db: Database, id: string, now: Date) => db.select().from(b)
  .where(and(eq(b.candidateId, id), eq(b.status, "confirmed"), gt(b.startTime, now))).orderBy(asc(b.startTime));
const visitKind = (rows: Appointment[]) => rows.length === 2 ? "two-day" : "paper-visit";
const calendarKeys = (rows: string[], cancel = false) => rows.map(id => `booking:${id}:calendar${cancel ? "-cancel" : ""}`);

async function record(db: Database, id: string, state: Entry["state"], outcome: string, now: Date, job?: Job) {
  const entry: Entry = { at: now.toISOString(), actor: "Dots", state, outcome: `${state}. ${outcome}`, job };
  await db.update(requests).set({
    processingHistory: sql`${JSON.stringify([entry])}::jsonb || ${requests.processingHistory}`,
    ...(state === "Resolved" ? { resolvedAt: now } : {}),
  }).where(and(eq(requests.id, id), isNull(requests.resolvedAt)));
  return { state, outcome };
}

async function checkJobs(db: Database, c: Candidate, job: Job) {
  const rows = await db.select().from(mail).where(and(eq(mail.candidateId, c.id), inArray(mail.key, job.keys)));
  return job.keys.map(key => {
    const row = rows.find(r => r.key === key);
    const received = row?.status === "sent" && row.sentAt && (row.kind === "line" ? row.receipt?.sentMessageId :
      row.receipt?.id && (row.kind !== "email" || row.payload.to === c.email) &&
      (row.kind !== "calendar_cancel" || row.receipt.cancelled === true));
    return { kind: row?.kind, status: received ? "verified" :
      row && ["pending", "processing"].includes(row.status) ? "pending" : "review" };
  });
}

async function inspect(db: Database, r: Ticket, c: Candidate | undefined, now: Date, enabledSince: Date) {
  const history: Entry[] = r.processingHistory;
  const prior = history.find(e => e.actor === "Dots" && e.state);
  const change = history.find(e => e.actor === "Candidate")?.change;
  const rows = c ? await future(db, c.id, now) : [];
  const version = createHash("sha256").update(JSON.stringify([r, c?.revision, c?.email, c?.stage, ids(rows)])).digest("hex");
  const appointments = rows.map(row => ({ kind: row.kind, start: row.startTime.toISOString() }));
  const recent = c ? await db.select({ kind: mail.kind, status: mail.status, sentAt: mail.sentAt,
    hasReceipt: sql<boolean>`coalesce(nullif(${mail.receipt}->>'id',''),nullif(${mail.receipt}->>'sentMessageId','')) is not null`,
  }).from(mail).where(and(eq(mail.candidateId, c.id), gt(mail.sentAt, r.createdAt),
    sql`(${mail.kind} <> 'email' or ${mail.payload}->>'to'=${c.email ?? ""})`)).orderBy(sql`${mail.createdAt} desc`).limit(20) : [];
  const result = { version, appointments, recent, stage: c?.stage ?? "staff", topic: r.topic };
  const blocked = (reason: string) => ({ ...result, state: "Needs Kevin", allowed: ["escalate"] as Action[], reason });
  if (r.resolvedAt) return { ...result, state: "Resolved", allowed: [] as Action[] };
  if (prior?.state === "Needs Kevin" || prior?.state === "Resolved" || history.some(e => e.actor === "Hiring inbox" && e.outcome === "Reopened the request."))
    return { ...result, state: "Needs Kevin", allowed: [] as Action[], reason: prior?.outcome ?? "Reopened. Owner review required." };
  if (prior?.job && c) {
    const since = history.slice(0, history.indexOf(prior));
    if (since.some(e => !("event" in e))) return blocked("New manual work. Check the history.");
    const receipts = await checkJobs(db, c, prior.job);
    return { ...result, state: prior.state, receipts, allowed: ["verify", "escalate"] as Action[] };
  }
  if (r.createdAt < enabledSince) return { ...blocked("Open before activation. Review only."), allowed: [] as Action[] };
  if (!c || history.some(e => !e.change) || recent.some(j => j.kind === "email" && j.status !== "cancelled")) return blocked("Existing work or a staff request. Review the history first.");
  if (!normalizeEmail(c.email) || ["hired", "rejected", "stopped", "soft_rejected"].includes(c.stage))
    return blocked("Contact or application status needs review.");
  const [other] = await db.select({ id: requests.id }).from(requests).where(and(eq(requests.candidateId, c.id),
    isNull(requests.resolvedAt), ne(requests.id, r.id))).limit(1);
  if (other) return blocked("More than one request is open for this applicant.");
  const [overlap] = await db.select({ id: mail.id }).from(mail).where(and(eq(mail.candidateId, c.id),
    eq(mail.kind, "email"), inArray(mail.status, ["pending", "processing", "uncertain", "failed"]))).limit(1);
  if (overlap) return blocked("Another email is pending or needs review.");
  const { config } = await settings(db);
  if (!config.enabled || !config.deliveryEnabled) return blocked("Hiring or delivery is paused.");
  const allowed: Action[] = ["escalate"];
  const visit = c.stage === "onsite_booked" && rows[0]?.kind === "paper" && rows[0].visitId &&
    rows.length <= 2 && (!rows[1] || rows[1].kind === "mock" && rows[1].visitId === rows[0].visitId);
  const exact = visit && change && ids(rows).join() === change.ids.join();
  if (r.topic === "Cancel a booking" && exact && !change.times.length) allowed.unshift("cancel");
  if ((r.topic === "Reschedule" || r.topic === MOCK_REQUEST || r.topic === "Booking problem") && visit &&
    c.inviteExpiresAt && c.inviteExpiresAt > now && c.visitSubject && c.preScreen) {
    const token = bookingToken(c.id, visitKind(rows), c.inviteExpiresAt);
    const view = await visitView(token, db, now).catch(error => {
      if (error instanceof HiringError) return null;
      throw error;
    });
    if (view?.canMove && view.slots.length && !view.notice) {
      if (!change) allowed.unshift("move_link");
      else if (exact && change.times.length === rows.length) allowed.unshift("move");
    }
  }
  if (["Booking problem", "Reschedule"].includes(r.topic) && !change && !rows.length && c.preScreen && c.preScreenRepliedAt &&
    ["onsite_invited", "no_booking"].includes(c.stage) && c.visitSubject && !c.paperWaiver && !c.paperPassedAt &&
    (!c.inviteExpiresAt || c.inviteExpiresAt <= now)) {
    const [priorInvite] = await db.select({ status: mail.status, sentAt: mail.sentAt, receipt: mail.receipt, payload: mail.payload })
      .from(mail).where(and(eq(mail.candidateId, c.id), eq(mail.kind, "email"),
        sql`(${mail.key} = ${c.id + ":visit-invite"} or ${mail.key} like ${c.id + ":visit-invite:%"})`))
      .orderBy(sql`${mail.createdAt} desc`).limit(1);
    if (priorInvite?.status !== "sent" || !priorInvite.sentAt || !priorInvite.receipt?.id || priorInvite.payload.to !== c.email)
      return blocked("Check the previous invitation and its recipient.");
    allowed.unshift("send_link");
  }
  if (r.topic === "Application update" && ["pre_screen", "onsite_invited", "onsite_booked"].includes(c.stage)) allowed.unshift("status");
  if (r.topic === "Running late" && visit && rows.some(row => localDate(row.startTime) === localDate(now))) allowed.unshift("late");
  if (r.topic === "Concern or complaint") allowed.unshift("acknowledge");
  if (r.topic === "Other" && visit && config.location) allowed.unshift("location");
  if (allowed.length === 1) return blocked("No safe automatic action. Check consent, dates, limits and eligibility.");
  return { ...result, state: "New", allowed, requestedTimesBangkok: change?.times };
}

export async function handleInbox(db: Database, input: unknown, enabledSince: Date, now = new Date()) {
  const { id, action, version, reason } = inboxCommand.parse(input);
  const [ticket] = await db.select().from(requests).where(eq(requests.id, id));
  if (!ticket) throw new HiringError(404, "Request not found.");
  const person = async (tx: Database) => ticket.candidateId
    ? (await tx.select().from(candidates).where(eq(candidates.id, ticket.candidateId)))[0] : undefined;
  if (action === "inspect") return inspect(db, ticket, await person(db), now, enabledSince);
  if (!runtimeWritesAllowed()) throw new HiringError(503, "Hiring writes are paused.");
  return withDatabaseTransaction(db, async tx => {
    if (action === "cancel" || action === "send_link") await lockQueue(tx);
    if (ticket.candidateId) await tx.execute(sql`select id from hiring_candidates where id=${ticket.candidateId} for update`);
    const [r] = await tx.select().from(requests).where(eq(requests.id, id)).for("update");
    if (!r || r.resolvedAt || r.candidateId !== ticket.candidateId) return refuse("Request changed. Check it again.");
    const c = await person(tx);
    const view = await inspect(tx, r, c, now, enabledSince);
    if (version !== view.version || !view.allowed.includes(action)) return refuse("Action unavailable. Inspect the request again.");
    if (action === "escalate") return record(tx, id, "Needs Kevin", `Review required (${reason ?? "policy"}).`, now);
    if (!c || !c.email) return refuse("Applicant needs review.");
    const history: Entry[] = r.processingHistory;
    const rows = await future(tx, c.id, now);
    if (action === "verify") {
      const prior = history.find(e => e.actor === "Dots" && e.job);
      const job = prior?.job;
      if (!job || !prior) return refuse("No action to verify.");
      // A move made through the emailed link must replace this exact visit, once.
      if (job.action === "move_link" && c.revision === job.revision + 1 && rows.length === job.active.length &&
        rows.every((row, i) => row.rescheduleOf === job.active[i])) {
        job.revision = c.revision;
        job.cancelled = job.active;
        job.active = ids(rows);
        job.keys.push(`booking:${rows[0].id}:email`, ...calendarKeys(job.cancelled, true), ...calendarKeys(job.active));
        if (rows[1]) {
          job.keys.push(`booking:${rows[1].id}:line`);
          const [old] = await tx.select().from(b).where(eq(b.id, job.cancelled[1]));
          if (old.interviewerKey !== rows[1].interviewerKey) job.keys.push(`booking:${old.id}:line-cancelled`);
        }
        job.action = "move";
        return record(tx, id, "In progress", "The candidate moved the visit. Check the new receipts.", now, job);
      }
      const receipts = await checkJobs(tx, c, job);
      const cancelled = job.cancelled.length ? await tx.select({ id: b.id }).from(b).where(and(eq(b.candidateId, c.id),
        inArray(b.id, job.cancelled), eq(b.status, "cancelled"))) : [];
      if (receipts.some(item => item.status === "review") || cancelled.length !== job.cancelled.length ||
        c.revision !== job.revision || job.active.join() !== ids(rows).join())
        return record(tx, id, "Needs Kevin", "Delivery or booking changed. Check receipts before retrying.", now);
      if (receipts.some(item => item.status !== "verified")) {
        if (+now - Date.parse(prior.at) > 45 * 60000) return record(tx, id, "Needs Kevin", "Delivery is overdue.", now);
        return { state: "In progress", receipts };
      }
      if (job.action === "acknowledge") return record(tx, id, "Needs Kevin", "Complaint acknowledgement sent. Review the complaint.", now);
      if (job.action === "move_link") {
        if (prior.state !== "Waiting for candidate") return record(tx, id, "Waiting for candidate", "Move link sent. Check for a new booking.", now, job);
        if (+now - Date.parse(prior.at) > 24 * 3600000) return record(tx, id, "Needs Kevin", "No confirmed move after one day.", now);
        return { state: prior.state, receipts };
      }
      return record(tx, id, "Resolved", "Verified the requested action and all required receipts.", now);
    }

    const { config } = await settings(tx);
    const reasonText = "Candidate requested this change through Hiring.";
    const cancelled = action === "cancel" || action === "move" ? ids(rows) : [];
    let key: string | undefined;
    if (action === "cancel" || action === "send_link") {
      key = await reviewCandidate(c.id, {
        action: action === "cancel" ? "cancel_funnel_visit" : "send_new_link",
        revision: c.revision, expectedRecipient: c.email, funnel: true, visitBookingIds: ids(rows), subjects: [], reason: reasonText,
      }, "Dots", tx, now);
    } else if (action === "move") {
      const times = history.find(e => e.change)!.change!.times.map(t => new Date(t + ":00+07:00").toISOString());
      if (rows.every((row, i) => row.startTime.toISOString() === times[i])) return refuse("Those times are already booked.");
      const exam = await bookVisit(bookingToken(c.id, visitKind(rows), c.inviteExpiresAt!), {
        start: times[0], mockStart: times[1], subject: c.visitSubject, move: true,
        onsiteConfirmed: true, teachingCommitmentConfirmed: true,
      }, tx, now);
      key = `booking:${exam.id}:email`;
    } else {
      const title = {
        late: "We received your delay notice", acknowledge: "We received your concern", location: "Your visit location",
        status: "Your application update", move_link: "Choose your new appointment times",
      }[action];
      const text = {
        late: "Your scheduled time has not changed. We cannot guarantee a later start.",
        acknowledge: "The hiring team will review your concern. Thank you for letting us know.",
        location: `Your visit is at ${config.location}.`,
        status: c.stage === "onsite_booked" ? "Your visit is booked." : c.stage === "onsite_invited"
          ? "We invited you to book an onsite visit." : "Your application is at the pre-screen stage.",
        move_link: "Select a new time using your booking link. Your current visit stays in place until you confirm a change.",
      }[action];
      key = `${c.id}:request-reply:${id}`;
      if (!await enqueue(tx, { key, candidateId: c.id, kind: "email", payload: {
        to: c.email, cc: [], workflowStage: c.stage, closeLoop: true, ...hiringEmail({
          name: c.name, subject: `BeGifted · ${title}`, title, preheader: title, paragraphs: [text],
          ...(action === "move_link" ? { action: { label: "Review available times", url: visitLink(c.id, c.inviteExpiresAt!, visitKind(rows)) } } : {}),
        }),
      } })) return refuse("A reply already exists. Review its status.");
    }
    if (!key) return refuse("No confirmation email was queued.");
    const current = await future(tx, c.id, now);
    const active = ids(current);
    const keys = [key, ...calendarKeys(cancelled, true), ...(action === "move" ? calendarKeys(active) : [])];
    const mock = current.find(row => row.kind === "mock");
    const old = rows.find(row => row.kind === "mock");
    if (action === "move" && mock) keys.push(`booking:${mock.id}:line`);
    if (cancelled.length && old && old.interviewerKey !== mock?.interviewerKey) keys.push(`booking:${old.id}:line-cancelled`);
    return record(tx, id, "In progress", `Queued ${action.replaceAll("_", " ")}. Check delivery before closing.`, now,
      { action, keys, active, cancelled, revision: (await person(tx))!.revision });
  });
}
