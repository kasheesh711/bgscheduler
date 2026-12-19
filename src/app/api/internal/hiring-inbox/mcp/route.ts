import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { getDb } from "@/lib/db";
import { inboxHeartbeat } from "@/lib/hiring/contact";
import { handleInbox } from "@/lib/hiring/inbox";
import { hosted, inboxAccess, issuer, noStore, resource } from "@/lib/hiring/inbox-oauth";
import { HiringError } from "@/lib/hiring/model";
import { inboxServer } from "../../../../../../scripts/hiring-inbox-tools.mjs";

export const maxDuration = 60;
// Preserve the first activation. Changing hosts must not reopen the backlog.
const enabledSince = "2026-12-19T03:55:20.332Z";

async function mcp(request: Request) {
  const origin = request.headers.get("origin");
  if (!hosted(request) || (origin && origin !== "https://chatgpt.com" && origin !== issuer))
    return new Response(null, { status: 403 });
  const db = getDb();
  if (!await inboxAccess(db, request.headers.get("authorization")))
    return new Response(null, { status: 401, headers: { ...noStore,
      "WWW-Authenticate": `Bearer resource_metadata="${issuer}/.well-known/oauth-protected-resource${new URL(resource).pathname}", scope="hiring.inbox"` } });
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });

  const server = inboxServer(
    async (query: string, values: unknown[]) => db.$client.query(query, values).catch(() => {
      throw new Error("Could not read the inbox. Retry this check.");
    }),
    async (input: unknown) => {
      try {
        if (input === "check_in") return await inboxHeartbeat(db, true);
        return await handleInbox(db, input, new Date(enabledSince));
      } catch (error) {
        if (error instanceof HiringError) throw error;
        throw new Error("Inspect the request again before retrying.");
      }
    }, enabledSince, true);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  const response = await transport.handleRequest(request);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export { mcp as GET, mcp as POST };
