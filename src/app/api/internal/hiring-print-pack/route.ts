import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db";
import { withCronInvocationAudit } from "@/lib/data-health/cron-audit";
import { rejectInvalidCronSecret } from "@/lib/internal/cron-auth";
import { hiringError } from "@/lib/hiring/http";
import { deliverRecruitment } from "@/lib/hiring/recruitment";

export const maxDuration = 120;
/** Kevin, 1 Dec 2026: no print message in the recruitment group any more (the Mac prints). This tick only retries queued messages. */
export async function GET(request: NextRequest) {
  const rejected = rejectInvalidCronSecret(request);
  if (rejected) return rejected;
  return withCronInvocationAudit({ jobKey: "hiring_print_pack", triggerSource: "cron", requestMethod: request.method }, async () => {
    try {
      return NextResponse.json({ sent: await deliverRecruitment(getDb()) });
    } catch (error) { return hiringError(error); }
  });
}
