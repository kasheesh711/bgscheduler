"use client";

import dynamic from "next/dynamic";
import { useState, type ReactNode } from "react";
import { replayWeights } from "@/lib/hiring/ats-paper-backtest";
import type { Report } from "@/lib/hiring/ats-regression";
import s from "./ats-analysis.module.css";

const ScoreScatter = dynamic(() => import("./ats-charts").then(m => m.ScoreScatter), { ssr: false, loading: () => <div className={s.chartSlot} /> });
const WeightBars = dynamic(() => import("./ats-charts").then(m => m.WeightBars), { ssr: false, loading: () => <div className={s.chartSlot} /> });
const ValueBars = dynamic(() => import("./ats-charts").then(m => m.ValueBars), { ssr: false, loading: () => <div className={s.chartSlot} /> });

const correlation = (v: number | null) => v === null ? "Undefined" : v.toFixed(3);
const decimal = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });

/** The text form of a chart: a visually hidden table. */
export function SrTable({ caption, head, rows }: { caption: string; head: string[]; rows: ReactNode[][] }) {
  // The wrapper clips: a table ignores the width and overflow of sr-only and would widen the page.
  return <div className="sr-only"><table><caption>{caption}</caption>
    <thead><tr>{head.map(h => <th key={h} scope="col">{h}</th>)}</tr></thead>
    <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => j ? <td key={j}>{c}</td> : <th key={j} scope="row">{c}</th>)}</tr>)}</tbody></table></div>;
}

export function Legend({ items }: { items: [string, string][] }) {
  return <p className={s.legend}>{items.map(([cls, label]) => <span key={label}><i className={s[cls]} aria-hidden="true" />{label}</span>)}</p>;
}

export function PaperBacktest({ report }: { report: Report }) {
  const [replay, setReplay] = useState(false);
  const b = report.backtest;
  const { fit } = b;
  const n = b.pairs.length;
  const verdicts = new Map(report.cases.map(c => [c.id, c.paper]));
  const replayed = new Map(fit ? b.pairs.map(p => [p.id, replayWeights(p, fit.weights)]) : []);
  const atCutoff = (trial: boolean) => b.pairs.filter(p => verdicts.get(p.id) && (trial ? replayed.get(p.id) ?? -1 : p.saved) >= report.threshold);
  const savedAbove = atCutoff(false), trialAbove = atCutoff(true);
  const passes = (list: typeof savedAbove) => list.filter(p => verdicts.get(p.id) === "pass").length;
  const tuned = replay && fit !== null;
  const dots = b.pairs.map(p => ({ id: p.id, name: p.name, x: tuned ? replayed.get(p.id)! : p.saved, y: p.mark,
    group: verdicts.get(p.id) ?? "none" as const }));
  const decision = fit?.mae != null && fit.savedMae != null && fit.mae > fit.savedMae ? "Keep saved weights"
    : fit && fit.bestR > (fit.savedR ?? -2) + 1e-9 ? "Keep saved weights · trial in parallel" : "Keep saved weights";
  const changes = fit ? report.dimensions.map((d, i) => ({ name: d.name, saved: d.weight, trial: fit.weights[i] })) : [];
  const moved = changes.filter(c => c.saved !== c.trial);
  const nTag = <em className={s.n}>{"n=" + n}</em>;
  const thirds = [0, 1, 2].map(i => b.pairs.slice(Math.ceil(n / 3) * i, Math.ceil(n / 3) * (i + 1))).filter(part => part.length);
  return <>
    <section className={s.hero} id="paper-backtest" tabIndex={-1} aria-labelledby="backtest-heading">
      <div className={s.heroChart}>
        <div className={s.heroHead}>
          <h2 id="backtest-heading">Paper % vs ATS {nTag}</h2>
          <Legend items={[["pass", "Pass"], ["fail", "Fail"], ["cut", "Cutoff " + report.threshold]]} />
        </div>
        {n ? <ScoreScatter dots={dots} cutoff={report.threshold} xLabel={(tuned ? "Replay" : "Saved") + " ATS score"} yLabel="Paper %" className={s.heroPlot} />
          : <p className={s.calm}>No paired candidates yet</p>}
        <SrTable caption={"Written paper percentage by " + (tuned ? "replay" : "saved") + " ATS score, " + n + " paired candidates"}
          head={["Candidate", "ATS score", "Paper %", "Verdict"]} rows={dots.map(d => [d.name, decimal.format(d.x), decimal.format(d.y), d.group])} />
      </div>
      <div className={s.heroSide}>
        <p className={s.decision} aria-label={"Weight decision for next month: " + decision}>{decision}</p>
        {fit ? <div className={s.rs} role="group" aria-label="Correlation shown on the plot">
          {[{ label: "Saved r", name: "Saved r", r: fit.savedR, trial: false }, { label: "Replay r", name: "Best replay r", r: fit.bestR, trial: true }].map(item =>
            <button type="button" key={item.label} aria-pressed={replay === item.trial} onClick={() => setReplay(item.trial)}
              aria-label={item.name + " " + correlation(item.r) + ", n=" + n + (item.trial ? ", " + fit.tried.toLocaleString("en-US") + " checked, " + fit.ties.toLocaleString("en-US") + " tied" : "") + ". Show on plot"}>
              <span title={item.name === item.label ? undefined : item.name}>{item.label}</span><strong>{correlation(item.r).replace("-", "−")}</strong>{nTag}
              {item.trial && <small>{fit.tried.toLocaleString("en-US") + " checked · " + fit.ties.toLocaleString("en-US") + " tied"}</small>}
            </button>)}
        </div> : <p className={s.calm}>{n < 3 ? "Need 3+ paired sitters" : "Too little variation"}</p>}
        {fit && <div className={s.heroWeights}>
          <div className={s.heroHead}><h3>Weight changes</h3><Legend items={[["a", "Saved"], ["b", "Replay"]]} /></div>
          {moved.length ? <WeightBars rows={changes} className={s.heroBars} /> : <p>Keep all seven weights</p>}
          <SrTable caption="ATS points in the saved and replay rules" head={["Dimension", "Saved", "Replay", "Change"]}
            rows={changes.map(c => [c.name, c.saved, c.trial, (c.trial > c.saved ? "+" : "") + (c.trial - c.saved)])} />
        </div>}
      </div>
    </section>
    <section className={s.row} aria-label="Held-out check and paired sitters">
      {fit && <><div className={s.card}>
        <div className={s.cardHead}><h3>Held-out error</h3><span className={s.tags}><em>pts</em><em>{fit.folds + "/" + n + " folds"}</em></span></div>
        {fit.folds && fit.mae != null && fit.savedMae != null && fit.baseline != null ? <>
          <ValueBars max={Math.max(fit.mae, fit.savedMae, fit.baseline)} rows={[
            { label: "Replay", value: fit.mae, text: decimal.format(fit.mae), strong: true },
            { label: "Saved", value: fit.savedMae, text: decimal.format(fit.savedMae) },
            { label: "Mean", value: fit.baseline, text: decimal.format(fit.baseline) }]} />
          <SrTable caption={"Mean held-out error in percentage points across " + fit.folds + " of " + n + " folds"} head={["Rule", "Error"]}
            rows={[["Replay", decimal.format(fit.mae)], ["Saved", decimal.format(fit.savedMae)], ["Training mean", decimal.format(fit.baseline)]]} />
          <p className={s.verdict}>{fit.mae > fit.savedMae ? "Saved erred less" : fit.mae < fit.savedMae ? "Replay erred less" : "Same error"}</p>
        </> : <p>Too few for a held-out check</p>}
      </div>
      <div className={s.card}>
        <div className={s.cardHead}><h3>At cutoff {report.threshold}</h3>{nTag}</div>
        <div className={s.pair}>
          <p><strong>{passes(savedAbove)}/{savedAbove.length}</strong><span>pass · saved</span></p>
          <p><strong>{passes(trialAbove)}/{trialAbove.length}</strong><span>pass · replay</span></p>
        </div>
      </div></>}
      {n > 0 && <div className={s.card + " " + s.wide}>
        <div className={s.cardHead}><h3>Paired sitters</h3>{nTag}</div>
        <div className={s.thirds}>{thirds.map((part, i) =>
          <table key={i} className={s.table}><caption className={s.srCaption}>Paired sitters, part {i + 1} of {thirds.length}</caption>
            <thead><tr><th scope="col">Candidate</th><th scope="col">Saved</th><th scope="col">Replay</th><th scope="col">Paper %</th></tr></thead>
            <tbody>{part.map(p => <tr key={p.id}><th scope="row">{p.name}<small>{p.subjects.join(", ")}</small></th>
              <td>{decimal.format(p.saved)}</td><td>{replayed.has(p.id) ? decimal.format(replayed.get(p.id)!) : "—"}</td><td>{decimal.format(p.mark)}</td></tr>)}</tbody></table>)}</div>
      </div>}
      <p className={s.foot}><em>{b.paperCount} papers</em><em>{n + b.missingAts} sitters</em><em>{n} with ATS</em><em>{b.missingAts} no ATS</em>
        <em>avg per person</em><em>Pearson r</em><em>5-pt steps</em><em>today’s weights</em></p>
    </section>
  </>;
}
