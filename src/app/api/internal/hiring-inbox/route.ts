import { inboxHeartbeat } from "@/lib/hiring/contact";
import { getDb } from "@/lib/db";
import { verifyInboxAuthorization } from "@/lib/hiring/dispatch";
import { hiringError } from "@/lib/hiring/http";
import { handleInbox } from "@/lib/hiring/inbox";
import { HiringError } from "@/lib/hiring/model";
import { z } from "zod";

export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const body = await request.text();
    if (process.env.VERCEL_ENV !== "production" || process.env.PREVIEW_SANDBOX_ENABLED === "true" ||
      !verifyInboxAuthorization(body, request.headers.get("authorization")))
      throw new HiringError(401, "Private Hiring access required.");
    const { enabledSince, command } = z.object({ enabledSince: z.iso.datetime(), command: z.unknown() }).strict().parse(JSON.parse(body));
    if (command === "check_in") {
      await inboxHeartbeat(getDb(), true);
      return Response.json({ checked: true });
    }
    const result = await handleInbox(getDb(), command, new Date(enabledSince));
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return hiringError(error);
  }
}
