import { issuer } from "@/lib/hiring/inbox-oauth";

export function GET() {
  return Response.json({
    issuer, authorization_endpoint: issuer + "/hiring/inbox/authorize",
    token_endpoint: issuer + "/api/internal/hiring-inbox/token",
    authorization_response_iss_parameter_supported: true,
    client_id_metadata_document_supported: true,
    response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"],
    scopes_supported: ["hiring.inbox"], code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
  });
}
