import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { funnelSteps, type FunnelPerson } from "@/lib/hiring/current-funnel";
import type { FunnelView } from "@/lib/hiring/funnel-view";
import { CurrentFunnelWorkspace, StageTable, drawnParts, isFew } from "../current-funnel";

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
    expect(html).toContain("25 active");
    // The count pill shows only for a filtered list; the stage table title carries the total.
    expect(html).not.toMatch(/Candidates <span/);
    expect(html.match(/>Log call<\/button>/g)).toHaveLength(10);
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

  it("orders the page: stage table, then the list with the first card's actions, then chart and notes", () => {
    const html = renderToStaticMarkup(<CurrentFunnelWorkspace initial={view} fullAccess />);
    const first = html.indexOf("Sample Person 0<");
    expect(first).toBeGreaterThan(-1);
    expect(html.indexOf(">Log call</button>", first)).toBeLessThan(html.indexOf("Sample Person 1<"));
    expect(html.indexOf("Where people wait")).toBeLessThan(first);
    expect(html.indexOf("Journey chart")).toBeGreaterThan(html.indexOf("Show more"));
    expect(html.indexOf("How it’s counted")).toBeGreaterThan(html.indexOf("Journey chart"));
    // The journey chart is not mounted until it is opened.
    expect(html).not.toContain("Where do SEEK applicants go?");
  });
});

describe("stage table", () => {
  const rows = funnelSteps.map((stage, i) => ({
    stage,
    count: i * 3,
    dated: i,
    completed: 10 + i,
    current: i ? i + 0.25 : null,
    history: 2.5,
  }));
  const html = renderToStaticMarkup(
    <StageTable
      stages={rows}
      selected={null}
      highlight={null}
      eligible={() => false}
      onSelect={() => {}}
      onHover={() => {}}
      onDrop={() => {}}
    />,
  );
  it("has every stage with its people, wait and stay", () => {
    for (const r of rows) {
      const row = html.slice(html.indexOf(r.stage + "</button>"));
      const cells = [...row.slice(0, row.indexOf("</tr>")).matchAll(/<td>([^<]*)/g)].map((m) => m[1]);
      expect(cells).toEqual([String(r.count), r.current === null ? "—" : r.current.toFixed(1), "2.5"]);
    }
  });
  it('marks "few" only on averages from fewer than five dated values, never on a head count', () => {
    expect([0, 1, 4, 5, 9].map(isFew)).toEqual([false, true, true, false, false]);
    // HR call: 3 people (an exact count, no mark), wait from 1 dated wait (few); stay from 11 exits (not few).
    const hr = html.slice(html.indexOf("HR call</button>"), html.indexOf("</tr>", html.indexOf("HR call</button>")));
    expect(hr.match(/>few</g)).toHaveLength(1);
    expect(hr).toMatch(/<td>3<\/td>/);
  });
});
