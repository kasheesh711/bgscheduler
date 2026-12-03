import { NextResponse } from "next/server";
import { hiringError, requireSameOrigin } from "@/lib/hiring/http";
import { requireStaffHiringAdmin } from "@/lib/hiring/staff/access";
import { staffActionSchema } from "@/lib/hiring/staff/model";
import { staffAction, staffDashboard } from "@/lib/hiring/staff/service";
export const maxDuration = 120;
const headers = { "Cache-Control": "private, no-store" };

export async function GET() {
  try {
    await requireStaffHiringAdmin();
    return NextResponse.json(await staffDashboard(), { headers });
  } catch (error) {
    return hiringError(error);
  }
}

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const actor = await requireStaffHiringAdmin();
    const input = staffActionSchema.parse(await request.json());
    const result = await staffAction(input);
    // No candidate data in the log: the action and the actor only.
    console.log("[staff-hiring]", input.action, actor);
    return NextResponse.json({ result, dashboard: await staffDashboard() }, { headers });
  } catch (error) {
    return hiringError(error);
  }
}
