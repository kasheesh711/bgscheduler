import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db";
import { withCronInvocationAudit } from "@/lib/data-health/cron-audit";
import { rejectInvalidCronSecret } from "@/lib/internal/cron-auth";
import { deliverRecruitment } from "@/lib/hiring/recruitment";
import { hiringError } from "@/lib/hiring/http";

export const maxDuration = 120;
export async function GET(request: NextRequest) {
  const rejected = rejectInvalidCronSecret(request);
  if (rejected) return rejected;
  return withCronInvocationAudit({ jobKey: "hiring_recruitment", triggerSource: "cron", requestMethod: request.method }, async () => {
    try {
      // Kevin, 1 Dec 2026: no weekly summary any more. This tick only retries queued recruitment group messages.
      return NextResponse.json({ sent: await deliverRecruitment(getDb()) });
    } catch (error) { return hiringError(error); }
  });
}
