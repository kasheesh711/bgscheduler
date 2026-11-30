/**
 * One-time load of the office candidates Kem passed (Kevin, 30 Nov 2026). The list is a private JSON file kept outside
 * the repo; this script never prints a name, email or phone. Nothing is sent: invites go only when a person presses
 * Send on /hiring/staff.
 *
 *   npx tsx --tsconfig scripts/tsconfig.json scripts/hiring-staff-import.ts <file.json>          # check only
 *   npx tsx --tsconfig scripts/tsconfig.json scripts/hiring-staff-import.ts <file.json> --write  # store
 *
 * Each row: { seekJobId, seekApplicationId, name, email, phone }. A row with no email yet is skipped and counted; run
 * the script again when the emails are in. A stored application is never changed.
 */
import fs from "node:fs";
import { loadEnvConfig } from "@next/env";
import { z } from "zod";

async function main() {
  const [file, flag] = process.argv.slice(2);
  if (!file || (flag && flag !== "--write")) throw new Error("Usage: hiring-staff-import.ts <file.json> [--write]");
  const raw = z.array(z.record(z.string(), z.unknown())).parse(JSON.parse(fs.readFileSync(file, "utf8")));
  loadEnvConfig(process.cwd());
  // After the environment is loaded: the database module reads DATABASE_URL when it is imported.
  const { getDb } = await import("../src/lib/db");
  const { importRowSchema, importStaffCandidates } = await import("../src/lib/hiring/staff/service");
  const rows: z.infer<typeof importRowSchema>[] = [];
  let noEmail = 0, invalid = 0;
  for (const value of raw) {
    if (!value.email) {
      noEmail++;
      continue;
    }
    const row = importRowSchema.safeParse({ ...value, seekJobId: String(value.seekJobId ?? "") });
    if (row.success) rows.push(row.data);
    else invalid++;
  }
  const perRole = Object.fromEntries([...new Set(rows.map((r) => r.seekJobId))].map((id) => [id, rows.filter((r) => r.seekJobId === id).length]));
  const emails = rows.map((r) => r.email);
  const inTwoRoles = new Set(emails.filter((e, i) => emails.indexOf(e) !== i)).size;
  const summary = { rows: raw.length, ready: rows.length, noEmail, invalid, perRole, peopleInTwoRoles: inTwoRoles };
  if (flag !== "--write") {
    console.log(JSON.stringify({ ...summary, written: false, next: "Add --write to store these rows." }));
    return;
  }
  console.log(JSON.stringify({ ...summary, ...(await importStaffCandidates(getDb(), rows)), written: true }));
}

main().catch((error) => {
  // Zod and database errors can quote a row; print only the kind.
  console.error(`Staff import failed: ${error instanceof Error ? error.name : "UnknownError"}`);
  process.exitCode = 1;
});
