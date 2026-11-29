import { redirect } from "next/navigation";
import { Suspense } from "react";
import { HiringReportJump, HiringReportNav } from "@/components/hiring/hiring-report-nav";
import { requireHiringAdmin } from "@/lib/hiring/access";
import { HiringError } from "@/lib/hiring/model";
import { paperResults } from "@/lib/hiring/paper-results";

import { ScoreExplorer } from "./score-explorer";
import { CambridgeThresholds } from "./cambridge-thresholds";

export const metadata = { title: "Paper results by subject | BeGifted Ops", robots: { index: false, follow: false } };

async function Report() {
  try {
    await requireHiringAdmin();
  } catch (error) {
    if (!(error instanceof HiringError)) throw error;
    if (error.status === 401) redirect("/login?callbackUrl=%2Fhiring%2Fpaper-results");
    return <p role="alert">Hiring access is required.</p>;
  }
  const { summary, exclusions, empty, n, excludedCount } = await paperResults();
  return <>
    {summary.length > 0 && <ScoreExplorer rows={summary} />}
    <details className="-mt-3 rounded-lg border bg-card p-3 text-sm">
      <summary className="min-h-11 cursor-pointer py-2 font-medium">Paper records across all groups · {n} counted · {excludedCount} excluded</summary>
      <dl className="mt-1 grid grid-cols-2 gap-x-3 gap-y-2 tabular-nums sm:grid-cols-4">
        {([["Unfinished or failed marking", exclusions.unfinished], ["Awaiting review", exclusions.review], ["Historical record without marks", exclusions.historical], ["Other record without a final score", exclusions.unscored]] as const).map(([label, number]) =>
          <div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="font-semibold">{number}</dd></div>)}
      </dl>
      <p className="mt-3 max-w-3xl text-muted-foreground">A final score of 0% counts. For a paper with several levels, the score comes from the highest level passed or the best level attempted.</p>
      {empty.length > 0 && <p className="mt-1 text-muted-foreground">Awaiting final scores for {empty.join(", ")}.</p>}
    </details>
    <CambridgeThresholds />
  </>;
}

export default function Page() {
  return <section aria-labelledby="paper-title" tabIndex={0} className="min-h-0 flex-1 overflow-y-auto scroll-pt-24 sm:scroll-pt-14">
    <div className="mx-auto grid max-w-6xl grid-cols-1 gap-6 px-3 py-3 sm:px-6 sm:py-6">
      <Suspense><HiringReportNav active="paper-results" fragments={["cambridge-thresholds"]} /></Suspense>
      <header className="border-b pb-5">
        <div className="mt-3 flex flex-wrap items-baseline justify-between gap-2">
          <h1 id="paper-title" className="text-3xl font-semibold tracking-tight sm:text-4xl">Hiring paper results</h1>
          <HiringReportJump fragment="cambridge-thresholds" className="inline-flex min-h-11 items-center text-sm font-medium text-foreground underline underline-offset-4">Cambridge thresholds ↓</HiringReportJump>
        </div>
      </header>
      <Suspense fallback={<p role="status">Loading paper results…</p>}><Report /></Suspense>
    </div>
  </section>;
}
