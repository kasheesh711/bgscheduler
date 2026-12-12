"use client";

import { memo, useDeferredValue, useEffect, useMemo, useRef } from "react";
import { ArrowUpDown, FileText, ListFilter } from "lucide-react";
import { useKeptState } from "./kept-state";
import { STUCK_RULES, type FunnelReport } from "@/lib/hiring/funnel";
import { ACTIVE_STAGES, CRITERIA, RESULTS, STAGE_LABELS } from "@/lib/hiring/insights";
import { SUBJECTS, type HiringConfig, type Stage } from "@/lib/hiring/model";
import { preScreenFinalScore } from "@/lib/hiring/prescreen-view";
import { preScreenNote, visitText, type CandidateExtras } from "@/lib/hiring/status";
import { NO_FILTER, type CandidateFilter, type HiringCandidate, type PreScreenFilter } from "./dashboard";
import { NEXT } from "./overview-priorities";
import { CRITERION_LABELS, PILL_CLASS, RESULT_CLASS, RESULT_LABELS, type Insights } from "./pipeline-charts";
import css from "./dashboard.module.css";
import list from "./candidate-table.module.css";

type SortKey = "name" | "stage" | "score" | "updated" | "days";
const STAGE_ORDER = [...ACTIVE_STAGES, "no_reply", "no_booking", "soft_rejected", "hired", "rejected", "stopped"] as Stage[];
const shortDate = (value: unknown) =>
  new Date(String(value)).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "Asia/Bangkok",
  });
const COLUMNS: [SortKey, string][] = [
  ["name", "Candidate"],
  ["stage", "Stage"],
  ["score", "Score"],
];

const SORT_OPTIONS: [SortKey, boolean, string][] = [
  ["score", true, "Highest score"], ["score", false, "Lowest score"],
  ["name", false, "Name A–Z"], ["name", true, "Name Z–A"],
  ["stage", false, "Stage, first to last"], ["stage", true, "Stage, last to first"],
  ["days", true, "Longest in stage"], ["days", false, "Shortest in stage"],
  ["updated", true, "Recently updated"], ["updated", false, "Oldest update"],
];

const PRE_SCREEN_FILTERS: PreScreenFilter[] = ["all", "Queued", "Sent", "Replied", "No reply", "Visit booked"];
// Sent includes reminders. Queued also includes a reply in the onsite queue.
const matchesPreScreen = (extra: CandidateExtras | undefined, value: PreScreenFilter) =>
  value === "all" ||
  (value === "Visit booked"
    ? !!extra?.visit
    : value === "Sent"
      ? extra?.pre.status === "Sent" || extra?.pre.status === "Reminded"
      : extra?.pre.status === value || (value === "Queued" && !!extra?.onsiteQueued));

/** The stage, score, subject and pre-screen filters. Search text stays inside the table. */
export const matchesFilter = (
  c: HiringCandidate,
  filter: CandidateFilter,
  ready: Set<string>,
  extras: Map<string, CandidateExtras>,
) =>
  matchesPreScreen(extras.get(c.id), filter.prescreen) &&
  (filter.stage === "all" || (filter.stage === "ready" ? ready.has(c.id) : c.stage === filter.stage)) &&
  (filter.bucket === null ||
    (c.profileScore !== null && Math.min(Math.floor(c.profileScore / 10) * 10, 90) === filter.bucket)) &&
  (!filter.subject || c.subjects.includes(filter.subject)) &&
  (!filter.ids || filter.ids.includes(c.id));

export function focusCandidateResults() {
  window.requestAnimationFrame(() => {
    const summary = document.getElementById("hiring-candidate-results");
    summary?.focus({ preventScroll: true });
    summary?.scrollIntoView({ block: "center", inline: "nearest" });
  });
}

// About two screens of rows; the next batch draws long before the reader reaches the end.
const ROWS_PER_DRAW = 50;

type RowProps = {
  /** aria-rowindex: the header is row 1. */
  index: number;
  c: HiringCandidate;
  extra: CandidateExtras | undefined;
  step: FunnelReport["byCandidate"][string] | undefined;
  hold: { short: string; long: string[] } | undefined;
  timing: string | undefined;
  subject: CandidateFilter["subject"];
  isReady: boolean;
  clash: boolean;
  isSelected: boolean;
  threshold: number;
  weights: HiringConfig["profileWeights"];
  onSelect: (id: string) => void;
  onOpenResume: (id: string) => void;
};

/** One row. Memoised, so opening a candidate or typing a search redraws only the rows that change. */
const CandidateRow = memo(function CandidateRow({ index, c, extra, step, hold, timing, subject, isReady, clash, isSelected, threshold, weights, onSelect, onOpenResume }: RowProps) {
  const rule = step && STUCK_RULES.find((r) => r.key === step.stageKey);
  const preScore = preScreenFinalScore(c);
  const task = c.stage === "onsite_booked" ? (extra?.visitAhead ? "Await visit" : extra?.visit ? "Review results" : "Check date")
    : c.stage === "new" && hold && !isReady ? "Review hold"
    : c.stage === "pre_screen" && extra?.pre.status === "Replied" ? (extra.onsiteQueued ? "Await invitation" : "Review reply")
    : c.stage === "hired" ? "Offer and onboarding" : NEXT[rule?.key ?? c.stage];
  const initials = c.name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join("").toUpperCase();
  const holdNote = hold && <span className={css.holdNote} title={hold.long.join(" ")}>{hold.short}</span>;
  const flags = [
    c.previouslyContacted && "Contacted",
    !c.email && "No email",
    !c.workRightsAnswer ? "Rights unknown" : !c.workRightsAccepted && "Rights not accepted",
  ].filter(Boolean);
  return (
    <tr aria-rowindex={index} data-candidate-id={c.id} data-selected={isSelected ? "" : undefined} onClick={() => onSelect(c.id)}>
      <td className={css.candidateCell}>
        <div className={list.identity}>
          <span className={css.initials} data-color={c.id.charCodeAt(c.id.length - 1) % 5} aria-hidden="true">{initials}</span>
          <div>
            <button type="button" className={list.name} title={c.email || undefined} onClick={(e) => {
              e.stopPropagation();
              onSelect(c.id);
            }}>{c.name}</button>
            <span className={list.email}>{c.email || "Email needs review"}</span>
            {timing && <small className={css.timingEvidence}>{timing}</small>}
          </div>
        </div>
      </td>
      <td data-label="Stage">
        <span className={list.stageName} data-stage={c.stage}>{STAGE_LABELS[c.stage]}</span>
        {isReady && <span className={css.readyWord}>Ready</span>}
        {step?.stuck && !step.importDateOnly && (
          <span className={css.clashWord} title={`Over the ${rule?.days}-day rule for ${rule?.label}. ${rule?.why ?? ""}`}>
            Stuck
          </span>
        )}
        {clash && (
          <span className={css.clashWord} title="The booked mock overlaps a Wise class, leave or sit-in. The app did not move the visit.">
            Visit clash
          </span>
        )}
        <span className={list.brief}>
          {extra && extra.pre.status !== "Not sent" && extra.pre.status !== STAGE_LABELS[c.stage] && (
            <span className={list.preStatus} data-status={extra.pre.status} title="Pre-screen">{extra.pre.status}</span>
          )}
          {hold?.short !== STAGE_LABELS[c.stage] && holdNote}
        </span>
      </td>
      <td data-label="Score">
        {c.profileScore === null ? (
          <span className={css.mutedCell}>Not scored</span>
        ) : (
          <span className={list.score}>
            <span className={css.num}>{Math.round(c.profileScore * 10) / 10}</span>
            <span className={`${css.scoreTrack} ${list.extraField}`} aria-hidden="true">
              <span
                className={c.profileScore >= threshold ? css.barPass : css.barBelow}
                style={{ width: `${c.profileScore}%` }}
              />
              <i style={{ left: `${threshold}%` }} />
            </span>
          </span>
        )}
      </td>
      <td data-label="Subjects">
        {c.subjects.length > 2 ? (
          <>
            <span className={list.brief} title={c.subjects.join(", ")}>{subject ?? c.subjects[0]} <span className={css.mutedCell}>+{c.subjects.length - 1}</span></span>
            <span className={list.extraField}>{c.subjects.join(", ")}</span>
          </>
        ) : c.subjects.join(", ") || "–"}
      </td>
      <td data-label="Next action" data-empty={!task || undefined} className={list.nextAction}>
        <span className={list.brief} title={rule?.next}>{task ?? "–"}</span>
        <span className={list.extraField}>
          {rule?.next ?? "–"}
          {rule && <span className={css.pillNote}>Owner · <span>{rule.owner}</span></span>}
        </span>
      </td>
      <td data-label="Days in stage" className={list.duration}>
        {step && !step.importDateOnly
          ? <span className={list.days} data-late={step.stuck || undefined}>{Math.round(step.daysInStage * 10) / 10} d</span>
          : <span className={css.mutedCell}>Unknown</span>}
      </td>
      <td className={list.resumeCell}>
        <button
          type="button"
          className={css.inlineLink}
          title={`Résumé for ${c.name}`}
          aria-label={`Résumé for ${c.name}`}
          onClick={(e) => {
            e.stopPropagation();
            onOpenResume(c.id);
          }}
        ><FileText size={17} aria-hidden /><span>Résumé</span></button>
      </td>
      <td className={list.extraField} data-label="Pre-screen">
        {extra && (
          <>
            <span className={`${css.pill} ${PILL_CLASS[extra.pre.status]}`}>{extra.pre.status}</span>
            <span className={css.pillNote}>{preScreenNote(extra.pre)}</span>
          </>
        )}
        {holdNote}
      </td>
      <td className={list.extraField} data-label="Pre-screen score">
        {preScore === null ? (
          <span className={css.mutedCell}>–</span>
        ) : (
          <span className={css.num}>{Math.round(preScore * 10) / 10}</span>
        )}
        {c.preScreenOverride && <span className={list.override}>Staff override · original {c.preScreenScore ?? "–"}</span>}
      </td>
      <td className={list.extraField} data-label="Visit">
        {extra?.visit ? visitText(extra.visit) : "–"}
      </td>
      <td className={list.extraField} data-label="Evidence">
        {c.profileAssessment ? (
          <span className={css.dots}>
            {CRITERIA.map((id) => {
              const result =
                c.profileAssessment?.criteria.find((row) => row.id === id)?.result ?? RESULTS[3];
              return (
                <i
                  key={id}
                  className={RESULT_CLASS[result]}
                  role="img"
                  aria-label={`${CRITERION_LABELS[id]}: ${RESULT_LABELS[result]}`}
                  title={`${CRITERION_LABELS[id]}: ${RESULT_LABELS[result]}`}
                />
              );
            })}
          </span>
        ) : (
          <span className={css.mutedCell}>–</span>
        )}
      </td>
      <td className={list.extraField} data-label="University">
        {c.universityAssessment ? (
          <>
            {c.universityAssessment.name ?? "Not confirmed"}
            <span className={css.points}>
              {Math.round(c.universityAssessment.fraction * weights.prestige * 10) / 10}/{weights.prestige}
            </span>
          </>
        ) : (
          <span className={css.mutedCell}>–</span>
        )}
      </td>
      <td className={list.extraField} data-label="Flags">{flags.join(", ") || "–"}</td>
      <td className={list.extraField} data-label="Updated">{shortDate(c.updatedAt)}</td>
    </tr>
  );
});

export function CandidateTable({
  candidates,
  insights,
  ready,
  extras,
  holds,
  clashes,
  weights,
  threshold,
  filter,
  setFilter,
  onReturnFromFinding,
  selected,
  onSelect,
  onOpenResume = onSelect,
  funnel,
}: {
  candidates: HiringCandidate[];
  insights: Insights;
  ready: Set<string>;
  extras: Map<string, CandidateExtras>;
  /** Why a candidate has not been sent anything yet: queue place and limit, or the profile gate. */
  holds: Map<string, { short: string; long: string[] }>;
  /** Candidates whose booked mock overlaps a Wise class, leave or sit-in. */
  clashes: Set<string>;
  weights: HiringConfig["profileWeights"];
  threshold: number;
  filter: CandidateFilter;
  setFilter: (filter: CandidateFilter) => void;
  onReturnFromFinding?: () => void;
  selected: string | null;
  onSelect: (id: string) => void;
  /** Opens the candidate record at the résumé. */
  onOpenResume?: (id: string) => void;
  /** The funnel the dashboard built once from this data: each row's days in stage and stuck mark, by the board's rules. */
  funnel?: FunnelReport;
}) {
  const pipeline = useMemo(() => funnel?.byCandidate ?? {}, [funnel]);
  // Rows drawn so far. Search, filters, sort and counts use every row; more rows draw as the list nears its end.
  const [drawn, setDrawn] = useKeptState("overview.drawnRows", ROWS_PER_DRAW);
  const scroller = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLTableRowElement>(null);
  const [allFields, setAllFields] = useKeptState("overview.allFields", false);
  const [tableTools, setTableTools] = useKeptState("overview.tableTools", {
    query: "",
    sort: { key: "score" as SortKey, descending: true },
  });
  const [findingTools, setFindingTools] = useKeptState<{ ids: string[]; tools: typeof tableTools } | null>("overview.findingTools", null);
  const findingIds = onReturnFromFinding ? filter.ids : undefined;
  const tools = findingIds
    ? findingTools?.ids === findingIds ? findingTools.tools : { query: "", sort: tableTools.sort }
    : tableTools;
  const { query, sort } = tools;
  const deferredQuery = useDeferredValue(query);
  const deferred = query ? deferredQuery : "";

  function updateTools(next: typeof tableTools) {
    if (findingIds) setFindingTools({ ids: findingIds, tools: next });
    else setTableTools(next);
  }
  function updateSort(next: typeof sort) {
    updateTools({ ...tools, sort: next });
  }

  const rows = useMemo(() => {
    const needle = deferred.trim().toLowerCase();
    const shown = candidates.filter(
      (c) =>
        matchesFilter(c, filter, ready, extras) &&
        (!needle ||
          `${c.name} ${c.email ?? ""} ${STAGE_LABELS[c.stage]}`.toLowerCase().includes(needle)),
    );
    const value = (c: HiringCandidate) =>
      sort.key === "name"
        ? c.name.toLowerCase()
        : sort.key === "stage"
          ? STAGE_ORDER.indexOf(c.stage)
          : sort.key === "score"
            ? c.profileScore
            : sort.key === "days"
              ? (pipeline[c.id]?.importDateOnly ? null : pipeline[c.id]?.daysInStage ?? null)
              : new Date(String(c.updatedAt)).getTime();
    return shown.sort((a, b) => {
      const [x, y] = [value(a), value(b)];
      // Unscored candidates stay last in either direction.
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
      return (x < y ? -1 : x > y ? 1 : 0) * (sort.descending ? -1 : 1);
    });
  }, [candidates, ready, extras, filter, deferred, sort, pipeline]);
  const hasMore = rows.length > drawn;
  useEffect(() => {
    if (!hasMore || !more.current) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setDrawn((n) => n + ROWS_PER_DRAW);
    }, { root: scroller.current, rootMargin: "0px 0px 600px 0px" });
    observer.observe(more.current);
    return () => observer.disconnect();
  }, [hasMore, drawn, setDrawn]);
  // A new search, sort or filter starts again at the top. A data refresh or a return to the tab does not.
  const shape = JSON.stringify([query, sort, filter]);
  const drawnFor = useRef(shape);
  useEffect(() => {
    if (drawnFor.current === shape) return;
    drawnFor.current = shape;
    setDrawn(ROWS_PER_DRAW);
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [shape, setDrawn]);

  const stages: [CandidateFilter["stage"], string, number][] = [
    ["all", "All stages", insights.total],
    ["ready", "Ready", insights.ready],
    // No reply and No booking are stages too, so they filter like the rest.
    ...STAGE_ORDER.filter((s) => s !== "stopped").map((s): [Stage, string, number] => [s, STAGE_LABELS[s], insights.byStage[s]]),
    ["stopped", STAGE_LABELS.stopped, insights.stopped],
  ];
  const preCounts = PRE_SCREEN_FILTERS.map(
    (value) => candidates.filter((c) => matchesPreScreen(extras.get(c.id), value)).length,
  );
  const isActive = (c: HiringCandidate) => ACTIVE_STAGES.includes(c.stage);
  const activeTotal = candidates.filter(isActive).length;
  const subjectSupply = filter.subject ? insights.subjects.find(row => row.subject === filter.subject) : undefined;
  const isFiltered = filter.stage !== "all" || filter.bucket !== null || !!filter.subject || filter.prescreen !== "all" || !!filter.ids || !!query;

  return (
    <section id="candidate-table" className={list.directory} aria-label="Candidates" data-all-fields={allFields || undefined}
      data-search={!!query || undefined} data-sort={sort.key} data-prescreen={filter.prescreen}>
      <div className={list.header}>
        <h2>Candidates</h2>
        <div id="hiring-candidate-results" tabIndex={-1} className={list.results}>
          <span role="status">{rows.length} shown · {rows.filter(isActive).length} of {activeTotal} active</span>
          {filter.bucket !== null && <span>Score {filter.bucket}–{filter.bucket === 90 ? 100 : filter.bucket + 9}</span>}
          {filter.ids && <span>{filter.label ?? "Stuck"} ({filter.ids.length})</span>}
          {isFiltered && (
            <button type="button" className={css.inlineLink} onClick={onReturnFromFinding ?? (() => {
              setFilter(NO_FILTER);
              updateTools({ ...tools, query: "" });
            })}>
              {onReturnFromFinding ? "Back to previous results" : "Clear filters"}
            </button>
          )}
        </div>
        <label className={list.moreFields}>
          <input type="checkbox" checked={allFields} onChange={e => setAllFields(e.target.checked)} />
          All fields
        </label>
      </div>
      <div className={list.controls}>
        <label className={list.search}>
          <ListFilter size={16} aria-hidden />
          <input
            type="search"
            id="hiring-candidate-search"
            placeholder="Name, email or stage"
            aria-label="Search candidates"
            value={query}
            onChange={(e) => updateTools({ ...tools, query: e.target.value })}
          />
        </label>
        <label>
          <select aria-label="Filter by stage" data-active={filter.stage !== "all" || undefined} value={filter.stage}
            onChange={e => setFilter({ ...filter, stage: e.target.value as CandidateFilter["stage"] })}>
            {stages.map(([value, label, count]) => <option key={value} value={value}>{value === "all" ? label : `${label} (${count})`}</option>)}
          </select>
        </label>
        <label>
          <select aria-label="Subject" data-active={!!filter.subject || undefined} value={filter.subject ?? ""}
            onChange={e => setFilter({ ...filter, subject: (e.target.value || null) as CandidateFilter["subject"] })}>
            <option value="">All subjects</option>
            {SUBJECTS.map(subject => <option key={subject}>{subject}</option>)}
          </select>
        </label>
        <label>
          <select aria-label="Filter by pre-screen status" data-active={filter.prescreen !== "all" || undefined} value={filter.prescreen}
            onChange={e => setFilter({ ...filter, prescreen: e.target.value as PreScreenFilter })}>
            {PRE_SCREEN_FILTERS.map((value, i) => (
              <option key={value} value={value}>{value === "all" ? "Pre-screen status" : `${value} (${preCounts[i]})`}</option>
            ))}
          </select>
        </label>
        <label className={list.sort}>
          <ArrowUpDown size={15} aria-hidden />
          <select aria-label="Sort" value={SORT_OPTIONS.findIndex(([key, descending]) => key === sort.key && descending === sort.descending)}
            onChange={e => {
              const [key, descending] = SORT_OPTIONS[e.target.selectedIndex];
              updateSort({ key, descending });
            }}>
            {SORT_OPTIONS.map(([, , label], index) => <option key={label} value={index}>{label}</option>)}
          </select>
        </label>
      </div>
      {funnel?.capped && <p className={list.note}>Latest {candidates.length.toLocaleString("en-GB")} records. Use Find a candidate for older records.</p>}
      {subjectSupply && <details className={list.note}>
        <summary>{subjectSupply.candidates} in subject supply before filters</summary>
        Supply excludes Stopped, Hired and Rejected. The active count also excludes No reply, No booking and Soft rejected.
      </details>}
      <div ref={scroller} className={list.scroll} role="region" aria-label="Candidate list" tabIndex={0}>
        <table className={list.table} aria-rowcount={rows.length + 1}>
          <thead>
            <tr aria-rowindex={1}>
              {COLUMNS.map(([key, label]) => (
                <th
                  key={key}
                  aria-sort={sort.key === key ? (sort.descending ? "descending" : "ascending") : "none"}
                >
                  <button
                    type="button"
                    onClick={() =>
                      updateSort({
                        key,
                        descending: sort.key === key ? !sort.descending : key === "score",
                      })
                    }
                  >
                    {label}
                    <span aria-hidden="true">{sort.key === key ? (sort.descending ? " ↓" : " ↑") : ""}</span>
                  </button>
                </th>
              ))}
              <th>Subjects</th>
              <th>Next action</th>
              <th className={list.duration} aria-sort={sort.key === "days" ? (sort.descending ? "descending" : "ascending") : "none"}>
                <button type="button" onClick={() => updateSort({ key: "days", descending: sort.key === "days" ? !sort.descending : true })}>
                  Days<span className="sr-only"> in stage</span>
                  <span aria-hidden="true">{sort.key === "days" ? (sort.descending ? " ↓" : " ↑") : ""}</span>
                </button>
              </th>
              <th className={list.fileHeading}>Résumé</th>
              <th className={list.extraField}>Pre-screen</th>
              <th className={list.extraField}>Pre-screen score</th>
              <th className={list.extraField}>Visit</th>
              <th className={list.extraField} title="Degree, Subject, Curriculum, Teaching, English">
                <span className={css.evidenceHead}>
                  {CRITERIA.map((id) => (
                    <abbr key={id} title={CRITERION_LABELS[id]}>{CRITERION_LABELS[id][0]}</abbr>
                  ))}
                </span>
              </th>
              <th className={list.extraField}>University</th>
              <th className={list.extraField}>Flags</th>
              <th className={list.extraField} aria-sort={sort.key === "updated" ? (sort.descending ? "descending" : "ascending") : "none"}>
                <button
                  type="button"
                  onClick={() => updateSort({ key: "updated", descending: sort.key === "updated" ? !sort.descending : true })}
                >
                  Updated
                  <span aria-hidden="true">{sort.key === "updated" ? (sort.descending ? " ↓" : " ↑") : ""}</span>
                </button>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, drawn).map((c, i) => (
              <CandidateRow key={c.id} index={i + 2} c={c} extra={extras.get(c.id)} step={pipeline[c.id]} hold={holds.get(c.id)}
                timing={filter.timingEvidence?.[c.id]} subject={filter.subject} isReady={ready.has(c.id)} clash={clashes.has(c.id)}
                isSelected={selected === c.id} threshold={threshold} weights={weights} onSelect={onSelect} onOpenResume={onOpenResume} />
            ))}
            {hasMore && <tr ref={more} data-more-rows=""><td colSpan={14}>
              <button type="button" className={`${css.secondary} ${css.moreRows}`} onClick={() => setDrawn((n) => n + ROWS_PER_DRAW)}>
                Show more rows ({rows.length - drawn} left)
              </button>
            </td></tr>}
          </tbody>
        </table>
        {!rows.length && <p className={css.empty}>No candidates match these filters.</p>}
      </div>
    </section>
  );
}
