import { spawn as nodeSpawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { v5 as uuidv5 } from "uuid";
import { z } from "zod";
import type { Database } from "@/lib/db";
import * as s from "@/lib/db/schema";
import { pushLineTextMessage } from "@/lib/line/client";
import {
  CLAUDE_MODEL,
  claudeChildEnv,
  type ChildLike,
  type SpawnLike,
} from "@/lib/feedback-autowriter/nightly/claude-runner";
import type { HiringConfig } from "./model";
import { settings } from "./service";
import { cardRunConfig, type CardRunConfig } from "./onboarding-config";
import { cardFacts, checkCard, parseCardText, type CardFacts, type CardText } from "./profile-card";
import {
  cardsNeedingAlert,
  claimCard,
  expireStaleCards,
  loadCardInput,
  markCardAlerted,
  recordCardFailed,
  recordCardMade,
} from "./profile-card-queue";

const CARD_ALERT_RETRY_NAMESPACE = "5d1c8e47-3b2a-4f90-9a6e-7c4d2b8e1f35";
const RUN_TIMEOUT_MS = 20 * 60 * 1000;
const KILL_GRACE_MS = 10_000;
const MAX_STDOUT = 4 * 1024 * 1024;
const NO_RESULT = "Card run ended without a result";
const TEXT_FAILED = "Card text did not pass checks";
const CANVA_REASONS = [
  "Experience text too long",
  "Achievement text too long",
  "Education text too long",
  "Canva tool unavailable",
  "Canva edit failed",
] as const;
const CANVA_TOOLS = ["copy-design", "read-design", "edit-design", "move-item-to-folder"];

const CARD_TEXT_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["education", "experience", "achievements", "subjects", "curricula"],
  properties: {
    education: {
      type: "array",
      maxItems: 2,
      items: { type: "object", additionalProperties: false, required: ["degree", "place"], properties: { degree: { type: "string", maxLength: 80 }, place: { type: "string", maxLength: 80 } } },
    },
    experience: { type: ["string", "null"] },
    achievements: { type: "array", maxItems: 3, items: { type: "string" } },
    subjects: { type: "array", items: { type: "string" } },
    curricula: { type: "array", items: { type: "string" } },
  },
};
const CANVA_RESULT_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["ok"],
  properties: {
    ok: { type: "boolean" },
    designId: { type: "string" },
    editUrl: { type: "string" },
    reason: { type: "string", enum: [...CANVA_REASONS] },
  },
};
const canvaResultSchema = z.union([
  z.object({ ok: z.literal(true), designId: z.string().min(1), editUrl: z.url() }),
  z.object({ ok: z.literal(false), reason: z.enum(CANVA_REASONS) }),
]);

export type CardPhase = "wording" | "canva";
export type CardAlert = { candidateId: string; error: string };
/** `alerts`: the alerts sent this cycle. */
export type CardJobResult = { result: "none" | "made" | "failed"; alerts: CardAlert[] };
export type CardJobDeps = {
  env?: Record<string, string | undefined>;
  spawn?: SpawnLike;
  claudeBin?: string;
  /** An empty folder: `--setting-sources local` reads settings from here (default: the OS temp folder). */
  cwd?: string;
  /** Prompt templates; default `scripts/hiring-profile-card-<phase>.prompt.md` under the current folder. */
  prompts?: Record<CardPhase, string>;
  timeoutMs?: number;
  /** Every running `claude` process, so the worker can kill it on stop. */
  children?: Set<ChildLike>;
  claimCard?: typeof claimCard;
  expireStaleCards?: typeof expireStaleCards;
  loadCardInput?: typeof loadCardInput;
  passRules?: (db: Database) => Promise<HiringConfig["paperPassRules"]>;
  recordCardFailed?: typeof recordCardFailed;
  recordCardMade?: typeof recordCardMade;
  cardsNeedingAlert?: typeof cardsNeedingAlert;
  markCardAlerted?: typeof markCardAlerted;
  candidateName?: (db: Database, candidateId: string) => Promise<string | null>;
  push?: typeof pushLineTextMessage;
};

function canvaTools(config: CardRunConfig) {
  return CANVA_TOOLS.map((t) => `${config.toolPrefix}${t}`).join(",");
}

/** argv for one phase. Neither phase has built-in tools (no Bash, no Read); only the Canva phase has MCP tools. */
export function cardRunArgs(phase: CardPhase, config: CardRunConfig): string[] {
  const common = [
    "-p",
    "--model", CLAUDE_MODEL,
    "--output-format", "json",
    "--tools", "",
    "--setting-sources", "local",
    "--permission-prompts", "none",
    "--no-session-persistence",
  ];
  const args = phase === "wording"
    ? [...common, "--strict-mcp-config", "--json-schema", JSON.stringify(CARD_TEXT_JSON_SCHEMA)]
    : [
      ...common,
      "--permission-mode", "dontAsk",
      "--json-schema", JSON.stringify(CANVA_RESULT_JSON_SCHEMA),
      "--allowedTools", canvaTools(config),
      "--disallowedTools", `${config.toolPrefix}create-design`,
    ];
  assertSafeCardArgs(phase, args, config);
  return args;
}

/** Refuses argv that could give the run more than its tools. */
export function assertSafeCardArgs(phase: CardPhase, args: readonly string[], config: CardRunConfig): void {
  const bad = args.find((a) => a.includes("--dangerously-skip-permissions") || a.includes("bypassPermissions"));
  if (bad) throw new Error(`Forbidden card run argument: ${bad}`);
  const valueOf = (flag: string) => {
    const index = args.indexOf(flag);
    return index >= 0 ? args[index + 1] : undefined;
  };
  if (valueOf("--model") !== CLAUDE_MODEL) throw new Error("Card run not pinned to Opus 5.5");
  if (valueOf("--tools") !== "") throw new Error("Card run must have no built-in tools");
  if (valueOf("--setting-sources") !== "local") throw new Error("Card run must use local settings only");
  if (valueOf("--permission-prompts") !== "none") throw new Error("Card run must not prompt");
  for (const flag of ["-p", "--no-session-persistence"]) if (!args.includes(flag)) throw new Error(`Card run is missing ${flag}`);
  const allowed = valueOf("--allowedTools");
  if (allowed?.includes("create-design")) throw new Error("Card run may not use create-design");
  if (phase === "wording") {
    if (allowed !== undefined) throw new Error("Wording run may not have tools");
    if (!args.includes("--strict-mcp-config")) throw new Error("Wording run is missing --strict-mcp-config");
  } else {
    if (valueOf("--permission-mode") !== "dontAsk") throw new Error("Canva run must use --permission-mode dontAsk");
    if (allowed !== canvaTools(config)) throw new Error("Canva run tools differ from the card tools");
  }
}

const defaultSpawn: SpawnLike = (command, args, options) =>
  nodeSpawn(command, [...args], { cwd: options.cwd, env: options.env, stdio: ["pipe", "pipe", "ignore"] });

/** One `claude` run, prompt on stdin. Gives stdout, or null after the time limit. Output is never logged. */
function runOnce(args: string[], prompt: string, env: NodeJS.ProcessEnv, deps: CardJobDeps): Promise<string | null> {
  return new Promise((resolve) => {
    let stdout = "";
    let settled = false;
    let timedOut = false;
    let killer: ReturnType<typeof setTimeout> | undefined;
    const child = (deps.spawn ?? defaultSpawn)(deps.claudeBin ?? "claude", args, { cwd: deps.cwd ?? os.tmpdir(), env });
    deps.children?.add(child);
    const finish = () => {
      if (settled) return;
      settled = true;
      deps.children?.delete(child);
      clearTimeout(timer);
      clearTimeout(killer);
      resolve(timedOut ? null : stdout);
    };
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      killer = setTimeout(() => {
        child.kill("SIGKILL");
        finish();
      }, KILL_GRACE_MS);
    }, deps.timeoutMs ?? RUN_TIMEOUT_MS);
    child.stdout?.on("data", (chunk) => {
      if (stdout.length < MAX_STDOUT) stdout += chunk.toString();
    });
    child.on("error", finish);
    child.on("close", finish);
    child.stdin?.on?.("error", () => undefined);
    child.stdin?.write(prompt);
    child.stdin?.end();
  });
}

/** The answer in the CLI's JSON envelope (`structured_output`, else `result` as JSON), or null. */
export function envelopeValue(stdout: string | null): unknown {
  const lines = (stdout ?? "").trim().split("\n").reverse().filter((l) => l.trim().startsWith("{"));
  for (const line of lines) {
    try {
      const envelope = JSON.parse(line) as { is_error?: boolean; structured_output?: unknown; result?: string };
      if (envelope.is_error) return null;
      if (envelope.structured_output != null) return envelope.structured_output;
      return JSON.parse((envelope.result ?? "").trim().replace(/^```(?:json)?\s*/u, "").replace(/\s*```$/u, ""));
    } catch {
      // Not this line.
    }
  }
  return null;
}

/** Phase A: Claude writes the card text from the facts, with no tools. One retry with the check errors. */
async function writeCardText(facts: CardFacts, config: CardRunConfig, template: string, deps: CardJobDeps) {
  const env = claudeChildEnv(deps.env);
  const base = template.replaceAll("{{facts}}", () => JSON.stringify(facts, null, 2));
  let errors: string[] = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    const prompt = errors.length ? `${base}\n\nYour last card did not pass these checks. Fix them:\n- ${errors.join("\n- ")}\n` : base;
    const value = envelopeValue(await runOnce(cardRunArgs("wording", config), prompt, env, deps));
    let text: CardText;
    try {
      text = parseCardText(value);
    } catch {
      errors = ["The answer was not card JSON in the required shape"];
      continue;
    }
    const checked = checkCard(text, facts);
    if (checked.ok) return { text, starterPage: checked.starterPage };
    errors = checked.errors;
  }
  return null;
}

/** Phase B: Claude copies the starter page in Canva and fills it, with only the four card tools. */
async function makeInCanva(
  input: { name: string; text: CardText; starterPage: number },
  config: CardRunConfig,
  template: string,
  deps: CardJobDeps,
) {
  const prompt = template
    // Function replacers: a "$&" or "$1" in card text stays literal.
    .replaceAll("{{name}}", () => input.name)
    .replaceAll("{{cardText}}", () => JSON.stringify(input.text, null, 2))
    .replaceAll("{{starterDesignId}}", () => config.starterDesignId)
    .replaceAll("{{starterPage}}", () => String(input.starterPage))
    .replaceAll("{{folderId}}", () => config.folderId);
  // claude.ai connectors connect in the background in -p mode; without this the Canva tools are often not ready.
  const env = { ...claudeChildEnv(deps.env), MCP_CONNECTION_NONBLOCKING: "false" };
  const parsed = canvaResultSchema.safeParse(envelopeValue(await runOnce(cardRunArgs("canva", config), prompt, env, deps)));
  return parsed.success ? parsed.data : null;
}

function readPrompts(): Record<CardPhase, string> {
  const read = (phase: CardPhase) => fs.readFileSync(path.join(process.cwd(), "scripts", `hiring-profile-card-${phase}.prompt.md`), "utf8");
  return { wording: read("wording"), canva: read("canva") };
}

async function defaultPassRules(db: Database) {
  return (await settings(db)).config.paperPassRules;
}

async function defaultCandidateName(db: Database, candidateId: string) {
  const [row] = await db.select({ name: s.hiringCandidates.name }).from(s.hiringCandidates).where(eq(s.hiringCandidates.id, candidateId));
  return row?.name ?? null;
}

/** One worker cycle of profile cards: fail stale runs, make at most one card, then send the alerts not yet sent. Claude never gets Bash or the database. */
export async function runCardJob(db: Database, deps: CardJobDeps = {}): Promise<CardJobResult> {
  const config = cardRunConfig(deps.env ?? process.env);
  if (!config) return { result: "none", alerts: [] };
  const result = await makeNextCard(db, config, deps);
  const alerts: CardAlert[] = [];
  // Send, then mark: a failed push stays unmarked and is sent again next cycle (same retry key, so LINE drops a repeat).
  for (const alert of await (deps.cardsNeedingAlert ?? cardsNeedingAlert)(db)) {
    // A failed name lookup must not drop the alert.
    const name = (await (deps.candidateName ?? defaultCandidateName)(db, alert.candidateId).catch(() => null)) ?? "Unknown candidate";
    try {
      // tutorBot: staff hiring notices go out through the tutor bot (as in recruitment.ts).
      await (deps.push ?? pushLineTextMessage)({
        to: config.alertLineId,
        text: `⚠️ Profile card not made\n${name}\n${alert.error}`,
        retryKey: uuidv5(`card:${alert.candidateId}`, CARD_ALERT_RETRY_NAMESPACE),
        tutorBot: true,
        signal: AbortSignal.timeout(20000),
      });
    } catch {
      console.error("Profile card alert was not sent");
      continue;
    }
    await (deps.markCardAlerted ?? markCardAlerted)(db, alert.candidateId);
    alerts.push(alert);
  }
  return { result, alerts };
}

async function makeNextCard(db: Database, config: CardRunConfig, deps: CardJobDeps): Promise<CardJobResult["result"]> {
  await (deps.expireStaleCards ?? expireStaleCards)(db);
  // Read before the claim, so a missing file never leaves a row running.
  const prompts = deps.prompts ?? readPrompts();
  const claimed = await (deps.claimCard ?? claimCard)(db);
  if (!claimed) return "none";
  const { candidateId } = claimed;
  const fail = async (error: string) => {
    await (deps.recordCardFailed ?? recordCardFailed)(db, candidateId, error);
    return "failed" as const;
  };
  try {
    const input = await (deps.loadCardInput ?? loadCardInput)(db, candidateId);
    const facts = cardFacts(input, await (deps.passRules ?? defaultPassRules)(db));
    if (!facts.ok) return await fail(facts.error);
    const written = await writeCardText(facts, config, prompts.wording, deps);
    if (!written) return await fail(TEXT_FAILED);
    const made = await makeInCanva({ name: facts.name, ...written }, config, prompts.canva, deps);
    if (!made) return await fail(NO_RESULT);
    if (!made.ok) return await fail(made.reason);
    await (deps.recordCardMade ?? recordCardMade)(db, candidateId, { designId: made.designId, editUrl: made.editUrl, facts: written.text });
    return "made";
  } catch (error) {
    // The row must not stay running for an hour. Only the first line of the message is logged.
    console.error(`Profile card run failed: ${(error instanceof Error ? error.message : "unknown").split("\n", 1)[0].slice(0, 200)}`);
    return await fail(NO_RESULT);
  }
}
