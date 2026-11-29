import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("next/font/google", () => ({ Instrument_Serif: () => ({ variable: "" }) }));
vi.mock("next-auth/react", () => ({ signIn: () => {} }));
import { CandidateTable } from "../candidate-table";
import { currentStageRows, OverviewPriorities } from "../overview-priorities";
import { HIRING_REPORTS, REPORT_SHORT } from "../hiring-report-nav";
import type { HiringData } from "../dashboard";
import { demoPayload } from "@/lib/hiring/demo";
import { buildInsights } from "@/lib/hiring/insights";
import { buildFunnel, STUCK_RULES } from "@/lib/hiring/funnel";

const now = new Date("2026-11-29T05:00:00Z");
const data = demoPayload(now) as unknown as HiringData;
const noop = () => {};

describe("Overview shell (rung 7)", () => {
  it("draws the next action and days in stage as labelled cells, in full text with no title-only copy", () => {
    const funnel = buildFunnel(data, now);
    const html = renderToStaticMarkup(
      <CandidateTable candidates={data.candidates} insights={buildInsights(data, now, 0)} ready={new Set()} extras={new Map()}
        holds={new Map()} clashes={new Set()} weights={data.config.profileWeights} threshold={data.config.profileThreshold}
        filter={{ stage: "all", prescreen: "all", bucket: null, subject: null }} setFilter={noop} selected={null} onSelect={noop} funnel={funnel} />,
    );
    const step = funnel.byCandidate[data.candidates[0].id];
    const next = STUCK_RULES.find((rule) => rule.key === step?.stageKey)?.next;
    // Real text labels (shown on a phone only), and table roles that survive the phone's card layout.
    expect(html).toContain("Next action: </span>");
    expect(html).toContain("In stage: </span>");
    expect(html).toContain('<table role="table"');
    expect(html).toMatch(/<tr role="row" aria-rowindex="2"/);
    if (next) expect(html).toContain(`${next}</td>`);
  });

  it("keeps the stage chart open and the staffing panels in a closed disclosure", () => {
    const report = buildFunnel(data, now);
    const html = renderToStaticMarkup(
      <OverviewPriorities data={data} capacity={null} report={report} now={now} stages={currentStageRows(data, report, now)} />,
    );
    expect(html).toMatch(/<details open=""[^>]*><summary[^>]*><h3>Open candidates by stage<\/h3>/);
    // Closed, with its headline facts in the summary line.
    expect(html).toMatch(/<details class="[^"]*"><summary>Staffing[^<]* · Invitations/);
    expect(html).toContain("Staffing by subject");
  });

  it("has a short phone name for every report", () => {
    expect(Object.keys(REPORT_SHORT).sort()).toEqual(Object.keys(HIRING_REPORTS).sort());
  });
});
