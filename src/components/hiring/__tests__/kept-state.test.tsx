import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("next/font/google", () => ({ Instrument_Serif: () => ({ variable: "" }) }));
vi.mock("next-auth/react", () => ({ signIn: () => {} }));
import { KeptState, useKeptState } from "../kept-state";
import { CandidateTable } from "../candidate-table";
import { AssessmentScreen } from "../assessment-screen";
import { CandidateInspector } from "../candidate-inspector";
import type { HiringData, HiringRecord } from "../dashboard";
import { demoPayload } from "@/lib/hiring/demo";
import { buildInsights } from "@/lib/hiring/insights";

// The panel draws its list row and its one-candidate read; here both are the same object.
const both = (c: unknown) => ({ candidate: c as HiringRecord, record: c as HiringRecord });

const now = new Date("2026-11-29T05:00:00Z");
const data = demoPayload(now) as unknown as HiringData;
const noop = () => {};
const command = async () => true;
// A mount inside the dashboard, with what the tab kept before the user left it.
const remount = (kept: Record<string, unknown>, node: React.ReactNode) =>
  renderToStaticMarkup(<KeptState value={new Map(Object.entries(kept))}>{node}</KeptState>);

function Probe() {
  const [value] = useKeptState("probe", "first");
  return <output>{value}</output>;
}

describe("useKeptState", () => {
  it("is a plain useState outside the dashboard", () => {
    expect(renderToStaticMarkup(<Probe />)).toBe("<output>first</output>");
  });

  it("gives a new mount the value its tab kept", () => {
    expect(remount({ probe: "kept" }, <Probe />)).toBe("<output>kept</output>");
  });
});

describe("a tab change keeps what the tab showed", () => {
  const table = (
    <CandidateTable candidates={data.candidates} insights={buildInsights(data, now, 0)} ready={new Set()} extras={new Map()}
      holds={new Map()} clashes={new Set()} weights={data.config.profileWeights} threshold={data.config.profileThreshold}
      filter={{ stage: "all", prescreen: "all", bucket: null, subject: null }} setFilter={noop} selected={null} onSelect={noop} />
  );
  const [first, second] = data.candidates;

  it("keeps the Overview search and its rows", () => {
    const fresh = renderToStaticMarkup(table);
    expect(fresh).toContain(first.name);
    expect(fresh).toContain(second.name);
    const back = remount({ "overview.tableTools": { query: second.name, sort: { key: "score", descending: true } } }, table);
    expect(back).toContain(`value="${second.name}"`);
    expect(back).not.toContain(`>${first.name}<`);
  });

  it("keeps the Paper test calendar mode", () => {
    const screen = <AssessmentScreen data={data} selectedVisit={null} onSelectVisit={noop} onOpenRecord={noop} command={command} reload={async () => {}} busy={false} now={now} />;
    expect(renderToStaticMarkup(screen)).toMatch(/aria-pressed="true"[^>]*>List/);
    expect(remount({ "assessment.mode": "calendar" }, screen)).toMatch(/aria-pressed="true"[^>]*>Calendar/);
  });

  it("keeps an unsaved reason in the open candidate panel", () => {
    const panel = <CandidateInspector {...both(first)} seekJobId="1" weights={data.config.profileWeights} busy={false} error="" notice="" command={command} onClose={noop} />;
    expect(remount({ [`inspector.${first.id}.reason`]: "Kept draft reason" }, panel)).toContain("Kept draft reason");
  });
});

describe("the Overview table draws rows in batches", () => {
  const many = Array.from({ length: 120 }, (_, i) => ({ ...data.candidates[0], id: `row-${i}`, name: `Sample Row ${i}` }));
  const table = (
    <CandidateTable candidates={many} insights={buildInsights({ ...data, candidates: many }, now, 0)} ready={new Set()} extras={new Map()}
      holds={new Map()} clashes={new Set()} weights={data.config.profileWeights} threshold={data.config.profileThreshold}
      filter={{ stage: "all", prescreen: "all", bucket: null, subject: null }} setFilter={noop} selected={null} onSelect={noop} />
  );
  const drawnRows = (html: string) => html.match(/ data-candidate-id=/g)?.length ?? 0;

  it("draws 50 rows and a marker for more, while the counts cover every row", () => {
    const html = renderToStaticMarkup(table);
    expect(drawnRows(html)).toBe(50);
    expect(html).toContain("data-more-rows");
    expect(html).toContain("120 shown");
    expect(html).toContain('aria-rowcount="121"');
    expect(html.replace(/<!-- -->/g, "")).toContain("Show more rows (70 left)");
  });

  it("comes back with the rows drawn before the tab change", () => {
    expect(drawnRows(remount({ "overview.drawnRows": 100 }, table))).toBe(100);
  });

  it("searches every row, drawn or not", () => {
    const html = remount({ "overview.tableTools": { query: "Sample Row 119", sort: { key: "score", descending: true } } }, table);
    expect(html).toContain(">Sample Row 119<");
    expect(html).not.toContain("data-more-rows");
  });
});

describe("the dashboard mounts only the open tab", () => {
  const source = readFileSync(path.join(__dirname, "../dashboard.tsx"), "utf8");

  it("draws no tab behind a hidden attribute", () => {
    // Capacity alone stays mounted, and it draws nothing until its tab opens (its read feeds the Overview forecast).
    expect(source.match(/hidden=\{view !== "[a-z]+"\}/g)).toEqual(['hidden={view !== "capacity"}']);
  });

  it("loads each tab's code on first use", () => {
    for (const tab of ["SeekScreen", "CallsScreen", "RunSheetScreen", "AssessmentScreen", "SetupTab", "PreScreenScreen", "HeadsScreen"])
      expect(source).toMatch(new RegExp(`const ${tab} = dynamic\\(`));
  });
});
