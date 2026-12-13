import { describe, expect, it } from "vitest";
import type { CurrentFunnel, FunnelPerson } from "../current-funnel";
import { matchesJourney, milestones, type HiringJourney, type JourneyFilter, type Milestone } from "../funnel-journey";
import { expandFunnel, funnelView } from "../funnel-view";

const journey = (id: string, patch: Partial<HiringJourney> = {}): HiringJourney => ({
  id,
  name: "Sample " + id,
  atsScore: 61.5,
  subjects: ["Mathematics"],
  reached: ["SEEK", "Subjects", "Prescreen"],
  scoreExit: null,
  status: "pre screen",
  waived: false,
  reviews: [],
  signedAt: null,
  ...patch,
});
const report = {
  now: "2026-11-29T05:00:00.000Z",
  rows: [{ id: "active", name: "Sample active" } as FunnelPerson, { id: "active2", name: "Sample active 2" } as FunnelPerson],
  journeys: [
    journey("active"),
    journey("active2", {
      subjects: ["Physics", "Chemistry"],
      reached: ["SEEK", "Subjects", "Prescreen", "Test", "Human review", "Interview"],
      scoreExit: { score: 72, cutoff: 75, held: false, returned: true },
      reviews: [
        { subject: "Physics", head: "Head", initial: 74, requestedAt: "2026-11-02T03:00:00.000Z", decidedAt: "2026-11-03T03:00:00.000Z", passed: true, final: 81 },
        { subject: "Chemistry", head: null, initial: 70, requestedAt: "2026-11-02T03:00:00.000Z", decidedAt: "2026-11-04T03:00:00.000Z", passed: false, final: 66 },
      ],
    }),
    journey("done", {
      reached: ["SEEK", "Subjects", "Prescreen", "Test", "Human review", "Interview", "Final review", "Offer letter"],
      scoreExit: { score: 70, cutoff: 75, held: false, returned: true },
      waived: true,
      signedAt: "2026-11-20T03:00:00.000Z",
      reviews: [
        { subject: "Physics", head: "Head", initial: 76, requestedAt: "2026-11-01T03:00:00.000Z", decidedAt: null, passed: null, final: null },
      ],
    }),
    journey("held", { reached: ["SEEK"], scoreExit: { score: 40, cutoff: 75, held: true, returned: false } }),
  ],
  stages: [],
  seekTimings: [],
} as CurrentFunnel;

describe("funnel view", () => {
  it("sends only the fields the page reads", () => {
    const view = funnelView(report);
    expect(Object.keys(view).sort()).toEqual(["journeys", "now", "rows", "seekTimings", "shape", "stages"]);
    expect(view.shape).toBe(2);
    expect(view.rows).toBe(report.rows);
    expect(view.journeys.map((j) => Object.keys(j).sort())).toEqual([
      ["id", "reached", "subjects"],
      ["id", "reached", "reviews", "scoreExit", "subjects"],
      ["atsScore", "id", "name", "reached", "reviews", "scoreExit", "signedAt", "status", "subjects", "waived"],
      ["atsScore", "id", "name", "reached", "scoreExit", "status", "subjects"],
    ]);
    expect(Object.keys(view.journeys[2].reviews![0]).sort()).toEqual(["decidedAt", "final", "head", "initial", "passed", "subject"]);
  });

  it("gives the page back the same journeys, except the fields it never reads", () => {
    const back = expandFunnel(funnelView(report));
    // A finished person: every fact the same; the review's requestedAt is never read.
    expect(back.journeys[2]).toEqual({ ...report.journeys[2], reviews: [{ ...report.journeys[2].reviews[0], requestedAt: null }] });
    expect(back.journeys[3]).toEqual(report.journeys[3]);
    expect(back.journeys[1]).toEqual({
      ...report.journeys[1],
      name: "",
      atsScore: null,
      status: "",
      reviews: report.journeys[1].reviews.map((r) => ({ ...r, requestedAt: null })),
    });
    expect(Object.keys(back).sort()).toEqual(["journeys", "now", "rows", "seekTimings", "stages"]);
    // An active person: the card shows the row's name and score; the journey keeps what the chart and filters read.
    expect(back.journeys[0]).toEqual({ ...report.journeys[0], name: "", atsScore: null, status: "" });
    expect(back.rows).toBe(report.rows);
  });

  it("gives every journey filter the same people before and after", () => {
    const back = expandFunnel(funnelView(report));
    const subjects = [undefined, "Mathematics", "Physics", "Chemistry"];
    const filters: JourneyFilter[] = [{}, { scoreExit: "initial" }, { scoreExit: "held" }, { scoreExit: "returned" }, { pending: true }];
    for (const subject of subjects) {
      for (const from of [undefined, ...milestones])
        for (const to of [undefined, ...milestones]) filters.push({ subject, from, to }, { subject, from, to, pending: true });
    }
    for (const filter of filters)
      expect(back.journeys.map((j) => matchesJourney(j, filter))).toEqual(report.journeys.map((j) => matchesJourney(j, filter)));
  });

  it("fits every milestone in the mask and refuses an unknown one", () => {
    expect(milestones.length).toBeLessThanOrEqual(31);
    expect(() => funnelView({ ...report, journeys: [journey("x", { reached: ["Unknown" as Milestone] })] })).toThrow("Unknown funnel milestone");
  });
});
