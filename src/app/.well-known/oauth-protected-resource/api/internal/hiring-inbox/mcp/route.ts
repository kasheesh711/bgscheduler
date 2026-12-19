import { issuer, resource } from "@/lib/hiring/inbox-oauth";

export function GET() {
  return Response.json({ resource, authorization_servers: [issuer], scopes_supported: ["hiring.inbox"],
    bearer_methods_supported: ["header"], resource_name: "Hiring Inbox" });
}
