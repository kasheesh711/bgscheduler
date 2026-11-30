import { redirect } from "next/navigation";
import { Suspense } from "react";
import { HiringReportNav } from "@/components/hiring/hiring-report-nav";
import styles from "@/components/hiring/ats-analysis.module.css";
import { AtsOutcomes, AtsTitle } from "@/components/hiring/ats-outcomes";
import { getDb } from "@/lib/db";
import { requireHiringAdmin } from "@/lib/hiring/access";
import { atsOutcomes } from "@/lib/hiring/ats-outcomes";
import { HiringError } from "@/lib/hiring/model";

export const metadata = { title: "ATS outcomes | BeGifted Ops", robots: { index: false, follow: false } };

// Section ids kept for deep links and the in-page jump to owner selections.
const reportSections = ["paper-backtest", "analysis", "factors", "ats-trial", "candidate-evidence", "owner-selections"];

async function Body() {
  try {
    await requireHiringAdmin();
  } catch (error) {
    if (!(error instanceof HiringError)) throw error;
    if (error.status === 401) redirect("/login?callbackUrl=%2Fhiring%2Fats-outcomes");
    return <><AtsTitle /><p role="alert">Hiring access is required.</p></>;
  }
  const db = getDb();
  return <AtsOutcomes initialReport={await atsOutcomes(db)} />;
}

export default function Page() {
  return <section aria-labelledby="ats-title" tabIndex={0} className={styles.pane+" min-h-0 flex-1 overflow-y-auto scroll-pt-4"}>
    <div className={styles.page}>
    <Suspense><HiringReportNav active="ats-outcomes" fragments={reportSections} /></Suspense>
    <Suspense fallback={<><AtsTitle /><p role="status">Loading hiring outcomes…</p></>}><Body /></Suspense>
  </div>
  </section>;
}
