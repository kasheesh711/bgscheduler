"use client";

import { useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useKeptState } from "./kept-state";
import { formatInTimeZone } from "date-fns-tz";
import { BUSY_BLOCKS, type CapacityReport, type HiringNeed } from "@/lib/hiring/capacity";
import { bookingKnownAt, CLOSED_STAGES, PAYLOAD_ROW_CAP, percentile, roundTo, STUCK_RULES, type FunnelReport } from "@/lib/hiring/funnel";
import { STAGE_LABELS } from "@/lib/hiring/insights";
import { instant, localDate, shiftDate, weekStart, ZONE } from "@/lib/hiring/model";
import type { HiringData } from "./dashboard";
import css from "./overview-priorities.module.css";

const DAY = 86_400_000;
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
  return <>
  <section className={`${frame} ${css.priorities}`} aria-label="Hiring priorities">
    <div className={css.hero}>
      <header className={css.heroHead}>
        <h2 id="ov-now">Pipeline</h2>
        {report.capped && <span className={css.tag}>First {PAYLOAD_ROW_CAP}</span>}
        <p className={css.legend} aria-hidden><span><i />Open</span><span><i className={css.late} />Overdue</span>{undated > 0 && <span><i className={css.undated} />Undated</span>}</p>
        {!stalled && (gap
          ? <button type="button" className={css.heroButton} aria-label={`Check ${gap.name} staffing: ${count(gap.hire!, "tutor")} needed, ${gap.booked.length} booked`} onClick={event => inspectSubject(gap, event.currentTarget)}>Check {gap.name} <span aria-hidden>→</span></button>
          : <span className={css.calm}>No overdue</span>)}
      </header>
      <ol className={css.stages} role="list" style={{ "--cols": ordered.map(s => s === stalled ? "minmax(0,1.7fr)" : "minmax(0,1fr)").join(" ") } as CSSProperties}>
        {ordered.map(s => {
          const rest = s.ids.length - s.overdue.length - s.unknown;
          const [main, tag] = shortName(s.name);
          return <li key={s.name} data-focus={s === stalled ? "" : undefined}>
            <button type="button" className={css.stage} aria-label={label(s)} title={s.name}
              onClick={event => inspect({ title: s.name, description: "Loaded candidates currently in this stage.", ids: s.ids }, event.currentTarget)}>
              <span className={css.stageName}>{main}{tag && <small>{tag}</small>}</span>
              <b className={css.num}>{s.ids.length}</b>
              <span className={css.bar} aria-hidden style={{ "--h": s.ids.length / max } as CSSProperties}>
                <i style={{ flexGrow: rest }} /><i className={css.undated} style={{ flexGrow: s.unknown }} /><i className={css.late} style={{ flexGrow: s.overdue.length }} />
              </span>
              <span className={css.sub} aria-hidden>
                {s.overdue.length > 0 && <em>{s.overdue.length}</em>}
                {s.unknown > 0 && s.unknown < s.ids.length && <small>{s.unknown}</small>}
              </span>
            </button>
            {s === stalled && <div className={css.focus}>
              <p><span>&gt; {stalled.limit} d</span><span>median {stalled.median} d</span></p>
              <button type="button" className={css.heroButton} aria-label={`Inspect waiting candidates: ${stalled.overdue.length} in ${stalled.name} over ${stalled.limit} days`}
                onClick={event => inspect({ title: `Overdue in ${stalled.name}`, description: `Confirmed waits longer than ${stalled.limit} days in the current stage.`, ids: stalled.overdue, wait: true }, event.currentTarget)}>Inspect waiting <span aria-hidden>→</span></button>
            </div>}
          </li>;
        })}
      </ol>
    </div>
  </section>
  {children}
  <div className={`${frame} ${css.priorities}`}>
    <div className={css.panels}>
      <section className={css.panel} aria-labelledby="subject-coverage">
        <h3 id="subject-coverage">Staffing by subject</h3>
        {capacity && <p className={css.note}>Need · {dateLabel(instant(capacity.from,0))}–{dateLabel(instant(capacity.to,0))}{capacity.stale && " · stale"}</p>}
        <table><thead><tr><th>Subject</th><th>Need</th><th>Applicants</th><th>Booked</th><th>Gap</th></tr></thead><tbody>
          {subjects.map(s => <tr key={s.name} data-gap={s === gap ? "" : undefined}>
            <th scope="row"><button type="button" onClick={event => inspectSubject(s, event.currentTarget)}>{s.name}</button></th>
            <td>{s.hire ?? "Unknown"}</td>
            <td><button type="button" aria-label={`${s.name}: ${s.applicants.length} applicants`} onClick={event => inspect({ title: `${s.name} applicants`, description: "Loaded candidates who list this subject, across all stages.", ids: s.applicants }, event.currentTarget)}>{s.applicants.length}</button></td>
            <td><button type="button" aria-label={`${s.name}: ${s.booked.length} booked candidates`} onClick={event => inspectSubject(s, event.currentTarget)}>{s.booked.length}</button></td>
            <td>{s.gap ?? "–"}</td>
          </tr>)}
        </tbody></table>
      </section>
      <section className={css.panel} aria-labelledby="weekly-sends">
        <h3 id="weekly-sends">Pre-screen invitations sent</h3>
        <label className={css.periodSelect}>Bangkok weeks <select value={earlier ? "earlier" : "recent"} onChange={event => setEarlier(event.target.value === "earlier")}><option value="recent">Last two complete weeks</option><option value="earlier">Previous two complete weeks</option></select></label>
        {comparable ? <div className={css.weekPair}>
          {weeks.map(w => <button key={w.start} type="button" onClick={event => inspect({ title: `Pre-screen invitations · ${w.label}`, description: "Candidates with a sent pre-screen invitation in this Bangkok week.", ids: w.ids }, event.currentTarget)}><span>{w.label}</span><strong>{w.ids.length}</strong></button>)}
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
