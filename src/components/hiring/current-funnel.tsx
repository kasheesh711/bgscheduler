"use client";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FunnelPerson, FunnelStage } from "@/lib/hiring/current-funnel";
import {
  FileText,
  Phone,
  RefreshCw,
  GitBranch,
  Filter,
  Search,
  ArrowDownWideNarrow,
  GripVertical,
} from "lucide-react";
import { FunnelChart, SubjectSankey, chartSubjects, stageColors, type ChartMode } from "./funnel-chart";
import layout from "./current-funnel.module.css";
import { matchesJourney, type HiringJourney, type JourneyFilter } from "@/lib/hiring/funnel-journey";
import { expandFunnel, type FunnelView } from "@/lib/hiring/funnel-view";
import { phoneView } from "@/lib/hiring/phone";

type Action =
  | "paper_pass"
  | "advance"
  | "invite_onsite"
  | "waive_paper"
  | "cancel_funnel_visit"
  | "follow_up";
type Operation = { p: FunnelPerson; action: Action; ids: string[] };
// Cards drawn at first and per "Show more": a few screens of the list box.
const CARDS_PER_DRAW = 10;
const MemoFunnelChart = memo(FunnelChart);
const MemoSubjectSankey = memo(SubjectSankey);
const labels: Record<Action, string> = {
  paper_pass: "Invite to mock after paper pass",
  advance: "Invite to pre-screen",
  invite_onsite: "Invite to assessment",
  waive_paper: "Waive paper and move to mock",
  cancel_funnel_visit: "Cancel remaining appointments",
  follow_up: "Log call",
};
const atsLabel = (score: number | null) =>
  score === null ? "ATS · Not scored" : `ATS ${Math.round(score * 10) / 10}/100`;
const day = 86_400_000;
const date = (s: string) => {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Bangkok",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(s));
  const value = (key: string) => parts.find((p) => p.type === key)?.value;
  return [value("day"), value("month")].join(" ") + ", " + value("hour") + ":" + value("minute");
};
const button =
  "min-h-11 rounded-md border px-2.5 py-2 text-sm font-medium hover:bg-muted focus-visible:outline-2 disabled:opacity-50";
const moves = (p: FunnelPerson, full: boolean): Action[] => {
  const actions: Action[] = [];
  if (p.stage === "Human review") return actions;
  if (!p.answered && ["new", "review"].includes(p.rawStage)) actions.push("advance");
  if (p.answered && ["pre_screen", "review", "new"].includes(p.rawStage)) actions.push("invite_onsite");
  if (
    p.paperFinished &&
    p.answered &&
    ["onsite_booked", "paper_booked", "paper_invited"].includes(p.rawStage) &&
    p.stage === "Paper assessment"
  )
    actions.push("paper_pass");
  if (
    full &&
    !p.paperFinished &&
    p.answered &&
    ["pre_screen", "review", "onsite_invited", "onsite_booked", "paper_invited", "paper_booked"].includes(
      p.rawStage,
    )
  )
    actions.push("waive_paper");
  return actions;
};
const destinations: Partial<Record<FunnelStage, Action>> = {
  "Pre-screen": "advance",
  "Paper assessment": "invite_onsite",
  "Mock teaching": "waive_paper",
};
function destination(stage: FunnelStage, person?: FunnelPerson) {
  return stage === "Mock teaching" && person?.paperFinished ? "paper_pass" : destinations[stage];
}
export function CurrentFunnelWorkspace({
  initial,
  fullAccess,
}: {
  initial: FunnelView;
  fullAccess: boolean;
}) {
  // Narrow screens only: the stage table is one line above the list until opened. Wide screens always show it (CSS).
  const [stagesOpen, setStagesOpen] = useState(false);
  // The journey chart mounts only when opened.
  const [chartOpen, setChartOpen] = useState(false);
  const [receipt, setReceipt] = useState<string | null>(null);
  const [delivery, setDelivery] = useState("");
  useEffect(() => {
    if (!receipt) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      try {
        const r = await fetch("/api/hiring/current-funnel?receipt=" + encodeURIComponent(receipt!), {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!r.ok) throw Error();
        const { status } = await r.json();
        setDelivery(status === "pending" ? "queued" : status);
        if (["pending", "processing"].includes(status)) timer = setTimeout(check, 4000);
      } catch {
        if (!controller.signal.aborted) setDelivery("status unavailable");
      }
    }
    void check();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [receipt]);
  const [view, setView] = useState(initial);
  const report = useMemo(() => expandFunnel(view), [view]);
  const [stage, setStage] = useState<FunnelStage | null>(null),
    [filter, setFilter] = useState("");
  const [journeyFilter, setJourneyFilter] = useState<JourneyFilter | null>(null);
  const [op, setOp] = useState<Operation | null>(null),
    [reason, setReason] = useState(""),
    [outcome, setOutcome] = useState("Reached"),
    [follow, setFollow] = useState("");
  const [preview, setPreview] = useState<{
      html: string;
      subject: string;
      to: string;
    } | null>(null),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(""),
    [error, setError] = useState("");
  const [openerId, setOpenerId] = useState("");
  const [drag, setDrag] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null),
    opener = useRef<HTMLElement | null>(null);
  const now = Date.parse(report.now);
  const [chartMode, setChartMode] = useState<ChartMode>("Sankey");
  const [hovered, setHovered] = useState<FunnelStage | null>(null);
  const open = useCallback((p: FunnelPerson, action: Action, ids: string[] = []) => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setOpenerId(p.id);
    setOp({
      p,
      action,
      ids:
        action === "waive_paper"
          ? p.bookings.filter((b) => b.kind === "paper" || b.kind === "mock").map((b) => b.id)
          : ids,
    });
    setPreview(null);
    setReason("");
    setOutcome("Reached");
    setFollow("");
    setError("");
    setNotice("");
  }, []);
  const moveTo = useCallback((person: FunnelPerson | undefined, stage: FunnelStage) => {
    setDrag(null);
    const action = destination(stage, person);
    if (person && action && moves(person, fullAccess).includes(action)) {
      open(person, action);
      return;
    }
    if (stage === "Final review")
      setNotice("Complete mock teaching and record the head’s recommendation first.");
    else if (stage === "Offer and contract") setNotice("Complete final review and approve the offer first.");
    else if (!person?.answered && ["Paper assessment", "Mock teaching"].includes(stage))
      setNotice("The candidate must complete pre-screen first.");
    else setNotice("This move is unavailable from the candidate’s current stage.");
  }, [fullAccess, open]);
  const dropCandidate = useCallback((e: React.DragEvent, stage: FunnelStage) => {
    e.preventDefault();
    moveTo(
      report.rows.find((p) => p.id === (e.dataTransfer.getData("text/plain") || drag)),
      stage,
    );
  }, [moveTo, report.rows, drag]);
  const selectChart = useCallback((nextStage: FunnelStage | null) => {
    setStage((stage) => (stage === nextStage ? null : nextStage));
    setJourneyFilter(null);
  }, []);
  const selectJourney = useCallback((filter: JourneyFilter | null) => {
    setStage(null);
    setJourneyFilter(filter);
  }, []);
  const matched = useMemo(
    () => (journeyFilter ? report.journeys.filter((j) => matchesJourney(j, journeyFilter)) : []),
    [report.journeys, journeyFilter],
  );
  const matchedById = useMemo(() => new Map(matched.map((j) => [j.id, j])), [matched]);
  const activeIds = useMemo(() => new Set(report.rows.map((p) => p.id)), [report.rows]);

  const query = filter.trim().toLocaleLowerCase();
  const finished = useMemo(
    () =>
      matched
        .filter((j) => !activeIds.has(j.id) && j.name.toLocaleLowerCase().includes(query))
        .sort((a, b) => (b.signedAt ?? "").localeCompare(a.signedAt ?? "")),
    [matched, activeIds, query],
  );
  const waivedPath = journeyFilter?.from === "Prescreen" && journeyFilter?.to === "Interview";
  const flowLabel = [
    journeyFilter?.scoreExit === "initial"
      ? "Initially filtered"
      : journeyFilter?.scoreExit === "held"
        ? "Still filtered"
        : journeyFilter?.scoreExit === "returned"
          ? "Returned after scoring"
          : undefined,
    journeyFilter?.subject,
    [journeyFilter?.from, journeyFilter?.to].filter(Boolean).join(" → "),
  ]
    .filter(Boolean)
    .join(" · ");
  const rows = useMemo(
    () =>
      report.rows.filter(
        (p) =>
          (!stage || p.stage === stage) &&
          (!journeyFilter || matchedById.has(p.id)) &&
          p.name.toLocaleLowerCase().includes(query),
      ),
    [report.rows, stage, journeyFilter, matchedById, query],
  );
  // Draw the first cards; more as the reader nears the end of the list box, or on "Show more".
  const [drawn, setDrawn] = useState(CARDS_PER_DRAW);
  // A new search, stage or journey selection starts again at the top (reset in render, so the long list is never drawn).
  // A data refresh does not.
  const shape = JSON.stringify([query, stage, journeyFilter]);
  const [drawnFor, setDrawnFor] = useState(shape);
  if (drawnFor !== shape) {
    setDrawnFor(shape);
    setDrawn(CARDS_PER_DRAW);
  }
  const list = useRef<HTMLUListElement>(null),
    more = useRef<HTMLLIElement>(null),
    pendingFocus = useRef<number | null>(null);
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [shape]);
  const drawnList = drawnParts(rows, finished, drawn);
  const left = drawnList.left;
  const drawMore = useCallback(() => {
    // The last batch removes the button: move focus to the first new card, never to the page body.
    if (left <= CARDS_PER_DRAW && more.current?.contains(document.activeElement)) pendingFocus.current = drawn;
    setDrawn(drawn + CARDS_PER_DRAW);
  }, [left, drawn]);
  useEffect(() => {
    const i = pendingFocus.current;
    if (i === null) return;
    pendingFocus.current = null;
    (list.current?.children[i]?.querySelector("a") ?? list.current)?.focus();
  }, [drawn]);
  useEffect(() => {
    if (left <= 0 || !more.current) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) drawMore();
      // On narrow screens the page scrolls, not the list box: then the root is the screen.
    }, { root: getComputedStyle(list.current!).overflowY === "visible" ? null : list.current, rootMargin: "0px 0px 600px 0px" });
    observer.observe(more.current);
    return () => observer.disconnect();
  }, [left, drawMore]);
  const refresh = useCallback(async (signal?: AbortSignal) => {
    const response = await fetch("/api/hiring/current-funnel?shape=2", {
      cache: "no-store",
      signal,
    });
    if (!response.ok) throw Error("Could not refresh the queue.");
    const next: FunnelView = await response.json();
    // An older server answers with the full report: keep the current one.
    if (next.shape !== 2) throw Error("Could not refresh the queue.");
    // A slow background read must not undo a newer report from a staff action.
    setView((current) => next.now >= current.now ? next : current);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    let pending = false;
    async function refreshVisible() {
      if (document.visibilityState !== "visible" || pending) return;
      pending = true;
      try {
        await refresh(controller.signal);
      } catch {
        // Keep the last report and its update time. The next poll retries.
      } finally {
        pending = false;
      }
    }
    const timer = window.setInterval(refreshVisible, 30_000);
    document.addEventListener("visibilitychange", refreshVisible);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshVisible);
    };
  }, [refresh]);
  useEffect(() => {
    if (!op) return;
    dialog.current?.showModal();
    if (op.action === "follow_up") return;
    const abort = new AbortController();
    void fetch("/api/hiring/current-funnel", {
      method: "POST",
      signal: abort.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: op.p.id,
        revision: op.p.revision,
        action: op.action,
        subjects: op.p.subjects,
        visitBookingIds: op.ids,
        reason: "Preview requested",
        preview: true,
      }),
    })
      .then(async (r) => {
        const result = await r.json();
        if (!r.ok) throw Error(result.error);
        setPreview(result.preview);
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(e.message);
      });
    return () => abort.abort();
  }, [op]);
  function close() {
    dialog.current?.close();
    setOp(null);
    opener.current?.focus({ preventScroll: true });
  }
  async function submit() {
    if (!op || busy) return;
    setBusy(true);
    setError("");
    try {
      const body =
        op.action === "follow_up"
          ? { outcome, note: reason, followUp: follow || undefined }
          : {
              subjects: op.p.subjects,
              visitBookingIds: op.ids,
              reason,
              preview: false,
              expectedRecipient: preview?.to,
            };
      const r = await fetch("/api/hiring/current-funnel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: op.p.id,
          revision: op.p.revision,
          action: op.action,
          ...body,
        }),
      });
      const res = await r.json();
      if (!r.ok) throw Error(res.error || "Action failed.");
      setReceipt(res.receipt ?? null);
      setDelivery(res.receipt ? "queued" : "");
      setNotice(
        op.p.name +
          " · " +
          (op.action === "follow_up"
            ? "Call logged."
            : op.action === "cancel_funnel_visit"
              ? "Appointments cancelled. Open the candidate record to rebook."
              : "Stage changed."),
      );
      close();
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Action failed.");
    } finally {
      setBusy(false);
    }
  }
  const eligible = (target: FunnelStage) => {
    const person = drag ? report.rows.find((p) => p.id === drag) : undefined;
    const action = destination(target, person);
    return !!(person && action && moves(person, fullAccess).includes(action));
  };
  const signed = report.journeys.filter((j) => j.signedAt).length;
  return (
    <div className={layout.workspace}>
      <header className={layout.top}>
        <div>
          <h1>Hiring funnel</h1>
          <p>
            {signed} signed from SEEK · <span className={layout.nowrap}>Updated {date(report.now)} Bangkok</span>
          </p>
        </div>
        <button className={layout.refresh} onClick={() => void refresh().catch((e) => setError(e.message))}>
          <RefreshCw size={16} aria-hidden="true" /> <span>Refresh</span>
        </button>
      </header>
      <div className={layout.split} data-chart={chartOpen}>
        <section className={layout.stageBox} aria-labelledby="stage-title" data-open={stagesOpen}>
          <h2 id="stage-title">
            <span className={layout.wideOnly}>
              Where people wait <small>{report.rows.length} active</small>
            </span>
            <button
              type="button"
              className={layout.narrowOnly}
              aria-expanded={stagesOpen}
              aria-controls="stage-table"
              onClick={() => setStagesOpen(!stagesOpen)}
            >
              Where people wait <small>{report.rows.length} active</small>
            </button>
          </h2>
          <div id="stage-table" className={layout.stageBody}>
            <StageTable
              stages={report.stages}
              selected={stage}
              highlight={hovered ?? stage}
              eligible={eligible}
              onSelect={selectChart}
              onHover={setHovered}
              onDrop={dropCandidate}
            />
          </div>
        </section>
        <section className={layout.queue} aria-label="Candidate queue">
          <div className={layout.queueTop}>
            <h2>
              {flowLabel || stage || "Candidates"}
              {waivedPath && " · Test waived"}
              {journeyFilter?.pending && " · Waiting"}{" "}
              {(stage || journeyFilter || query) && (
                <span className={layout.count}>{rows.length + finished.length}</span>
              )}
            </h2>
            {(stage || journeyFilter) && (
              <button
                className={button}
                onClick={() => {
                  setStage(null);
                  setJourneyFilter(null);
                }}
              >
                {journeyFilter ? "Clear filters" : "All stages"}
              </button>
            )}
            <label className={layout.searchBox}>
              <Search size={16} aria-hidden="true" />
              <input
                aria-label="Find candidate"
                placeholder="Find candidate"
                className={layout.search}
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            </label>
          </div>
          <p className={layout.queueCaption}>
            <ArrowDownWideNarrow size={14} aria-hidden="true" /> Longest wait first
          </p>
          <div role="status">
            {notice} {notice && delivery && "Email · " + delivery}
            {notice.includes("to rebook") && openerId && (
              <a className="ml-2 underline" href={"/hiring?view=overview&candidate=" + openerId}>
                Open record
              </a>
            )}
          </div>
          {error && !op && <p role="alert">{error}</p>}
          <ul ref={list} className={layout.list} tabIndex={0} aria-label="Candidates ordered by time in stage">
            {drawnList.rows.map((p, i) => (
              <FunnelCard
                key={p.id}
                pos={i + 1}
                size={rows.length + finished.length}
                p={p}
                now={now}
                fullAccess={fullAccess}
                journeyFilter={journeyFilter}
                journey={journeyFilter ? matchedById.get(p.id) : undefined}
                setDrag={setDrag}
                moveTo={moveTo}
                open={open}
                tell={setNotice}
              />
            ))}
            {drawnList.finished.map((j, i) => (
              <li
                key={j.id}
                className={layout.candidate}
                aria-setsize={rows.length + finished.length}
                aria-posinset={rows.length + i + 1}
              >
                <div className={layout.cardTop}>
                  <a
                    className={layout.candidateName}
                    href={"/hiring?view=overview&candidate=" + j.id}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {j.name}
                  </a>
                </div>
                <p>
                  {j.subjects.join(", ")} · {atsLabel(j.atsScore)}
                </p>
                <p>
                  <strong>
                    {j.signedAt
                      ? "Signed"
                      : j.scoreExit?.held
                        ? "Below intake cutoff"
                        : j.reviews.some((r) => r.passed === false)
                          ? "Exited after paper review"
                          : j.status}
                  </strong>{" "}
                  {j.signedAt
                    ? date(j.signedAt)
                    : j.scoreExit && journeyFilter?.scoreExit
                      ? [
                          j.scoreExit.score === null ? null : "Intake score " + j.scoreExit.score,
                          j.scoreExit.cutoff === null ? null : "Cutoff " + j.scoreExit.cutoff,
                        ]
                          .filter(Boolean)
                          .join(" · ")
                      : j.reviews
                          .filter((r) => r.passed === false)
                          .map((r) =>
                            [
                              r.subject,
                              [r.initial, r.final]
                                .filter((v) => v !== null)
                                .map((v) => v + "%")
                                .join(" → ") || "Checked",
                              r.head,
                            ]
                              .filter(Boolean)
                              .join(" · "),
                          )
                          .join(", ")}
                </p>
              </li>
            ))}
            {left > 0 && (
              <li ref={more} data-more-rows="" className={layout.more}>
                <button type="button" className={button} onClick={drawMore}>
                  Show more ({left} left)
                </button>
              </li>
            )}
          </ul>
          {!rows.length && !finished.length && <p className={layout.empty}>No candidates match this selection.</p>}
        </section>
          <details className={layout.box + " " + layout.chartBox} open={chartOpen} onToggle={(e) => setChartOpen(e.currentTarget.open)}>
            <summary>
              <h2>Journey chart</h2>
            </summary>
            {chartOpen && (
              <section className={layout.panel} aria-label="Current hiring funnel">
                <div className={layout.panelTitle}>
                  <h3>{chartMode === "Sankey" ? "Where do SEEK applicants go?" : "How many are at each stage?"}</h3>
                  <div className={layout.modeBar} aria-label="Chart view">
                    {(["Sankey", "Funnel"] as const).map((mode) => (
                      <button
                        type="button"
                        key={mode}
                        aria-pressed={chartMode === mode}
                        onClick={() => {
                          setChartMode(mode);
                          if (mode !== chartMode) {
                            setJourneyFilter(null);
                            setStage(null);
                          }
                          setHovered(null);
                        }}
                      >
                        {mode === "Sankey" ? (
                          <GitBranch size={16} aria-hidden="true" />
                        ) : (
                          <Filter size={16} aria-hidden="true" />
                        )}{" "}
                        {mode}
                      </button>
                    ))}
                  </div>
                </div>
                {chartMode === "Funnel" ? (
                  <MemoFunnelChart
                    stages={report.stages}
                    highlight={hovered ?? stage}
                    onHighlight={setHovered}
                    onSelect={selectChart}
                    onDrop={dropCandidate}
                  />
                ) : (
                  <MemoSubjectSankey
                    journeys={report.journeys}
                    timings={report.seekTimings}
                    selection={journeyFilter}
                    onSelect={selectJourney}
                    onDrop={dropCandidate}
                  />
                )}
              </section>
            )}
          </details>
          <details className={layout.box + " " + layout.notesBox}>
            <summary>
              <h2>How it’s counted</h2>
            </summary>
            <div className={layout.notes}>
              <p>
                SEEK candidates in the app hiring flow, counted once. Subject colors use assigned subjects or recorded
                ATS matches. Each person’s width is shared across their subjects.
              </p>
              <p>Funnel area shows each stage’s share of active candidates.</p>
              <p>Spreadsheet-flow candidates are excluded. Avg. stay includes exits in the past 12 weeks.</p>
              <p>
                Near-pass papers branch to Human review.{" "}
                <span className={layout.ribbonHint}>Select a ribbon to see its candidates.</span>
              </p>
              <p>“few”: an average from too few dated waits or exits for a firm figure.</p>
              <table className={layout.stageTable} aria-label="Dated waits and exits by stage">
                <thead>
                  <tr>
                    <th scope="col">Stage</th>
                    <th scope="col">Dated waits</th>
                    <th scope="col">Dated exits</th>
                  </tr>
                </thead>
                <tbody>
                  {report.stages.map((s) => (
                    <tr key={s.stage}>
                      <th scope="row">{s.stage}</th>
                      <td>{s.dated}</td>
                      <td>{s.completed}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        {drag && (
          <aside className={layout.dock} aria-label="Move candidate">
            {report.stages
              .filter((s) => {
                const p = report.rows.find((r) => r.id === drag);
                const a = destination(s.stage, p);
                return p && a && moves(p, fullAccess).includes(a);
              })
              .map((s) => (
                <button
                  key={s.stage}
                  data-drop-stage={s.stage}
                  className={button}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const p = report.rows.find((r) => r.id === drag);
                    setDrag(null);
                    const a = destination(s.stage, p);
                    if (p && a) open(p, a);
                  }}
                >
                  Move to {s.stage}
                </button>
              ))}
          </aside>
        )}
      </div>
      <dialog
        ref={dialog}
        className="m-auto w-[min(95vw,42rem)] max-h-[90vh] overflow-auto rounded-xl border bg-background p-5 backdrop:bg-black/40"
        onCancel={(e) => {
          if (busy) e.preventDefault();
          else close();
        }}
      >
        {op && (
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <h2 className="text-xl font-semibold">
              {labels[op.action]} · {op.p.name}
            </h2>
            {op.action === "follow_up" ? (
              <>
                <label>
                  Call outcome{" "}
                  <select className={button} value={outcome} onChange={(e) => setOutcome(e.target.value)}>
                    {["Reached", "No answer", "Call back"].map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Follow-up date{" "}
                  <input
                    className={button}
                    type="date"
                    value={follow}
                    onChange={(e) => setFollow(e.target.value)}
                  />
                </label>
              </>
            ) : (
              <>
                <p>From admin@begiftededucation.com · To {preview?.to ?? op.p.email}</p>
                {op.p.bookings
                  .filter((b) => op.ids.includes(b.id))
                  .map((b) => (
                    <p key={b.id}>
                      {op.action === "waive_paper" && b.kind === "mock" ? "Keep" : "Cancel"} {b.kind} ·{" "}
                      {date(b.start)} Bangkok
                    </p>
                  ))}
                {preview ? (
                  <>
                    <p>
                      <strong>{preview.subject}</strong>
                    </p>
                    <iframe
                      title="Candidate email preview"
                      sandbox=""
                      className="h-52 w-full rounded border"
                      srcDoc={preview.html}
                    />
                  </>
                ) : (
                  !error && <p role="status">Checking the move and preparing the email…</p>
                )}
              </>
            )}
            <label>
              {op.action === "follow_up" ? "Call note" : "Reason"}
              <textarea
                className="mt-1 block w-full rounded border p-2"
                maxLength={op.action === "follow_up" ? 1000 : 2000}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            {error && (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            )}
            <div className="flex gap-2">
              <button className={button} type="button" disabled={busy} onClick={close}>
                Close
              </button>
              <button
                className={button + " bg-primary text-primary-foreground"}
                disabled={busy || (op.action !== "follow_up" && (!preview || reason.trim().length < 5))}
              >
                {busy ? "Saving…" : op.action === "follow_up" ? "Save call" : "Confirm and email"}
              </button>
            </div>
          </form>
        )}
      </dialog>
    </div>
  );
}

/** The cards drawn so far: active people first, then finished people, and how many are left. */
export function drawnParts<R, F>(rows: R[], finished: F[], drawn: number) {
  return {
    rows: rows.slice(0, drawn),
    finished: finished.slice(0, Math.max(0, drawn - rows.length)),
    left: rows.length + finished.length - drawn,
  };
}

/** An average from fewer than this many dated waits or exits is marked "few". */
export const FEW = 5;
export const isFew = (n: number) => n > 0 && n < FEW;
const Few = ({ n }: { n: number }) => (isFew(n) ? <span className={layout.few}>few</span> : null);
const avg = (value: number | null) => (value === null ? "—" : value.toFixed(1));

/** Stage, people, average wait and stay: the work-list filter and the text form of the charts. */
export function StageTable({
  stages,
  selected,
  highlight,
  eligible,
  onSelect,
  onHover,
  onDrop,
}: {
  stages: FunnelView["stages"];
  selected: FunnelStage | null;
  highlight: FunnelStage | null;
  eligible: (stage: FunnelStage) => boolean;
  onSelect: (stage: FunnelStage) => void;
  onHover: (stage: FunnelStage | null) => void;
  onDrop: (e: React.DragEvent, stage: FunnelStage) => void;
}) {
  return (
    <table className={layout.stageTable} aria-label="People now and average days by stage">
      <thead>
        <tr>
          <th scope="col">
            <span className="sr-only">Stage</span>
          </th>
          <th scope="col">People now</th>
          <th scope="col">Avg wait (d)</th>
          <th scope="col">Avg stay (d)</th>
        </tr>
      </thead>
      <tbody>
        {stages.map((s, i) => (
          <tr
            key={s.stage}
            data-drop-stage={s.stage}
            data-selected={highlight === s.stage}
            data-eligible={eligible(s.stage)}
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = eligible(s.stage) ? "move" : "none";
            }}
            onDrop={(e) => onDrop(e, s.stage)}
          >
            <th scope="row">
              <button
                type="button"
                aria-pressed={selected === s.stage}
                onClick={() => onSelect(s.stage)}
                onMouseEnter={() => onHover(s.stage)}
                onMouseLeave={() => onHover(null)}
                onFocus={() => onHover(s.stage)}
                onBlur={() => onHover(null)}
              >
                <i aria-hidden="true" style={{ backgroundColor: stageColors[i] }} />
                {s.stage}
              </button>
            </th>
            <td>
              {s.count}
            </td>
            <td>
              {avg(s.current)}
              {s.current !== null && <Few n={s.dated} />}
            </td>
            <td>
              {avg(s.history)}
              {s.history !== null && <Few n={s.completed} />}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const FunnelCard = memo(function FunnelCard({
  p,
  pos,
  size,
  now,
  fullAccess,
  journeyFilter,
  journey,
  setDrag,
  moveTo,
  open,
  tell,
}: {
  p: FunnelPerson;
  pos: number;
  size: number;
  now: number;
  fullAccess: boolean;
  journeyFilter: JourneyFilter | null;
  journey: HiringJourney | undefined;
  setDrag: (id: string | null) => void;
  moveTo: (person: FunnelPerson | undefined, stage: FunnelStage) => void;
  open: (p: FunnelPerson, action: Action, ids?: string[]) => void;
  tell: (message: string) => void;
}) {
  const intakeScore = journeyFilter?.scoreExit ? journey?.scoreExit : null;
  const phone = p.phone && phoneView(p.phone),
    actions = moves(p, fullAccess),
    appointments = p.bookings.filter((b) => b.kind === "paper" || b.kind === "mock");
  const visits = appointments.filter(
    (b, i) => appointments.findIndex((x) => (x.visitId ?? x.id) === (b.visitId ?? b.id)) === i,
  );
  const contact = p.contact
    ? `${p.contact.label.split(" · ")[0]} ${((now - Date.parse(p.contact.at)) / day).toFixed(1)} d ago`
    : "No recorded contact";
  const more = !!(p.contact || p.emailStatus || p.history?.length > 1);
  const next = (
    <>
      <span className={layout.nowrap}>
        <strong>{p.next}</strong> ·
      </span>{" "}
      <span className={layout.nowrap}>{contact}</span>
    </>
  );
  return (
    <li
      className={layout.candidate}
      aria-setsize={size}
      aria-posinset={pos}
      draggable={actions.length > 0}
      onDragStart={(e) => {
        e.dataTransfer.setData("text/plain", p.id);
        e.dataTransfer.effectAllowed = "move";
        setDrag(p.id);
      }}
      onDragEnd={() => setDrag(null)}
    >
      <div className={layout.cardTop}>
        {actions.length > 0 && (
          <span
            className={layout.grip}
            aria-hidden="true"
            title={"Drag " + p.name + " to a stage"}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.preventDefault();
              e.currentTarget.setPointerCapture(e.pointerId);
              setDrag(p.id);
            }}
            onPointerUp={(e) => {
              if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
              e.currentTarget.releasePointerCapture(e.pointerId);
              const target = document
                .elementFromPoint(e.clientX, e.clientY)
                ?.closest("[data-drop-stage]")
                ?.getAttribute("data-drop-stage");
              if (target) moveTo(p, target as FunnelStage);
              else setDrag(null);
            }}
            onPointerCancel={() => setDrag(null)}
            onDragStart={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
          >
            <GripVertical size={16} aria-hidden="true" />
          </span>
        )}
        <a
          draggable={false}
          href={"/hiring?view=overview&candidate=" + p.id}
          target="_blank"
          rel="noreferrer"
          className={layout.candidateName}
        >
          {p.name}
        </a>
        <span className={layout.wait} title={p.since ? "Since " + date(p.since) + " Bangkok" : undefined}>
          {p.since ? ((now - Date.parse(p.since)) / day).toFixed(1) + " d" : "Start unknown"}
        </span>
      </div>
      <p>
        {chartSubjects(p).join(", ")}{"\u00a0· "}
        <span className={layout.nowrap}>{p.stage} ·</span> <span className={layout.nowrap}>{atsLabel(p.atsScore)}</span>
      </p>
      {intakeScore && (
        <p>
          {[
            intakeScore.score === null ? null : "Intake score " + intakeScore.score,
            intakeScore.cutoff === null ? null : "Cutoff " + intakeScore.cutoff,
            intakeScore.returned ? "Returned to funnel" : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      )}
      {(journeyFilter?.to === "Human review" || journeyFilter?.from === "Human review") &&
        journey
          ?.reviews.filter((r) => !journeyFilter?.subject || r.subject === journeyFilter.subject)
          .map((r) => (
            <p key={r.subject}>
              {r.subject} · {r.initial === null ? "Paper check" : r.initial + "%"}
              {r.final !== null && " → " + r.final + "%"} ·{" "}
              {r.passed === null
                ? "Awaiting " + (r.head ?? "head review")
                : r.passed
                  ? "Passed head review"
                  : "Below pass mark"}
            </p>
          ))}
      {more ? (
        <details className={layout.contact}>
          <summary>{next}</summary>
          {p.contact && (
            <p>
              {p.contact.label} · {date(p.contact.at)}
            </p>
          )}
          {p.contact?.note && <p>{p.contact.note}</p>}
          {p.contact?.followUp && <p>Follow up {p.contact.followUp}</p>}
          {p.emailStatus && <p>Email · {p.emailStatus}</p>}
          {p.history?.length > 1 && (
            <>
              <p>Contact history ({p.history.length})</p>
              {p.history.map((h, i) => (
                <p key={i}>
                  {date(h.at)} · {h.label}
                  {h.note && " · " + h.note}
                  {h.followUp && " · Follow up " + h.followUp}
                </p>
              ))}
            </>
          )}
        </details>
      ) : (
        <p className={layout.nextLine}>{next}</p>
      )}
      {p.bookings[0] && (
        <p>
          Next {p.bookings[0].kind} · {date(p.bookings[0].start)}
        </p>
      )}
      <div className={layout.actions}>
        {p.resume ? (
          <a className={button} target="_blank" rel="noreferrer" href={"/api/hiring/resume/" + p.id}>
            <FileText size={16} aria-hidden="true" /> Résumé
          </a>
        ) : (
          <button
            type="button"
            className={layout.unavailable}
            aria-disabled="true"
            title="Résumé unavailable"
            aria-label="Résumé: unavailable, no file"
            onClick={() => tell(p.name + " · Résumé unavailable")}
          >
            <FileText size={16} aria-hidden="true" />
          </button>
        )}
        {phone ? (
          <a className={button} href={phone.href} title={phone.display}>
            <Phone size={16} aria-hidden="true" /> Call
            <span className="sr-only"> {phone.display}</span>
          </a>
        ) : (
          <button
            type="button"
            className={layout.unavailable}
            aria-disabled="true"
            title="Phone unavailable"
            aria-label="Call: unavailable, no phone number"
            onClick={() => tell(p.name + " · Phone unavailable")}
          >
            <Phone size={16} aria-hidden="true" />
          </button>
        )}
        <button className={button} onClick={() => open(p, "follow_up")}>
          Log call
        </button>
        {actions.length > 0 && (
          <select
            className={button}
            aria-label={"Move forward · " + p.name}
            value=""
            onChange={(e) => open(p, e.target.value as Action)}
          >
            <option value="" disabled>
              Move forward
            </option>
            {actions.map((a) => (
              <option key={a} value={a}>
                {labels[a]}
              </option>
            ))}
          </select>
        )}
        {visits.map((v) => (
          <button
            className={button}
            key={v.id}
            onClick={() =>
              open(
                p,
                "cancel_funnel_visit",
                appointments.filter((b) => (b.visitId ?? b.id) === (v.visitId ?? v.id)).map((b) => b.id),
              )
            }
          >
            Cancel visit
            {visits.length > 1 ? " · " + date(v.start) : ""}
          </button>
        ))}
      </div>
    </li>
  );
});
