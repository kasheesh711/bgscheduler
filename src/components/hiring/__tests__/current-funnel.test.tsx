import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { funnelSteps, type FunnelPerson } from "@/lib/hiring/current-funnel";
import type { FunnelView } from "@/lib/hiring/funnel-view";
import { CurrentFunnelWorkspace, drawnParts } from "../current-funnel";
import { FunnelChart, stageShare } from "../funnel-chart";

const person = (i: number): FunnelPerson => ({
  id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
  name: `Sample Person ${i}`,
  atsScore: 60,
  email: `p${i}@example.test`,
  phone: null,
  subjects: ["Mathematics"],
  appliedSubjects: ["Mathematics"],
  rawStage: "pre_screen",
  stage: "Pre-screen",
  since: "2026-11-20T03:00:00.000Z",
  next: "Check response",
  resume: false,
  revision: 1,
  answered: false,
  paperFinished: false,
  bookings: [],
  history: [],
  contact: null,
  emailStatus: null,
});
const stages = funnelSteps.map((stage) => ({ stage, count: 0, dated: 0, completed: 0, current: null, history: null }));
const view: FunnelView = {
  shape: 2,
  now: "2026-11-29T05:00:00.000Z",
  rows: Array.from({ length: 25 }, (_, i) => person(i)),
  journeys: [],
  stages,
  seekTimings: [{ subject: null, stages }],
};

describe("current funnel work list", () => {
  it("draws the first cards and counts every person", () => {
    const html = renderToStaticMarkup(<CurrentFunnelWorkspace initial={view} fullAccess />);
    expect(html).toContain("<b>25</b> active");
    expect(html).toMatch(/Candidates.*<span[^>]*>25<\/span>/);
    // Ten cards, plus the phone's "Top wait" row for the first of them.
    expect(html.match(/>Log call<\/button>/g)).toHaveLength(11);
    expect(html).toContain("Sample Person 9<");
    expect(html).not.toContain("Sample Person 10<");
    expect(html).toContain("Show more (15 left)");
    expect(html.match(/aria-setsize="25"/g)).toHaveLength(10);
    expect(html).toContain('aria-posinset="10"');
  });

  it("draws finished people only after every active card", () => {
    const rows = [1, 2, 3],
      finished = ["a", "b", "c", "d"];
    expect(drawnParts(rows, finished, 2)).toEqual({ rows: [1, 2], finished: [], left: 5 });
    expect(drawnParts(rows, finished, 3)).toEqual({ rows: [1, 2, 3], finished: [], left: 4 });
    expect(drawnParts(rows, finished, 5)).toEqual({ rows: [1, 2, 3], finished: ["a", "b"], left: 2 });
    expect(drawnParts(rows, finished, 10)).toEqual({ rows: [1, 2, 3], finished: ["a", "b", "c", "d"], left: -3 });
  });
});

const counted = funnelSteps.map((stage, i) => ({
  stage,
  count: [131, 0, 53, 33, 0, 26, 1, 3][i],
  dated: [127, 0, 53, 33, 0, 19, 1, 2][i],
  completed: [828, 0, 412, 310, 1, 66, 80, 20][i],
  current: i === 1 || i === 4 ? null : 1 + i,
  history: i === 1 ? null : 2 + i,
}));
const noop = () => {};
const chart = () =>
  renderToStaticMarkup(
    <FunnelChart stages={counted} highlight={null} onHighlight={noop} onSelect={noop} onDrop={noop} />,
  );

describe("funnel mode figures", () => {
  it("gives each stage its share of the active total, adding to about 100", () => {
    const total = counted.reduce((n, s) => n + s.count, 0);
    expect(total).toBe(247);
    const shares = counted.map((s) => parseFloat(stageShare(s.count, total)));
    expect(shares[0]).toBe(53);
    expect(Math.abs(shares.reduce((a, b) => a + b, 0) - 100)).toBeLessThan(0.5);
    for (const s of counted) expect(chart()).toContain(stageShare(s.count, total));
  });

  it("keeps every stage figure in the text table, zero-count stages too", () => {
    const table = chart().match(/<table[\s\S]*<\/table>/)![0];
    for (const s of counted) {
      expect(table).toContain(`<th scope="row">${s.stage}</th>`);
      for (const figure of [s.count, s.dated, s.completed]) expect(table).toContain(`<td>${figure}</td>`);
      expect(table).toContain(s.current === null ? "<td>—</td>" : `<td>${s.current.toFixed(1)}d</td>`);
    }
  });

  it("prints the average and its sample size on each stage column, under one row key", () => {
    const html = chart().replace(/<!-- -->/g, "");
    expect(html).toContain(">avg wait · n</small>");
    expect(html).toContain(">1.0d · 127</small>");
    expect(html).toContain(">2.0d · 828</small>");
    expect(html).toContain(">— · 0</small>");
    expect(html).toContain('aria-label="Pre-screen: 53 people, 21.5%, wait 3 days, stay 4 days, n 53 and 412"');
  });
});

describe("visible caveats", () => {
  it("shows the time zone, the SEEK source and the chart caveats as tags", () => {
    const html = renderToStaticMarkup(<CurrentFunnelWorkspace initial={view} fullAccess />);
    expect(html).toContain("BKK</abbr>");
    expect(html).toContain(">↻ 30 s</em>");
    expect(html).toContain("signed · SEEK");
    for (const tag of ["√ + floor", "excl. sheet flow", "shared across subjects", "stay: 12 wk"]) expect(html).toContain(`>${tag}</span>`);
  });
});
