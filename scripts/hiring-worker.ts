import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { Pool } from "pg";
import { z } from "zod";
import { loadEnvConfig } from "@next/env";
import { getDb } from "../src/lib/db";
import { hiringCandidates, hiringOutbox, hiringSettings, hiringStaffRoles } from "../src/lib/db/schema";
import { and, eq, inArray, isNull, lte, ne, or } from "drizzle-orm";
import {
  LEGACY_SEEK_JOB_ID,
  configSchema,
  runtimeWritesAllowed,
  subscriptionAuthSchema,
} from "../src/lib/hiring/model";
import { settings } from "../src/lib/hiring/service";
import { importApplication, observeSeekState, saveSeekPhone, seekPhonesWanted } from "../src/lib/hiring/sources";
import { keepResume } from "../src/lib/hiring/resume-files";
import { runHiringCycle, sendOneRefusal } from "../src/lib/hiring/worker";
import { requestDelivery } from "../src/lib/hiring/dispatch";
import { mergeSourceSummaries } from "../src/lib/hiring/seek-view";
import { assessmentOutputSchema, preScreenOutputSchema, assessWithBriefs, ASSESSMENT_SYSTEM, PRE_SCREEN_SYSTEM } from "../src/lib/hiring/scoring";
import {
  runClaude,
  killChildren,
  claudeChildEnv,
  type ClaudeRunnerDeps,
} from "../src/lib/feedback-autowriter/nightly/claude-runner";
import { saveStaffPrescreen, staffApplicationIds } from "../src/lib/hiring/staff/service";
import { connectSeek, importSeek, importStaffPrescreen, readSeekPhones } from "./hiring-seek";

/** SEEK applications already opened for a phone number since this worker started. */
const phoneTried = new Set<string>();
/** Twelve panels with the 10-second watch pause add about two minutes to a 15-minute cycle. */
const PHONE_READS_PER_CYCLE = 12;
/**
 * A watch cycle that runs longer than this is taken as hung (26 Nov 2026: a dropped connection left one cycle waiting
 * for 15 hours). The process exits and launchd KeepAlive starts a new one. Normal cycles take about 15 minutes.
 */
const CYCLE_LIMIT_MS = 2 * 60 * 60 * 1000;
/** Failed phone walks in a row for each closed ad. After three, that ad is left alone until the worker restarts. */
const phoneWalkFailures = new Map<string, number>();

async function main() {
  if (Number(process.versions.node.split(".")[0]) < 24)
    throw new Error("Use Node.js 24 or newer for the hiring worker.");
  const mode = process.argv[2];
  if (!["--connect-seek", "--once", "--watch", "--send-one"].includes(mode)) {
    console.log(
      "Usage: npm run hiring:worker -- --connect-seek | --once | --watch | --send-one <candidate id>\nConnect once, then use --watch for a 15-minute cycle. No model API key is used.\n--send-one sends one pre-screen form that a click queued, and nothing else.",
    );
    return;
  }
  loadEnvConfig(process.cwd());
  const home = path.join(os.homedir(), ".bgscheduler-hiring");
  const profile = path.join(home, "seek-profile");
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  if (mode === "--connect-seek") {
    const { config } = await settings();
    await connectSeek(profile, config.seekJobs.find((j) => j.active)?.jobId ?? LEGACY_SEEK_JOB_ID);
    return;
  }
  if (!runtimeWritesAllowed())
    throw new Error(
      "Set HIRING_WRITES_ENABLED only after the release checks and live-send approval.",
    );
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const lease = await pool.connect();
  const lock = await lease.query(
    "select pg_try_advisory_lock(hashtext('hiring-worker')) as locked",
  );
  if (!lock.rows[0]?.locked) {
    lease.release();
    await pool.end();
    throw new Error("Another hiring worker is running.");
  }
  const children: NonNullable<ClaudeRunnerDeps["children"]> = new Set();
  let stop = false;
  const stopWorker = () => {
    stop = true;
    void killChildren(children);
  };
  process.on("SIGINT", stopWorker);
  process.on("SIGTERM", stopWorker);
  const cwd = path.join(home, "model-cwd");
  fs.mkdirSync(cwd, { recursive: true, mode: 0o700 });
  const db = getDb();
  try {
    if (mode === "--send-one") {
      const id = z.uuid().parse(process.argv[3]);
      const key = `${id}:pre-screen`;
      const [candidate] = await db.select({ stage: hiringCandidates.stage }).from(hiringCandidates).where(eq(hiringCandidates.id, id));
      const form = async () => (await db.select({ status: hiringOutbox.status }).from(hiringOutbox).where(eq(hiringOutbox.key, key)))[0]?.status;
      const others = await db
        .select({ key: hiringOutbox.key })
        .from(hiringOutbox)
        // A pending row held until later (a rejection waiting for 18:00) is not in the way.
        .where(and(inArray(hiringOutbox.status, ["pending", "failed", "uncertain", "processing"]), ne(hiringOutbox.key, key),
          or(ne(hiringOutbox.status, "pending"), isNull(hiringOutbox.nextAttemptAt), lte(hiringOutbox.nextAttemptAt, new Date()))));
      const refusal = sendOneRefusal(candidate?.stage, await form(), others.map((o) => o.key));
      if (refusal) throw new Error(refusal);
      const { sent } = await requestDelivery({ mode: "one", key });
      console.log(JSON.stringify({ sent, status: await form() }));
      return;
    }
    do {
      const hung =
        mode === "--watch"
          ? setTimeout(() => {
              console.error("A worker cycle ran over two hours. The worker stops so that launchd starts it again.");
              void killChildren(children).finally(() => process.exit(1));
            }, CYCLE_LIMIT_MS)
          : undefined;
      let failure: string | null = null;
      try {
        const { config } = await settings(db);
        // A stored config that breaks a rule stops the worker with a message Kevin can act on. A save repairs it.
        const rules = configSchema.safeParse(config);
        if (!rules.success)
          throw new Error(
            `A saved rule has a problem: ${rules.error.issues[0]?.message ?? "invalid setting"} Fix it in Rules and setup.`,
          );
        if (!config.enabled) throw new Error("Hiring is paused in Scheduling.");
        const bookingMessages = await requestDelivery({ mode: "bookings" });
        subscriptionAuthSchema.parse(
          JSON.parse(
            execFileSync("claude", ["auth", "status"], {
              encoding: "utf8",
              env: claudeChildEnv(),
            }),
          ),
        );
        const rows = await db
          .select({ ids: hiringCandidates.sourceIds })
          .from(hiringCandidates);
        // One known-id set and one import budget for all jobs, so a person seen in one job is not imported again from another.
        const known = new Set(rows.flatMap((r) => r.ids));
        const campaigns = [];
        let budget = 40;
        // shortcut: the list of applications already opened for a phone number lives in this process only, so a restart
        // opens a candidate with no number on SEEK once more; store the try on the row if that count grows.
        const phoneNeed = await seekPhonesWanted(db, config, phoneTried);
        const phoneAsked = phoneNeed.size;
        let phoneBudget = PHONE_READS_PER_CYCLE;
        const phoneReads = () => ({
          need: phoneNeed,
          max: phoneBudget,
          save: async (applicationId: string, read: { phone: string; email: string } | null) => {
            phoneTried.add(applicationId);
            phoneBudget--;
            if (!read) return;
            // One number serves all of a candidate's applications.
            for (const id of await saveSeekPhone(applicationId, read.phone, read.email, db)) phoneNeed.delete(id);
          },
        });
        for (const { jobId } of config.seekJobs.filter((j) => j.active)) {
          const read = await importSeek(
            profile,
            jobId,
            known,
            (value) => importApplication(value, db),
            (id, status, contacted) =>
              observeSeekState(id, status, contacted, db),
            (candidateId, file) => keepResume(candidateId, file, db),
            budget,
            phoneReads(),
          );
          budget -= read.imported;
          campaigns.push({ jobId, ...read });
        }
        // An ad that is no longer imported from still holds people HR must call (most of the Calls list on 17 Nov 2026),
        // so what is left of the phone budget is used there. A failure here is not an import failure.
        let sawEveryCard = true;
        for (const { jobId } of config.seekJobs.filter((j) => !j.active)) {
          if (phoneBudget <= 0 || !phoneNeed.size) break;
          if ((phoneWalkFailures.get(jobId) ?? 0) >= 3) continue;
          try {
            if (!(await readSeekPhones(profile, jobId, phoneReads())).complete) sawEveryCard = false;
            phoneWalkFailures.delete(jobId);
          } catch (error) {
            sawEveryCard = false;
            phoneWalkFailures.set(jobId, (phoneWalkFailures.get(jobId) ?? 0) + 1);
            // The error's own text can quote a candidate's name, so only its kind is printed.
            console.error(`Phone read on a closed SEEK ad failed: ${error instanceof Error ? error.name : "UnknownError"}`);
          }
        }
        // Every card of every job was seen and no panel was opened: SEEK does not list these applications. They are set
        // aside, so they cannot keep the others waiting.
        if (phoneAsked && sawEveryCard && phoneBudget === PHONE_READS_PER_CYCLE) for (const id of phoneNeed) phoneTried.add(id);
        const imported = mergeSourceSummaries(campaigns);
        const cliVersion = execFileSync("claude", ["--version"], {
          encoding: "utf8",
        }).trim();
        const result = await runHiringCycle(db, async (source, key, kind) => {
          if (stop) throw new Error("Worker stopped.");
          // The call asks for the short lines too. A line over its limit is asked again with the exact count.
          let attempt = 0;
          return assessWithBriefs(async (feedback) => {
            const outcome = await runClaude(
              {
                purpose: "hiring-assessment",
                key: attempt++ ? `${key}:briefs:${attempt}` : key,
                system: kind === "pre-screen" ? PRE_SCREEN_SYSTEM : ASSESSMENT_SYSTEM,
                user: source + feedback,
                schema: z.toJSONSchema(kind === "pre-screen" ? preScreenOutputSchema : assessmentOutputSchema, { target: "draft-07" }),
                budgetUsd: 3,
              },
              {
                cwd,
                cliVersion,
                callsLog: path.join(home, "model-calls.jsonl"),
                children,
              },
            );
            if (outcome.kind !== "success")
              throw new Error(`Subscription assessment stopped: ${outcome.kind}`);
            return outcome.value;
          });
        });
        await db
          .update(hiringSettings)
          .set({ workerSummary: imported })
          .where(eq(hiringSettings.id, "default"));
        const delivery = await requestDelivery({ mode: "all" });
        console.log(
          JSON.stringify({
            ...imported,
            ...result,
            sent: delivery.sent,
            bookingMessages: bookingMessages.sent,
          }),
        );
      } catch (error) {
        const cause =
          error instanceof Error && error.cause instanceof Error
            ? error.cause
            : error;
        const message = (
          cause instanceof Error ? cause.message : "Hiring worker failed."
        ).split("\n", 1)[0].slice(0, 300);
        await db
          .update(hiringSettings)
          .set({ workerError: message })
          .where(eq(hiringSettings.id, "default"))
          .catch(() => {});
        if (mode === "--once") failure = message;
        else console.error(message);
      }
      try {
        await importStaffRoles(db, profile);
      } finally {
        clearTimeout(hung);
      }
      if (failure) throw new Error(failure);
      if (mode === "--watch" && !stop)
        for (let i = 0; i < 90 && !stop; i++)
          await new Promise((resolve) => setTimeout(resolve, 10000));
    } while (mode === "--watch" && !stop);
  } finally {
    await killChildren(children);
    await lease.query("select pg_advisory_unlock(hashtext('hiring-worker'))");
    lease.release();
    await pool.end();
  }
}
/**
 * Staff (office) roles: the Prescreen folder of each active office ad, after the tutor import. Its own guarded block: it
 * runs while tutor Hiring is paused or the Claude check fails, and an error here is logged and never stops the tutor
 * cycle. It writes only the staff tables.
 */
async function importStaffRoles(db: ReturnType<typeof getDb>, profile: string) {
  let roles: { seekJobId: string }[];
  try {
    roles = await db.select({ seekJobId: hiringStaffRoles.seekJobId }).from(hiringStaffRoles).where(eq(hiringStaffRoles.active, true));
  } catch (error) {
    // Before migration 0138 the table does not exist; the tutor cycle goes on.
    console.error(`Staff roles could not be read: ${error instanceof Error ? error.name : "UnknownError"}`);
    return;
  }
  for (const { seekJobId } of roles) {
    try {
      const { seen, reads } = await importStaffPrescreen(profile, seekJobId, await staffApplicationIds(db, seekJobId));
      const { added } = await saveStaffPrescreen(db, seekJobId, reads, seen);
      console.log(JSON.stringify({ staffRole: seekJobId, prescreen: seen.length, added }));
    } catch (error) {
      // The error's own text can quote a candidate's name, so only its kind is printed.
      console.error(`Staff Prescreen import failed for SEEK ${seekJobId}: ${error instanceof Error ? error.name : "UnknownError"}`);
    }
  }
}

main().catch((error) => {
  console.error(
    (error instanceof Error ? error.message : "Hiring worker failed.")
      .split("\n", 1)[0]
      .slice(0, 300),
  );
  process.exitCode = 1;
});
