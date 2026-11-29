import { describe, expect, it } from "vitest";
import { paperBacktest, paperBacktestMemo, type PaperPair } from "../ats-paper-backtest";
import { factorFit, factorFitMemo, linearFit, linearFitMemo, type Observation } from "../ats-regression";

const pairs = (): PaperPair[] => [0, 0.25, 0.5, 0.75, 1].map((v, i) => ({
  id: String(i), name: "Sample " + i, fractions: [1 - v, v, 0.5, 1, 0, 0.5, 0], penalty: i % 2, saved: 70 + 3 * i, mark: 50 + 9 * v + (i % 3), subjects: [],
}));
const points = (): Observation[] => [40, 55, 80, 62, 71].map((y, i) => ({
  id: String(i), name: "", x: 50 + 7 * i, y, subjects: [], positive: null, factors: [i / 4, (i % 2), 0.5, 1 - i / 4],
}));
const saved = [10, 10, 15, 20, 20, 15, 10];

describe("ATS memo", () => {
  it("returns the same backtest object for a repeat poll and equals a fresh search bit for bit", () => {
    const first = paperBacktestMemo(pairs(), saved.slice());
    expect(paperBacktestMemo(pairs(), saved.slice())).toBe(first);
    const direct = paperBacktest(pairs(), saved)!;
    expect(first).toStrictEqual(direct);
    for (const key of ["savedR", "bestR", "mae", "savedMae", "baseline"] as const) expect(Object.is(first![key], direct[key])).toBe(true);
  });

  it("searches again when a mark changes", () => {
    const first = paperBacktestMemo(pairs(), saved);
    const changed = pairs(); changed[0].mark += 1;
    expect(paperBacktestMemo(changed, saved)).not.toBe(first);
    expect(paperBacktestMemo(changed, saved)).toStrictEqual(paperBacktest(changed, saved));
  });

  it("reuses the regression fits for unchanged numbers and matches the direct fits", () => {
    const f = factorFitMemo(points());
    expect(factorFitMemo(points())).toBe(f);
    expect(f).toStrictEqual(factorFit(points()));
    const l = linearFitMemo(points());
    expect(linearFitMemo(points())).toBe(l);
    expect(l).toStrictEqual(linearFit(points()));
    expect(Object.is(l!.slope, linearFit(points())!.slope)).toBe(true);
  });
});
