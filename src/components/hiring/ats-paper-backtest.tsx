"use client";

import dynamic from "next/dynamic";
import { useState, type CSSProperties, type KeyboardEvent } from "react";
import { NotesPopover } from "./notes-popover";
import { HiringReportJump } from "@/components/hiring/hiring-report-nav";
import { replayWeights } from "@/lib/hiring/ats-paper-backtest";
import type { Report } from "@/lib/hiring/ats-regression";
import s from "./ats-analysis.module.css";

// The slots hold each chart's height, so nothing moves when Recharts arrives.
const WeightBars = dynamic(() => import("./ats-charts").then(m => m.WeightBars), { ssr: false, loading: () => <div className={s.weightSlot} /> });
const ValueBars = dynamic(() => import("./ats-charts").then(m => m.ValueBars), { ssr: false, loading: () => <div className={s.valueSlot} /> });

const correlation = (v: number | null) => v === null ? "Undefined" : v.toFixed(3);
const decimal = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });

export function Legend({ items }: { items: [string, string][] }) {
  return <p className={s.legend}>{items.map(([cls, label]) => <span key={label}><i className={s[cls]} aria-hidden="true" />{label}</span>)}</p>;
}

type Rank = { id: string; name: string; score: number; mark: number; verdict: "pass" | "fail" | "none" };

/** A short form for narrow columns: two words and an initial ("Mary Jane W."); the full name stays in the text. */
const shortName = (name: string) => { const w = name.split(/\s+/); return w.length <= 2 ? name : `${w[0]} ${w[1]} ${w[2][0]}.`; };

/**
 * The reorder as the picture: the paired candidates ranked by ATS score (saved, or replay when that card is on) on the
 * left and by written-paper % on the right, one ribbon per person, solid for a paper pass and a dashed outline for a
 * fail. Straight ribbons would mean the ATS order predicts the paper order. A ribbon's brightness is the size of its
 * rank shift (tagged "bright = shift"), so the people the ATS misplaces stand out. Hover, focus or the arrow keys
 * light one person. The cutoff runs across the ATS column. This only sorts values the component already has (saved,
 * replay and paper %) and takes the difference of two ranks; it computes nothing else.
 */
function RankRibbons({ rows, cutoff, scoreLabel }: { rows: Rank[]; cutoff: number; scoreLabel: string }) {
  const [active, setActive] = useState<string | null>(null);
  const byName = (a: Rank, b: Rank) => a.name.localeCompare(b.name);
  const left = [...rows].sort((a, b) => b.score - a.score || byName(a, b));
  const right = [...rows].sort((a, b) => b.mark - a.mark || byName(a, b));
  const place = new Map(right.map((r, i) => [r.id, i]));
  const n = rows.length, line = left.filter(r => r.score >= cutoff).length;
  const ribbon = (y0: number, y1: number, t: number) =>
    `M0 ${y0 - t}C38 ${y0 - t} 62 ${y1 - t} 100 ${y1 - t}L100 ${y1 + t}C62 ${y1 + t} 38 ${y0 + t} 0 ${y0 + t}Z`;
  const shift = (r: Rank, i: number) => Math.abs(place.get(r.id)! - i) / Math.max(1, n - 1);
  // Up and down step through the people on the ATS side.
  const step = (event: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const next = event.key === "ArrowDown" ? i + 1 : event.key === "ArrowUp" ? i - 1 : null;
    if (next === null || next < 0 || next >= n) return;
    event.preventDefault();
    (event.currentTarget.parentElement?.querySelector(`[data-rank="${next}"]`) as HTMLButtonElement | null)?.focus();
  };
  return <div className={s.ranks} style={{ "--n": n } as CSSProperties} data-active={active ? "" : undefined} onMouseLeave={() => setActive(null)}>
    <p className={s.rankHead}><span>{scoreLabel}</span><span className={s.rankRule}>bright = shift</span><span>Paper %</span></p>
    {left.map((r, i) => <button type="button" key={r.id} className={s.rankLeft} data-rank={i} data-verdict={r.verdict} data-cut={i === line ? "" : undefined}
      data-on={active === r.id ? "" : undefined} style={{ gridRow: i + 2 }}
      aria-label={`${r.name}: ${scoreLabel} ${decimal.format(r.score)}, rank ${i + 1}; paper ${decimal.format(r.mark)}%, rank ${place.get(r.id)! + 1}, ${r.verdict}`}
      onMouseEnter={() => setActive(r.id)} onFocus={() => setActive(r.id)} onBlur={() => setActive(null)} onKeyDown={event => step(event, i)}>
      <span>{shortName(r.name)}</span><b>{decimal.format(r.score)}</b></button>)}
    {line === n && <i className={s.rankCutEnd} style={{ gridRow: n + 2 }} aria-hidden="true" />}
    <svg className={s.rankFlow} viewBox={`0 0 100 ${n * 10}`} preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id="ats-pass" x1="0" x2="1" y1="0" y2="0">
        <stop offset="0" stopColor="#faf8f4" stopOpacity=".95" /><stop offset=".5" stopColor="#d6d0c5" stopOpacity=".6" /><stop offset="1" stopColor="#faf8f4" stopOpacity=".95" />
      </linearGradient></defs>
      {left.map((r, i) => <path key={r.id} d={ribbon(i * 10 + 5, place.get(r.id)! * 10 + 5, 3.2)} data-verdict={r.verdict}
        className={r.verdict === "pass" ? s.passRibbon : s.failRibbon}
        opacity={active ? (active === r.id ? 1 : .1) : .3 + .7 * shift(r, i)} />)}
      <line x1="0" x2="14" y1={line * 10} y2={line * 10} className={s.cutLine} />
    </svg>
    {right.map((r, i) => <p key={r.id} className={s.rankRight} data-verdict={r.verdict} data-on={active === r.id ? "" : undefined} style={{ gridRow: i + 2 }}>
      <b>{decimal.format(r.mark)}</b><span>{shortName(r.name)}</span></p>)}
  </div>;
}

/** The decision as one static label of short parts; the full wording stays in the accessible name. */
const DECISION_TAGS: Record<string, string> = { "Keep saved weights": "Keep saved", "trial in parallel": "trial parallel" };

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
  const ranks: Rank[] = b.pairs.map(p => ({ id: p.id, name: p.name, score: tuned ? replayed.get(p.id)! : p.saved, mark: p.mark,
    verdict: verdicts.get(p.id) ?? "none" }));
  const decision = fit?.mae != null && fit.savedMae != null && fit.mae > fit.savedMae ? "Keep saved weights"
    : fit && fit.bestR > (fit.savedR ?? -2) + 1e-9 ? "Keep saved weights · trial in parallel" : "Keep saved weights";
  const changes = fit ? report.dimensions.map((d, i) => ({ name: d.name, saved: d.weight, trial: fit.weights[i] })) : [];
  const moved = changes.filter(c => c.saved !== c.trial);
  const nTag = <em className={s.n}>{"n=" + n}</em>;
  return <>
    <section className={s.hero} id="paper-backtest" tabIndex={-1} aria-labelledby="backtest-heading">
      <div className={s.heroChart}>
        <div className={s.heroHead}>
          <h2 id="backtest-heading">ATS vs paper {nTag} <em className={`${s.n} ${s.narrowOnly}`}>bright = shift</em></h2>
          <p className={s.legend}><span><i className={s.pass} aria-hidden="true" />Pass</span><span><i className={s.fail} aria-hidden="true" />Fail</span>
            <span><i className={s.cut} aria-hidden="true" />Cutoff {report.threshold}</span></p>
        </div>
        {n ? <RankRibbons rows={ranks} cutoff={report.threshold} scoreLabel={(tuned ? "Replay" : "Saved") + " ATS"} />
          : <p className={s.calm}>No paired candidates yet</p>}
      </div>
      <div className={s.heroSide}>
        <p className={s.decision} data-label="Decision" aria-label={"Weight decision for next month: " + decision}>
          <b>{decision.split(" · ").map(part => DECISION_TAGS[part] ?? part).join(" · ")}</b></p>
        {fit ? <div className={s.rs} role="group" aria-label="Correlation shown on the plot">
          {[{ label: "Saved r", name: "Saved r", r: fit.savedR, trial: false }, { label: "Replay r", name: "Best replay r", r: fit.bestR, trial: true }].map(item =>
            <button type="button" key={item.label} aria-pressed={replay === item.trial} onClick={() => setReplay(item.trial)}
              aria-label={item.name + " " + correlation(item.r) + ", n=" + n + (item.trial ? ", " + fit.tried.toLocaleString("en-US") + " checked, " + fit.ties.toLocaleString("en-US") + " tied" : "") + ". Show on plot"}>
              <span>{item.label}</span><strong>{correlation(item.r).replace("-", "−")}</strong>{nTag}
              {item.trial && <small>{fit.tried.toLocaleString("en-US")} checked · {fit.ties.toLocaleString("en-US")} tied</small>}
            </button>)}
        </div> : <p className={s.calm}>{n < 3 ? "Need 3+ paired sitters" : "Too little variation"}</p>}
        <div className={s.tags}><em>r −1 to +1</em><em>ties: nearest saved</em><em>compare next cohort</em><em>scores may differ</em>
          <NotesPopover align="end"><ul>
            <li><b>Replay search.</b> It maximizes Pearson’s r across five-point weight allocations totaling 100, with the saved work-rights deduction and a zero floor, and replays current résumé evidence. Among ties it keeps the weights closest to the saved rule. Actual scores used before the paper may differ.</li>
            <li><b>Paper %</b> is each person’s average settled subject paper; only candidates who reached testing have one.</li>
            <li><b>Steadied fit</b> (paper factors): the factors are fitted together as a ridge regression with a penalty of 1, so each estimate is pulled toward zero and one candidate cannot swing it far.</li>
            <li>Record the saved and replay scores before each new written paper, and compare their correlations on the next cohort before changing invitations.</li>
          </ul></NotesPopover></div>
        {fit && <div className={s.heroWeights}>
          <div className={s.heroHead}><h3>Weight changes</h3><Legend items={[["a", "Saved"], ["b", "Replay"]]} /></div>
          {moved.length ? <WeightBars rows={changes} className={s.heroBars} /> : <p>Keep all seven weights</p>}
        </div>}
      </div>
    </section>
    <nav className={s.jumps} aria-label="ATS report sections">
      {[["paper-backtest", "Backtest"], ["analysis", "Fit"], ["factors", "Factors"], ["ats-trial", "Trial"], ["candidate-evidence", "Evidence"], ["owner-selections", "Owners"]].map(([id, label]) =>
        <HiringReportJump key={id} fragment={id} className={s.jump}>{label}</HiringReportJump>)}
    </nav>
    <section className={s.row} aria-label="Held-out check and paired sitters">
      {fit && <div className={s.card}>
        <div className={s.cardHead}><h3>Held-out error</h3><span className={s.tags}><em>pts</em><em>{fit.folds + "/" + n + " folds"}</em></span></div>
        {fit.folds && fit.mae != null && fit.savedMae != null && fit.baseline != null ? <>
          <ValueBars max={Math.max(fit.mae, fit.savedMae, fit.baseline)} rows={[
            { label: "Replay", value: fit.mae, text: decimal.format(fit.mae), strong: true },
            { label: "Saved", value: fit.savedMae, text: decimal.format(fit.savedMae) },
            { label: "Mean", value: fit.baseline, text: decimal.format(fit.baseline) }]} />
          <p className={s.verdict}>{fit.mae > fit.savedMae ? "Saved erred less" : fit.mae < fit.savedMae ? "Replay erred less" : "Same error"}</p>
        </> : <p>Too few for a held-out check</p>}
        <div className={s.cardHead}><h3>At cutoff {report.threshold}</h3>{nTag}</div>
        <div className={s.pair}>
          <p><strong>{passes(savedAbove)}/{savedAbove.length}</strong><span>pass · saved</span></p>
          <p><strong>{passes(trialAbove)}/{trialAbove.length}</strong><span>pass · replay</span></p>
        </div>
      </div>}
      {n > 0 && <div className={s.card}>
        <div className={s.cardHead}><h3>Paired sitters</h3>{nTag}</div>
        <table className={s.table}>
          <thead><tr><th scope="col">Candidate</th><th scope="col">Subjects</th><th scope="col">Saved</th><th scope="col">Replay</th><th scope="col">Paper %</th></tr></thead>
          <tbody>{b.pairs.map(p => <tr key={p.id}><th scope="row">{p.name}</th><td className={s.wrap}>{p.subjects.join(", ")}</td>
            <td>{decimal.format(p.saved)}</td><td>{replayed.has(p.id) ? decimal.format(replayed.get(p.id)!) : "—"}</td><td>{decimal.format(p.mark)}</td></tr>)}</tbody></table>
      </div>}
      <p className={s.foot}><em>{b.paperCount} papers</em><em>{n + b.missingAts} sitters</em><em>{n} with ATS</em><em>{b.missingAts} no ATS</em>
        <em>avg per person</em><em>Pearson r</em><em>5-pt steps</em><em>today’s weights</em><em>auto 1 min</em></p>
    </section>
  </>;
}
