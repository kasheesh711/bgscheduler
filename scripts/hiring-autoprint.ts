// Runs on the office Mac. launchd starts one scan at a time and runs a missed scan on wake.
// Its config file holds only HIRING_PRINT_DEVICE_SECRET (and optional PRINT_QUEUE, BGSCHEDULER_URL): no database or auth secret.
import { execFileSync } from "node:child_process";
import { lookup } from "node:dns/promises";
import { mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { parseEnv } from "node:util";
import { PDFDocument } from "pdf-lib";
import type { PrintItem } from "../src/lib/hiring/print-pack";

type Item = Omit<PrintItem, "start" | "end" | "mockAt"> & { bookingId: string; start: string; end: string; mockAt: string | null; token: string };

const printerAddress = "192.168.0.219";
const stateDir = join(homedir(), ".bgscheduler-hiring", "assessment-print");
const dryRun = process.argv.includes("--dry-run");

async function readItems(base: string, secret: string, candidateId?: string): Promise<{ date: string; items: Item[] }> {
  const url = new URL("/api/internal/hiring-print-items", base);
  if (candidateId) url.searchParams.set("candidateId", candidateId);
  const response = await fetch(url, { headers: { authorization: `Bearer ${secret}` }, redirect: "error", signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`Booking list unavailable (HTTP ${response.status}).`);
  return response.json();
}

async function packet(item: Item, base: string) {
  const response = await fetch(new URL(`/api/hiring/print/${item.token}/paper/${item.fileId}`, base), {
    redirect: "error", signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok || !response.headers.get("content-type")?.includes("application/pdf")) {
    throw new Error(`Question paper unavailable (HTTP ${response.status}).`);
  }
  const paper = await PDFDocument.load(await response.arrayBuffer(), { ignoreEncryption: true });
  const coverResponse = await fetch(new URL(`/api/hiring/print/${item.token}/covers`, base), {
    redirect: "error", signal: AbortSignal.timeout(90_000),
  });
  if (!coverResponse.ok || !coverResponse.headers.get("content-type")?.includes("application/pdf")) {
    throw new Error(`Cover unavailable (HTTP ${coverResponse.status}).`);
  }
  const covers = await PDFDocument.load(await coverResponse.arrayBuffer());
  const order = coverResponse.headers.get("x-print-order")?.split(",") ?? [];
  const index = order.indexOf(`${item.candidateId}@${new Date(item.start).getTime()}`);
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
  const date = now.toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });
  if (!dryRun && now < new Date(`${date}T08:29:00+07:00`)) return;
  const env = parseEnv(readFileSync(process.argv[2], "utf8"));
  const secret = env.HIRING_PRINT_DEVICE_SECRET;
  if (!secret) throw new Error("Hiring print configuration is missing.");
  const base = env.BGSCHEDULER_URL || "https://bgscheduler.vercel.app";
  const printer = env.PRINT_QUEUE || "_192_168_0_219";
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const ledger = new DatabaseSync(join(stateDir, "jobs.sqlite"));
  ledger.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS jobs (booking TEXT PRIMARY KEY, submitted_at TEXT NOT NULL, receipt TEXT, pages INTEGER NOT NULL)`);
  try {
    const readBookings = async () => {
      const list = await readItems(base, secret);
      // Midnight passed between the clock check and the read: skip this scan.
      return list.date === date ? list.items : [];
    };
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
        const { bytes, pages } = await packet(item, base);
        const fresh = (await readItems(base, secret, item.candidateId)).items.find(row => row.bookingId === item.bookingId);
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
        // PlistBuddy ships with macOS; /usr/bin/python3 is only a stub without the developer tools.
        const setting = (key: string) => execFileSync("/usr/libexec/PlistBuddy",
          ["-c", `Print ':Ricoh Default:com.apple.print.preset.settings:com.ricoh.printsettings.${key}'`, preset],
          { encoding: "utf8", timeout: 10_000 }).trim();
        const userCode = /^true$/i.test(setting("11AEnableUserCode")) ? setting("11AUserCode") : "";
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
        const reason = error instanceof Error && !/https?:|postgres:|bearer|\n/i.test(error.message) ? error.message : "Packet preparation or submission failed.";
        console.error(`${item.subject}: ${reason}`);
        process.exitCode = 1;
      }
    }
  } finally {
    ledger.close();
  }
}
run().catch((error) => {
  const reason = error instanceof Error && !/https?:|postgres:|bearer|\n/i.test(error.message) ? ` ${error.message}` : "";
  console.error(`Hiring print scan failed before completion.${reason}`);
  process.exitCode = 1;
});
