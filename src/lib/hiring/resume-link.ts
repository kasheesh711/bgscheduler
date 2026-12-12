import { eq } from "drizzle-orm";
import { getDb, type Database } from "@/lib/db";
import * as s from "@/lib/db/schema";
import { HiringError, isDecided, runtimeWritesAllowed } from "./model";
import { sniffResume, storeResume } from "./resume-files";
import { audit } from "./service";
import { readBookingToken } from "./tokens";

/**
 * A candidate's own résumé upload link (Kevin, 3 Dec 2026: a candidate from outside SEEK gets an "Upload your résumé"
 * button in the invite email). The file becomes the stored résumé, so the brief and the Hiring screen show it.
 */

/** A function request body is limited to 4.5 MB, so the file goes in the request and stays under that. */
export const RESUME_LINK_MAX_BYTES = 4 * 1024 * 1024;

async function candidateOf(token: string, db: Database) {
  const link = readBookingToken(token);
  if (link.kind !== "resume") throw new HiringError(400, "This is not a résumé upload link.");
  const c = s.hiringCandidates;
  const [row] = await db
    .select({ id: c.id, name: c.name, stage: c.stage, resumeName: c.resumeName, resumePath: c.resumePath })
    .from(c)
    .where(eq(c.id, link.id));
  // A stopped or decided candidate's link closes: their data must not stay readable, and a new file would change the
  // evidence of a saved final review.
  if (!row || row.stage === "stopped" || isDecided(row.stage)) throw new HiringError(404, "This link is no longer valid.");
  return row;
}

export async function resumeLinkView(token: string, db: Database = getDb()) {
  const row = await candidateOf(token, db);
  return { kind: "resume" as const, name: row.name, uploaded: row.resumePath ? row.resumeName : null };
}

export async function uploadResumeByLink(token: string, file: unknown, db: Database = getDb()) {
  if (!runtimeWritesAllowed()) throw new HiringError(503, "Uploads are paused. Please try again later.");
  const row = await candidateOf(token, db);
  if (!(file instanceof File)) throw new HiringError(400, "Choose a file to upload.");
  if (file.size > RESUME_LINK_MAX_BYTES) throw new HiringError(400, "Choose a file smaller than 4 MB.");
  const bytes = Buffer.from(await file.arrayBuffer());
  // The type comes from the bytes, as for every stored résumé. The old binary .doc is refused.
  if (!sniffResume(bytes)) throw new HiringError(400, "Choose a PDF or a Word (.docx) file.");
  await storeResume(row.id, { bytes, name: file.name }, db);
  await audit(db, "candidate", "resume-upload", row.id, { name: file.name, size: bytes.length, replaced: !!row.resumePath });
  return { uploaded: file.name };
}
