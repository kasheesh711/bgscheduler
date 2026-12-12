"use client";

import { useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { CalendarOff, ChevronDown, ClockAlert } from "lucide-react";
import { useKeptState } from "./kept-state";
import { formatInTimeZone } from "date-fns-tz";
import { BUSY_BLOCKS, type CapacityReport, type HiringNeed } from "@/lib/hiring/capacity";
import { bookingKnownAt, CLOSED_STAGES, PAYLOAD_ROW_CAP, percentile, roundTo, STUCK_RULES, type FunnelReport } from "@/lib/hiring/funnel";
import { STAGE_LABELS } from "@/lib/hiring/insights";
import { instant, localDate, shiftDate, weekStart, ZONE } from "@/lib/hiring/model";
import { workerWarning } from "@/lib/hiring/status";
import { campaignNames } from "@/lib/hiring/seek-view";
import { NotesPopover } from "./notes-popover";
import type { HiringData } from "./dashboard";
import css from "./overview-priorities.module.css";

const DAY = 86_400_000;
// Recharts loads only when the Overview draws these charts (below the fold); the space is held so nothing jumps.
const StaffingChart = dynamic(() => import("./overview-charts").then(m => m.StaffingChart), { ssr: false, loading: () => <div className={css.chartSlot} /> });
const InviteChart = dynamic(() => import("./overview-charts").then(m => m.InviteChart), { ssr: false, loading: () => <div className={css.chartSlot} /> });
const dateLabel = (date: Date | string) => formatInTimeZone(new Date(date), ZONE, "d MMM");
const closed = new Set<string>(CLOSED_STAGES);
type Evidence = { title: string; description: string; ids: string[]; need?: HiringNeed; wait?: boolean };

export function currentStageRows(data: HiringData, report: FunnelReport, now: Date) {
  const confirmed = data.bookings.filter(b => b.status === "confirmed" && bookingKnownAt(b, now));
  const ahead = new Set(confirmed.filter(b => new Date(b.startTime) > now).map(b => b.candidateId));
  const visited = new Set(confirmed.filter(b => new Date(b.startTime) <= now).map(b => b.candidateId));
  return STUCK_RULES.filter(rule => !closed.has(rule.stage)).flatMap((rule, ruleIndex) => {
    const parts = rule.key === "onsite_booked"
      ? [{ name: "Visit ahead", test: (id: string) => ahead.has(id), limit: null },
         { name: "Decision due", test: (id: string) => !ahead.has(id) && visited.has(id), limit: rule.days },
         { name: "Onsite booked · date unknown", test: (id: string) => !ahead.has(id) && !visited.has(id), limit: rule.days }]
      : [{ name: rule.label, test: () => true, limit: rule.days }];
    return parts.flatMap((part, partIndex) => {
      const rows = data.candidates.filter(c => report.byCandidate[c.id]?.stageKey === rule.key && part.test(c.id));
      if (!rows.length) return [];
      const timed = part.limit !== null;
      const missingDate = (c: typeof rows[number]) => report.byCandidate[c.id].importDateOnly || (rule.key === "onsite_booked" && !visited.has(c.id));
      const dated = timed ? rows.filter(c => !missingDate(c)) : [];
      const overdue = dated.filter(c => report.byCandidate[c.id].stuck).map(c => c.id);
      const undated = timed ? rows.filter(missingDate).map(c => c.id) : [];
      const median = dated.length ? roundTo(percentile(dated.map(c => report.byCandidate[c.id].daysInStage), .5), 1) : null;
      // `order` is the pipeline order, for drawing; the list itself stays sorted by overdue count.
      return [{ name: part.name, key: rule.key, ids: rows.map(c => c.id), overdue, undated, median, limit: part.limit, order: ruleIndex * 10 + partIndex }];
    });
  }).sort((a,b) => b.overdue.length - a.overdue.length || b.ids.length - a.ids.length);
}

/** A stage name of 3 words or fewer, in the Hiring step words (Visit, Paper, Mock); `old` marks the old tracker flow.
 *  The full name stays in the button's accessible name and the evidence dialog. */
function shortName(name: string): { main: string; old?: boolean } {
  if (name.endsWith(" (old flow)")) return { main: name.slice(0, -" (old flow)".length), old: true };
  if (name === "Onsite booked · date unknown") return { main: "Visit date?" };
  if (name === "Visit ahead") return { main: "Visit booked" };
  if (name === "Onsite invited") return { main: "Visit invited" };
  if (name === "Mock teaching invited") return { main: "Mock invited" };
  if (name.startsWith("New, ")) return { main: name.endsWith("booked") ? "Call booked" : "Call invited", old: true };
  return { main: name };
}
/** The next step of each stage in 3 words or fewer; the full rule (STUCK_RULES `next`) stays in the table's Next action. */
export const NEXT: Record<string, string> = {
  new: "In queue", review: "Review profile", pre_screen: "Await reply", onsite_invited: "Await booking", mock_invited: "Check invite",
  paper_invited: "Invite or stop", paper_booked: "Invite or stop", paper_passed: "Hire or reject", mock_booked: "Hire or reject",
};
const nextStep = (s: { key: string; name: string }) => s.name === "Visit ahead" ? "Await visit" : s.name === "Decision due" ? "Mark, decide"
  : s.key === "onsite_booked" ? "Check date" : NEXT[s.key] ?? NEXT[s.key.split(" ")[0]] ?? "–";

/** Band thickness, in % of the river: the square root of the open count, with a 3% floor so a stage of 1 is still a
 *  line. A stage of 3 stays about a third of a stage of 25, as the square roots are. */
export const bandSize = (n: number, max: number) => Math.max(3, 78 * Math.sqrt(n / max));

/** A stage has its exact scaled thickness at the centre of its column. The curves join neighbouring columns.
 *  On a phone the stage axis runs down the page. */
function PipelineFlow({ stages, max }: { stages: ReturnType<typeof currentStageRows>; max: number }) {
  const at = (along: number, across: number) => `${along / stages.length} ${across}`;
  const bands = stages.map(s => {
    const size = bandSize(s.ids.length, max);
    const bottom = 50 + size / 2;
    const overdue = bottom - size * s.overdue.length / s.ids.length;
    return { top: bottom - size, undated: overdue - size * s.undated.length / s.ids.length, overdue, bottom };
  });
  const area = (start: keyof typeof bands[number]) => {
    const path = bands.map((band, i) => {
      const x = i * 100;
      const y = band[start];
      return i ? `C${at(x, bands[i - 1][start])} ${at(x,y)} ${at(x + 35,y)}L${at(x + 65,y)}` : `M${at(0,y)}L${at(65,y)}`;
    });
    const end = bands.length * 100;
    path.push(`L${at(end, bands.at(-1)![start])}L${at(end, bands.at(-1)!.bottom)}`);
    for (let i = bands.length - 1; i > 0; i--) {
      const x = i * 100;
      const y = bands[i].bottom;
      const next = bands[i - 1].bottom;
      path.push(`L${at(x + 35,y)}C${at(x,y)} ${at(x,next)} ${at(x - 35,next)}`);
    }
    return path.join("") + `L${at(0, bands[0].bottom)}Z`;
  };
  return <svg className={css.flow} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
    <defs>
      <linearGradient id="ov-band">
        <stop offset="0" stopColor="var(--band-start)" /><stop offset="1" stopColor="var(--band-end)" />
      </linearGradient>
    </defs>
    <g>
      <path d={area("top")} fill="url(#ov-band)" />
      <path d={area("undated")} fill="var(--undated)" />
      <path d={area("overdue")} fill="var(--late)" />
    </g>
  </svg>;
}

/** "2 h ago": the worker warning's time, short. */
function workerAgo(at: Date | string | null, now: Date) {
  if (!at) return "never run";
  const minutes = Math.floor((now.getTime() - new Date(at).getTime()) / 60000);
  return minutes < 120 ? `${minutes} min ago` : minutes < 48 * 60 ? `${Math.floor(minutes / 60)} h ago` : `${Math.floor(minutes / 1440)} d ago`;
}

const count = (n: number, singular: string) => `${n} ${singular}${n === 1 ? "" : "s"}`;

export function OverviewPriorities({ data, capacity, report, now, stages, frame, after, onPaperTest, onOpen, onShow, children }: {
  data: HiringData;
  /** Opens the Paper test tab, where visit clashes are fixed. */
  onPaperTest?: () => void;
  /** Opens one candidate, as a table row click does. */
  onOpen: (id: string) => void;
  /** Filters the table below to these candidates. */
  onShow: (ids: string[], label: string, opener?: HTMLElement) => void;
  capacity: CapacityReport | null;
  report: FunnelReport;
  now: Date;
  stages: ReturnType<typeof currentStageRows>;
  /** Class of the two frames around the table (the Overview board). */
  frame: string;
  /** Drawn after the staffing and invitation panels. */
  after?: ReactNode;
  /** The candidate table: a sibling between the two frames, so it keeps its own height and row windowing. */
  children?: ReactNode;
}) {
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  const [earlier, setEarlier] = useKeptState("overview.priorities.earlier", false);
  const dialog = useRef<HTMLDialogElement>(null);
  const weekButtons = useRef<(HTMLButtonElement | null)[]>([]);
  const opener = useRef<HTMLButtonElement | null>(null);
  const candidates = useMemo(() => new Map(data.candidates.map(c => [c.id, c])), [data]);
  const subjects = useMemo(() => {
    const names = new Set([...data.candidates.flatMap(c => c.subjects), ...(capacity?.needs.map(n => n.subject) ?? [])]);
    return [...names].map(name => {
      const need = capacity?.needs.find(n => n.subject === name);
      const hire = need && !capacity?.stale && need.status !== "unknown" ? need.hire : null;
      const applicants = data.candidates.filter(c => c.subjects.includes(name)).map(c => c.id);
      const booked = [...new Set(data.bookings.filter(b => b.kind === "paper" && b.status === "confirmed" && bookingKnownAt(b, now) &&
        b.subjects.includes(name) && candidates.get(b.candidateId)?.stage === "onsite_booked").map(b => b.candidateId))];
      const gap = hire !== null && !report.capped && data.bookings.length < PAYLOAD_ROW_CAP ? Math.max(0, hire - booked.length) : null;
      return { name, need, hire, applicants, booked, gap };
    }).sort((a,b) => (b.gap ?? -1) - (a.gap ?? -1) || (b.hire ?? -1) - (a.hire ?? -1) || b.applicants.length - a.applicants.length || a.name.localeCompare(b.name));
  }, [data, capacity, candidates, report.capped, now]);
  const monday = weekStart(localDate(now));
  const end = earlier ? shiftDate(monday, -14) : monday;
  const weeks = [2, 1].map(back => {
    const first = shiftDate(end, -7 * back), after = shiftDate(first, 7);
    return { start: +instant(first, 0), end: +instant(after, 0), label: `${dateLabel(instant(first, 0))}–${dateLabel(instant(shiftDate(after, -1), 0))}`, ids: [] as string[] };
  });
  let covered = false;
  for (const row of data.inviteOutbox) {
    if (row.status !== "sent" || !row.sentAt || !row.key.endsWith(":pre-screen")) continue;
    const id = row.key.slice(0, -":pre-screen".length);
    if (!candidates.has(id)) continue;
    const sent = new Date(row.sentAt).getTime();
    if (sent < weeks[0].start) covered = true;
    const week = weeks.find(w => sent >= w.start && sent < w.end);
    if (week) week.ids.push(id);
  }
  const comparable = covered && !report.capped;
  const delta = weeks[1].ids.length - weeks[0].ids.length;
  const stalled = stages.find(s => s.overdue.length);
  const gap = subjects.find(s => s.gap !== null && s.gap > 0);
  const max = Math.max(1, ...stages.map(s => s.ids.length));
  const open = stages.flatMap(s => s.ids);
  const overdue = stages.flatMap(s => s.overdue);
  const undated = stages.flatMap(s => s.undated);

  function inspect(next: Evidence, trigger: HTMLButtonElement) {
    opener.current = trigger;
    setEvidence(next);
    dialog.current?.showModal();
    dialog.current?.scrollTo(0, 0);
  }
  function inspectSubject(row: typeof subjects[number], trigger: HTMLButtonElement) {
    inspect({ title: `${row.name} staffing evidence`, description: `Applicants listing this subject: ${row.applicants.length}. A confirmed paper booking in Onsite booked links ${count(row.booked.length, "candidate")} to this subject.`, ids: row.booked, need: row.need }, trigger);
  }
  const demand = evidence?.need?.demand;
  const block = evidence?.need?.blocks.find(b => b.key === evidence.need?.tightest);
  const ordered = [...stages].sort((a,b) => a.order - b.order);
  const [litName, setLit] = useKeptState<string | null>("overview.priorities.lit", null);
  const [expanded, setExpanded] = useKeptState("overview.priorities.expanded", false);
  const lit = ordered.find(s => s.name === litName) ?? stalled ?? ordered[0];
  const label = (s: typeof stages[number]) => `${s.name}: ${s.ids.length} open${s.limit !== null ? `, ${s.overdue.length} over ${s.limit} days${s.undated.length ? `, ${s.undated.length} undated` : ""}` : ", no overdue limit"}`;
  const inspectLit = (trigger: HTMLButtonElement) => lit && inspect(lit.overdue.length
    ? { title: `Overdue in ${lit.name}`, description: `Confirmed waits longer than ${lit.limit} days in the current stage.`, ids: lit.overdue, wait: true }
    : { title: lit.name, description: "Loaded candidates currently in this stage.", ids: lit.ids, wait: lit.limit !== null }, trigger);
  // The lit stage's candidates, longest wait first: the same ids the stage filter puts in the table.
  const waiting = lit ? [...lit.ids].sort((a, b) => (report.byCandidate[b].importDateOnly ? -1 : report.byCandidate[b].daysInStage)
    - (report.byCandidate[a].importDateOnly ? -1 : report.byCandidate[a].daysInStage)) : [];
  const days = (id: string) => report.byCandidate[id].importDateOnly ? "–" : `${roundTo(report.byCandidate[id].daysInStage, 1)}d`;
  const warning = workerWarning(data.config.enabled, data.workerAt, now);
  const clashCount = data.visitClashes.bookingIds?.length || new Set(data.visitClashes.candidateIds).size;
  const litBlock = expanded && lit && <div className={css.lit} aria-live="polite">
    <div id="ov-waits" className={css.litHead}>
      <h3 className={css.litName}>{lit.name}</h3>
      <p className={css.figure}>{lit.limit === null ? "No wait limit" :
        <><b className={lit.overdue.length ? css.lateNum : undefined}>{lit.overdue.length}</b> over {lit.limit} days</>}</p>
      {lit.median !== null && <p className={css.figure}><b>{lit.median}d</b> median</p>}
      <span className={css.tag}>{nextStep(lit)}</span>
      <button type="button" className={css.allButton} onClick={event => onShow(lit.ids, lit.name, event.currentTarget)}>
        Show all {waiting.length} <span aria-hidden>↓</span></button>
      <button type="button" className={css.heroButton} aria-label={`Inspect waiting candidates: ${lit.overdue.length || lit.ids.length} in ${lit.name}${lit.overdue.length ? ` over ${lit.limit} days` : ""}`}
        onClick={event => inspectLit(event.currentTarget)}>Inspect <span aria-hidden>→</span></button>
    </div>
    <ul className={css.waitList} aria-label={`${lit.name}: longest waits`}>
      {waiting.slice(0, 9).map(id => <li key={id}><button type="button" aria-label={`${candidates.get(id)?.name}, ${days(id)} in ${lit.name}`} onClick={() => onOpen(id)}>
        <span>{candidates.get(id)?.name}</span><b>{days(id)}</b>
      </button></li>)}
    </ul>
  </div>;
  function showWaits() {
    setExpanded(true);
    requestAnimationFrame(() => document.getElementById("ov-waits")?.scrollIntoView({ block: "nearest" }));
  }
  return <>
  <section className={`${frame} ${css.priorities}`} aria-label="Hiring priorities">
    <div className={css.hero}>
      <header className={css.heroHead}>
        <h2 id="ov-now">Pipeline</h2>
        <div className={css.totals}>
          <button type="button" onClick={e => onShow(open, "Open", e.currentTarget)}>{open.length} open</button>
          <button type="button" className={css.late} onClick={e => onShow(overdue, "Confirmed overdue", e.currentTarget)}>
            <ClockAlert size={16} aria-hidden />{overdue.length} overdue
          </button>
          <button type="button" className={css.undated} onClick={e => onShow(undated, "Undated", e.currentTarget)}>
            <CalendarOff size={16} aria-hidden />{undated.length} undated
          </button>
        </div>
        <button type="button" className={css.disclosure} aria-expanded={expanded} aria-controls="ov-details"
          onClick={() => expanded ? setExpanded(false) : showWaits()}>
          {lit ? "Longest waits" : "Details"} <ChevronDown size={16} aria-hidden />
        </button>
      </header>
      <div className={css.alerts}>
        {warning && <span className={css.alertPill} role="note" aria-label={warning} title={warning}><i aria-hidden />Automation · {workerAgo(data.workerAt, now)}</span>}
        {!data.config.enabled && <span className={css.alertPill}><i aria-hidden />Automation paused</span>}
        {!data.config.deliveryEnabled && <span className={css.alertPill}><i aria-hidden />Messages paused</span>}
        {(clashCount > 0 || data.visitClashes.stale) && <button type="button" className={css.alertButton} onClick={onPaperTest}
          aria-label={clashCount ? `${clashCount} clash${clashCount === 1 ? "" : "es"} → Paper test: ${count(clashCount, "booked visit")} clash with Wise, staff must act` : "Clash data old → Paper test: Wise data is old or missing"}>
          <span><i aria-hidden />{clashCount ? `${clashCount} clash${clashCount === 1 ? "" : "es"}` : "Clash data old"} <span aria-hidden>→</span> Paper test</span></button>}
        {report.capped && <span className={css.tag}>Latest {PAYLOAD_ROW_CAP} updated</span>}
      </div>
      {ordered.length ? <ol className={css.stages} role="list" style={{ "--n": ordered.length } as CSSProperties}>
        {ordered.map((s, i) => {
          const { main, old } = shortName(s.name);
          return <li key={s.name} style={{ "--i": i + 1 } as CSSProperties}>
            <button type="button" className={css.stage} title={label(s)} aria-label={label(s)} aria-pressed={s === lit} aria-controls="ov-details"
              onClick={() => { setLit(s.name); showWaits(); }}>
              <span className={css.stageName}>{main}{old && <sup aria-hidden>*</sup>}</span>
              <b className={css.num}>{s.ids.length}</b>
              {(s.overdue.length > 0 || s.undated.length > 0) && <span className={css.sub}>
                {s.overdue.length > 0 && <span className={css.late}><ClockAlert size={14} aria-hidden />{s.overdue.length}</span>}
                {s.undated.length > 0 && <span className={css.undated}><CalendarOff size={14} aria-hidden />{s.undated.length}</span>}
              </span>}
            </button>
          </li>;
        })}
        <li className={css.flowItem} aria-hidden><PipelineFlow stages={ordered} max={max} /></li>
      </ol> : <p className={css.unavailable}>No open candidates.</p>}
      {ordered.some(s => shortName(s.name).old) && <p className={css.old}>* Earlier process</p>}
      <div id="ov-details" hidden={!expanded}>
        {litBlock}
        <div className={css.facts}>
          <span>{campaignNames(data.config.seekJobs)}</span>
          <span>Threshold <b>{data.config.profileThreshold}</b>/100</span>
          <span>Automation {data.config.enabled ? "on" : "paused"}</span>
          <span>Messages {data.config.deliveryEnabled ? "on" : "paused"}</span>
          <NotesPopover><ul>
            {warning && <li><b>Automation.</b> {warning}</li>}
            {clashCount > 0 && <li><b>Visit clash.</b> {count(clashCount, "booked visit")} now clash{clashCount === 1 ? "es" : ""} with a Wise class, leave or sit-in. The app did not move {clashCount === 1 ? "it" : "them"}: staff must act, in Paper test.</li>}
            <li><b>SEEK ads</b> are listed with their job numbers at the panel foot.</li>
            <li><b>Overdue</b> means the wait since a dated stage event exceeds that stage’s limit. For a booked visit, the clock starts at the visit. An import date cannot establish the wait.</li>
            <li><b>New and In review</b> have no wait limit. <b>Undated</b> means there is no dated event to confirm the wait. <b>Median</b> is the middle wait among candidates with a date.</li>
            <li><b>Pipeline.</b> Blue shows the other open candidates. Amber shows overdue waits. Grey shows missing dates. Band width uses the square root of the count with a minimum width for small groups. Counts are exact.</li>
            <li><b>Earlier process</b> marks applications from the old tracker that still need a decision.</li>
            <li><b>How need and supply are measured.</b> Need is the Capacity estimate for the next four weeks of busy teaching hours. Applicants list the subject. Booked candidates have a confirmed paper booking for it and are in Onsite booked. The gap is need minus booked, down to zero. A booking still requires assessment. Subjects can overlap. A stale or unmeasured need is unknown.</li>
            <li><b>Evidence in profiles.</b> Each share divides “Met” results by all recorded results for that criterion, over the loaded profiles. <b>Subject supply</b> counts candidates who list the subject in every stage except Stopped, Hired and Rejected. It includes No reply, No booking and Soft rejected. Paper passed counts those with a recorded pass in the subject. Selecting a subject shows its records under the current table filters.</li>
            <li><b>What the invitation comparison measures.</b> Each week counts the initial pre-screen invitations marked sent for loaded candidates, in Bangkok weeks. A bulk import records when a row entered the system, so it cannot establish applications, conversions or waiting times for that week.</li>
          </ul></NotesPopover>
        </div>
      </div>
      {!stalled && gap && <button type="button" className={css.heroButton} aria-label={`Check ${gap.name} staffing: ${count(gap.hire!, "tutor")} needed, ${gap.booked.length} booked`} onClick={event => inspectSubject(gap, event.currentTarget)}>Check {gap.name} <span aria-hidden>→</span></button>}
    </div>
  </section>
  {children}
  <div className={`${frame} ${css.priorities}`}>
    <div className={css.panels}>
      <section className={css.panel} aria-labelledby="subject-coverage">
        <h3 id="subject-coverage">Staffing by subject</h3>
        <p className={css.note}>{capacity ? <>Need · {dateLabel(instant(capacity.from,0))}–{dateLabel(instant(capacity.to,0))}{capacity.stale && " · capacity stale"}</> : "Capacity unavailable"}</p>
        <div className={css.staffingBody}>
        <StaffingChart rows={subjects.map(s => ({ subject: s.name, need: s.hire, booked: s.booked.length }))} />
        <table><thead><tr><th>Subject</th><th>Need</th><th>Applicants</th><th>Booked</th><th>Gap</th></tr></thead><tbody>
          {subjects.map(s => <tr key={s.name} data-gap={s === gap ? "" : undefined}>
            <th scope="row"><button type="button" onClick={event => inspectSubject(s, event.currentTarget)}>{s.name}</button></th>
            <td title={s.hire === null ? (!capacity ? "Capacity unavailable" : capacity.stale ? "Capacity is stale" : "No measured need for this subject") : undefined}>{s.hire ?? "Unknown"}</td>
            <td><button type="button" aria-label={`${s.name}: ${s.applicants.length} applicants`} onClick={event => inspect({ title: `${s.name} applicants`, description: "Loaded candidates who list this subject, across all stages.", ids: s.applicants }, event.currentTarget)}>{s.applicants.length}</button></td>
            <td><button type="button" aria-label={`${s.name}: ${s.booked.length} booked candidates`} onClick={event => inspectSubject(s, event.currentTarget)}>{s.booked.length}</button></td>
            <td>{s.gap ?? "–"}</td>
          </tr>)}
        </tbody></table>
        </div>
      </section>
      <section className={css.panel} aria-labelledby="weekly-sends">
        <h3 id="weekly-sends">Pre-screen invitations sent</h3>
        <label className={css.periodSelect}>Bangkok weeks <select value={earlier ? "earlier" : "recent"} onChange={event => setEarlier(event.target.value === "earlier")}><option value="recent">Last two complete weeks</option><option value="earlier">Previous two complete weeks</option></select></label>
        {comparable && <InviteChart weeks={weeks.map(w => ({ label: w.label, sent: w.ids.length }))} onPick={index => weekButtons.current[index]?.click()} />}
        {comparable ? <div className={css.weekPair}>
          {weeks.map((w, index) => <button key={w.start} ref={el => { weekButtons.current[index] = el; }} type="button" onClick={event => inspect({ title: `Pre-screen invitations · ${w.label}`, description: "Candidates with a sent pre-screen invitation in this Bangkok week.", ids: w.ids }, event.currentTarget)}><span>{w.label}</span><strong>{w.ids.length}</strong></button>)}
          <p className={css.change}><span>Change</span><strong>{delta > 0 ? `+${delta}` : delta}</strong></p>
        </div> : <p className={css.unavailable}><strong>Comparison unavailable</strong><br/>{report.capped ? `Read limit ${PAYLOAD_ROW_CAP}` : `No send before ${weeks[0].label.split("–")[0]}`}</p>}
      </section>
    </div>
    {after}
    <dialog ref={dialog} aria-labelledby="hiring-evidence" className={css.dialog} onClose={() => opener.current?.focus()}
      onKeyDown={event => {
        if (event.key !== "Tab" || event.ctrlKey || event.metaKey) return;
        // Back is the only control. Page and arrow keys still scroll the evidence.
        event.preventDefault();
        event.currentTarget.querySelector("button")?.focus({ preventScroll: true });
      }}>
      <button className={css.back} type="button" onClick={() => dialog.current?.close()}>← Back to Overview</button>
      <h3 id="hiring-evidence">{evidence?.title}</h3><p>{evidence?.description}</p>
      {evidence?.need && capacity && <div className={css.source}>
        <strong>Capacity · {dateLabel(instant(capacity.from,0))}–{dateLabel(instant(capacity.to,0))}</strong>
        <p>{evidence.need.status === "unknown" || capacity.stale ? "Current tutor need is unknown." : `${count(evidence.need.hire, "tutor")} needed across the busy teaching periods.`} {block && <>{BUSY_BLOCKS.find(b => b.key === block.key)?.label} has {roundTo(block.booked,1)} of {roundTo(block.given,1)} available tutor hours booked per week.</>}</p>
        <p>{demand && capacity.demand ? `${count(demand.started, "student-course start")} from ${dateLabel(instant(capacity.demand.from,0))} to ${dateLabel(instant(capacity.demand.to,0))}.` : "Student demand history is unavailable."}</p>
      </div>}
      <ul>{evidence?.ids.map(id => {
        const c = candidates.get(id);
        if (!c) return null;
        const step=report.byCandidate[id];
        return <li key={id}><span><strong>{c.name}</strong> · {STAGE_LABELS[c.stage]}{evidence.wait &&
          <small>{step.importDateOnly ? "No dated stage event" : `${roundTo(step.daysInStage,1)} days · dated event ${dateLabel(new Date(+now-step.daysInStage*DAY))}`}</small>}</span><code>{id}</code></li>;
      })}</ul>
      {evidence && !evidence.ids.length && <p>No candidate records match this selection.</p>}
    </dialog>
  </div>
  </>;
}
