import { createHmac } from "node:crypto";
import { base, inboxServer } from "./hiring-inbox-tools.mjs";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import pg from "pg";

const connectionString = process.env.HIRING_INBOX_DATABASE_URL;
if (!connectionString) throw new Error("Set the dedicated Hiring inbox connection.");
const db = new pg.Pool({ connectionString, max: 2, connectionTimeoutMillis: 20000 });
const { rows: [role] } = await db.query("select current_user");
if (role.current_user !== "hiring_inbox_owner") throw new Error("Use the dedicated Hiring inbox role.");

const key = process.env.HIRING_INBOX_SIGNING_KEY;
const enabledSince = process.env.HIRING_INBOX_ENABLED_SINCE;
async function command(input) {
  const body = JSON.stringify({ enabledSince, command: input });
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHmac("sha256", key).update(`hiring-inbox\n${timestamp}\n${body}`).digest("hex");
  const response = await fetch(`${base}/api/internal/hiring-inbox`, {
    method: "POST", body, redirect: "error", signal: AbortSignal.timeout(65000),
    headers: { "Content-Type": "application/json", Authorization: `HMAC-HIRING ${timestamp}.${signature}` },
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? "Inspect again before retrying.");
  return data;
}

const active = key && enabledSince && process.env.VERCEL_ENV !== "preview" && process.env.PREVIEW_SANDBOX_ENABLED !== "true";
const server = inboxServer(async (sql, values) => (await db.query(sql, values)).rows,
  active ? command : null, enabledSince, process.env.HIRING_WRITES_ENABLED === "true");
await server.connect(new StdioServerTransport());
