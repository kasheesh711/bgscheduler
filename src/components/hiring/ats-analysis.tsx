"use client";

import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import { factorFit, linearFit, observations, type Observation, type Outcome, type Report } from "@/lib/hiring/ats-regression";
import { replayWeights } from "@/lib/hiring/ats-paper-backtest";
import { trialScore } from "@/lib/hiring/ats-trial";
import { Legend, SrTable } from "./ats-paper-backtest";
import s from "./ats-analysis.module.css";

const ScoreScatter = dynamic(() => import("./ats-charts").then(m => m.ScoreScatter), { ssr: false, loading: () => <div className={s.chartSlot} /> });
const ValueBars = dynamic(() => import("./ats-charts").then(m => m.ValueBars), { ssr: false, loading: () => <div className={s.chartSlot} /> });
const FactorBars = dynamic(() => import("./ats-charts").then(m => m.FactorBars), { ssr: false, loading: () => <div className={s.chartSlot} /> });

const format = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
const signed = new Intl.NumberFormat("en", { maximumFractionDigits: 1, signDisplay: "exceptZero" });
const labels = { paper: "Subject paper", mock: "Teaching rubric", decision: "Hiring decision" };
const short = { paper: "Paper", mock: "Mock", decision: "Decision" };
const caveats = { paper: ["avg settled subjects", "head checks incl.", "settled verdicts"], mock: ["completed rubrics", "marks ÷ available"], decision: ["sent decisions only"] };

function CutoffBands({ points, outcome, cutoff }: { points: Observation[]; outcome: Outcome; cutoff: number }) {
  const rows = [false, true].map(above => {
    const band = points.filter(p => (p.x >= cutoff) === above && (outcome === "mock" || p.positive !== null));
    const passed = band.filter(p => p.positive).length;
    const value = band.length ? (outcome === "mock" ? band.reduce((sum, p) => sum + p.y, 0) : 100 * passed) / band.length : null;
    return { label: (above ? "≥ " : "< ") + cutoff, value: value ?? 0, strong: above,
      text: value === null ? "none" : outcome === "mock" ? format.format(value) + "% · n=" + band.length : passed + "/" + band.length + " · " + format.format(value) + "%" };
  });
  const title = (outcome === "mock" ? "Mean mock" : outcome === "paper" ? "Pass rate" : "Share hired") + " by cutoff";
  return <>
    <h3 className={s.sub}>{title}</h3>
    <ValueBars rows={rows} max={100} width={44} />
    <SrTable caption={title} head={["Band", "Result"]} rows={rows.map(r => [r.label, r.text])} />
  </>;
}

function ScoreFactors({ report, paper, onTrial }: { report: Report; paper: Observation[]; onTrial: (from: string, to: string) => void }) {
  const fit = useMemo(() => factorFit(paper), [paper]);
  const factors = [...report.dimensions, { name: "Work-rights deduction", weight: null }].map((d, i) => ({ ...d, index: i, ...fit?.factors[i] }))
    .sort((a, b) => Math.abs(b.value ?? 0) - Math.abs(a.value ?? 0));
  const [picked, setPicked] = useState<string | null>(null);
  const selected = factors.find(f => f.name === picked) ?? factors[0];
  const positive = factors.filter(f => f.weight !== null && f.value !== undefined && f.value !== null && f.value > 0).sort((a, b) => b.value! - a.value!)[0];
  const donor = factors.find(f => f.weight !== null && f.weight >= 5 && f.value === null);
  const stable = positive && positive.low !== null && positive.low !== undefined && positive.low > 0 && positive.folds === paper.length;
  const trialCases = positive && donor ? report.cases.flatMap(c => c.ats && c.paper ? [{
    result: c.paper, before: c.ats.score >= report.threshold, after: trialScore(c.ats, donor.name, positive.name) >= report.threshold,
  }] : []) : [];
  const changed = trialCases.filter(c => c.before !== c.after);
  const levels = new Map<number, { total: number; n: number }>();
  if (selected) for (const p of paper) {
    const value = Math.round(p.factors[selected.index] * 1e9) / 1e9;
    const level = levels.get(value) ?? { total: 0, n: 0 };
    level.total += p.y; level.n++;
    levels.set(value, level);
  }
  return <section id="factors" tabIndex={-1} className={s.card} aria-labelledby="factor-title">
    <div className={s.cardHead}><h2 id="factor-title">Paper factors</h2>
      <span className={s.tags}><em className={s.n}>n={paper.length}</em><em>fitted together</em><em>pts per 1 SD</em></span></div>
    <div className={s.split}>
      <div>
        {fit ? <FactorBars rows={factors.map(f => ({ name: f.name, value: f.value ?? null }))} selected={selected?.name ?? null} onPick={setPicked} />
          : <p>Need 3+ paired sitters</p>}
        <SrTable caption="Estimated change in paper percentage points per one standard deviation of each factor" head={["Factor", "Estimate"]}
          rows={factors.map(f => [f.name, !fit ? "No fit" : f.value == null ? "No variation" : signed.format(f.value) + " pts"])} />
        <table className={s.table}><thead><tr><th scope="col">Factor</th><th scope="col">ATS pts</th><th scope="col">Omit-one range</th><th scope="col">Fits</th></tr></thead>
          <tbody>{factors.map(f => <tr key={f.name}><th scope="row">
            <button type="button" className={s.link} aria-pressed={f.name === selected?.name} onClick={() => setPicked(f.name)}>{f.name}</button></th>
            <td>{f.weight === null ? "deduction" : f.weight}</td>
            <td>{!fit || f.value == null ? "—" : f.low == null || f.high == null ? "Unavailable" : signed.format(f.low) + " to " + signed.format(f.high)}</td>
            <td>{fit && f.value != null ? f.folds + "/" + paper.length : "—"}</td></tr>)}</tbody></table>
        {selected && <div className={s.levels} aria-live="polite"><h3 className={s.sub}>{selected.name} · paper by {selected.weight === null ? "deduction" : "credit"}</h3>
          {levels.size ? <ul>{[...levels].sort(([a], [b]) => a - b).map(([v, level]) =>
            <li key={v}><strong>{selected.weight === null ? format.format(v) + " deducted" : format.format(v * 100) + "% credit"}</strong> n={level.n} · mean {format.format(level.total / level.n)}%</li>)}</ul>
            : <p>No paired paper scores</p>}</div>}
      </div>
      <aside className={s.side}>
        <h3 className={s.sub}>Model vs mean</h3>
        {fit ? <><ValueBars max={Math.max(fit.mae, fit.baseline)} rows={[{ label: "Model", value: fit.mae, text: format.format(fit.mae) + " pts", strong: true },
          { label: "Mean", value: fit.baseline, text: format.format(fit.baseline) + " pts" }]} />
          <SrTable caption="Mean held-out error, percentage points" head={["Rule", "Error"]} rows={[["Model", format.format(fit.mae)], ["Training mean", format.format(fit.baseline)]]} /></>
          : <p>Need 3 paired sitters</p>}
        {positive ? <p className={s.stat}><strong>{signed.format(positive.value!)}</strong><span>{positive.name} · top positive</span>
          <span className={s.tags}><em>{stable ? "positive in every omission" : "flips on omission"}</em></span></p>
          : fit && <p>No positive factor</p>}
        {positive && positive.weight && donor ? <>
          <p className={s.stat}><span>Move 5: {donor.name} → {positive.name}</span>
            <span className={s.tags}><em>{donor.name} same for all</em><em>{changed.length}/{trialCases.length} cross {report.threshold}</em><em>{changed.filter(c => c.result === "pass").length} passes</em></span></p>
          <button type="button" className={s.action} onClick={() => onTrial(donor.name, positive.name)}>Preview five-point transfer</button></>
          : <p>Keep saved rule · recheck after marking</p>}
      </aside>
    </div>
    <p className={s.foot}><em>ridge, penalty 1</em><em>unknown = 0 credit</em><em>shared factors split</em><em>not causal</em></p>
  </section>;
}

export function AtsAnalysis({ report, onTrial }: { report: Report; onTrial: (from: string, to: string) => void }) {
  const [outcome, setOutcome] = useState<Outcome>("paper");
  const [trialPlot, setTrialPlot] = useState(false);
  const [picked, setPicked] = useState("");
  const paper = useMemo(() => observations(report, "paper"), [report]);
  const sample = useMemo(() => outcome === "paper" ? paper : observations(report, outcome), [report, outcome, paper]);
  const tuned = outcome === "paper" && trialPlot && report.backtest.fit !== null;
  const points = useMemo(() => {
    const fit = report.backtest.fit;
    if (!tuned || !fit) return sample.points;
    const scores = new Map(report.backtest.pairs.map(p => [p.id, replayWeights(p, fit.weights)]));
    return sample.points.map(p => ({ ...p, x: scores.get(p.id) ?? p.x }));
  }, [sample.points, report.backtest, tuned]);
  const fit = outcome === "decision" ? null : linearFit(points);
  const hires = points.filter(p => p.positive), rejected = points.filter(p => p.positive === false);
  const current = points.find(p => p.id === picked) ?? points[0];
  const result = !current ? "" : outcome === "decision" ? current.positive ? "Hired" : "Rejected" : format.format(current.y) + "%";
  const mean = (list: Observation[]) => format.format(list.reduce((sum, p) => sum + p.x, 0) / list.length);
  return <>
    <section id="analysis" tabIndex={-1} className={s.card} aria-labelledby="relationship-title">
      <div className={s.cardHead}><h2 id="relationship-title">Fit by outcome <em className={s.n}>n={points.length}</em></h2>
        <div className={s.tabs} role="group" aria-label="Choose outcome">{(Object.keys(labels) as Outcome[]).map(kind =>
          <button key={kind} type="button" aria-pressed={kind === outcome} aria-label={labels[kind]} onClick={() => setOutcome(kind)}>{short[kind]}</button>)}</div>
        {outcome === "paper" && report.backtest.fit && <div className={s.tabs} role="group" aria-label="Score weights on plot">
          <button type="button" aria-pressed={!tuned} aria-label="Saved weights" onClick={() => setTrialPlot(false)}>Saved</button>
          <button type="button" aria-pressed={tuned} aria-label="Replay weights" onClick={() => setTrialPlot(true)}>Replay</button>
        </div>}
      </div>
      <div className={s.split}>
        <div>
          {current ? <>
            <Legend items={outcome === "paper" ? [["pass", "Pass"], ["fail", "Fail"], ["cut", "Cutoff " + report.threshold]] : [["none", short[outcome]], ["cut", "Cutoff " + report.threshold]]} />
            <ScoreScatter key={outcome} decision={outcome === "decision"} cutoff={report.threshold} xLabel={(tuned ? "Replay" : "Saved") + " ATS score"}
              yLabel={outcome === "decision" ? "Decision" : short[outcome] + " %"} className={s.plot}
              dots={points.map(p => ({ id: p.id, name: p.name, x: p.x, y: p.y, selected: p.id === current.id,
                group: outcome === "paper" ? p.positive === null ? "none" : p.positive ? "pass" : "fail" : "none" }))} />
            <SrTable caption={labels[outcome] + " by " + (tuned ? "replay" : "saved") + " ATS score"} head={["Candidate", "ATS", "Result"]}
              rows={points.map(p => [p.name, format.format(p.x), outcome === "decision" ? p.positive ? "Hired" : "Rejected" : format.format(p.y) + "%"])} />
            <div className={s.inspect}>
              <label>Inspect <select value={current.id} onChange={e => setPicked(e.target.value)}>
                {points.map(p => <option value={p.id} key={p.id}>{p.name}</option>)}</select></label>
              <span aria-live="polite"><strong>{result}</strong> · ATS {format.format(current.x)}{current.subjects.length ? " · " + current.subjects.join(", ") : ""}</span>
            </div></> : <p>No candidates with both scores</p>}
        </div>
        <aside className={s.side}>
          {outcome === "decision" ? <p className={s.stat}><strong>{hires.length}/{rejected.length}</strong><span>scored hires / rejections</span>
            <span className={s.tags}>{hires.length && rejected.length ? <em>mean ATS {mean(hires)} hired · {mean(rejected)} rejected</em> : <em>needs both groups</em>}</span></p>
            : fit ? <p className={s.stat}><strong>{signed.format(fit.slope * 10)}</strong><span>{short[outcome].toLowerCase()} pts per +10 ATS</span>
              <span className={s.tags}><em>R² {fit.r2 === null ? "undefined" : format.format(fit.r2 * 100) + "%"}</em>
              {fit.low !== null && fit.high !== null && <><em>omit-one {signed.format(fit.low * 10)} to {signed.format(fit.high * 10)}</em><em>{fit.folds}/{points.length} fits</em></>}</span></p>
              : <p>{points.length < 3 ? "Need 3+ paired" : "Same ATS for all"}</p>}
          <CutoffBands points={points} outcome={outcome} cutoff={report.threshold} />
        </aside>
      </div>
      <p className={s.foot}><em>{points.length} paired</em><em>{sample.noScore} no ATS</em><em>{sample.noOutcome} no outcome</em><em>{report.cases.length} in report</em>
        {caveats[outcome].map(c => <em key={c}>{c}</em>)}<em>assessed or final</em><em>today’s weights</em><em>varies by subject</em></p>
    </section>
    <ScoreFactors report={report} paper={paper.points} onTrial={onTrial} />
  </>;
}
