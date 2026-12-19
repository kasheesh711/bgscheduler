import { getDb } from "@/lib/db";
import { exchangeInboxToken, hosted, noStore } from "@/lib/hiring/inbox-oauth";

export async function POST(request: Request) {
  if (!hosted(request) || !request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded"))
    return Response.json({ error: "invalid_request" }, { status: 400, headers: noStore });
  const body = await request.text();
  const result = body.length <= 8192 && await exchangeInboxToken(getDb(), new URLSearchParams(body));
  return result ? Response.json(result, { headers: noStore })
    : Response.json({ error: "invalid_grant" }, { status: 400, headers: noStore });
}
