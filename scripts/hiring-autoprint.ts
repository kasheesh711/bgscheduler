// Runs on the centre Mac. launchd starts one scan at a time and runs a missed scan on wake.
import { execFileSync } from "node:child_process";
import { lookup } from "node:dns/promises";
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { parseEnv } from "node:util";
import { PDFDocument } from "pdf-lib";
import { getDb } from "../src/lib/db";
import { localDate } from "../src/lib/hiring/model";
import { printItems, printToken, type PrintItem } from "../src/lib/hiring/print-pack";

const printer = "_192_168_0_219";
const printerAddress = "192.168.0.219";
const stateDir = join(homedir(), ".bgscheduler-hiring", "assessment-print");
const dryRun = process.argv.includes("--dry-run");

async function packet(item: PrintItem, date: string, secret: string) {
  const token = printToken(date, item.candidateId, secret);
  const response = await fetch(`https://bgscheduler.vercel.app/api/hiring/print/${token}/paper/${item.fileId}`, {
    redirect: "error", signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok || !response.headers.get("content-type")?.includes("application/pdf")) {
    throw new Error(`Question paper unavailable (HTTP ${response.status}).`);
  }
  const paper = await PDFDocument.load(await response.arrayBuffer(), { ignoreEncryption: true });
  const coverResponse = await fetch(`https://bgscheduler.vercel.app/api/hiring/print/${token}/covers`, {
    redirect: "error", signal: AbortSignal.timeout(90_000),
  });
  if (!coverResponse.ok || !coverResponse.headers.get("content-type")?.includes("application/pdf")) {
    throw new Error(`Cover unavailable (HTTP ${coverResponse.status}).`);
  }
  const covers = await PDFDocument.load(await coverResponse.arrayBuffer());
  const order = coverResponse.headers.get("x-print-order")?.split(",") ?? [];
  const index = order.indexOf(`${item.candidateId}@${item.start.getTime()}`);
  if (index < 0 || order.length !== covers.getPageCount() || !paper.getPageCount()) throw new Error("Incomplete paper packet.");
  const packet = await PDFDocument.create();
  const [cover] = await packet.copyPages(covers, [index]);
  packet.addPage(cover);
  for (const page of await packet.copyPages(paper, paper.getPageIndices())) packet.addPage(page);
  return { bytes: Buffer.from(await packet.save()), pages: packet.getPageCount() };
}

async function run() {
  process.umask(0o077);
  const now = new Date();
  const date = localDate(now);
  if (now < new Date(`${date}T08:29:00+07:00`)) return;
  const env = parseEnv(readFileSync(process.argv[2], "utf8"));
  if (!env.DATABASE_URL || !env.AUTH_SECRET) throw new Error("Hiring print configuration is missing.");
  process.env.DATABASE_URL = env.DATABASE_URL;
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const ledger = new DatabaseSync(join(stateDir, "jobs.sqlite"));
  ledger.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS jobs (booking TEXT PRIMARY KEY, submitted_at TEXT NOT NULL, receipt TEXT, pages INTEGER NOT NULL)`);
  try {
    const readBookings = () => printItems(getDb({ signal: AbortSignal.timeout(60_000) }), date);
    const items = await readBookings().catch(async () => {
      // The Mac can wake for the morning scan before its network is ready.
      console.error(`${new Date().toISOString()} Booking lookup failed. Retrying in 30 seconds.`);
      await delay(30_000);
      return readBookings();
    });
    console.log(`${new Date().toISOString()} ${date}: ${items.length} upcoming confirmed paper test(s).`);
    for (const item of items) {
      const prior = ledger.prepare("SELECT receipt FROM jobs WHERE booking=?").get(item.bookingId);
      if (prior) {
        console.log(prior.receipt ? `Already queued: ${prior.receipt}` : `Check CUPS for BG-paper-${item.bookingId} before resending.`);
        if (!prior.receipt) process.exitCode = 1;
        continue;
      }
      try {
        if (!item.fileId) throw new Error("No active question paper in the library.");
        const { bytes, pages } = await packet(item, date, env.AUTH_SECRET);
        const fresh = (await printItems(getDb({ signal: AbortSignal.timeout(60_000) }), date, item.candidateId)).find(row => row.bookingId === item.bookingId);
        if (JSON.stringify(fresh) !== JSON.stringify(item)) {
          console.log("Booking or paper changed. The next scan will use the new details.");
          continue;
        }
        if (dryRun) {
          console.log(`Ready: ${item.subject}, ${pages} pages including the cover.`);
          continue;
        }
        const addresses = await lookup("RNP583879964DC2.local", { family: 4, all: true });
        const device = execFileSync("/usr/bin/lpstat", ["-v", printer], { encoding: "utf8", timeout: 10_000 }).trim();
        if (!addresses.some(({ address }) => address === printerAddress) || !device.endsWith(` ipp://${printerAddress}/ipp/print`)) {
          throw new Error("The print queue does not match the centre Ricoh.");
        }
        // The vendor driver needs the authorised user code from the Mac's saved black-and-white preset.
        const preset = join(homedir(), "Library/Preferences", `com.apple.print.custompresets.forprinter.${printer}.plist`);
        const userCode = execFileSync("/usr/bin/python3", ["-c", [
          "import plistlib, sys",
          "with open(sys.argv[1], 'rb') as f: settings = plistlib.load(f)['Ricoh Default']['com.apple.print.preset.settings']",
          "if settings.get('com.ricoh.printsettings.11AEnableUserCode'): print(settings['com.ricoh.printsettings.11AUserCode'])",
        ].join("\n"), preset], { encoding: "utf8", timeout: 10_000 }).trim();
        if (!/^\d{1,8}$/.test(userCode)) throw new Error("The Ricoh Default preset needs a valid print code.");
        const accepts = execFileSync("/usr/bin/lpstat", ["-a", printer], { encoding: "utf8", timeout: 10_000, env: { ...process.env, LC_ALL: "C" } });
        if (!accepts.startsWith(`${printer} accepting requests`)) throw new Error("Ricoh queue is not accepting jobs.");
        // Commit the claim BEFORE CUPS. A crash in between needs a spool check, never a blind second copy.
        const claim = ledger.prepare("INSERT OR IGNORE INTO jobs (booking, submitted_at, pages) VALUES (?,?,?)")
          .run(item.bookingId, new Date().toISOString(), pages);
        if (!claim.changes) continue;
        let output: string;
        try {
          output = execFileSync("/usr/bin/lp", ["-d", printer, "-n", "1", "-t", `BG-paper-${item.bookingId}`,
          "-o", "media=A4", "-o", "print-color-mode=monochrome", "-o", "ColorModel=Gray",
          "-o", "RIEnableUserCode=True", "-o", `RIUserCode=Custom.${userCode}`, "-"],
          { input: bytes, encoding: "utf8", timeout: 60_000, env: { ...process.env, LC_ALL: "C" } });
        } catch {
          throw new Error("Submission failed. Check the Ricoh job history before resending.");
        }
        const receipt = /request id is (\S+)/.exec(output)?.[1];
        if (!receipt?.startsWith(`${printer}-`)) throw new Error("CUPS receipt missing. Check the print queue.");
        ledger.prepare("UPDATE jobs SET receipt=? WHERE booking=?").run(receipt, item.bookingId);
        console.log(`Queued: ${receipt}, ${pages} monochrome A4 pages.`);
      } catch (error) {
        // Fetch errors can include a signed URL. Keep credentials and candidate names out of the log.
        const reason = error instanceof Error && !/https?:|postgres:|\n/i.test(error.message) ? error.message : "Packet preparation or submission failed.";
        console.error(`${item.subject}: ${reason}`);
        process.exitCode = 1;
      }
    }
  } finally {
    ledger.close();
  }
}
run().catch(() => { console.error("Hiring print scan failed before completion."); process.exitCode = 1; });
