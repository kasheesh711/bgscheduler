"use client";
import { useState, type CSSProperties, type DragEvent, type KeyboardEvent } from "react";
import type { CurrentFunnel, FunnelPerson, FunnelStage } from "@/lib/hiring/current-funnel";
import {
  milestones,
  matchesJourney,
  type Milestone,
  type HiringJourney,
  type JourneyFilter,
} from "@/lib/hiring/funnel-journey";
import styles from "./current-funnel.module.css";

// Stages: one warm sand hue, light to deep in pipeline order (every step at least 3:1 on the ink ground).
// Orange is kept for flags only, so no stage is orange.
export const stageColors = [
  "#f3efe8",
  "#e0d6c6",
  "#cdbea6",
  "#b9a787",
  "#a5916c",
  "#917c57",
  "#80704f",
  "#74664f",
];
export type ChartMode = "Funnel" | "Sankey" | "Mix";
export function chartSubjects(person: FunnelPerson): string[] {
  const subjects = [...new Set([...person.appliedSubjects, ...person.subjects])];
  return subjects.length ? subjects : ["Subject unknown"];
}

type ChartProps = {
  stages: CurrentFunnel["stages"];
  highlight: FunnelStage | null;
  onHighlight: (stage: FunnelStage | null) => void;
  onSelect: (stage: FunnelStage | null, subject?: string) => void;
  onDrop: (event: DragEvent, stage: FunnelStage) => void;
  /** Stages the dragged person may move to (empty when nobody is dragged). */
  eligible?: ReadonlySet<FunnelStage>;
  /** The stage that filters the candidate list. */
  selected?: FunnelStage | null;
};
/** One stage vocabulary on the Hiring screens: the step words of the Hiring header (Pre-screen, Paper, Mock, Review, Offer). */
export const STAGE_WORDS: Record<FunnelStage, string> = {
  "Application screening": "New",
  "HR call": "HR call",
  "Pre-screen": "Pre-screen",
  "Paper assessment": "Paper",
  "Human review": "Head recheck",
  "Mock teaching": "Mock",
  "Final review": "Review",
  "Offer and contract": "Offer",
};
export const MILESTONE_WORDS: Record<Milestone, string> = {
  SEEK: "SEEK",
  Subjects: "Subjects",
  Prescreen: "Pre-screen",
  Test: "Paper",
  "Human review": "Head recheck",
  Interview: "Mock",
  "Final review": "Review",
  "Offer letter": "Offer",
};
/** A stage's share of all active candidates, as shown on the funnel. */
export const stageShare = (n: number, total: number) => (total ? Number(((100 * n) / total).toFixed(1)) : 0) + "%";
const share = stageShare;
const days = (value: number | null) => value === null ? "—" : value.toFixed(1) + "d";
const spoken = (value: number | null) => value === null ? "none" : Number(value.toFixed(1)) + " days";

/** The funnel's outline through each stage's height (centred), with smooth S-curves between stages like the Sankey
 *  ribbons. `at(along, across)` places a point (the phone swaps the axes). */
function funnelPath(height: number[], at: (along: number, across: number) => string) {
  const n = height.length, mid = (i: number) => i * 100 + 50;
  // One edge, left to right (sign −1: top) or right to left (sign 1: bottom), through each stage's middle.
  const edge = (sign: number, order: number[]) => order.map((i, k) => {
    const y = 50 + (sign * height[i]) / 2;
    if (!k) return `L${at(mid(i), y)}`;
    const p = order[k - 1], y0 = 50 + (sign * height[p]) / 2, m = (mid(p) + mid(i)) / 2;
    return `C${at(m, y0)} ${at(m, y)} ${at(mid(i), y)}`;
  }).join("");
  const right = [...height.keys()], left = [...right].reverse();
  return `M${at(0, 50 - height[0] / 2)}${edge(-1, right)}L${at(n * 100, 50 - height[n - 1] / 2)}L${at(n * 100, 50 + height[n - 1] / 2)}`
    + `${edge(1, left)}L${at(0, 50 + height[0] / 2)}Z`;
}

/**
 * Funnel mode: one column per stage over one smooth shape, so no line joins a figure to its part. The shape's height at
 * a stage is the square root of its count with a floor (the panel says "√ + floor"), centred, so a stage of 2 still
 * reads and a stage of 0 keeps a thin neck (its column says 0). The stages share one gradient across the shape; the
 * phone turns it top to bottom.
 */
export function FunnelChart({ stages, highlight, onHighlight, onSelect, onDrop, eligible, selected }: ChartProps) {
  const total = stages.reduce((sum, s) => sum + s.count, 0);
  if (!total) return <div className={styles.emptyChart}>No active candidates</div>;
  const max = Math.max(...stages.map((s) => s.count));
  // √ + floor (tagged on the panel): every stage, an empty one too, keeps an 8% neck.
  const height = stages.map((s) => Math.max(8, 92 * Math.sqrt(s.count / max)));
  const n = stages.length;
  const shape = (phone: boolean) => {
    const at = (along: number, across: number) => (phone ? `${across} ${along}` : `${along} ${across}`);
    const id = phone ? "fv" : "fh";
    return <svg className={phone ? styles.funnelShapeV : styles.funnelShape} viewBox={phone ? `0 0 100 ${n * 100}` : `0 0 ${n * 100} 100`} preserveAspectRatio="none" aria-hidden="true">
      <defs>
        {/* One gradient across the stages, as the Sankey ribbons share theirs. */}
        <linearGradient id={`${id}-stages`} x1="0" x2={phone ? "0" : "1"} y1="0" y2={phone ? "1" : "0"}>
          {stages.map((_, i) => <stop key={i} offset={(i + 0.5) / n} stopColor={stageColors[i]} />)}
        </linearGradient>
        <linearGradient id={`${id}-depth`} x1="0" x2={phone ? "1" : "0"} y1="0" y2={phone ? "0" : "1"}>
          <stop offset="0" stopColor="#fff" stopOpacity=".22" /><stop offset=".45" stopColor="#fff" stopOpacity="0" /><stop offset="1" stopColor="#000" stopOpacity=".28" />
        </linearGradient>
      </defs>
      <path d={funnelPath(height, at)} fill={`url(#${id}-stages)`} />
      <path d={funnelPath(height, at)} fill={`url(#${id}-depth)`} />
      <path d={funnelPath(height.map((h) => h * 0.3), at)} fill="#fff" opacity=".1" />
    </svg>;
  };
  return (
    <div className={styles.funnelMode}>
      <div className={styles.funnelColumns} data-highlight={highlight ? "" : undefined} style={{ "--n": n } as CSSProperties}>
        {shape(false)}
        {shape(true)}
        {/* Row names for the figures under each stage. */}
        <div className={styles.funnelKey} aria-hidden="true">
          <span />
          <small className={styles.keyShare}>share</small>
          <small className={styles.keyWait}>avg wait&thinsp;·&thinsp;n</small>
          <small className={styles.keyStay}>avg stay&thinsp;·&thinsp;n</small>
        </div>
        {stages.map((b, index) => (
          <button
            type="button"
            key={b.stage}
            data-drop-stage={b.stage}
            data-eligible={eligible?.has(b.stage) ?? false}
            data-selected={highlight === b.stage}
            data-empty={b.count ? undefined : ""}
            aria-pressed={selected === b.stage}
            aria-label={`${b.stage}: ${b.count} ${b.count === 1 ? "person" : "people"}, ${share(b.count, total)}, wait ${spoken(b.current)}, stay ${spoken(b.history)}, n ${b.dated} and ${b.completed}`}
            style={{
              "--c": index + 2,
              "--color": stageColors[index],
            } as CSSProperties}
            onMouseEnter={() => onHighlight(b.stage)}
            onMouseLeave={() => onHighlight(null)}
            onFocus={() => onHighlight(b.stage)}
            onBlur={() => onHighlight(null)}
            onClick={() => onSelect(b.stage)}
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = eligible?.has(b.stage) ? "move" : "none";
            }}
            onDrop={(e) => onDrop(e, b.stage)}
          >
            <span className={styles.columnName}>{STAGE_WORDS[b.stage]}</span>
            <span className={styles.columnFigures}>
              <b>{b.count}</b>
              <small className={styles.columnShare}>{share(b.count, total)}</small>
            </span>
            <small className={`${styles.sample} ${styles.keyWait}`}>{days(b.current)}&thinsp;·&thinsp;{b.dated}</small>
            <small className={`${styles.sample} ${styles.keyStay}`}>{days(b.history)}&thinsp;·&thinsp;{b.completed}</small>
            <i className={styles.columnBar} aria-hidden="true" />
          </button>
        ))}
      </div>
      {/* The text form of the columns. The columns carry the same figures in their names, so this is hidden from
          assistive tech to avoid reading every number twice; it stays for copy, print and text tools. */}
      <table className="sr-only" aria-hidden="true">
        <caption>Active candidates by stage</caption>
        <thead>
          <tr>
            <th scope="col">Stage</th>
            <th scope="col">Candidates</th>
            <th scope="col">Share</th>
            <th scope="col">Average wait</th>
            <th scope="col">Dated waits</th>
            <th scope="col">Average stay</th>
            <th scope="col">Dated exits</th>
          </tr>
        </thead>
        <tbody>
          {stages.map((b) => (
            <tr key={b.stage}>
              <th scope="row">{b.stage}</th>
              <td>{b.count}</td>
              <td>{share(b.count, total)}</td>
              <td>{days(b.current)}</td>
              <td>{b.dated}</td>
              <td>{days(b.history)}</td>
              <td>{b.completed}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Keep each subject's color when candidate counts reorder the subjects.
// Subjects: sixteen distinct hues, no purple and no orange (orange marks flags), handed out in legend order (largest
// first) so neighbours alternate light and deep and never share a hue family; only one teal pair (Mathematics light,
// English Literature deep) and one red (Physics). Greens, olives and browns sit far apart in lightness: lime and green,
// deep olive; caramel and deep brown; gold. Every colour is at least 3:1 on the ink ground.
const subjectColors: Record<string, string> = {
  Mathematics: "#8fd3c7",
  "EFL/ESL": "#c4925e",
  "English Language": "#8fb4e8",
  Physics: "#c04f4f",
  Chemistry: "#dcef9a",
  Economics: "#4d78b8",
  "Computer Science": "#f2ecdf",
  "English Literature": "#2f8a78",
  Biology: "#f2b8c6",
  "Business Studies": "#62762a",
  Psychology: "#cfcfcf",
  History: "#7a6449",
  ICT: "#6ec0e8",
  Thai: "#5f6f8f",
  Geography: "#5fae6a",
  French: "#e3c15a",
  IELTS: "#9a9a9a",
  "Art & Design Technology": "#d9c9a3",
  "Subject unknown": "#7a7a7a",
};
const dropStages: Partial<Record<Milestone, FunnelStage>> = {
  Prescreen: "Pre-screen",
  Test: "Paper assessment",
  Interview: "Mock teaching",
  "Final review": "Final review",
  "Offer letter": "Offer and contract",
};

export function SubjectSankey({
  journeys,
  timings,
  selection,
  onSelect,
  onDrop,
  perStage = false,
}: {
  /** Mix: each stage's column fills the plot (per-stage scale); otherwise one common √ + floor scale. */
  perStage?: boolean;
  journeys: HiringJourney[];
  timings: CurrentFunnel["seekTimings"];
  selection: JourneyFilter | null;
  onSelect: (filter: JourneyFilter | null) => void;
  onDrop: ChartProps["onDrop"];
}) {
  const [hover, setHover] = useState<string | null>(null);
  const [inspect, setInspect] = useState("");
  function trace(subject: string | null, detail = "") {
    setHover(subject);
    setInspect(detail);
  }
  const allSubjects = [...new Set(journeys.flatMap((j) => j.subjects))]
    .map((name) => {
      const members = journeys.filter((j) => j.subjects.includes(name));
      return { name, members, weight: members.reduce((sum, j) => sum + 1 / j.subjects.length, 0) };
    })
    // Legend and lanes by head count, largest first.
    .sort((a, b) => b.members.length - a.members.length || b.weight - a.weight || a.name.localeCompare(b.name));
  const focusedSubject = selection?.subject;
  const subjects = focusedSubject ? allSubjects.filter((s) => s.name === focusedSubject) : allSubjects;
  const stageTimes = timings.find((group) => group.subject === (focusedSubject ?? null))?.stages;
  const hrCall = stageTimes?.find((s) => s.stage === "HR call");
  const cohort = focusedSubject ? (subjects[0]?.members ?? []) : journeys;
  const share = (j: HiringJourney) => (focusedSubject ? 1 : 1 / j.subjects.length);
  const total = cohort.length,
    gap = 1.2;
  const mainHeight = 75 + Math.max(0, subjects.length - 1) * gap + 12;
  const scale = 75 / Math.max(total, 1);
  // One common scale (tagged "√ + floor"): a column of m people is 75 × (0.2 + 0.8 √(m / total)) tall, centred, so 954
  // narrows to 15 at a glance and the last stages keep a band, not a thread. Mix (tagged "per-stage scale") fills each
  // column to the plot height to show its subject mix. A ribbon tapers between its two columns' scales.
  const heightOf = (m: number) => (perStage ? 75 : 75 * (0.2 + 0.8 * Math.sqrt(m / Math.max(total, 1))));
  const scaleOf = (m: number) => (m ? heightOf(m) / m : scale);
  const countAt = (label: Milestone) => cohort.filter((j) => matchesJourney(j, { subject: focusedSubject, to: label })).length;
  // Head recheck is a side branch, drawn on the Paper column's scale, so its 2 people stay a thin line beside the
  // ribbons they left.
  const reviewScale = scaleOf(countAt("Test"));
  // Lane gaps shrink with a column's height, so a short column reads as one dense band, not threads.
  const gapOf = (height: number) => (height ? gap : 0);
  const reviewGroups = subjects
    .map((s) => s.members.filter((j) => matchesJourney(j, { subject: s.name, to: "Human review" })))
    .filter((group) => group.length);
  const reviewHeight =
    reviewGroups.reduce((sum, group) => sum + group.reduce((n, j) => n + reviewScale * share(j), 0), 0) +
    Math.max(0, reviewGroups.length - 1) * 0.6;
  const initialExits = cohort.filter((j) => j.scoreExit);
  const held = initialExits.filter((j) => j.scoreExit!.held).length;
  const returned = initialExits.filter((j) => j.scoreExit!.returned).length;
  const cutoffs = [...new Set(initialExits.map((j) => j.scoreExit!.cutoff).filter((n) => n !== null))];
  const exitHeight = held * scale;
  // Room under the recheck branch for its label, so the branch never crosses it.
  const plotHeight = mainHeight + Math.max(reviewHeight + (reviewHeight ? 16 : 0), exitHeight) + (reviewHeight || exitHeight ? 8 : 0);
  const x = milestones.map((_, i) => 3 + (i * 92) / (milestones.length - 1));
  const columns = milestones.map((label, i) => {
    const members = cohort.filter((j) => matchesJourney(j, { subject: focusedSubject, to: label }));
    const lanes = subjects.map((s) => {
      const people = s.members.filter((j) => matchesJourney(j, { subject: s.name, to: label }));
      return {
        subject: s.name,
        people,
        weight: people.reduce((sum, j) => sum + share(j), 0),
        color: subjectColors[s.name] ?? "#8a8a8a",
        y: 0,
        incoming: 0,
        outgoing: 0,
      };
    });
    const visible = lanes.filter((l) => l.people.length);
    const k = label === "SEEK" ? scale : label === "Human review" ? reviewScale : scaleOf(members.length);
    const g = label === "SEEK" ? gap : label === "Human review" ? 0.6 : gapOf(members.length * k);
    const size = visible.reduce((sum, l) => sum + l.weight * k, 0) + Math.max(0, visible.length - 1) * g;
    let y = label === "Human review" ? mainHeight + 4 : (mainHeight - size) / 2;
    for (const lane of visible) {
      lane.y = y;
      y += lane.weight * k + g;
    }
    // The column's foot: the recheck branch leaves and rejoins here, under every ribbon.
    const foot = y - g;
    const stage = label === "SEEK" ? "Application screening" : label === "Human review" ? label : dropStages[label];
    const timing = stageTimes?.find((s) => s.stage === stage);
    return { label, x: x[i], members, lanes, timing, k, foot, branch: 0 };
  });
  const originY = (mainHeight - total * scale) / 2;
  const outgoingSeek = originY + (total - held) * scale;
  const edges = columns.flatMap((from, i) => {
    const next: Milestone[] =
      from.label === "Prescreen"
        ? ["Test", "Interview"]
        : from.label === "Test"
          ? ["Interview", "Human review"]
          : milestones.slice(i + 1, i + 2);
    return next.flatMap((label) => {
      const to = columns[milestones.indexOf(label)];
      if (!to) return [];
      return from.lanes.flatMap((a, index) => {
        const filter = { subject: a.subject, from: from.label, to: to.label };
        const people = a.people.filter((j) => matchesJourney(j, filter));
        if (!people.length) return [];
        const b = to.lanes[index],
          weight = people.reduce((sum, j) => sum + share(j), 0),
          size = weight * from.k,
          sizeTo = weight * to.k;
        // The recheck branch runs along the bottom edge: it leaves Paper's foot and rejoins at Mock's foot.
        const toRecheck = to.label === "Human review", fromRecheck = from.label === "Human review";
        const start =
            from.label === "SEEK"
              ? originY + to.lanes.slice(0, index).reduce((sum, lane) => sum + lane.weight * scale, 0)
              : toRecheck ? from.foot + 0.6 + from.branch : a.y + a.outgoing,
          end = fromRecheck ? to.foot + 0.6 + to.branch : b.y + b.incoming;
        if (toRecheck) from.branch += size;
        else a.outgoing += size;
        if (fromRecheck) to.branch += sizeTo;
        else b.incoming += sizeTo;
        const left = from.x + 0.65,
          right = to.x - 0.65,
          middle = (left + right) / 2;
        // A paper waiver bypasses the test node.
        const waiver = from.label === "Prescreen" && to.label === "Interview";
        const lift = waiver ? Math.max(start, end) + gap : 0;
        const path = `M${left} ${start} C${middle} ${start - lift} ${middle} ${end - lift} ${right} ${end} v${sizeTo} C${middle} ${end + sizeTo - lift} ${middle} ${start + size - lift} ${left} ${start + size} Z`;
        const description = `${a.subject} · ${MILESTONE_WORDS[from.label]} → ${MILESTONE_WORDS[to.label]} · ${people.length} ${people.length === 1 ? "candidate" : "candidates"}${waiver ? " · Paper waived" : ""}`;
        return [
          {
            description,
            filter,
            people,
            size: Math.max(size, sizeTo),
            path,
            waiver,
            markerX: middle,
            markerY: (start + end) / 2 - 0.75 * lift,
          },
        ];
      });
    });
  });
  const waiver = edges.filter((e) => e.waiver).sort((a, b) => b.size - a.size)[0];
  const activeSubject = hover ?? selection?.subject;
  const waiting = cohort.filter((j) =>
    matchesJourney(j, { to: "Human review", subject: focusedSubject, pending: true }),
  ).length;
  function choose(filter: JourneyFilter) {
    const same =
      filter.subject === selection?.subject &&
      filter.from === selection?.from &&
      filter.to === selection?.to &&
      filter.pending === selection?.pending &&
      filter.scoreExit === selection?.scoreExit;
    onSelect(same ? null : filter);
  }
  // Phone: a band's width is its column's height on the wide chart's scale; the ribbon between two centred bands.
  const phoneWidth = (col: { members: unknown[]; k: number }) => Math.max(2, Math.min(100, (100 * col.members.length * col.k) / 75));
  const phoneJoin = (a: number, b: number) =>
    `M${50 - a / 2} 0C${50 - a / 2} 50 ${50 - b / 2} 50 ${50 - b / 2} 100L${50 + b / 2} 100C${50 + b / 2} 50 ${50 + a / 2} 50 ${50 + a / 2} 0Z`;
  const dropProps = (label: Milestone) => {
    const stage = dropStages[label];
    return stage
      ? {
          "data-drop-stage": stage,
          onDragOver: (e: DragEvent) => e.preventDefault(),
          onDrop: (e: DragEvent) => onDrop(e, stage),
        }
      : {};
  };
  const draw = (orientation: string) => {
    const phone = orientation === "phone";
    // On the phone each mark is drawing only.
    const control = (label: string, filter: JourneyFilter, drop: Milestone, subject: string | null | undefined) => phone ? {} : {
      role: "button",
      tabIndex: 0,
      "aria-label": label,
      onMouseEnter: () => trace(subject ?? null, label),
      onFocus: () => trace(subject ?? null, label),
      onBlur: () => trace(null),
      onClick: () => choose(filter),
      onKeyDown: (k: KeyboardEvent) => {
        if (k.key === "Enter" || k.key === " ") {
          k.preventDefault();
          choose(filter);
        }
      },
      ...dropProps(drop),
    };
    return (
    <>
      <defs>
        {subjects.map((s, i) => (
          <linearGradient key={s.name} id={orientation + "-strand-" + i} x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" stopColor={subjectColors[s.name] ?? "#8a8a8a"} stopOpacity=".96" />
            <stop offset=".48" stopColor={subjectColors[s.name] ?? "#8a8a8a"} stopOpacity=".68" />
            <stop offset="1" stopColor={subjectColors[s.name] ?? "#8a8a8a"} stopOpacity=".94" />
          </linearGradient>
        ))}
      </defs>
      {/* The phone draws the same shape without controls: its stage rows, subject list and tool buttons filter instead,
          as 44 px targets. */}
      {!phone && edges
        .filter((e) => e.size / plotHeight < 0.015)
        .map((e) => (
          <path
            key={"hit-" + e.description}
            d={e.path}
            fill="transparent"
            stroke="transparent"
            strokeWidth={12}
            vectorEffect="non-scaling-stroke"
            aria-hidden="true"
            onClick={() => choose(e.filter)}
            onMouseEnter={() => trace(e.filter.subject, e.description)}
            {...dropProps(e.filter.to)}
          />
        ))}
      {edges.map((e) => {
        const label = e.description;
        return (
          <path
            key={label}
            d={e.path}
            fill={
              "url(#" +
              orientation +
              "-strand-" +
              subjects.findIndex((s) => s.name === e.filter.subject) +
              ")"
            }
            opacity={!activeSubject || activeSubject === e.filter.subject ? 1 : 0.15}
            stroke={e.size / plotHeight < 0.005 ? subjectColors[e.filter.subject] : undefined}
            strokeWidth={1.3}
            vectorEffect="non-scaling-stroke"
            data-weight={e.size / scale}
            {...control(label, e.filter, e.filter.to, e.filter.subject)}
          >
            {!phone && <title>{label}</title>}
          </path>
        );
      })}
      {total > 0 && (
        <rect
          x={x[0] - 0.65}
          width="1.3"
          y={originY}
          height={total * scale}
          fill="#faf8f4"
          {...control(`SEEK intake · ${total} candidates`, { subject: focusedSubject, to: "SEEK" }, "SEEK", null)}
        />
      )}
      {held > 0 && (
        <g
          {...control(`Still filtered at intake · ${held} candidates`, { subject: focusedSubject, scoreExit: "held" }, "SEEK", null)}
        >
          <path
            d={`M${x[0] + 0.65} ${outgoingSeek} C9 ${outgoingSeek} 9 ${mainHeight} ${x[1] - 0.65} ${mainHeight} v${exitHeight} C9 ${mainHeight + exitHeight} 9 ${outgoingSeek + exitHeight} ${x[0] + 0.65} ${outgoingSeek + exitHeight} Z`}
            fill="#77726b"
            stroke="#d6d0c5"
            strokeDasharray="3 3"
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
          />
          <rect x={x[1] - 0.65} y={mainHeight} width="1.3" height={exitHeight} fill="#a39d94" />
          {!phone && <title>{`${held} still filtered at intake`}</title>}
        </g>
      )}
      {columns.map((col) => (
        <g key={col.label}>
          <line
            x1={col.x}
            x2={col.x}
            y1="0"
            y2={plotHeight}
            stroke="#3a3a3a"
            vectorEffect="non-scaling-stroke"
            strokeDasharray="2 5"
          />
          {col.label !== "SEEK" &&
            col.lanes
              .filter((l) => l.weight > 0)
              .map((l) => {
                const label = `${l.subject} · ${MILESTONE_WORDS[col.label]} · ${l.people.length}`;
                return (
                  <rect
                    key={l.subject}
                    x={col.x - 0.65}
                    y={l.y}
                    width={1.3}
                    height={l.weight * col.k}
                    rx=".3"
                    fill={l.color}
                    opacity={!activeSubject || activeSubject === l.subject ? 1 : 0.24}
                    {...control(label, { subject: l.subject, to: col.label }, col.label, l.subject)}
                  >
                    {!phone && <title>{label}</title>}
                  </rect>
                );
              })}
        </g>
      ))}
    </>
    );
  };
  return (
    <div className={styles.journey} onMouseLeave={() => trace(null)}>
      <div className={styles.journeyHeaders}>
        {/* Row names for the stage figures: the same box as a stage, with only its times shown. */}
        <div className={styles.timingKey} aria-hidden="true">
          <span>SEEK</span>
          <b />
          <small className={styles.nodeTimes}>
            <strong>avg wait</strong>
            <i> / </i>
            <strong>avg stay</strong>
            <span>n</span>
          </small>
          {/* The phone's column heads for the three figures beside each stage. */}
          <small className={styles.phoneKey}><span>wait</span><span>stay</span><span>n</span></small>
        </div>
        {columns.map((col) => (
          <button
            type="button"
            key={col.label}
            style={
              {
                "--col": col.x + "%",
                "--row": 4 + ((col.x - x[0]) * 90) / (x.at(-1)! - x[0]) + "%",
              } as CSSProperties
            }
            data-review={col.label === "Human review"}
            data-source={col.label === "SEEK" || col.label === "Subjects" ? "" : undefined}
            aria-label={
              MILESTONE_WORDS[col.label] +
              " · " +
              col.members.length +
              (col.members.length === 1 ? " candidate" : " candidates")
            }
            aria-describedby={col.timing ? `stage-timing-${col.x}` : undefined}
            onClick={() => choose({ subject: selection?.subject, to: col.label })}
            {...dropProps(col.label)}
          >
            <span>{MILESTONE_WORDS[col.label]}</span>
            <b>{col.members.length}</b>
            {col.timing && (
              <small className={styles.nodeTimes} id={`stage-timing-${col.x}`}>
                <strong><em>avg wait </em>{days(col.timing.current)}</strong>
                <i> / </i>
                <strong><em>avg stay </em>{days(col.timing.history)}</strong>
                <span aria-label={`n ${col.timing.dated} dated waits and ${col.timing.completed} dated exits in the past 12 weeks`}><em>n </em>{col.timing.dated}&thinsp;·&thinsp;{col.timing.completed}</span>
              </small>
            )}
          </button>
        ))}
      </div>
      <div
        className={styles.journeyBody}
        data-dense={subjects.length > 7}
        style={{ "--subject-rows": subjects.length } as CSSProperties}
      >
        <svg
          className={styles.horizontalJourney}
          viewBox={`0 0 100 ${plotHeight}`}
          preserveAspectRatio="none"
          role="group"
          aria-label="Hiring journey by subject"
        >
          {draw("desktop")}
        </svg>

        {waiver && (
          <button
            type="button"
            className={styles.waiverTag}
            style={{
              left: waiver.markerX + "%",
              top: Math.max(2, (waiver.markerY / plotHeight) * 100) + "%",
            }}
            onClick={() => choose({ from: "Prescreen", to: "Interview" })}
          >
            Paper waived
          </button>
        )}
        {reviewHeight > 0 && (
          <button
            className={styles.reviewTag}
            type="button"
            style={{
              left: columns[milestones.indexOf("Human review")].x + "%",
              top: ((mainHeight + 4 + reviewHeight + 3) / plotHeight) * 100 + "%",
            }}
            onClick={() =>
              choose({ subject: focusedSubject, to: "Human review", pending: waiting > 0 || undefined })
            }
          >
            Head recheck{waiting ? " · " + waiting + " waiting" : ""}
          </button>
        )}
        {held > 0 && (
          <button
            type="button"
            className={styles.scoreTag}
            style={{ left: x[1] + 2 + "%", top: ((mainHeight + exitHeight / 2) / plotHeight) * 100 + "%" }}
            onClick={() => choose({ subject: focusedSubject, scoreExit: "held" })}
          >
            Below cutoff · {held}
          </button>
        )}
        <div
          className={styles.subjectKey}
          role="group"
          aria-label="SEEK candidates by subject"
        >
          {subjects.map((s) => (
            <button
              type="button"
              className={styles.journeySubject}
              key={s.name}
              style={{ "--subject-color": subjectColors[s.name] ?? "#8a8a8a" } as CSSProperties}
              aria-pressed={selection?.subject === s.name && !selection.from && !selection.to}
              onClick={() => choose({ subject: s.name })}
              onMouseEnter={() => trace(s.name)}
              onMouseLeave={() => trace(null)}
              onFocus={() => trace(s.name)}
              onBlur={() => trace(null)}
            >
              <i aria-hidden="true" />
              <span>{s.name}</span>
              <b>{s.members.length}</b>
            </button>
          ))}
        </div>
        <div className={styles.chartReadout}>
          {inspect ||
            (selection
              ? [
                  selection.subject,
                  selection.scoreExit ? "Intake score" : null,
                  [selection.from, selection.to].filter(Boolean).join(" → "),
                ]
                  .filter(Boolean)
                  .join(" · ")
              : "")}
        </div>
      </div>
      {/* Phone: one row per stage: its name and wait · stay · n, the "reached" count, and a centred band of the subject mix
          of the people who reached it, as wide as its column is tall in the wide chart. A row filters the list. */}
      <ol className={styles.phoneRows} role="list" aria-label="Hiring journey by stage">
        <li className={styles.phoneRowsKey} aria-hidden="true"><span /><small><span>wait</span><span>stay</span><span>n</span></small><small>reached</small></li>
        {columns.map((col, i) => (
          <li key={col.label}>
            <button type="button" data-review={col.label === "Human review"} data-source={col.label === "SEEK" || col.label === "Subjects" ? "" : undefined}
              aria-label={`${MILESTONE_WORDS[col.label]} · ${col.members.length} reached${col.timing ? `, average wait ${days(col.timing.current)}, average stay ${days(col.timing.history)}, n ${col.timing.dated} and ${col.timing.completed}` : ""}`}
              onClick={() => choose({ subject: selection?.subject, to: col.label })}>
              {/* The ribbon from the stage above: its band's width to this band's width, behind this row's figures. */}
              {i > 0 && <svg className={styles.phoneJoin} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                <path d={col.label === "Human review"
                  // The main flow runs past the recheck branch: Paper's band to Mock's, behind the recheck row.
                  ? phoneJoin(phoneWidth(columns[i - 1]), phoneWidth(columns[i + 1] ?? col))
                  : phoneJoin(phoneWidth(columns[i - 1].label === "Human review" ? col : columns[i - 1]), phoneWidth(col))} />
              </svg>}
              <span>{MILESTONE_WORDS[col.label]}</span>
              <small>{col.timing ? <><span>{days(col.timing.current)}</span><span>{days(col.timing.history)}</span><span>{col.timing.dated}&thinsp;·&thinsp;{col.timing.completed}</span></> : null}</small>
              <b>{col.members.length}</b>
              {/* The band's width is the column's height on the same scale as the wide chart, centred: a vertical funnel. */}
              <i className={styles.phoneBar} style={{ width: `${phoneWidth(col)}%` }}>{col.lanes.filter((l) => l.weight > 0).map((l) =>
                <i key={l.subject} style={{ flexGrow: l.weight, background: l.color }} />)}</i>
            </button>
          </li>
        ))}
      </ol>
      <div className={styles.panelFoot}>
      <div className={styles.intakeStats} role="group" aria-label="SEEK intake scoring">
        <button
          type="button"
          aria-pressed={selection?.scoreExit === "initial"}
          onClick={() => choose({ subject: focusedSubject, scoreExit: "initial" })}
        >
          <b>{initialExits.length}</b> initially filtered{" "}
          <span className={styles.share}>{total ? ((100 * initialExits.length) / total).toFixed(1) : "0"}%</span>
        </button>
        <button
          type="button"
          aria-pressed={selection?.scoreExit === "held"}
          onClick={() => choose({ subject: focusedSubject, scoreExit: "held" })}
        >
          <b>{held}</b> still filtered
        </button>
        <button
          type="button"
          aria-pressed={selection?.scoreExit === "returned"}
          onClick={() => choose({ subject: focusedSubject, scoreExit: "returned" })}
        >
          <b>{returned}</b> returned
        </button>
        {cutoffs.length === 1 && <span>Cutoff <b>{cutoffs[0]}</b>/100</span>}
        {hrCall && (hrCall.dated > 0 || hrCall.completed > 0) && (
          <span aria-label={`HR call before pre-screen: average wait ${days(hrCall.current)} from ${hrCall.dated} dated waits, average stay ${days(hrCall.history)} from ${hrCall.completed} dated exits`}>
            HR call <b>{days(hrCall.current)}</b> / <b>{days(hrCall.history)}</b> <small>n {hrCall.dated} · {hrCall.completed}</small>
          </span>
        )}
      </div>
      <div className={styles.chartFooter}>
        <div className={styles.mobileChartTools}>
          <select
            style={{
              borderInlineStart: "4px solid " + (subjectColors[selection?.subject ?? ""] ?? "#8a8a8a"),
            }}
            className={styles.mobileSubject}
            aria-label="Filter hiring journey by subject"
            value={selection?.subject ?? ""}
            onChange={(e) => onSelect(e.target.value ? { subject: e.target.value } : null)}
          >
            <option value="">All subjects</option>
            {allSubjects.map((s) => (
              <option key={s.name}>{s.name}</option>
            ))}
          </select>
          {waiver && (
            <button
              type="button"
              className={styles.mobileWaiver}
              aria-pressed={selection?.from === "Prescreen" && selection?.to === "Interview"}
              onClick={() => choose({ subject: selection?.subject, from: "Prescreen", to: "Interview" })}
            >
              Paper waived
            </button>
          )}
          {held > 0 && (
            <button
              type="button"
              className={styles.mobileReview}
              aria-pressed={selection?.scoreExit === "held"}
              onClick={() => choose({ subject: focusedSubject, scoreExit: "held" })}
            >
              Below cutoff · {held}
            </button>
          )}
          {reviewHeight > 0 && (
            <button
              type="button"
              className={styles.mobileReview}
              aria-pressed={selection?.to === "Human review"}
              onClick={() => choose({ subject: selection?.subject, to: "Human review" })}
            >
              Head recheck
            </button>
          )}
        </div>
      </div>
      </div>
    </div>
  );
}
