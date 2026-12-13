import { loadEnvConfig } from "@next/env";
import { getDb } from "../src/lib/db";
import { requeueCard } from "../src/lib/hiring/profile-card-queue";

const USAGE = "Usage: npm run hiring:card -- retry <candidateId>";

async function main() {
  const [cmd, id, ...rest] = process.argv.slice(2);
  if (cmd !== "retry" || !id || rest.length) {
    console.error(USAGE);
    process.exit(1);
  }
  loadEnvConfig(process.cwd());
  if (!(await requeueCard(getDb(), id))) {
    console.error("Only a failed card can be retried");
    process.exit(1);
  }
  console.log("Card is back in the queue");
}

if (process.argv[1]?.endsWith("hiring-profile-card.ts")) {
  main().then(() => process.exit(0), (e) => {
    console.error(e instanceof Error ? e.message : "Card command failed");
    process.exit(1);
  });
}
