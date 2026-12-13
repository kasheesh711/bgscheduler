"use client";

import { RefreshCw } from "lucide-react";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { HiringReportJump } from "@/components/hiring/hiring-report-nav";
import type { atsOutcomes } from "@/lib/hiring/ats-outcomes";
import { trialScore } from "@/lib/hiring/ats-trial";
import { AtsAnalysis } from "./ats-analysis";
import { PaperBacktest } from "./ats-paper-backtest";
import { OwnerSelections } from "./owner-selections";
import s from "./ats-analysis.module.css";

type Report = Awaited<ReturnType<typeof atsOutcomes>>;
const fmt = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });
const changeFmt = new Intl.NumberFormat("en", { maximumFractionDigits: 2, signDisplay: "exceptZero" });

const clock = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Bangkok", year: "numeric", month: "short", day: "numeric",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
/** "29 Nov, 12:00", as on the funnel page; the time zone follows as "BKK". */
function bangkokReadTime(iso: string) {
  const parts = Object.fromEntries(clock.formatToParts(new Date(iso)).map(p => [p.type, p.value]));
  return parts.day+" "+parts.month+", "+parts.hour+":"+parts.minute;
}

export function AtsOutcomes({ initialReport }: { initialReport: Report }) {
  const [report, setReport] = useState(initialReport);
  const [state, setState] = useState<"ready" | "checking" | "stale" | "denied">("ready");
  const request = useRef<AbortController | null>(null);
  const rerun = useRef(false);
  const refresh = useCallback(async function read() {
    if (request.current || document.hidden) return;
    const controller = new AbortController();
    request.current = controller;
    setState("checking");
    const timeout = window.setTimeout(() => controller.abort(), 25000);
    try {
      const response = await fetch("/api/hiring/ats-outcomes", { cache: "no-store", signal: controller.signal });
      if (request.current !== controller) return;
      if (response.status === 401 || response.status === 403 || (response.redirected && new URL(response.url).pathname === "/login")) {
        rerun.current = false;
        setState("denied");
        return;
      }
      if (!response.ok) throw Error();
      const next = await response.json() as Report;
      if (request.current === controller) {
        setReport(next); setState("ready");
      }
    } catch {
      if (request.current === controller) setState("stale");
    } finally {
      window.clearTimeout(timeout);
      if (request.current === controller) {
        request.current = null;
        if (rerun.current) { rerun.current = false; void read(); }
      }
    }
  }, []);
  const denied = state === "denied";
  useEffect(() => {
    if (denied) return;
    const timer = window.setInterval(refresh, 60000);
    const onReturn = () => {
      if (document.hidden) return;
      if (request.current) rerun.current = true;
      else void refresh();
    };
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("online", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onReturn);
      rerun.current = false;
      window.removeEventListener("online", refresh);
      request.current?.abort();
      request.current = null;
    };
  }, [refresh, denied]);
  if (denied) return <><AtsTitle /><p role="alert">Hiring access is required. <a className="underline" href="/login?callbackUrl=%2Fhiring%2Fats-outcomes">Sign in again</a></p></>;
  return <>
    <header className={s.top}>
      <AtsTitle />
      <p className={s.figures}>
        <span role="status">{state === "stale" ? <strong>Refresh failed </strong> : state === "checking" ? <strong>Checking… </strong> : null}
          <b>{bangkokReadTime(report.checkedAt)}</b> BKK</span><em className={s.chip} aria-label="Updates every minute">↻ 1 min</em></p>
      <button type="button" className={s.refresh} disabled={state === "checking"} onClick={refresh}
        aria-label={(state === "stale" ? "Retry refresh" : "Refresh now") + ", updates every minute"}>
        <RefreshCw size={15} aria-hidden="true" /></button>
    </header>
    <PaperBacktest report={report} />
    <ReportBody report={report} />
    <OwnerSelections picks={report.picks} />
  </>;
}

export function AtsTitle() {
  return <h1 id="ats-title">ATS outcomes</h1>;
}

function ReportBody({ report }: { report: Report }) {
  const { cases, threshold, accepted, rejected } = report;
  const [editedCutoff, setCutoff] = useState<number | null>(null);
  const cutoff = editedCutoff ?? threshold;
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [candidateName, setCandidateName] = useState("");
  const [openCohort, setOpenCohort] = useState<string | null>(null);
  const [openCandidate, setOpenCandidate] = useState<string | null>(null);
  const criteria = cases.find(c => c.ats)?.ats?.parts ?? [];
  const scored = cases.flatMap(c => c.ats ? [{ ...c, ats: c.ats, trial: trialScore(c.ats, from, to) }] : []);
  const trialByCandidate = new Map(scored.map(c => [c.id, c.trial]));
  const passed = scored.filter(c => c.paper === "pass");
  const failed = scored.filter(c => c.paper === "fail");
  const tested = [...passed, ...failed];
  const above = tested.filter(c => c.ats.score >= threshold);
  const below = tested.filter(c => c.ats.score < threshold);
  const missed = below.filter(c => c.paper === "pass");
  const reviewFloor = missed.length ? Math.floor(Math.max(...missed.map(c => c.ats.score))) : null;
  const band = reviewFloor === null ? [] : below.filter(c => c.ats.score >= reviewFloor);
  const criteriaCounts = criteria.filter(p => p.max > 0).map(p => {
    const full = (group: typeof scored) => group.filter(c => c.ats.parts.some(part => part.name === p.name && part.earned === p.max)).length;
    return { ...p, pass: full(passed), fail: full(failed), reject: full(scored.filter(c => c.decision === "Rejected")), hire: full(scored.filter(c => c.decision === "Accepted")) };
  });
  const flat = criteriaCounts.filter(p => tested.length > 1 && passed.length && failed.length && p.pass + p.fail === tested.length);
  const crossed = scored.filter(c => (c.trial >= cutoff) !== (c.ats.score >= threshold));
  const outcomes = [
    { id: "paper-pass", label: "Paper passed", members: cases.filter(c => c.paper === "pass") },
    { id: "paper-fail", label: "Paper failed", members: cases.filter(c => c.paper === "fail") },
    { id: "accepted", label: "Accepted", members: cases.filter(c => c.decision === "Accepted") },
    { id: "rejected", label: "Rejected", members: cases.filter(c => c.decision === "Rejected") },
  ];
  const donor = criteria.find(p => p.name === from);
  const recipient = criteria.find(p => p.name === to);
  const trialActive = cutoff !== threshold || Boolean(donor && recipient);
  const nameQuery = candidateName.trim().toLowerCase();
  const evidence = cases.filter(c => c.name.toLowerCase().includes(nameQuery));
  // The list draws 40 rows at first (as the Overview table draws in batches); one click draws the rest.
  const [allRows, setAllRows] = useState(false);
  const drawn = allRows || nameQuery ? evidence : evidence.slice(0, 40);
  function resetTrial(nextCutoff: number) {
    setCutoff(nextCutoff === threshold ? null : nextCutoff);
    setFrom("");
    setTo("");
  }
  const pass = (list: typeof tested) => list.filter(c => c.paper === "pass").length;
  return <>
    <AtsAnalysis report={report} onTrial={(fromName, toName) => {
      setCutoff(null); setFrom(fromName); setTo(toName); document.getElementById("ats-trial")?.focus();
    }} />
    <section className={s.card} aria-labelledby="ats-trial">
      <div className={s.cardHead}>
        <h2 id="ats-trial" tabIndex={-1}>Test a scoring change</h2>
        <button type="button" className={s.action} onClick={() => resetTrial(threshold)}>Reset trial</button>
      </div>
      <div className={s.stats}>
        {above.length ? <p className={s.stat}><strong>{pass(above)}/{above.length}</strong><span>≥ {threshold} passed paper</span></p>
          : <p className={s.stat}><strong>0</strong><span>settled ≥ {threshold}</span></p>}
        {below.length ? <p className={s.stat}><strong>{pass(below)}/{below.length}</strong><span>&lt; {threshold} also passed</span></p>
          : <p className={s.stat}><strong>0</strong><span>settled &lt; {threshold}</span></p>}
        {reviewFloor !== null && <div className={s.stat}><strong>{reviewFloor}–&lt;{threshold}</strong><span>manual review band</span>
          <span className={s.tags}><em>+{band.filter(c => c.paper === "pass").length} pass</em><em>+{band.filter(c => c.paper === "fail").length} fail</em><em>count before widening</em></span>
          <button type="button" className={s.link} onClick={() => { resetTrial(reviewFloor); document.getElementById("ats-trial")?.focus(); }}>Preview cutoff {reviewFloor}</button></div>}
        {flat.length > 0 && <p className={s.stat}><span>Check full credit: {flat.map(p => p.name).join(", ")}</span>
          <span className={s.tags}><em>all {tested.length} full</em><em>incl. {failed.length} fails</em></span></p>}
      </div>
      <p className={s.tagsLine}>{accepted.scored === 0 && <em>no scored hires · keep cutoff</em>}<em>assessed only</em>
        <em className={s.warn}>Preview only · live cutoff {threshold}, current weights</em>
        {(trialActive || from) && <a href="/hiring/ats-outcomes#ats-trial" target="_blank" rel="noopener" className={s.link}>Open saved settings in a new tab</a>}</p>
      <div className={s.controls}>
        <div>
          <label htmlFor="ats-cutoff">Trial cutoff <strong>{cutoff}</strong></label>
          <div className={s.slider}>
            <button type="button" aria-label="Lower trial cutoff by one point" disabled={cutoff === 0} onClick={() => setCutoff(Math.max(0, cutoff - 1))}>−</button>
            <input id="ats-cutoff" type="range" min="0" max="100" value={cutoff} onChange={e => setCutoff(Number(e.target.value))} />
            <button type="button" aria-label="Raise trial cutoff by one point" disabled={cutoff === 100} onClick={() => setCutoff(Math.min(100, cutoff + 1))}>+</button>
          </div>
        </div>
        <label>Move five points from<select value={from} onChange={e => { setFrom(e.target.value); setTo(""); }}>
          <option value="">Keep current weights</option>{criteria.filter(p => p.max >= 5).map(p => <option key={p.name}>{p.name}</option>)}</select></label>
        <label>Move points to<select disabled={!from} value={to} onChange={e => setTo(e.target.value)}>
          <option value="">Choose criterion</option>{criteria.filter(p => p.max && p.name !== from).map(p => <option key={p.name}>{p.name}</option>)}</select></label>
      </div>
      {donor && recipient && <p className={s.tagsLine}><strong>Trial weights</strong><em>{from} {donor.max} → {donor.max - 5}</em><em>{to} {recipient.max} → {recipient.max + 5}</em></p>}
      <table className={s.table}><caption>Candidates meeting the cutoff</caption>
        <thead><tr><th scope="col">Outcome</th><th scope="col">Now · {threshold}</th><th scope="col">Trial · {cutoff}</th><th scope="col">Change</th></tr></thead>
        <tbody>{outcomes.map(({ id, label, members }) => {
          const group = members.filter(person => person.ats !== null);
          const current = group.filter(person => person.ats && person.ats.score >= threshold).length;
          const trial = group.filter(person => (trialByCandidate.get(person.id) ?? -1) >= cutoff).length;
          const open = openCohort === id;
          const detailsId = "ats-cohort-" + id;
          return <Fragment key={id}>
            <tr><th scope="row">
              {members.length ? <button type="button" aria-expanded={open} aria-controls={open ? detailsId : undefined} aria-label={"Inspect " + label + " candidates"} className={s.link} onClick={() => setOpenCohort(open ? null : id)}>
                {label}</button> : label}
              <small>{group.length} scored of {members.length}</small>
            </th>
            {group.length ? <><td>{current} / {group.length}</td><td>{trial} / {group.length}</td><td><b>{changeFmt.format(trial - current)}</b></td></> : <td colSpan={3}>No scored candidates</td>}</tr>
            {open && <tr id={detailsId}><td colSpan={4}>
              {<ul aria-label={label + " cohort"} className={s.cohort}>
                {members.map(person => {
                  const trialScore = trialByCandidate.get(person.id);
                  return <li key={person.id}>
                    <strong>{person.name}</strong>
                    {person.ats && trialScore !== undefined ? <span>
                      Now {fmt.format(person.ats.score)} · {person.ats.score >= threshold ? "meets" : "below"} · Trial {fmt.format(trialScore)} · {trialScore >= cutoff ? "meets" : "below"}
                    </span> : <span>ATS score missing</span>}
                  </li>;
                })}
              </ul>}
            </td></tr>}
          </Fragment>;
        })}</tbody></table>
      <p className={s.tagsLine} aria-live="polite">{crossed.length ? <><strong>{crossed.length} crossed</strong>{crossed.map(c => <em key={c.id}>{c.name} {c.trial >= cutoff ? "↑ now meets" : "↓ now below"}</em>)}</> : <em>None cross the cutoff</em>}</p>
    </section>
    <section className={s.card} aria-labelledby="criteria-title">
      <div className={s.cardHead}><h2 id="criteria-title">Full credit by outcome</h2><span className={s.tags}><em>full / scored</em><em>paper ≠ teaching</em></span></div>
      {criteriaCounts.length ? <table className={s.table}><thead><tr><th scope="col">Criterion</th><th scope="col">Paper pass</th><th scope="col">Paper fail</th><th scope="col">Hired</th><th scope="col">Rejected</th></tr></thead>
        <tbody>{criteriaCounts.map(p => <tr key={p.name}><th scope="row">{p.name} <small className={s.inline}>({p.max})</small></th><td>{passed.length ? p.pass + " / " + passed.length : "—"}</td><td>{failed.length ? p.fail + " / " + failed.length : "—"}</td><td>{accepted.scored ? p.hire + " / " + accepted.scored : "—"}</td><td>{rejected.scored ? p.reject + " / " + rejected.scored : "—"}</td></tr>)}</tbody></table> : <p>No scored assessments yet.</p>}
    </section>
    <section className={s.card} aria-labelledby="candidate-evidence">
      <div className={s.cardHead}>
        <h2 id="candidate-evidence" tabIndex={-1}>Candidate evidence</h2>
        <span className={s.tags}><em>{accepted.total} hires</em><em>{rejected.total} rejections</em><em>{tested.length} settled papers</em></span>
        <HiringReportJump id="ats-evidence-owner-link" fragment="owner-selections" className={s.link}>Open owner selections</HiringReportJump>
      </div>
      <label className={s.search}>Find candidate by name<input type="search" value={candidateName} onChange={e => setCandidateName(e.target.value)} aria-controls="ats-candidate-list" /></label>
      <div role="status" className={s.tagsLine}>{nameQuery && (evidence.length ? evidence.length + " of " + cases.length + " candidates" : "No candidates match this name.")}</div>
      <table id="ats-candidate-list" className={s.table}><thead><tr><th scope="col">Candidate</th><th scope="col">ATS</th><th scope="col">Decision</th><th scope="col">Paper</th></tr></thead>
        <tbody>{drawn.map(c => {
          const trial = trialByCandidate.get(c.id);
          const open = openCandidate === c.id;
          return <Fragment key={c.id}><tr>
            <th scope="row"><button type="button" className={s.link} aria-expanded={open} aria-controls={open ? "ats-case-" + c.id : undefined} onClick={() => setOpenCandidate(open ? null : c.id)}>
              {c.name}</button></th>
            <td>{c.ats ? fmt.format(c.ats.score) : "unscored"}</td><td>{c.decision ?? "Not final"}</td><td>{c.paper ?? "—"}</td></tr>
            {open && <tr id={"ats-case-" + c.id}><td colSpan={4}>{<div className={s.caseDetail}>
              <p>{c.results.length ? c.results.map(r => r.subject + " paper · " + (r.verdict ? r.verdict + " (" + r.percent + "%)" : "no settled result")).join("; ") : "No current paper result."}</p>
              <p>{c.mock.length ? c.mock.map(r => r.subject + " mock · " + r.percent + "%").join("; ") : "No completed mock rubric."}</p>
              {c.ratings.map(r => <p key={r.id}><strong>{r.id === "teaching" ? "Teaching" : "English"} · {r.result}</strong> {r.evidence || r.reason}</p>)}
              {c.ats && <p><strong>Components</strong> · {c.ats.parts.map(p => p.name + " " + fmt.format(p.earned) + "/" + p.max).join(" · ")} · Work rights deduction {c.ats.penalty}</p>}
              {c.ats && trialActive && trial !== undefined && <p><strong>ATS</strong> · Now {fmt.format(c.ats.score)} · Trial {fmt.format(trial)} · Change {changeFmt.format(trial - c.ats.score)}</p>}
            </div>}</td></tr>}</Fragment>;
        })}</tbody></table>
      {drawn.length < evidence.length && <button type="button" className={s.action} onClick={() => setAllRows(true)}>Show all {evidence.length}</button>}
      <p className={s.foot}><em>today’s weights</em><em>latest résumé assessment</em><em>head overrides incl.</em><em>Hire/Reject record only</em>
        <em>excl. {report.softRejected} soft rejects</em><em>excl. {report.stageOnly} stage-only</em></p>
    </section>
  </>;
}
