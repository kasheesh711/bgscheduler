import { and, asc, eq, lte, or, sql } from "drizzle-orm";
import type { Database } from "@/lib/db";
import { withDatabaseTransaction } from "@/lib/db/transaction";
import { hiringBookings as bookings, hiringCandidates as candidates, hiringPaperResults as paperResults, hiringRecruitmentDeliveries as deliveries, hiringSettings, progressLineGroups } from "@/lib/db/schema";
import { progressUsesTutorBot } from "@/lib/line/progress-reminders";
import { fetchLineGroupSummary, pushLineTextMessage, replyLineMessage, LinePushError } from "@/lib/line/client";
import { isScheduleBotAdmin } from "@/lib/line/schedule-bot";
import { mentionedTheaText } from "@/lib/line/thea-query";
import { localDate, runtimeWritesAllowed, ZONE } from "./model";
import { audit, settings } from "./service";

const GROUP_NAME = "BeGifted Recruitment";
// Kevin, 1 Dec 2026: only these still go out. A row of another kind queued before that is cancelled. paper_check is an
// old head check's link.
const SENT_NOTICES = new Set(["booked", "moved", "cancelled", "paper_passed", "paper_check"]);
// LINE notices go to staff in Bangkok, so times carry no zone label.
const hm = (date: Date) => date.toLocaleTimeString("en-GB", { timeZone: ZONE, hour: "2-digit", minute: "2-digit" });
/** "Thu 5 Nov, 09:00" in Bangkok time. */
export const lineWhen = (date: Date) =>
  `${date.toLocaleDateString("en-GB", { timeZone: ZONE, weekday: "short", day: "numeric", month: "short" })}, ${hm(date)}`;
/** "Thu 5 Nov, 09:00–09:30". */
export const lineSlot = (start: Date, end: Date) => `${lineWhen(start)}–${hm(end)}`;
/** "Jane Doe · Mathematics", the first line after a notice's title. */
export const lineWho = (name: string, subjects: string) => `${name} · ${subjects || "Subject not recorded"}`;
/** One contact line: "jane@example.com · +66812345678". */
export const contactLine = (candidate: { email: string | null; phone: string | null }) =>
  [candidate.email, candidate.phone].filter(Boolean).join(" · ") || "No email or phone recorded";

/** LINE textV2 reads `{name}` as a placeholder: double every other brace (for example in a name), keep `{person}`. */
export const taggedText = (message: string) => message.replace(/[{}]/g, (c) => c + c).replaceAll("{{person}}", "{person}");

/** LINE limits each text message to 5,000 UTF-16 units. Leave space for the part number. */
export function recruitmentParts(text: string): string[] {
  const parts: string[] = [];
  let part = "";
  for (const character of text) {
    if (part.length + character.length > 4500) { parts.push(part); part = ""; }
    part += character;
  }
  if (part) parts.push(part);
  return parts.map((value, index) => parts.length > 1 ? `(${index + 1}/${parts.length})\n${value}` : value);
}

/**
 * "@Thea print setup": the sender becomes the person Thea tags in the 08:30 print message. Only in the connected
 * recruitment group, which holds staff only, so any member may take it over.
 */
async function receivePrintSetup(db: Database, raw: unknown) {
  const event = raw as { source?: { type?: string; groupId?: string; userId?: string }; replyToken?: string };
  const userId = event.source?.userId ?? "";
  if (event.source?.type !== "group" || !/^U[0-9a-f]{32}$/.test(userId) || !runtimeWritesAllowed()) return;
  const saved = await withDatabaseTransaction(db, async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hiring-settings'))`);
    const current = await settings(tx);
    if (!current.row || !current.config.recruitmentLineGroupId || current.config.recruitmentLineGroupId !== event.source!.groupId) return false;
    if (current.config.printLineUserId === userId) return true;
    await tx.update(hiringSettings).set({
      config: { ...current.config, printLineUserId: userId },
      revision: current.row.revision + 1, updatedBy: `line:${userId}`, updatedAt: new Date(),
    }).where(eq(hiringSettings.id, "default"));
    await audit(tx, `line:${userId}`, "recruitment-print-person", null, { userId });
    return true;
  });
  if (event.replyToken) await replyLineMessage({ tutorBot: true, replyToken: event.replyToken,
    text: saved ? "Done. At 08:30 on each day with paper tests, Thea will tag you here with one link to print all the papers."
      : `Use this command in ${GROUP_NAME} after it is connected.` });
}

export async function receiveRecruitmentSetup(db: Database, raw: unknown): Promise<boolean> {
  const command = mentionedTheaText(raw)?.toLowerCase();
  if (command === "print setup") { await receivePrintSetup(db, raw); return true; }
  if (command !== "recruitment setup") return false;
  const event = raw as { source?: { type?: string; groupId?: string; userId?: string }; replyToken?: string };
  if (event.source?.type !== "group" || !/^C[0-9a-f]{32}$/.test(event.source.groupId ?? "")
    || !isScheduleBotAdmin(event.source.userId ?? "") || !runtimeWritesAllowed()) return true;
  const group = await fetchLineGroupSummary(event.source.groupId!, true);
  if (group.groupName !== GROUP_NAME) {
    if (event.replyToken) await replyLineMessage({ tutorBot: true, replyToken: event.replyToken, text: `Use this command in ${GROUP_NAME}.` });
    return true;
  }
  await withDatabaseTransaction(db, async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hiring-settings'))`);
    const current = await settings(tx);
    if (!current.row) throw new Error("Hiring settings are missing.");
    if (current.config.recruitmentLineGroupId === group.groupId) return;
    await tx.update(hiringSettings).set({
      config: { ...current.config, recruitmentLineGroupId: group.groupId },
      revision: current.row.revision + 1, updatedBy: `line:${event.source!.userId}`, updatedAt: new Date(),
    }).where(eq(hiringSettings.id, "default"));
    await audit(tx, `line:${event.source!.userId}`, "recruitment-group", null, group);
  });
  if (event.replyToken) await replyLineMessage({ tutorBot: true, replyToken: event.replyToken,
    text: "Connected. Thea will post hiring updates here: bookings, moves, cancellations and results. A summary comes every Monday at 09:00." });
  return true;
}

export async function enqueueRecruitmentLine(db: Database, key: string, groupId: string, text: string, bookingId: string | null, notice: string) {
  await db.insert(deliveries).values(recruitmentParts(text).map((message, index) => ({
    key: `${key}:${String(index).padStart(4, "0")}`, groupId, message, bookingId, notice,
  }))).onConflictDoNothing({ target: deliveries.key });
}

/**
 * Kevin, 1 Dec 2026: teachers get only "paper passed" (see paper-check.ts) and mock teaching booked, moved or cancelled.
 * Called inside the booking transaction, so a rolled-back booking cannot send a notice.
 */
export async function queueRecruitmentMock(db: Database, booking: typeof bookings.$inferSelect,
  notice: "booked" | "moved" | "cancelled", movedFrom?: Date) {
  if (booking.kind !== "mock") return;
  const { config } = await settings(db);
  if (!config.recruitmentLineGroupId) return;
  const [candidate] = await db.select({ name: candidates.name, email: candidates.email, phone: candidates.phone })
    .from(candidates).where(eq(candidates.id, booking.candidateId));
  if (!candidate) throw new Error("The mock candidate is missing.");
  const was = movedFrom ? `\nOld time (cancelled): ${lineWhen(movedFrom)}` : "";
  const text = `${notice === "cancelled" ? "❌" : "🧑‍🏫"} Mock teaching ${notice}\n${lineWho(candidate.name, booking.subjects.join(", "))}\n${lineSlot(booking.startTime, booking.endTime)} · Head: ${booking.interviewerKey ?? "to be confirmed"}${was}\n${contactLine(candidate)}`;
  await enqueueRecruitmentLine(db, `mock:${booking.id}:${notice}`, config.recruitmentLineGroupId, text, booking.id, notice);
}

export async function deliverRecruitment(db: Database, now = new Date()) {
  if (!runtimeWritesAllowed()) return 0;
  const { config } = await settings(db);
  // No recruitment group is not a stop: a paper check goes to the head's own group.
  if (!config.enabled || !config.deliveryEnabled) return 0;
  // Expired leases retain their retry key. LINE only remembers retry keys for 24 hours.
  await db.update(deliveries).set({ status: "retry", leaseUntil: null })
    .where(and(eq(deliveries.status, "sending"), lte(deliveries.leaseUntil, now)));
  const rows = await db.select().from(deliveries).where(and(or(eq(deliveries.status, "pending"), eq(deliveries.status, "retry")),
    lte(deliveries.nextAttemptAt, now))).orderBy(asc(deliveries.createdAt), asc(deliveries.key)).limit(20);
  let sent = 0;
  for (const row of rows) {
    const [claimed] = await db.update(deliveries).set({ status: "sending", leaseUntil: new Date(now.getTime() + 120000),
      firstAttemptAt: row.firstAttemptAt ?? now, attempts: row.attempts + 1 }).where(and(eq(deliveries.id, row.id), eq(deliveries.status, row.status))).returning();
    if (!claimed) continue;
    try {
      const latest = (await settings(db)).config;
      if (!runtimeWritesAllowed() || !latest.enabled || !latest.deliveryEnabled) {
        await db.update(deliveries).set({ status: "pending", leaseUntil: null }).where(eq(deliveries.id, row.id));
        break;
      }
      const [booking] = row.bookingId ? await db.select().from(bookings).where(eq(bookings.id, row.bookingId)) : [];
      const expiredDigest = (row.notice === "daily-calls" || row.notice === "print-pack" || row.notice === "mock-clashes") && !row.key.startsWith(`${row.notice}:${localDate(now)}:`);
      // A paper check goes to the head's own tutor group, so only a group switched off makes it obsolete.
      const [headGroup] = row.notice === "paper_check"
        ? await db.select().from(progressLineGroups).where(and(eq(progressLineGroups.groupId, row.groupId), eq(progressLineGroups.enabled, true)))
        : [];
      const wrongGroup = row.notice === "paper_check" ? !headGroup : row.groupId !== latest.recruitmentLineGroupId;
      // A pass notice is stale once the candidate is decided or stopped (a corrected fail rejects) or the result is not counted.
      const [passed] = row.notice === "paper_passed"
        ? await db.select({ status: paperResults.status, stage: candidates.stage }).from(paperResults)
          .innerJoin(candidates, eq(paperResults.candidateId, candidates.id)).where(eq(paperResults.id, row.key.split(":")[1]))
        : [];
      const stalePass = row.notice === "paper_passed" && (passed?.status !== "done" || ["rejected", "stopped", "hired"].includes(passed.stage));
      const obsolete = !SENT_NOTICES.has(row.notice) || stalePass || expiredDigest || wrongGroup || (row.bookingId && (!booking ||
        (row.notice !== "cancelled" && (booking.status !== "confirmed" || booking.endTime <= now))));
      if (obsolete || (row.firstAttemptAt && now.getTime() - row.firstAttemptAt.getTime() >= 23 * 3600000)) {
        await db.update(deliveries).set({ status: obsolete && !(expiredDigest && row.firstAttemptAt) ? "cancelled" : "uncertain", leaseUntil: null,
          error: expiredDigest ? `The date of the ${row.notice === "print-pack" ? "print message" : row.notice === "mock-clashes" ? "clash warning" : "call digest"} passed.` : !SENT_NOTICES.has(row.notice) ? "This notice is no longer sent (1 Dec 2026)." : stalePass ? "The paper result changed." : obsolete ? "The booking or recruitment group changed." : "Retry window expired. Check delivery before resending." }).where(eq(deliveries.id, row.id));
        continue;
      }
      // The print message tags the saved person. Without one, or when LINE refuses the tag (the person left the
      // group), it names Aya in plain text. textV2 reads other braces as placeholders, so they are doubled.
      const tag = row.notice === "print-pack" ? latest.printLineUserId : null;
      const plain = row.notice === "print-pack" ? row.message.replaceAll("{person}", "@Aya") : row.message;
      const tagged = taggedText(row.message);
      const tutorBot = headGroup ? progressUsesTutorBot(headGroup.canonicalKey, headGroup.tutorBot) : true;
      const push = (text: string, mentionUserId?: string) => pushLineTextMessage({ to: row.groupId, text, mentionUserId, retryKey: row.id, tutorBot, signal: AbortSignal.timeout(20000) });
      const receipt = tag
        ? await push(tagged, tag).catch((error) => { if (error instanceof LinePushError && error.status === 400) return push(plain); throw error; })
        : await push(plain);
      await db.update(deliveries).set({ status: "sent", receipt: { ...receipt }, sentAt: new Date(), leaseUntil: null, error: null }).where(eq(deliveries.id, row.id));
      sent++;
    } catch (error) {
      const permanent = error instanceof LinePushError && error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status);
      await db.update(deliveries).set({ status: permanent ? "failed" : "retry", leaseUntil: null,
        nextAttemptAt: new Date(now.getTime() + Math.min(3600, 60 * 2 ** Math.min(row.attempts, 6)) * 1000),
        error: error instanceof Error ? error.message.slice(0, 300) : "Recruitment delivery failed." }).where(eq(deliveries.id, row.id));
    }
  }
  return sent;
}
