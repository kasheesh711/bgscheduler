import { and, eq, sql } from "drizzle-orm";
import type { Database } from "@/lib/db";
import { hiringCandidates as c, hiringAudit } from "@/lib/db/schema";
import { withDatabaseTransaction } from "@/lib/db/transaction";
import { runtimeWritesAllowed } from "./model";

// Only the most recent paper can end an application. A missing scan is not evidence of absence.
function eligible(now: Date) {
  const cutoff = new Date(+now - 48 * 3600000);
  return sql`
    ${c.stage} in ('no_booking','onsite_booked','paper_booked')
    and not exists (select 1 from hiring_requests r where r.candidate_id = ${c.id} and r.resolved_at is null)
    and not exists (select 1 from hiring_bookings f where f.candidate_id = ${c.id} and f.status = 'confirmed' and f.end_time > ${now})
    and not exists (select 1 from hiring_decisions d where d.candidate_id = ${c.id} and d.status in ('sent','draft'))
    and exists (
      select 1 from lateral (
        select * from hiring_bookings where candidate_id = ${c.id} and kind = 'paper'
        order by created_at desc, start_time desc limit 1
      ) p where
        (${c.stage} = 'no_booking' and p.status = 'no_show' and ${c.inviteExpiresAt} is null)
        or (${c.stage} in ('onsite_booked','paper_booked') and p.status = 'confirmed' and p.end_time <= ${cutoff}
          and ${c.paperWaiver} is null and ${c.paperPassedAt} is null and ${c.paperPassedSubjects} = '[]'::jsonb
          and not exists (select 1 from hiring_paper_results a where a.candidate_id = ${c.id} and (a.booking_id = p.id or p.subjects ? a.subject))
          and not exists (select 1 from hiring_mock_results m where m.candidate_id = ${c.id})
          and not exists (select 1 from hiring_assessment_files f where f.candidate_id = ${c.id}
            and (f.subject is null or p.subjects ? f.subject or f.created_at >= p.created_at)))
    )`;
}

// The caller holds the candidate row lock. Recheck requests, decisions and visits after taking it.
export async function retireVisit(tx: Database, id: string, now: Date) {
  const [row] = await tx.select({ stage: c.stage }).from(c).where(and(eq(c.id, id), eligible(now)));
  if (!row) return;
  const reason = row.stage === "no_booking" ? "Recorded no-show" : "No paper update 48 hours after the test";
  await tx.update(c).set({ stage: "stopped", inviteExpiresAt: null, revision: sql`${c.revision} + 1`, updatedAt: now,
    reviewNote: sql`concat_ws(E'\\n', nullif(${c.reviewNote}, ''), ${reason}::text)` }).where(eq(c.id, id));
  await tx.insert(hiringAudit).values({ actor: "hiring-automation", candidateId: id, action: "visit-retired", detail: { reason, from: row.stage } });
}

export async function retireInactive(db: Database, now = new Date()) {
  if (!runtimeWritesAllowed()) return;
  await withDatabaseTransaction(db, async tx => {
    const rows = await tx.select({ id: c.id }).from(c).where(eligible(now)).orderBy(c.id).limit(30).for("update", { skipLocked: true });
    for (const { id } of rows) await retireVisit(tx, id, now);
  });
}
