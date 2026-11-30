"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import dynamic from "next/dynamic";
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
/** The most names the desktop inset draws before it measures what fits. */
const WAIT_MAX = 24;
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
      return [{ name: part.name, key: rule.key, ids: rows.map(c => c.id), overdue, unknown, median, limit: part.limit, order: ruleIndex * 10 + partIndex }];
    });
  }).sort((a,b) => b.overdue.length - a.overdue.length || b.ids.length - a.ids.length);
}

/** A stage name of 3 words or fewer, in the Hiring step words (Visit, Paper, Mock); `old` marks the old tracker flow.
 *  The full name stays in the button's accessible name and the evidence dialog. */
function shortName(name: string): { main: string; old?: boolean } {
  if (name.endsWith(" (old flow)")) return { main: name.slice(0, -" (old flow)".length), old: true };
  if (name === "Onsite booked · date unknown") return { main: "Visit undated" };
  if (name === "Onsite invited") return { main: "Visit invited" };
  if (name === "Mock teaching invited") return { main: "Mock invited" };
  if (name.startsWith("New, ")) return { main: "New", old: true };
  return { main: name };
}
/** The next step of each stage in 3 words or fewer; the full rule (STUCK_RULES `next`) stays in the table's Next action. */
const NEXT: Record<string, string> = {
  new: "Queue sends", review: "Read record", pre_screen: "Await form", onsite_invited: "Await booking", mock_invited: "Check invite",
  paper_invited: "Invite or stop", paper_booked: "Invite or stop", paper_passed: "Hire or reject", mock_booked: "Hire or reject",
};
const nextStep = (s: { key: string; name: string }) => s.name === "Visit ahead" ? "Await visit" : s.name === "Decision due" ? "Mark, decide"
  : s.key === "onsite_booked" ? "Check date" : NEXT[s.key] ?? NEXT[s.key.split(" ")[0]] ?? "–";

const PHONE = "(max-width: 760px)";
const subscribePhone = (change: () => void) => {
  const query = window.matchMedia(PHONE);
  query.addEventListener("change", change);
  return () => query.removeEventListener("change", change);
};
/** One drawing per layout (not a hidden copy for the other), so the page holds one set of nodes. */
const usePhone = () => useSyncExternalStore(subscribePhone, () => window.matchMedia(PHONE).matches, () => false);

/** Paper and sand tones on ink; orange stays "overdue", grey "undated". */
const FLOW = ["#f3efe8", "#e0d6c6", "#cdbea6", "#b9a787"]; // chart-palette: paper and sand tones on ink

/** Band thickness, in % of the river: the square root of the open count, with a 3% floor so a stage of 1 is still a
 *  line (the chart says "√ + floor"). A stage of 3 stays about a third of a stage of 25, as the square roots are. */
export const bandSize = (n: number, max: number) => Math.max(3, 78 * Math.sqrt(n / max));

/** Desktop: the river's middle line, in % of the plot, so the largest band touches the top and every band is centred on it. */
export const riverAxis = (sizes: number[]) => 2 + Math.max(0, ...sizes) / 2;
/** Phone: a band's length in % of its row's chart column (left-aligned); the right 30% stays free for the overdue figures.
 *  Desktop: the largest band takes 64% of the plot height, so the lower right holds the lit stage's waits. */
const PHONE_SCALE = 70 / 78, DESK_SCALE = 64 / 78;

/**
 * The pipeline as a river in the style of the Hiring journey sankey (funnel-chart.tsx): one short band per stage, joined
 * to the next band by a long ribbon, so the stages read as one flow. Overdue fills the band's base in orange and undated
 * sits above it in grey; an old-flow stage is a faded band with a dashed edge. Desktop runs left to right, every band
 * centred on one middle line, so the small late stages leave the lower right free for the lit stage's waits; the phone
 * runs top to bottom, each band left-aligned in its row's chart column (full width) and joined to the next row.
 */
function PipelineFlow({ stages, max, phone }: { stages: ReturnType<typeof currentStageRows>; max: number; phone: boolean }) {
  const size = (n: number) => bandSize(n, max) * (phone ? PHONE_SCALE : DESK_SCALE);
  const n = stages.length;
  const axis = riverAxis(stages.map(s => bandSize(s.ids.length, max) * DESK_SCALE));
  // Desktop: x runs along the pipeline, y across the river. The phone swaps the two.
  const at = (along: number, across: number) => phone ? `${across} ${along}` : `${along} ${across}`;
  // The band's two edges across the river: left-aligned on the phone, centred on the middle line on desktop.
  const edges = (t: number) => phone ? [0, t] : [axis - t / 2, axis + t / 2];
  // Where a band starts and ends along its slot (of 100): the rest of the slot is ribbon.
  const [from, to] = phone ? [14, 86] : [30, 70];
  const band = (s: typeof stages[number], i: number) => {
    const t = size(s.ids.length), late = (t * s.overdue.length) / s.ids.length, unknown = (t * s.unknown) / s.ids.length;
    const a = i * 100 + from, b = i * 100 + to, [lo, hi] = edges(t);
    // The part of the band between two depths, measured from its base (desktop: the lower edge; phone: the left edge).
    const part = (p: number, q: number) => phone
      ? `M${at(a, lo + p)}L${at(b, lo + p)}L${at(b, lo + q)}L${at(a, lo + q)}Z`
      : `M${at(a, hi - q)}L${at(b, hi - q)}L${at(b, hi - p)}L${at(a, hi - p)}Z`;
    return <g key={s.name}>
      <path d={part(0, t)} fill={`url(#ov-band-${phone ? "v" : "h"})`} className={shortName(s.name).old ? css.oldBand : undefined} />
      {unknown > 0 && <path d={part(late, late + unknown)} fill="var(--undated)" />}
      {late > 0 && <path d={part(0, late)} fill="var(--late)" />}
    </g>;
  };
  const ribbon = (i: number, ta: number, tb: number) => {
    const a = i * 100 + to, b = (i + 1) * 100 + from, m = (a + b) / 2;
    const [p0, p1] = edges(ta), [q0, q1] = edges(tb);
    return `M${at(a, p0)}C${at(m, p0)} ${at(m, q0)} ${at(b, q0)}L${at(b, q1)}C${at(m, q1)} ${at(m, p1)} ${at(a, p1)}Z`;
  };
  const id = phone ? "v" : "h";
  return <svg className={css.flow} viewBox={phone ? `0 0 100 ${n * 100}` : `0 0 ${n * 100} 100`} preserveAspectRatio="none" aria-hidden>
    <defs>
      {/* Depth across the river: lit edges, a darker bed, as on the sankey ribbons. */}
      <linearGradient id={`ov-river-${id}`} x1="0" x2={phone ? "1" : "0"} y1="0" y2={phone ? "0" : "1"}>
        <stop offset="0" stopColor={FLOW[1]} stopOpacity=".5" /><stop offset=".5" stopColor={FLOW[3]} stopOpacity=".3" /><stop offset="1" stopColor={FLOW[1]} stopOpacity=".45" />
      </linearGradient>
      <linearGradient id={`ov-band-${id}`} x1="0" x2={phone ? "1" : "0"} y1="0" y2={phone ? "0" : "1"}>
        <stop offset="0" stopColor={FLOW[0]} /><stop offset="1" stopColor={FLOW[2]} />
      </linearGradient>
    </defs>
    {stages.slice(1).map((s, i) => <path key={s.name} d={ribbon(i, size(stages[i].ids.length), size(s.ids.length))} fill={`url(#ov-river-${id})`} />)}
    {stages.map(band)}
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
  const phone = usePhone();
  const [litName, setLit] = useKeptState<string | null>("overview.priorities.lit", null);
  const lit = ordered.find(s => s.name === litName) ?? stalled ?? ordered[0];
  const label = (s: typeof stages[number]) => `${s.name}: ${s.ids.length} open${s.limit !== null ? `, ${s.overdue.length} over ${s.limit} days${s.unknown ? `, ${s.unknown} undated` : ""}` : ", no overdue limit"}`;
  const inspectLit = (trigger: HTMLButtonElement) => lit && inspect(lit.overdue.length
    ? { title: `Overdue in ${lit.name}`, description: `Confirmed waits longer than ${lit.limit} days in the current stage.`, ids: lit.overdue, wait: true }
    : { title: lit.name, description: "Loaded candidates currently in this stage.", ids: lit.ids, wait: lit.limit !== null }, trigger);
  // The lit stage's candidates, longest wait first: the same ids the stage filter puts in the table.
  const waiting = lit ? [...lit.ids].sort((a, b) => (report.byCandidate[b].importDateOnly ? -1 : report.byCandidate[b].daysInStage)
    - (report.byCandidate[a].importDateOnly ? -1 : report.byCandidate[a].daysInStage)) : [];
  // The phone shows the five longest waits; desktop as many full names as fit the inset (measured below).
  const [fitted, setFitted] = useState<{ name?: string; k: number }>({ k: WAIT_MAX });
  const fit = fitted.name === lit?.name ? fitted.k : WAIT_MAX;
  const setFit = (k: number) => setFitted({ name: lit?.name, k });
  const list = useRef<HTMLUListElement>(null);
  const days = (id: string) => report.byCandidate[id].importDateOnly ? "–" : `${roundTo(report.byCandidate[id].daysInStage, 1)}d`;
  const old = ordered.some(s => shortName(s.name).old);
  const warning = workerWarning(data.config.enabled, data.workerAt, now);
  const clashCount = new Set(data.visitClashes.candidateIds).size;
  // Desktop: the lit stage's waits sit in the river's lower right, over the run of last columns (at least four) that
  // leaves the largest free area under its bands and their figures. With no run that leaves 38% free, they sit under
  // the river. The inset reaches up to just under the lowest band (and figure) above it, so no empty strip remains.
  const sizes = ordered.map(s => bandSize(s.ids.length, max) * DESK_SCALE);
  const axis = riverAxis(sizes);
  const hasSub = (s: typeof stages[number]) => s.overdue.length > 0 || (s.unknown > 0 && s.unknown < s.ids.length);
  const foot = (i: number) => axis + sizes[i] / 2 + (hasSub(ordered[i]) ? 9 : 3);
  let tail = -1, litTop = 0;
  for (let i = 1, best = 0; i <= ordered.length - 4; i++) {
    const top = Math.max(...ordered.slice(i).map((_, k) => foot(i + k)));
    if (top <= 62 && (ordered.length - i) * (100 - top) > best) [tail, litTop, best] = [i, top, (ordered.length - i) * (100 - top)];
  }
  const litStyle = !phone && tail > 0 ? { gridColumn: `${tail + 1} / -1`, "--span": ordered.length - tail, "--top": `${litTop}%` } as CSSProperties : undefined;
  const shown = waiting.slice(0, phone ? 5 : litStyle ? fit : 9);
  // Fit the inset: names stay on one line in columns of their own width; drop the first name that would be cut.
  useLayoutEffect(() => {
    const ul = list.current;
    if (!ul || !litStyle) return;
    const k = ([...ul.children] as HTMLElement[]).findIndex(li => li.offsetLeft + li.offsetWidth > ul.clientWidth + 1 || li.offsetTop + li.offsetHeight > ul.clientHeight + 1);
    if (k >= 0 && k < fit) setFit(k);
  });
  useEffect(() => {
    const ul = list.current;
    if (!ul || typeof ResizeObserver === "undefined") return;
    let width = ul.clientWidth, height = ul.clientHeight;
    const watch = new ResizeObserver(() => {
      if (ul.clientWidth === width && ul.clientHeight === height) return;
      [width, height] = [ul.clientWidth, ul.clientHeight];
      setFit(WAIT_MAX);
    });
    watch.observe(ul);
    return () => watch.disconnect();
  }, [litStyle !== undefined]); // eslint-disable-line react-hooks/exhaustive-deps -- re-attach only when the inset mounts or leaves
  // Inside the stage list it is a list item, so the list holds only items.
  const LitTag = litStyle ? "li" : "div";
  const litBlock = lit && <LitTag className={css.lit} data-inside={litStyle ? "" : undefined} style={litStyle} aria-live="polite">
    <div className={css.litHead}>
      <h3 className={litStyle ? "sr-only" : css.litName}>{shortName(lit.name).main}</h3>
      {lit.limit !== null && <p className={css.figure}><b className={lit.overdue.length ? css.lateNum : undefined}>{lit.overdue.length}</b><span>{`> ${lit.limit}d`}</span></p>}
      <p className={css.figure}><b>{lit.median === null ? "–" : `${lit.median}d`}</b><span>median</span></p>
      <span className={css.tag}>{nextStep(lit)}</span>
      {waiting.length > shown.length && <button type="button" className={css.allButton} onClick={event => onShow(lit.ids, lit.name, event.currentTarget)}>
        All {waiting.length} <span aria-hidden>↓</span></button>}
      <button type="button" className={css.heroButton} aria-label={`Inspect waiting candidates: ${lit.overdue.length || lit.ids.length} in ${lit.name}${lit.overdue.length ? ` over ${lit.limit} days` : ""}`}
        onClick={event => inspectLit(event.currentTarget)}>Inspect <span aria-hidden>→</span></button>
    </div>
    <ul ref={list} className={css.waitList} aria-label={`${lit.name}: longest waits`}>
      {shown.map(id => <li key={id}><button type="button" aria-label={`${candidates.get(id)?.name}, ${days(id)} in ${lit.name}`} onClick={() => onOpen(id)}>
        <span>{candidates.get(id)?.name}</span><b>{days(id)}</b>
      </button></li>)}
    </ul>
  </LitTag>;
  const scaleTag = <span className={css.tag}>√ + floor</span>;
  // Grey is undated; a faded dashed band is the old flow; ∞ marks a stage with no overdue limit.
  const legend = <p className={css.legend}><span><i className={css.late} aria-hidden />Overdue</span>
    {undated > 0 && <span><i className={css.undated} aria-hidden />Undated</span>}
    {old && <span><i className={css.oldMark} aria-hidden />old flow</span>}{!phone && <><span><span aria-hidden>∞</span> no limit</span>{scaleTag}</>}</p>;
  return <>
  <section className={`${frame} ${css.priorities}`} aria-label="Hiring priorities">
    <div className={css.hero}>
      <header className={css.heroHead}>
        <h2 id="ov-now" className="sr-only">Pipeline</h2>
        {warning && <span className={css.alertPill} role="note" aria-label={`Worker last ran ${workerAgo(data.workerAt, now)}`}><i aria-hidden />Worker · {workerAgo(data.workerAt, now).replace(/ ago$/, "")}</span>}
        {(clashCount > 0 || data.visitClashes.stale) && <button type="button" className={css.alertButton} onClick={onPaperTest}
          aria-label={clashCount ? `${clashCount} clash${clashCount === 1 ? "" : "es"} → Paper test: ${count(clashCount, "booked visit")} clash with Wise, staff must act` : "Clash data old → Paper test: Wise data is old or missing"}>
          <span><i aria-hidden />{clashCount ? `${clashCount} clash${clashCount === 1 ? "" : "es"}` : "Clash data old"} <span aria-hidden>→</span> Paper</span></button>}
        {report.capped && <span className={css.tag}>Latest {PAYLOAD_ROW_CAP} updated</span>}
        {phone ? scaleTag : legend}
      </header>
      {/* Phone: the legend is one compact line between the header and the chart. */}
      {phone && legend}
      {/* One column (desktop) or row (phone) per stage; the drawn river sits under the buttons and lets clicks through. */}
      <ol className={css.stages} role="list" style={{ "--n": ordered.length } as CSSProperties}>
        {ordered.map((s, i) => {
          const { main } = shortName(s.name);
          // Neighbouring stages of one step share its word once: "Visit" over invited, ahead, undated; "Mock" over
          // invited, booked. The full name stays the button's accessible name.
          const quiet = s.unknown > 0 && s.unknown < s.ids.length;
          return <li key={s.name} data-focus={s === lit ? "" : undefined} style={{ "--i": i + 1 } as CSSProperties}>
            <button type="button" className={css.stage} aria-label={label(s)} aria-pressed={s === lit} onClick={() => setLit(s.name)}>
              <span className={css.stageName}>
                {main}
                {s.limit === null && (s.key === "new" || s.key.startsWith("new ") || s.key === "review") && <span className={css.noLimit} aria-hidden> ∞</span>}</span>
              <b className={css.num}>{s.ids.length}</b>
              {(s.overdue.length > 0 || quiet) && <span className={css.sub} style={phone ? undefined : { "--t": `${axis + sizes[i] / 2}%` } as CSSProperties}>
                {s.overdue.length > 0 && <em>{s.overdue.length}</em>}
                {quiet && <small><i className={css.undatedMark} />{s.unknown} undated</small>}
              </span>}
            </button>
          </li>;
        })}
        <li className={css.flowItem} aria-hidden><PipelineFlow stages={ordered} max={max} phone={phone} /></li>
        {litStyle && litBlock}
      </ol>
      {!litStyle && litBlock}
      {!stalled && gap && <button type="button" className={css.heroButton} aria-label={`Check ${gap.name} staffing: ${count(gap.hire!, "tutor")} needed, ${gap.booked.length} booked`} onClick={event => inspectSubject(gap, event.currentTarget)}>Check {gap.name} <span aria-hidden>→</span></button>}
      <div className={css.facts}>
        <span className={css.tag}>{campaignNames(data.config.seekJobs)}</span>
        <span className={css.tag}>Threshold <b>{data.config.profileThreshold}</b>/100</span>
        <span className={css.tag}>Automation {data.config.enabled ? "on" : "paused"}</span>
        <span className={css.tag}>Messages {data.config.deliveryEnabled ? "on" : "paused"}</span>
        <NotesPopover align={phone ? "end" : "start"}><ul>
          {warning && <li><b>Worker.</b> {warning}</li>}
          {clashCount > 0 && <li><b>Visit clash.</b> {count(clashCount, "booked visit")} now clash{clashCount === 1 ? "es" : ""} with a Wise class, leave or sit-in. The app did not move {clashCount === 1 ? "it" : "them"}: staff must act, in Paper test.</li>}
          <li><b>SEEK ads</b> are listed with their job numbers at the panel foot.</li>
          <li><b>Overdue</b> is a confirmed wait longer than the stage’s limit, counted from a dated stage event; an import date cannot establish stage entry. After a booked visit, the decision clock starts at the visit.</li>
          <li><b>New and In review</b> have no overdue limit. <b>Undated</b>: no dated stage event, so the wait cannot be confirmed. <b>Median</b> is the middle wait among dated candidates.</li>
          <li><b>√ + floor</b>: each band grows with the square root of its count, with a thin floor so a stage of 1 still shows; the numerals are exact.</li>
          <li><b>Old flow</b> (faded, dashed band): rows from the old tracker flow that still need a decision. <b>∞</b>: no overdue limit.</li>
          <li><b>How need and supply are measured.</b> Need is the Capacity estimate for the next four weeks of busy teaching hours. Applicants list the subject. Booked candidates have a confirmed paper booking for it and are in Onsite booked. The gap is need minus booked, down to zero. A booking still requires assessment. Subjects can overlap. A stale or unmeasured need is unknown.</li>
          <li><b>Evidence in profiles.</b> Each share divides “Met” results by all recorded results for that criterion, over the loaded profiles. <b>Subject supply</b> counts candidates who list the subject in every stage except Stopped, Hired and Rejected (it includes No reply, No booking and Soft rejected); Paper passed counts those with a recorded pass in the subject. Selecting a subject shows its records under the current table filters.</li>
          <li><b>What the invitation comparison measures.</b> Each week counts the initial pre-screen invitations marked sent for loaded candidates, in Bangkok weeks. A bulk import records when a row entered the system, so it cannot establish applications, conversions or waiting times for that week.</li>
        </ul></NotesPopover>
      </div>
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
        return <li key={id}><span><strong>{c.name}</strong> · {STAGE_LABELS[c.stage]}{evidence.wait && <small>{roundTo(step.daysInStage,1)} days · dated event {dateLabel(new Date(+now-step.daysInStage*DAY))}</small>}</span><code>{id}</code></li>;
      })}</ul>
      {evidence && !evidence.ids.length && <p>No candidate records match this selection.</p>}
    </dialog>
  </div>
  </>;
}
