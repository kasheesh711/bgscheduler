import { get } from "@vercel/blob";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { hiringBookings as b, hiringDecisions as d } from "@/lib/db/schema";
import { requireHiringHr } from "@/lib/hiring/access";
import { hiringError } from "@/lib/hiring/http";
import { HiringError } from "@/lib/hiring/model";
import { signingFiles, signingPath } from "@/lib/hiring/signing-documents";

export async function GET(request: Request) {
  try {
    await requireHiringHr();
    const query = new URL(request.url).searchParams;
    const decisionId = z.uuid().parse(query.get("decisionId"));
    const index = z.coerce.number().int().nonnegative().parse(query.get("index"));
    const [booking] = await getDb().select({ evidence: b.evidence }).from(b)
      .innerJoin(d, eq(d.candidateId, b.candidateId))
      .where(and(eq(d.id, decisionId), eq(d.decision, "hire"), eq(d.status, "sent"),
        eq(b.kind, "contract"), eq(b.status, "confirmed")));
    const file = booking?.evidence.decisionId === decisionId && signingFiles.parse(booking.evidence.documents)[index];
    if (!file) throw new HiringError(404, "Document unavailable.");
    const blob = await get(signingPath(decisionId, file), { access: "private", useCache: false });
    if (!blob || blob.statusCode !== 200) throw new HiringError(404, "Document unavailable.");
    const extension = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png" }[blob.blob.contentType] ?? "bin";
    return new Response(blob.stream, { headers: {
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
      "Content-Type": "application/octet-stream", "Content-Security-Policy": "default-src 'none'; sandbox",
      "Content-Disposition": `attachment; filename="${file.kind}-${index + 1}.${extension}"`,
    } });
  } catch (error) {
    return hiringError(error);
  }
}
