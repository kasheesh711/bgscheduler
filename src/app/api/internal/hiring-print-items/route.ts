import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { localDate } from "@/lib/hiring/model";
import { printItems, printToken } from "@/lib/hiring/print-pack";

export const maxDuration = 60;

const query = z.object({ candidateId: z.uuid().optional() });

/**
 * Today's paper tests for the office print computer. Read-only; Bearer HIRING_PRINT_DEVICE_SECRET, so that
 * computer holds no database URL, AUTH_SECRET or CRON_SECRET. Each item carries its own print link token,
 * which opens only that candidate's cover and paper and ends at Bangkok midnight.
 */
export async function GET(request: NextRequest) {
  const secret = process.env.HIRING_PRINT_DEVICE_SECRET;
  if (!secret) return NextResponse.json({ error: "Print device not configured" }, { status: 503 });
  const received = Buffer.from(request.headers.get("authorization") ?? "");
  const known = Buffer.from(`Bearer ${secret}`);
  if (received.length !== known.length || !timingSafeEqual(received, known)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const parsed = query.safeParse({ candidateId: request.nextUrl.searchParams.get("candidateId") ?? undefined });
  if (!parsed.success) return NextResponse.json({ error: "Invalid candidateId" }, { status: 400 });

  try {
    const date = localDate(new Date());
    const items = await printItems(getDb(), date, parsed.data.candidateId ?? null);
    return NextResponse.json(
      { date, items: items.map((item) => ({ ...item, token: printToken(date, item.candidateId) })) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("[hiring-print-items] read failed", error instanceof Error ? error.name : "unknown");
    return NextResponse.json({ error: "Print items unavailable" }, { status: 500 });
  }
}
