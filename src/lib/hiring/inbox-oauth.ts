import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull, or, sql } from "drizzle-orm";
import type { Database } from "@/lib/db";
import { adminUsers as admins, hiringInboxGrant as grant } from "@/lib/db/schema";
import { INBOX_OWNER } from "./contact";
import { runtimeWritesAllowed } from "./model";

export const issuer = "https://bgscheduler.vercel.app";
export const resource = issuer + "/api/internal/hiring-inbox/mcp";
export const callback = "https://chatgpt.com/connector_platform_oauth_redirect";
export const noStore = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
const clients = ["https://chatgpt.com/oauth/public-client.json", "https://chatgpt.com/oauth/client.json"];
const hash = (s: string) => createHash("sha256").update(s).digest("base64url");
const random = () => randomBytes(32).toString("base64url");

export function hosted(request: Request) {
  return process.env.VERCEL_ENV === "production" && runtimeWritesAllowed() && new URL(request.url).origin === issuer;
}

function validClient(params: URLSearchParams) {
  const scope = params.get("scope");
  return clients.includes(params.get("client_id") ?? "") && params.get("resource") === resource &&
    (!scope || scope === "hiring.inbox") && new Set(params.keys()).size === params.size;
}

export function validConsent(params: URLSearchParams) {
  return validClient(params) && params.get("response_type") === "code" && params.get("redirect_uri") === callback &&
    params.get("code_challenge_method") === "S256" && /^[\w-]{43}$/.test(params.get("code_challenge") ?? "") &&
    !!params.get("state") && params.get("state")!.length <= 4096;
}

const owner = and(eq(admins.email, INBOX_OWNER), eq(admins.disabled, false),
  or(isNull(admins.allowedPages), sql`${admins.allowedPages} @> '["/hiring"]'::jsonb`));

// Only a signed-in owner can start a grant. Bind its lifetime to the admin's access version.
export async function authorizeInbox(db: Database, params: URLSearchParams, version: number) {
  if (!validConsent(params)) return null;
  const [admin] = await db.select({ id: admins.id }).from(admins).where(and(owner, eq(admins.accessVersion, version)));
  if (!admin) return null;
  const code = random();
  const pending = { ownerId: admin.id, accessVersion: version, clientId: params.get("client_id")!,
    codeHash: hash(code), codeUntil: new Date(Date.now() + 120000), challenge: params.get("code_challenge")! };
  await db.insert(grant).values(pending).onConflictDoUpdate({ target: grant.ownerId, set: {
    ...pending, refreshHash: null, accessHash: null,
  } });
  const url = new URL(callback);
  url.search = new URLSearchParams({ code, state: params.get("state")!, iss: issuer }).toString();
  return url;
}

const currentOwner = sql`exists (select 1 from ${admins} where ${owner}
  and ${admins.id} = "hiring_inbox_grant"."owner_id" and ${admins.accessVersion} = "hiring_inbox_grant"."access_version")`;

export async function exchangeInboxToken(db: Database, params: URLSearchParams) {
  if (!validClient(params)) return null;
  const now = new Date();
  const type = params.get("grant_type");
  const verifier = params.get("code_verifier") ?? "";
  const proof = type === "authorization_code" && params.get("redirect_uri") === callback &&
    /^[A-Za-z0-9._~-]{43,128}$/.test(verifier) && params.get("code")
    ? and(eq(grant.codeHash, hash(params.get("code")!)), eq(grant.challenge, hash(verifier)), gt(grant.codeUntil, now))
    : type === "refresh_token" && params.get("refresh_token")
      ? and(eq(grant.refreshHash, hash(params.get("refresh_token")!)), gt(grant.refreshUntil, now)) : null;
  if (!proof) return null;

  // Consume the proof and rotate both tokens in one update. A retry cannot mint another grant.
  const access = random(), refresh = random();
  const [issued] = await db.update(grant).set({
    codeHash: null, challenge: null, codeUntil: null,
    accessHash: hash(access), accessUntil: new Date(+now + 3600000),
    refreshHash: hash(refresh), refreshUntil: new Date(+now + 90 * 86400000),
  }).where(and(currentOwner, eq(grant.clientId, params.get("client_id")!), proof)).returning({ id: grant.ownerId });
  return issued ? { access_token: access, refresh_token: refresh, expires_in: 3600,
    token_type: "Bearer", scope: "hiring.inbox" } : null;
}

export async function inboxAccess(db: Database, header: string | null) {
  const token = /^Bearer ([\w-]{43})$/i.exec(header ?? "")?.[1];
  if (!token) return false;
  const [row] = await db.select({ id: grant.ownerId }).from(grant)
    .where(and(currentOwner, eq(grant.accessHash, hash(token)), gt(grant.accessUntil, new Date())));
  return !!row;
}
