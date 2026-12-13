import type { CurrentFunnel } from "./current-funnel";
import { milestones, type HiringJourney, type Milestone } from "./funnel-journey";

/**
 * A journey as the funnel page receives it. Same facts, fewer bytes:
 * - `reached` is a bit mask over `milestones` (the server pushes milestones in that order);
 * - false, null and empty fields are left out;
 * - a person who is also an active row sends no name, ATS score or status (the page reads those only for finished people);
 * - paper reviews leave out `requestedAt` (the page never reads it).
 */
export type JourneyView = {
  id: string;
  subjects: string[];
  reached: number;
  name?: string;
  atsScore?: number | null;
  status?: string;
  scoreExit?: NonNullable<HiringJourney["scoreExit"]>;
  waived?: true;
  signedAt?: string;
  reviews?: Omit<HiringJourney["reviews"][number], "requestedAt">[];
};
/** `shape: 2` lets a page tell this view from the full report an older server sends. */
export type FunnelView = Omit<CurrentFunnel, "journeys"> & { shape: 2; journeys: JourneyView[] };
const bit = (m: Milestone) => {
  const i = milestones.indexOf(m);
  if (i < 0) throw new Error("Unknown funnel milestone: " + m);
  return 1 << i;
};

/** The report the funnel page and its poll send: only what the page reads. */
export function funnelView(report: CurrentFunnel): FunnelView {
  const active = new Set(report.rows.map((p) => p.id));
  return {
    ...report,
    shape: 2,
    journeys: report.journeys.map((j) => ({
      id: j.id,
      subjects: j.subjects,
      reached: j.reached.reduce((mask, m) => mask | bit(m), 0),
      ...(!active.has(j.id) && { name: j.name, atsScore: j.atsScore, status: j.status }),
      ...(j.scoreExit && { scoreExit: j.scoreExit }),
      ...(j.waived && { waived: true as const }),
      ...(j.signedAt && { signedAt: j.signedAt }),
      ...(j.reviews.length && {
        reviews: j.reviews.map((r) => ({ subject: r.subject, head: r.head, initial: r.initial, decidedAt: r.decidedAt, passed: r.passed, final: r.final })),
      }),
    })),
  };
}

/** The page's side of `funnelView`: the journeys back in the shape the chart and filters read. */
export function expandFunnel(view: FunnelView): CurrentFunnel {
  return {
    now: view.now,
    rows: view.rows,
    stages: view.stages,
    seekTimings: view.seekTimings,
    journeys: view.journeys.map((j) => ({
      id: j.id,
      name: j.name ?? "",
      atsScore: j.atsScore ?? null,
      subjects: j.subjects,
      reached: milestones.filter((_, i) => j.reached & (1 << i)) as Milestone[],
      scoreExit: j.scoreExit ?? null,
      status: j.status ?? "",
      waived: !!j.waived,
      reviews: (j.reviews ?? []).map((r) => ({ ...r, requestedAt: null })),
      signedAt: j.signedAt ?? null,
    })),
  };
}
