import { requestAttendance } from "@/lib/hiring/attendance";
import { deliverRequestAlerts, inboxHeartbeat } from "@/lib/hiring/contact";
import { retireInactive } from "@/lib/hiring/retirement";
import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db";
import { withCronInvocationAudit } from "@/lib/data-health/cron-audit";
import { rejectInvalidCronSecret } from "@/lib/internal/cron-auth";
import { createOutboundEmailSender } from "@/lib/email/outbound";
import { hiringEmailHtmlFromText } from "@/lib/hiring/email";
import { pushLineTextMessage } from "@/lib/line/client";
import {
  deliveryRequestSchema,
  verifyDeliveryAuthorization,
} from "@/lib/hiring/dispatch";
import { deliverRecruitment } from "@/lib/hiring/recruitment";
import { deliverOutbox } from "@/lib/hiring/worker";
import { audit, settings, type Candidate } from "@/lib/hiring/service";
import { deliverCalendar } from "@/lib/hiring/google";
import { businessDates, instant, HiringError } from "@/lib/hiring/model";
import { hiringError } from "@/lib/hiring/http";
import type { hiringBookings } from "@/lib/db/schema";

export const maxDuration = 120;
/**
 * Retries booking, final review and recruitment group messages. Invitations still wait for the Mac worker’s SEEK check.
 */
export async function GET(request: NextRequest) {
  const rejected = rejectInvalidCronSecret(request);
  if (rejected) return rejected;
  return withCronInvocationAudit(
    { jobKey: "hiring_delivery", triggerSource: "cron", requestMethod: request.method },
    async () => {
      try {
        const db = getDb();
        const expertsDelivery = process.env.EXPERTS_LINE_ENABLED === "true"
          ? import("@/lib/hiring/experts").then(({ deliverExpertsAlerts }) => deliverExpertsAlerts(db))
            .catch(() => { console.error("Experts alert processing failed"); })
          : undefined;
        const { config } = await settings(db);
        const ready = await requestAttendance(db, config).catch(error => {
          console.error("Hiring reminder processing failed", error instanceof Error ? error.name : "UnknownError");
          return false;
        });
        const sent = await deliverOutbox(db, config, 20, true);
        const recruitmentSent = await deliverRecruitment(db);
        await expertsDelivery;
        if (config.enabled) {
          await deliverRequestAlerts(db);
          await retireInactive(db);
          if (config.deliveryEnabled) await inboxHeartbeat(db, false);
        }
        if (ready === false) throw new HiringError(503, "Hiring reminders need review.");
        return NextResponse.json({ sent, recruitmentSent });
      } catch (error) {
        return hiringError(error);
      }
    },
  );
}
export async function POST(request: Request) {
  try {
    const body = await request.text();
    if (
      !verifyDeliveryAuthorization(body, request.headers.get("authorization"))
    )
      throw new HiringError(401, "Hiring worker authentication failed.");
    if (
      process.env.VERCEL_ENV !== "production" ||
      process.env.PREVIEW_SANDBOX_ENABLED === "true"
    )
      throw new HiringError(
        503,
        "Hiring delivery is available only in production.",
      );
    const input = deliveryRequestSchema.parse(JSON.parse(body));
    const db = getDb(),
      { config } = await settings(db);
    if (input.mode === "one")
      return NextResponse.json({ sent: await deliverOutbox(db, config, 1, false, input.key) });
    if (input.mode !== "test")
      return NextResponse.json({
        sent: await deliverOutbox(db, config, 20, input.mode === "bookings"),
        recruitmentSent: await deliverRecruitment(db),
      });
    // Test mail addresses only the organizer; LINE permits a confirmed personal ID, never a group ID.
    const email = config.connectedEmail;
    const text = `This is the approved BeGifted hiring automation delivery test for ${email}. No candidate has been contacted. Test ID: ${input.id}`;
    let receipt: Record<string, unknown>;
    if (input.channel === "email") {
      const subject = `BeGifted hiring automation delivery test [${input.id.slice(0, 8)}]`;
      receipt = await createOutboundEmailSender("primary", {
        strictOutcome: true,
        audience: "candidate",
      }).sendEmail({
        to: email,
        subject,
        text,
        html: hiringEmailHtmlFromText(subject, text),
        idempotencyKey: `hiring-self-test:${input.id}`,
      });
    } else if (input.channel === "line") {
      if (!input.lineUserId)
        throw new HiringError(
          400,
          "Confirm the organizer's personal LINE identity first.",
        );
      receipt = {
        ...(await pushLineTextMessage({
          to: input.lineUserId,
          text,
          retryKey: input.id,
          tutorBot: true,
          signal: AbortSignal.timeout(20000),
        })),
      };
    } else {
      const start = instant(businessDates(new Date())[0], 600);
      const booking = {
        id: input.id,
        // Keep the organizer-only connection test separate from real mock invitations to HR.
        kind: "paper",
        subjects: ["Mathematics"],
        calendarOwner: email,
        interviewerEmail: email,
        startTime: start,
        endTime: new Date(start.getTime() + 300000),
      } as typeof hiringBookings.$inferSelect;
      const candidate = {
        name: "DELIVERY TEST ONLY — no candidate interview",
        email,
      } as Candidate;
      await deliverCalendar(
        booking,
        candidate,
        "No attendance needed — approved delivery test",
        db,
      );
      receipt = await deliverCalendar(
        booking,
        candidate,
        "No attendance needed — approved delivery test",
        db,
      );
    }
    await audit(db, "authenticated-worker", "delivery-test", null, {
      channel: input.channel,
      id: input.id,
      email,
      receipt,
    });
    return NextResponse.json({ sent: 1, receipt });
  } catch (error) {
    return hiringError(error);
  }
}
