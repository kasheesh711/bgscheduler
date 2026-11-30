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

type Rank = { id: string; name: string; score: number; saved: number; mark: number; verdict: "pass" | "fail" | "none" };
/** Misplaced by the live rule: saved ATS at or over the cutoff but failed the paper, or under it but passed. */
const isMisplaced = (r: Rank, cutoff: number) => r.verdict !== "none" && (r.saved >= cutoff) !== (r.verdict === "pass");

/** A short form for narrow columns: the first name's initial and the rest ("M. Jane Watson"), so names that share a
 *  first word stay apart; the full name is the row's accessible name. */
const shortName = (name: string) => { const w = name.split(/\s+/); return w.length < 2 ? name : `${w[0][0]}. ${w.slice(1).join(" ")}`; };
/** The phone's form, short enough for a 320 px column: the short name up to 15 characters, else "S. Oil K. T." (the
 *  first and second words, then initials).
 *  Where two people would share it, both keep the short name above. */
export function phoneNames(names: string[]) {
  const compact = (name: string) => {
    const w = name.split(/\s+/);
    return w.length < 3 || shortName(name).length <= 15 ? shortName(name) : `${w[0][0]}. ${w[1]} ${w.slice(2).map(x => x[0] + ".").join(" ")}`;
  };
  const seen = new Map<string, number>();
  for (const n of names) seen.set(compact(n), (seen.get(compact(n)) ?? 0) + 1);
  return new Map(names.map(n => [n, seen.get(compact(n))! > 1 ? shortName(n) : compact(n)]));
}

/**
 * The reorder as the picture: the paired candidates ranked by ATS score (saved, or replay when that card is on) on the
 * left and by written-paper % on the right (rank order: rows are evenly spaced), one ribbon per person. A ribbon's
 * width is the person's paper % (thin = low mark). Paper tone is a pass, grey a fail, and orange marks the misplaced:
 * at or over the cutoff but failed, or under it but passed. Straight ribbons would mean the ATS order predicts the
 * paper order. Hover, focus or the arrow keys light one person. The cutoff runs across the ATS column. This only sorts
 * and compares values the component already has (score, cutoff, paper % and verdict); it computes nothing else.
 */
function RankRibbons({ rows, cutoff, scoreLabel }: { rows: Rank[]; cutoff: number; scoreLabel: string }) {
  const [active, setActive] = useState<string | null>(null);
  const byName = (a: Rank, b: Rank) => a.name.localeCompare(b.name);
  const left = [...rows].sort((a, b) => b.score - a.score || byName(a, b));
  const right = [...rows].sort((a, b) => b.mark - a.mark || byName(a, b));
  const place = new Map(right.map((r, i) => [r.id, i]));
  const n = rows.length, line = left.filter(r => r.score >= cutoff).length;
  const ribbon = (y0: number, y1: number, t: number) =>
    `M0 ${y0 - t}C50 ${y0 - t} 50 ${y1 - t} 100 ${y1 - t}L100 ${y1 + t}C50 ${y1 + t} 50 ${y0 + t} 0 ${y0 + t}Z`;
  const misplaced = (r: Rank) => isMisplaced(r, cutoff);
  const phone = phoneNames(rows.map(r => r.name));
  // Thick ribbons first, so each thin one stays traceable on top of the crossing.
  const drawOrder = [...left].sort((a, b) => b.mark - a.mark);
  // Up and down step through the people on the ATS side.
  const step = (event: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const next = event.key === "ArrowDown" ? i + 1 : event.key === "ArrowUp" ? i - 1 : null;
    if (next === null || next < 0 || next >= n) return;
    event.preventDefault();
    (event.currentTarget.parentElement?.querySelector(`[data-rank="${next}"]`) as HTMLButtonElement | null)?.focus();
  };
  return <div className={s.ranks} style={{ "--n": n } as CSSProperties} data-active={active ? "" : undefined} onMouseLeave={() => setActive(null)}>
    <p className={s.rankHead}><span>{scoreLabel.split(" ")[0]}<span className={s.wideText}> ATS</span></span><span className={s.rankRule}>width = paper %</span><span>Paper %</span></p>
    {left.map((r, i) => <button type="button" key={r.id} className={s.rankLeft} data-rank={i} data-verdict={r.verdict} data-cut={i === line ? "" : undefined} data-misplaced={misplaced(r) ? "" : undefined}
      data-on={active === r.id ? "" : undefined} style={{ gridRow: i + 2 }}
      aria-label={`${r.name}: ${scoreLabel} ${decimal.format(r.score)}, rank ${i + 1}; paper ${decimal.format(r.mark)}%, rank ${place.get(r.id)! + 1}, ${r.verdict}${misplaced(r) ? ", misplaced by the cutoff" : ""}`}
      onMouseEnter={() => setActive(r.id)} onFocus={() => setActive(r.id)} onBlur={() => setActive(null)} onKeyDown={event => step(event, i)}>
      <span className={s.longName}>{r.name}</span><b>{decimal.format(r.score)}</b></button>)}
    {line === n && <i className={s.rankCutEnd} style={{ gridRow: n + 2 }} aria-hidden="true" />}
    <svg className={s.rankFlow} viewBox={`0 0 100 ${n * 10}`} preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id="ats-pass" x1="0" x2="1" y1="0" y2="0">
        <stop offset="0" stopColor="#faf8f4" stopOpacity=".95" /><stop offset=".5" stopColor="#d6d0c5" stopOpacity=".6" /><stop offset="1" stopColor="#faf8f4" stopOpacity=".95" />
      </linearGradient></defs>
      {drawOrder.map(r => <path key={r.id} d={ribbon(left.indexOf(r) * 10 + 5, place.get(r.id)! * 10 + 5, 4.4 * Math.max(0, Math.min(100, r.mark)) / 100)} data-verdict={r.verdict}
        className={misplaced(r) ? s.missRibbon : r.verdict === "pass" ? s.passRibbon : s.failRibbon}
        opacity={active ? (active === r.id ? 1 : .12) : .9} />)}
      <line x1="0" x2="14" y1={line * 10} y2={line * 10} className={s.cutLine} />
    </svg>
    {right.map((r, i) => <p key={r.id} className={s.rankRight} data-verdict={r.verdict} data-misplaced={misplaced(r) ? "" : undefined} data-on={active === r.id ? "" : undefined} style={{ gridRow: i + 2 }}>
      <b>{decimal.format(r.mark)}</b><span className={s.longName}>{r.name}</span><span className={s.shortName} aria-hidden="true">{phone.get(r.name)}</span></p>)}
  </div>;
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
  const ranks: Rank[] = b.pairs.map(p => ({ id: p.id, name: p.name, score: tuned ? replayed.get(p.id)! : p.saved, saved: p.saved, mark: p.mark,
    verdict: verdicts.get(p.id) ?? "none" }));
  const decision = fit?.mae != null && fit.savedMae != null && fit.mae > fit.savedMae ? "Keep saved weights"
    : fit && fit.bestR > (fit.savedR ?? -2) + 1e-9 ? "Keep saved weights · trial in parallel" : "Keep saved weights";
  const changes = fit ? report.dimensions.map((d, i) => ({ name: d.name, saved: d.weight, trial: fit.weights[i] })) : [];
  const moved = changes.filter(c => c.saved !== c.trial);
  const nTag = <em className={s.n}>{"n=" + n}</em>;
  const tableNames = phoneNames(b.pairs.map(p => p.name));
  return <>
    <section className={s.hero} id="paper-backtest" tabIndex={-1} aria-labelledby="backtest-heading">
      <div className={s.heroChart}>
        <div className={s.heroHead}>
          <h2 id="backtest-heading">ATS vs paper {nTag} <em className={s.n}>rank order</em></h2>
          <p className={s.legend}><span><i className={s.pass} aria-hidden="true" />Pass</span><span><i className={s.fail} aria-hidden="true" />Fail</span>
            <span><i className={s.miss} aria-hidden="true" />Misplaced</span><span><i className={s.cut} aria-hidden="true" />Cutoff {report.threshold}</span></p>
        </div>
        {n ? <RankRibbons rows={ranks} cutoff={report.threshold} scoreLabel={(tuned ? "Replay" : "Saved") + " ATS"} />
          : <p className={s.calm}>No paired candidates yet</p>}
      </div>
      <div className={s.heroSide}>
        {/* The finding: how many of the paired candidates the saved cutoff sorts the wrong way. */}
        <p className={s.finding}><b>{ranks.filter(r => isMisplaced(r, report.threshold)).length}</b><span>of {n} misplaced</span></p>
        <p className={s.decision} aria-label={"Weight decision for next month: " + decision}>
          <b>{decision.split(" · ")[0]}</b>{decision.split(" · ").slice(1).map(part => <em key={part} className={s.n}>{part}</em>)}</p>
        {fit ? <div className={s.rs} role="group" aria-label="Correlation shown on the plot">
          {[{ label: "Saved r", name: "Saved r", r: fit.savedR, trial: false }, { label: "Replay r", name: "Best replay r", r: fit.bestR, trial: true }].map(item =>
            <button type="button" key={item.label} aria-pressed={replay === item.trial} onClick={() => setReplay(item.trial)}
              aria-label={item.name + " " + correlation(item.r) + ", n=" + n + (item.trial ? ", " + fit.tried.toLocaleString("en-US") + " checked, " + fit.ties.toLocaleString("en-US") + " tied" : "") + ". Show on plot"}>
              <span>{item.label}</span><strong>{correlation(item.r).replace("-", "−")}</strong>{nTag}
              {item.trial && <small>{fit.tried.toLocaleString("en-US")} checked · {fit.ties.toLocaleString("en-US")} tied</small>}
            </button>)}
        </div> : <p className={s.calm}>{n < 3 ? "Need 3+ paired sitters" : "Too little variation"}</p>}
        <div className={s.tags}><em>r −1 to +1</em><em>ties: nearest saved</em><em>scores may differ</em>
          <NotesPopover align="end"><ul>
            <li><b>Replay search.</b> It maximizes Pearson’s r across five-point weight allocations totaling 100, with the saved work-rights deduction and a zero floor, and replays current résumé evidence. Among ties it keeps the weights closest to the saved rule. Actual scores used before the paper may differ.</li>
            <li><b>Paper %</b> is each person’s average settled subject paper; only candidates who reached testing have one. <b>Misplaced</b> (orange): at or over the cutoff but failed the paper, or under it but passed.</li>
            <li>The review applies today’s weights to the latest résumé assessments; paper passes include current head overrides. A candidate counts once per outcome and can appear in both a paper and a final decision row. Final decisions need a matching Hire or Reject record; automatic soft rejections and stage-only records are excluded from the final comparison.</li>
            <li><b>Steadied fit</b> (paper factors): the factors are fitted together as a ridge regression with a penalty of 1, so each estimate is pulled toward zero and one candidate cannot swing it far.</li>
            <li>Record the saved and replay scores before each new written paper, and compare their correlations on the next cohort before changing invitations.</li>
          </ul></NotesPopover></div>
        {fit && <div className={s.heroWeights}>
          <div className={s.heroHead}><h3>Weights</h3><Legend items={[["a", "Saved"], ["b", "Replay"]]} /></div>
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
        <div>
        <div className={s.cardHead}><h3>Held-out error</h3><span className={s.tags}><em>pts</em><em>{fit.folds + "/" + n + " folds"}</em></span></div>
        {fit.folds && fit.mae != null && fit.savedMae != null && fit.baseline != null ? <>
          <ValueBars max={Math.max(fit.mae, fit.savedMae, fit.baseline)} rows={[
            { label: "Replay", value: fit.mae, text: decimal.format(fit.mae), strong: true },
            { label: "Saved", value: fit.savedMae, text: decimal.format(fit.savedMae) },
            { label: "Mean", value: fit.baseline, text: decimal.format(fit.baseline) }]} />
          <p className={s.verdict}>{fit.mae > fit.savedMae ? "Saved erred less" : fit.mae < fit.savedMae ? "Replay erred less" : "Same error"}</p>
        </> : <p>Too few for a held-out check</p>}
        </div>
        <div>
        <div className={s.cardHead}><h3>At cutoff {report.threshold}</h3>{nTag}</div>
        <div className={s.pair}>
          <p><strong>{passes(savedAbove)}/{savedAbove.length}</strong><span>pass · saved</span></p>
          <p><strong>{passes(trialAbove)}/{trialAbove.length}</strong><span>pass · replay</span></p>
        </div>
        </div>
      </div>}
      {n > 0 && <div className={s.card}>
        <div className={s.cardHead}><h3>Paired sitters</h3>{nTag}</div>
        <table className={s.table}>
          <thead><tr><th scope="col">Candidate</th><th scope="col">Subjects</th><th scope="col">Saved</th><th scope="col">Replay</th><th scope="col">Paper %</th></tr></thead>
          <tbody>{b.pairs.map(p => <tr key={p.id}><th scope="row"><span className={s.longName}>{p.name}</span><span className={s.shortName} aria-hidden="true">{tableNames.get(p.name)}</span></th><td className={s.wrap}>{p.subjects.join(", ")}</td>
            <td>{decimal.format(p.saved)}</td><td>{replayed.has(p.id) ? decimal.format(replayed.get(p.id)!) : "—"}</td><td>{decimal.format(p.mark)}</td></tr>)}</tbody></table>
      </div>}
      <p className={s.foot}><em>{b.paperCount} papers</em><em>{n + b.missingAts} sitters</em><em>{n} with ATS</em><em>{b.missingAts} no ATS</em>
        <em>avg per person</em><em>Pearson r</em><em>5-pt steps</em><em>today’s weights</em><em>auto 1 min</em></p>
    </section>
  </>;
}
