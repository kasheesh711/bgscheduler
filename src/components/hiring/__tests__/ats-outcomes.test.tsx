import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AtsOutcomes } from "../ats-outcomes";
import { backtestVerdict } from "../ats-paper-backtest";
import { paperBacktest, type PaperPair } from "@/lib/hiring/ats-paper-backtest";
import { summarizeScores } from "@/lib/hiring/ats-trial";
import type { Report } from "@/lib/hiring/ats-regression";

const names = ["Degree", "Subject", "Curriculum", "Teaching", "English", "University", "High school"];
const weights = [10, 10, 15, 20, 20, 15, 10];
const pairs: PaperPair[] = [0, 0.25, 0.5, 0.75, 1, 0.4].map((v, i) => ({
  id: String(i), name: "Sample " + i, fractions: [1 - v, v, 0.5, 1, v, 0, 0], penalty: 0, saved: 0, mark: 45 + 30 * v + (i % 2) * 5, subjects: ["Mathematics"],
}));
for (const p of pairs) p.saved = p.fractions.reduce((sum, f, j) => sum + f * weights[j], 0);
const cases = pairs.map(p => {
  const ats = { score: p.saved, penalty: 0, parts: names.map((name, j) => ({ name, max: weights[j], earned: p.fractions[j] * weights[j] })) };
  const verdict = p.mark >= 60 ? "pass" as const : "fail" as const;
  return { id: p.id, name: p.name, fractions: p.fractions, ats, ratings: [], paper: verdict, mock: [],
    results: [{ subject: "Mathematics", verdict, percent: p.mark }], decision: null };
});
const report = {
  backtest: { pairs, paperCount: pairs.length, missingAts: 0, fit: paperBacktest(pairs, weights) },
  accepted: summarizeScores([], 75), rejected: summarizeScores([], 75), cases, picks: [],
  dimensions: names.map((name, j) => ({ name, weight: weights[j] })), checkedAt: "2026-11-29T05:00:00.000Z", threshold: 75, softRejected: 3, stageOnly: 0,
} as unknown as Report;

describe("ATS outcomes page", () => {
  const html = renderToStaticMarkup(<AtsOutcomes initialReport={report} />);
  it("puts the verdict and its sample size first", () => {
    const verdict = backtestVerdict(report.backtest.fit);
    expect(verdict).toMatch(/^Keep the saved weights/);
    const at = html.indexOf(verdict);
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(html.indexOf("Do higher ATS scores"));
    expect(html).toContain("From 6 paired candidates");
    expect(html).toContain("Held-out error");
  });
  it("closes every method and evidence section behind a summary line", () => {
    expect(html).not.toMatch(/<details[^>]* open/);
    const summaries = html.match(/<summary[^>]*>.*?<\/summary>/g) ?? [];
    for (const label of ["Evidence", "How it’s calculated", "Chart as a table", "Table", "All 6 candidates"])
      expect(summaries.some(s => s.includes(label))).toBe(true);
  });
  it("marks a figure from fewer than five people", () => {
    expect(html).toContain(">(few)</span>");
    expect(html).not.toMatch(/\(few\)<\/span> [a-z]/);
  });
});
