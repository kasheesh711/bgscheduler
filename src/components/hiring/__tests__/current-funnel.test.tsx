import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { funnelSteps, type FunnelPerson } from "@/lib/hiring/current-funnel";
import type { FunnelView } from "@/lib/hiring/funnel-view";
import { CurrentFunnelWorkspace, drawnParts } from "../current-funnel";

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
});
