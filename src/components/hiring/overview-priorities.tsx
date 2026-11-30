"use client";

import { useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { useKeptState } from "./kept-state";
import { formatInTimeZone } from "date-fns-tz";
import { BUSY_BLOCKS, type CapacityReport, type HiringNeed } from "@/lib/hiring/capacity";
import { bookingKnownAt, CLOSED_STAGES, PAYLOAD_ROW_CAP, percentile, roundTo, STUCK_RULES, type FunnelReport } from "@/lib/hiring/funnel";
import { STAGE_LABELS } from "@/lib/hiring/insights";
import { instant, localDate, shiftDate, weekStart, ZONE } from "@/lib/hiring/model";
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
      const dated = rows.filter(c => timed && !report.byCandidate[c.id].importDateOnly && (rule.key !== "onsite_booked" || visited.has(c.id)));
      const overdue = dated.filter(c => report.byCandidate[c.id].stuck).map(c => c.id);
      const unknown = timed ? rows.length - dated.length : 0;
      const median = dated.length ? roundTo(percentile(dated.map(c => report.byCandidate[c.id].daysInStage), .5), 1) : null;
      // `order` is the pipeline order, for drawing; the list itself stays sorted by overdue count.
      return [{ name: part.name, ids: rows.map(c => c.id), overdue, unknown, median, limit: part.limit, order: ruleIndex * 10 + partIndex }];
    });
  }).sort((a,b) => b.overdue.length - a.overdue.length || b.ids.length - a.ids.length);
}

/** A stage name of 3 words or fewer for the chart, and a small tag; the full name stays in the button's name and title. */
function shortName(name: string): [string, string?] {
  if (name.endsWith(" (old flow)")) return [name.slice(0, -" (old flow)".length), "old"];
  if (name === "Onsite booked · date unknown") return ["Onsite booked", "no date"];
  if (name === "Mock teaching invited") return ["Mock invited"];
  if (name.startsWith("New, ")) return ["New", name.slice(5)];
  return [name];
}

/** Lavender ramp from the Hiring journey's stage colours; amber stays "overdue", grey "undated". */
const FLOW = ["#968aff", "#898af6", "#b998ee", "#cb84dd"]; // chart-palette

/**
 * Hand-drawn flow in the style of the Hiring journey funnel (funnel-chart.tsx): one band per stage, its thickness in
 * proportion to the open count (never tapered) with a floor of 3 units of 100, so a stage of 1 to 3 candidates still shows;
 * the numeral above each band is the exact count. Ribbons join neighbours in pipeline order. Overdue fills the band's base in amber,
 * undated sits above it in grey. Desktop draws stages left to right, the phone top to bottom.
 */
function PipelineFlow({ stages, max, stalled }: { stages: ReturnType<typeof currentStageRows>; max: number; stalled?: ReturnType<typeof currentStageRows>[number] }) {
  const size = (n: number) => Math.max(3, (88 * n) / max);
  const band = (s: typeof stages[number], i: number, across: (from: number, to: number) => string) => {
    const t = size(s.ids.length), late = (t * s.overdue.length) / s.ids.length, unknown = (t * s.unknown) / s.ids.length;
    // `across(from, to)` draws the part of the band between two depths, measured from its base.
    return <g key={s.name} opacity={stalled && s !== stalled ? .82 : 1}>
      <path d={across(0, t)} fill={FLOW[i % FLOW.length]} />
      {unknown > 0 && <path d={across(late, late + unknown)} fill="var(--undated)" />}
      {late > 0 && <path d={across(0, late)} fill="var(--late)" />}
    </g>;
  };
  const ribbons = (link: (i: number, a: number, b: number) => string) => stages.slice(1).map((s, i) =>
    <path key={s.name} d={link(i, size(stages[i].ids.length) / 2, size(s.ids.length) / 2)} fill={FLOW[i % FLOW.length]} opacity=".3" />);
  const n = stages.length;
  return <>
    {/* Desktop: each stage's overdue (amber) and undated (grey) counts sit just under its band. */}
    <div className={`${css.flowLabels} ${css.wideOnly}`}>
      {stages.map((s, i) => (s.overdue.length > 0 || (s.unknown > 0 && s.unknown < s.ids.length)) &&
        <span key={s.name} style={{ left: `${(i + .5) * 100 / n}%`, top: `${50 + size(s.ids.length) / 2}%` }}>
          {s.overdue.length > 0 && <em>{s.overdue.length}</em>}
          {s.unknown > 0 && s.unknown < s.ids.length && <small><i className={css.undatedMark} />{s.unknown}</small>}
        </span>)}
    </div>
    <svg className={`${css.flow} ${css.wideOnly}`} viewBox={`0 0 ${n * 100} 100`} preserveAspectRatio="none" aria-hidden>
      {ribbons((i, a, b) => {
        const x0 = i * 100 + 66, x1 = (i + 1) * 100 + 34, m = (x0 + x1) / 2;
        return `M${x0} ${50 - a}C${m} ${50 - a} ${m} ${50 - b} ${x1} ${50 - b}L${x1} ${50 + b}C${m} ${50 + b} ${m} ${50 + a} ${x0} ${50 + a}Z`;
      })}
      {stages.map((s, i) => band(s, i, (from, to) => {
        const t = size(s.ids.length), x = i * 100 + 34;
        return `M${x} ${50 + t / 2 - to}H${x + 32}V${50 + t / 2 - from}H${x}Z`;
      }))}
    </svg>
    <svg className={`${css.flow} ${css.phoneOnly}`} viewBox={`0 0 100 ${n * 100}`} preserveAspectRatio="none" aria-hidden>
      {ribbons((i, a, b) => {
        const y0 = i * 100 + 72, y1 = (i + 1) * 100 + 28, m = (y0 + y1) / 2;
        return `M${50 - a} ${y0}C${50 - a} ${m} ${50 - b} ${m} ${50 - b} ${y1}H${50 + b}C${50 + b} ${m} ${50 + a} ${m} ${50 + a} ${y0}Z`;
      })}
      {stages.map((s, i) => band(s, i, (from, to) => {
        const t = size(s.ids.length), y = i * 100 + 28;
        return `M${50 - t / 2 + from} ${y}H${50 - t / 2 + to}V${y + 44}H${50 - t / 2 + from}Z`;
      }))}
    </svg>
  </>;
}

const count = (n: number, singular: string) => `${n} ${singular}${n === 1 ? "" : "s"}`;

export function OverviewPriorities({ data, capacity, report, now, stages, frame, after, children }: {
  data: HiringData;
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
  const undated = stages.reduce((sum,s) => sum+s.unknown, 0);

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
  const label = (s: typeof stages[number]) => `${s.name}: ${s.ids.length} open${s.limit !== null ? `, ${s.overdue.length} over ${s.limit} days${s.unknown ? `, ${s.unknown} undated` : ""}` : ""}`;
  const inspectStalled = (trigger: HTMLButtonElement) => stalled && inspect({ title: `Overdue in ${stalled.name}`, description: `Confirmed waits longer than ${stalled.limit} days in the current stage.`, ids: stalled.overdue, wait: true }, trigger);
  const focus = (where: string) => stalled && <div className={`${css.focus} ${where}`}>
    <p><span className={css.focusName}>{shortName(stalled.name)[0]}</span><span>{`> ${stalled.limit}d`}</span><span>{`${stalled.median}d median`}</span></p>
    <button type="button" className={css.heroButton} aria-label={`Inspect waiting candidates: ${stalled.overdue.length} in ${stalled.name} over ${stalled.limit} days`}
      onClick={event => inspectStalled(event.currentTarget)}>Inspect waiting <span aria-hidden>→</span></button>
  </div>;
  return <>
  <section className={`${frame} ${css.priorities}`} aria-label="Hiring priorities">
    <div className={css.hero}>
      <header className={css.heroHead}>
        <h2 id="ov-now">Pipeline</h2>
        {report.capped && <span className={css.tag} title={`Only the ${PAYLOAD_ROW_CAP} most recently updated candidates are loaded; counts can be low.`}>Latest {PAYLOAD_ROW_CAP} updated</span>}
        <p className={css.legend} aria-hidden><span><i className={css.late} />Overdue</span>{undated > 0 && <span><i className={css.undated} />Undated</span>}</p>
        {!stalled && (gap
          ? <button type="button" className={css.heroButton} aria-label={`Check ${gap.name} staffing: ${count(gap.hire!, "tutor")} needed, ${gap.booked.length} booked`} onClick={event => inspectSubject(gap, event.currentTarget)}>Check {gap.name} <span aria-hidden>→</span></button>
          : <span className={css.calm}>No overdue</span>)}
      </header>
      {focus(css.phoneOnly)}
      {/* One column (desktop) or row (phone) per stage; the drawn flow sits under the buttons and lets clicks through. */}
      <ol className={css.stages} role="list" style={{ "--n": ordered.length } as CSSProperties}>
        {ordered.map((s, i) => {
          const [main, tag] = shortName(s.name);
          return <li key={s.name} data-focus={s === stalled ? "" : undefined} style={{ "--i": i + 1 } as CSSProperties}>
            <button type="button" className={css.stage} aria-label={label(s)} title={s.name}
              onClick={event => inspect({ title: s.name, description: "Loaded candidates currently in this stage.", ids: s.ids }, event.currentTarget)}>
              <span className={css.stageName}>{main}{tag && <small>{tag}</small>}</span>
              <b className={css.num}>{s.ids.length}</b>
              <span className={css.sub} aria-hidden>
                {s.overdue.length > 0 && <em>{s.overdue.length}</em>}
                {s.unknown > 0 && s.unknown < s.ids.length && <small><i className={css.undatedMark} />{s.unknown}</small>}
              </span>
            </button>
            {s === stalled && focus(css.wideOnly)}
          </li>;
        })}
        <li className={css.flowItem} aria-hidden><PipelineFlow stages={ordered} max={max} stalled={stalled} /></li>
      </ol>
    </div>
  </section>
  {children}
  <div className={`${frame} ${css.priorities}`}>
    <div className={css.panels}>
      <section className={css.panel} aria-labelledby="subject-coverage">
        <h3 id="subject-coverage">Staffing by subject</h3>
        <p className={css.note}>{capacity ? <>Need · {dateLabel(instant(capacity.from,0))}–{dateLabel(instant(capacity.to,0))}{capacity.stale && " · capacity stale"}</> : "Capacity unavailable"}</p>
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
        return <li key={id}><span><strong>{c.name}</strong> · {STAGE_LABELS[c.stage]}{evidence.wait && <small>{roundTo(step.daysInStage,1)} days · dated event {dateLabel(new Date(+now-step.daysInStage*DAY))}</small>}</span><code>{id}</code></li>;
      })}</ul>
      {evidence && !evidence.ids.length && <p>No candidate records match this selection.</p>}
    </dialog>
  </div>
  </>;
}
