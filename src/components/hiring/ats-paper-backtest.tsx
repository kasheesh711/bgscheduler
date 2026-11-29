"use client";

import { replayWeights } from "@/lib/hiring/ats-paper-backtest";
import type { Report } from "@/lib/hiring/ats-regression";
import s from "./ats-analysis.module.css";

const correlation = (v: number | null) => v === null ? "Undefined" : v.toFixed(3);
const decimal = new Intl.NumberFormat("en", {maximumFractionDigits:1});
/** A count under this many people is marked "few", as on the funnel page. */
const FEW = 5;
/** Put it at the end of its clause: "… passed (few)." Nothing for zero people. */
export const Few = ({ n }: { n: number }) => n > 0 && n < FEW ? <> <span className={s.few} role="img" aria-label="(few: small sample)" title="Fewer than 5 people">(few)</span></> : null;

/** The page's verdict, unchanged: the same three outcomes under the same conditions. */
export function backtestVerdict(fit: Report["backtest"]["fit"]) {
  return fit?.mae != null && fit.savedMae != null && fit.mae > fit.savedMae
    ? "Keep the saved weights. The tuned rule had larger errors on held-out papers." : fit && fit.bestR > (fit.savedR ?? -2)+1e-9
    ? "Keep the saved weights live. Test the best paper-based mix in parallel." : "Keep the saved weights.";
}

export function PaperBacktest({report, onPlot}: {report: Report; onPlot: (trial: boolean) => void}) {
  const b = report.backtest;
  const {fit} = b;
  const counts = b.pairs.length;
  const verdicts = new Map(report.cases.map(c => [c.id, c.paper]));
  const atCutoff = (trial: boolean) => b.pairs.filter(p => verdicts.get(p.id) && (trial && fit ? replayWeights(p,fit.weights) : p.saved) >= report.threshold);
  const savedAbove = atCutoff(false), trialAbove = atCutoff(true);
  const changes = fit && (report.dimensions.flatMap((d,i) =>
    d.weight===fit.weights[i] ? [] : [d.name+" "+d.weight+" → "+fit.weights[i]]).join(" · ") || "Keep all seven weights");
  const heldOut = fit?.folds ? fit.mae! > fit.savedMae! ? "The saved rule predicted these held-out marks more accurately." : fit.mae! < fit.savedMae! ? "The trial had smaller held-out errors on these candidates." : "Both rules had the same mean error." : null;
  return <section className={s.surface} id="paper-backtest" tabIndex={-1} aria-labelledby="backtest-heading">
    <div className={s.verdict}>
      <h2 id="backtest-heading" className={s.question}>Should we change the saved weights for next month?</h2>
      <p className={s.recommendation}>{backtestVerdict(fit)}</p>
      <p className={s.caption}>From {counts} paired candidates<Few n={counts}/></p>
      {fit ? <>
        <p className="mt-3 text-sm"><strong>Correlation</strong> (how closely two scores move together, −1 to +1)</p>
        <div className={s.correlation}>
          {[{label:"Saved correlation",r:fit.savedR,trial:false},{label:"Best replay correlation",r:fit.bestR,trial:true}].map(item =>
            <button type="button" key={item.label} onClick={()=>onPlot(item.trial)} aria-label={"Inspect "+item.label.toLowerCase()+" "+correlation(item.r)+" on the score plot"}>
              <span>{item.label}</span><strong>{correlation(item.r)}</strong><em className={s.view}>View plot</em>
              <i className={s.diverge} aria-hidden="true">{item.r !== null && <span style={{width:Math.abs(item.r)*50+"%", ...(item.r<0?{right:"50%",background:"var(--neg)"}:{left:"50%",background:"var(--pos)"})}}/>}</i>
            </button>)}
        </div>
        <p className={s.caption}>Best of {fit.tried.toLocaleString("en-US")} allocations checked · {fit.ties.toLocaleString("en-US")} tied</p>
        {heldOut && <p className="mt-2 text-sm"><strong>Held-out error</strong> · trial {decimal.format(fit.mae!)}, saved {decimal.format(fit.savedMae!)}, training mean {decimal.format(fit.baseline!)} percentage points. {heldOut}</p>}
      </> : <p className="mt-2">{counts<3?"At least three paper sitters need a settled written paper percentage and ATS dimensions.":"The available scores have too little variation to estimate a correlation."}</p>}
      {fit && <p className="mt-2 text-sm"><strong>Trial weight changes</strong> · {changes}</p>}
      <p className="mb-4 mt-2 text-sm"><strong>Next step:</strong> record saved and trial scores before each written paper. Compare them on the next cohort before changing invitations.</p>
    </div>
    <details className={s.more}><summary>Evidence <span>· weights, errors and replay</span></summary>
      {fit && <p>Among ties, the trial keeps weights closest to the saved rule.</p>}
      {fit && <p><strong>At the saved cutoff of {report.threshold}</strong> · {savedAbove.filter(p=>verdicts.get(p.id)==="pass").length} passes among {savedAbove.length} meeting the saved rule<Few n={savedAbove.length}/>. The tuned rule includes {trialAbove.filter(p=>verdicts.get(p.id)==="pass").length} passes among {trialAbove.length}<Few n={trialAbove.length}/>.</p>}
      {fit?.folds ? <p><strong>Can the result carry forward?</strong> The held-out errors above come from choosing weights again with each candidate left out, across {fit.folds} of {counts} folds.</p>
        : <p>There are too few informative candidates for a held-out check. A close fit to these scores can disappear on the next written paper.</p>}
      {fit && <div className={s.scroll}><table className={s.replay}><caption>ATS points in the saved and trial rules</caption><thead><tr><th scope="col">Dimension</th><th scope="col">Saved</th><th scope="col">Trial</th><th scope="col">Change</th></tr></thead><tbody>
        {report.dimensions.map((d,i)=><tr key={d.name}><th scope="row">{d.name}</th><td>{d.weight}</td><td>{fit.weights[i]}</td><td>{fit.weights[i]>d.weight?"+":""}{fit.weights[i]-d.weight}</td></tr>)}
      </tbody></table>
      <table className={s.replay}><caption>One row per paper sitter with both scores</caption><thead><tr><th scope="col">Candidate</th><th scope="col">Saved ATS</th><th scope="col">Trial ATS</th><th scope="col">Paper (%)</th></tr></thead>
        <tbody>{b.pairs.map(p=><tr key={p.id}><th scope="row">{p.name}</th><td>{decimal.format(p.saved)}</td><td>{decimal.format(replayWeights(p,fit.weights))}</td><td>{decimal.format(p.mark)}</td></tr>)}</tbody></table></div>}
    </details>
    <details className={s.more}><summary>How it’s calculated <span>· {b.paperCount} papers from {counts + b.missingAts} candidates</span></summary>
      <p><strong>Coverage</strong> · {b.paperCount} settled subject papers from {counts + b.missingAts} candidates · {counts} have ATS dimensions · {b.missingAts} have no ATS score.</p>
      <p>Each person contributes their average settled subject paper percentage. Only candidates who reached testing have an observed mark. The search maximizes Pearson’s r across five-point allocations totaling 100, with the saved deduction and zero floor. It replays current résumé evidence. Actual scores used before the paper may differ.</p>
    </details>
  </section>;
}
