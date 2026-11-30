"use client";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { FunnelPerson, FunnelStage } from "@/lib/hiring/current-funnel";
import {
  FileText,
  Phone,
  RefreshCw,
  GitBranch,
  Filter,
  Search,
  ArrowDownWideNarrow,
  MousePointerClick,
  Layers,
  Mail,
  GripVertical,
  ChevronDown,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { FunnelChart, MILESTONE_WORDS, STAGE_WORDS, SubjectSankey, chartSubjects, type ChartMode } from "./funnel-chart";
import layout from "./current-funnel.module.css";
import { NotesPopover } from "./notes-popover";
import { matchesJourney, type HiringJourney, type JourneyFilter, type Milestone } from "@/lib/hiring/funnel-journey";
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
/**
 * The card's status in two words or fewer, defined once here; the full status (from the server) stays the accessible
 * name and is the text on the candidate's record.
 */
const STATUS_WORDS: Record<string, string> = {
  "Await ATS score": "Await ATS",
  "ATS score unavailable": "No ATS",
  "ATS scored · progression on hold": "On hold",
  "ATS scored · awaiting next step": "Await step",
  "Follow up on HR call": "HR follow-up",
  "Check response": "Check reply",
  "Pre-screen response on hold": "On hold",
  "Answers received · awaiting assessment invitation": "Invite paper",
  "Call complete · awaiting pre-screen": "Await form",
  "Check paper or booking": "Check paper",
  "Await the subject head’s paper check": "Head check",
  "Check mock or booking": "Check mock",
  "Review recommendation": "Review",
  "Check contract": "Check contract",
};
const cardStatus = (next: string) => STATUS_WORDS[next]
  ?? (next.startsWith("Contract pending") ? "Contract pending" : next.includes(" paper check") ? "Head check" : next.split(/\s+/).slice(0, 2).join(" "));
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
  const eligibleStages = useMemo(() => {
    const person = report.rows.find((p) => p.id === drag);
    return new Set(
      report.stages
        .map((s) => s.stage)
        .filter((stage) => {
          const action = destination(stage, person);
          return !!(person && action && moves(person, fullAccess).includes(action));
        }),
    );
  }, [report.rows, report.stages, drag, fullAccess]);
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
    [journeyFilter?.from, journeyFilter?.to].filter((m): m is Milestone => !!m).map((m) => MILESTONE_WORDS[m]).join(" → "),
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
    cue = useRef<HTMLParagraphElement>(null),
    pendingFocus = useRef<number | null>(null);
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [shape]);
  // The list box ends at a card's foot, so no card is cut at the fold (it keeps its scroll for the rest); the space
  // left under it holds the scroll cue with the count of cards below.
  const [fitted, setFitted] = useState(0);
  useLayoutEffect(() => {
    const box = list.current;
    if (!box) return;
    const fit = () => {
      box.style.maxHeight = "";
      if (cue.current) cue.current.style.height = "0px";
      // The phone list is a fixed box that scrolls; only the wide layout ends at a card's foot.
      if (window.matchMedia("(max-width: 780px)").matches) return;
      const top = box.getBoundingClientRect().top, room = box.clientHeight;
      let end = 0, cards = 0;
      for (const card of box.children) {
        const bottom = card.getBoundingClientRect().bottom - top;
        if (bottom > room + 1) break;
        end = bottom;
        cards++;
      }
      if (end > 0 && end < room) box.style.maxHeight = end + 1 + "px";
      if (cue.current && end > 0) cue.current.style.height = Math.max(0, room - end - 1) + "px";
      setFitted(cards);
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [shape, drawn, chartMode]);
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
    }, { root: list.current, rootMargin: "0px 0px 600px 0px" });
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
  return (
    <>
      <header className={layout.top}>
        <h1>Hiring funnel</h1>
        <p className={layout.figures}>
          <span><b>{report.rows.length}</b> active</span>
          <span title="Signed from SEEK"><b>{report.journeys.filter((j) => j.signedAt).length}</b> signed · SEEK</span>
          <span>
            <b>{date(report.now)}</b> <abbr title="Bangkok time">BKK</abbr>
            <em className={layout.chip} aria-label="Updates every 30 seconds">↻ 30 s</em>
          </span>
        </p>
        <button
          className={layout.refresh}
          aria-label="Refresh"
          title="Refresh"
          onClick={() => void refresh().catch((e) => setError(e.message))}
        >
          <RefreshCw size={15} aria-hidden="true" />
        </button>
      </header>
      <div className={layout.split}>
        <section className={layout.panel} data-expanded={chartMode === "Funnel"} aria-label="Current hiring funnel">
          <div className={layout.panelTitle}>
            {/* The mode title names what its numerals count: everyone who reached a stage, or who is in it now. */}
            <h2>{chartMode === "Funnel" ? "Now" : "Reached"}</h2>
            {/* The scale tag sits top right on every Hiring chart. */}
            <span className={layout.scaleTag}>{chartMode === "Mix" ? "per-stage scale" : "√ + floor"}</span>
            <div className={layout.modeBar} aria-label="Chart view">
              {(["Sankey", "Mix", "Funnel"] as const).map((mode) => (
                <Button
                  key={mode}
                  size="sm"
                  variant={chartMode === mode ? "secondary" : "ghost"}
                  aria-pressed={chartMode === mode}
                  aria-label={mode === "Mix" ? "Mix: per-stage subject mix" : mode}
                  onClick={() => {
                    setChartMode(mode);
                    // Sankey and Mix are the same chart on two scales, so a ribbon filter stays.
                    if (mode !== chartMode && (mode === "Funnel" || chartMode === "Funnel")) {
                      setJourneyFilter(null);
                      setStage(null);
                    }
                    setHovered(null);
                  }}
                >
                  {mode === "Sankey" ? (
                    <GitBranch size={14} aria-hidden="true" />
                  ) : mode === "Mix" ? (
                    <Layers size={14} aria-hidden="true" />
                  ) : (
                    <Filter size={14} aria-hidden="true" />
                  )}{" "}
                  <span className={layout.modeWord}>{mode}</span>
                </Button>
              ))}
            </div>
          </div>
          {/* Phone: the longest wait and its first action, on the first screen. */}
          {rows[0] && <p className={layout.topWait}>
            <span>Top wait</span><b>{rows[0].name}</b>
            <span>{rows[0].since ? ((now - Date.parse(rows[0].since)) / day).toFixed(1) + "d" : "–"}</span>
            <button type="button" className={button} onClick={() => open(rows[0], "follow_up")} aria-label={"Log call · " + rows[0].name}>Log call</button>
          </p>}
          {chartMode === "Funnel" ? (
            <MemoFunnelChart
              stages={report.stages}
              eligible={eligibleStages}
              selected={stage}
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
              perStage={chartMode === "Mix"}
            />
          )}
          <div className={layout.caveats}>
            <span>excl. sheet flow</span>
            {chartMode !== "Funnel" && <span>shared across subjects</span>}
            <span>stay: 12 wk</span>
            {/* Ribbons, stages and subjects filter the list: a pointer mark, not a sentence. */}
            {chartMode !== "Funnel" && <span className={layout.pointerMark} role="img" aria-label="Select a ribbon, stage or subject to filter the list">
              <MousePointerClick size={13} aria-hidden="true" /></span>}
            {/* The counting notes: one Notes button, a popover over the page. */}
            <NotesPopover up>
              <ul>
                <li><b>Reached</b> (Sankey) counts everyone who got to a stage; <b>now</b> (Funnel) counts who is in it today.</li>
                <li>SEEK candidates in the app hiring flow, each counted once. Spreadsheet-flow candidates are excluded. SEEK and Subjects are sources, not stages.</li>
                {chartMode !== "Funnel" && <li>Subject colours use assigned subjects or recorded ATS matches. A person’s width is shared across their subjects, so subject counts add to more than the total.</li>}
                <li>Wait and stay are averages: wait over the people now in the stage with a dated wait, stay over dated exits in the past 12 weeks. n counts each.</li>
                <li>Near-pass papers branch to Head recheck (human review) before Mock; the branch runs along the bottom edge.</li>
                <li>√ + floor (Sankey, Funnel): one scale for every stage; a stage’s height grows with the square root of its count, with a thin floor so a stage of 1 still shows, so 954 visibly narrows to 15. The numerals are exact. <b>Share</b> (Funnel) is the stage’s share of all active candidates.</li>
                <li>Per-stage scale (Mix): each stage’s column fills the plot, so it shows the subject mix of the people who reached it; the numerals above are the exact counts. Head recheck stays on Paper’s scale.</li>
                {chartMode !== "Funnel" && <li>Select a ribbon, a stage or a subject to filter the candidate list.</li>}
              </ul>
            </NotesPopover>
          </div>
        </section>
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
        <section className={layout.queue} aria-label="Candidate queue">
          <div className={layout.queueTop}>
            <h2 className="text-xl font-semibold">
              {flowLabel || (stage && STAGE_WORDS[stage]) || "Candidates"}
              {waivedPath && " · Paper waived"}
              {journeyFilter?.pending && " · Waiting"}{" "}
              <span className={layout.count}>{rows.length + finished.length}</span>
              <span className={layout.sortMark}>
                <ArrowDownWideNarrow size={14} aria-hidden="true" />
                <span>Longest wait</span>
              </span>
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
              <Search size={14} aria-hidden="true" />
              <input
                aria-label="Find candidate"
                placeholder="Find candidate"
                className={layout.search}
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            </label>
          </div>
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
              />
            ))}
            {drawnList.finished.map((j, i) => (
              <li
                key={j.id}
                className={layout.candidate}
                aria-setsize={rows.length + finished.length}
                aria-posinset={rows.length + i + 1}
              >
                <div>
                  <a
                    className={layout.candidateName}
                    href={"/hiring?view=overview&candidate=" + j.id}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {j.name}
                  </a>
                  <div className={layout.atsScore}>{atsLabel(j.atsScore)}</div>
                  <p>{j.subjects.join(", ")}</p>
                </div>
                <div>
                  <strong>
                    {j.signedAt
                      ? "Signed"
                      : j.scoreExit?.held
                        ? "Below intake cutoff"
                        : j.reviews.some((r) => r.passed === false)
                          ? "Exited after paper review"
                          : j.status}
                  </strong>
                  <p>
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
                </div>
              </li>
            ))}
            {left > 0 && (
              <li ref={more} data-more-rows="">
                <button type="button" className={button} onClick={drawMore}>
                  Show more ({left} left)
                </button>
              </li>
            )}
          </ul>
          {/* Wide layout: the room under the last whole card says how many more the list scrolls to. */}
          <p ref={cue} className={layout.listCue} aria-hidden="true">
            {fitted > 0 && rows.length + finished.length > fitted && <span>↓ {rows.length + finished.length - fitted} more</span>}
          </p>
          {!rows.length && !finished.length && <p>No candidates match this selection.</p>}
        </section>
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
    </>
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
}) {
  const intakeScore = journeyFilter?.scoreExit ? journey?.scoreExit : null;
  const phone = p.phone && phoneView(p.phone),
    actions = moves(p, fullAccess),
    appointments = p.bookings.filter((b) => b.kind === "paper" || b.kind === "mock");
  const visits = appointments.filter(
    (b, i) => appointments.findIndex((x) => (x.visitId ?? x.id) === (b.visitId ?? b.id)) === i,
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
      <div className={layout.identity}>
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
            <GripVertical size={15} aria-hidden="true" />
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
        <span
          className={layout.wait}
          title={p.since ? "In stage since " + date(p.since) + " Bangkok" : undefined}
        >
          {p.since ? ((now - Date.parse(p.since)) / day).toFixed(1) + "d" : "Start unknown"}
        </span>
      </div>
      <p className={layout.meta}>
        {chartSubjects(p).join(", ")} · {STAGE_WORDS[p.stage]} · <span className={layout.atsScore}>{atsLabel(p.atsScore)}</span>
      </p>
      <div className={layout.nextAction}>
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
            ?.reviews.filter(
              (r) => !journeyFilter?.subject || r.subject === journeyFilter.subject,
            )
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
        <div className={layout.status}>
          {/* The next step in three words or fewer; the rest of a long status is a tag. */}
          <strong><span aria-hidden="true">{cardStatus(p.next)}</span><span className="sr-only">{p.next}</span></strong>
          {p.contact ? (
            <details className={layout.contact}>
              <summary title={"Latest contact · " + date(p.contact.at) + " Bangkok"}>
                {p.contact.label.split(" · ")[0]} · {date(p.contact.at).split(",")[0]}
                <ChevronDown size={12} aria-hidden="true" className={layout.chevron} />
              </summary>
              <p>
                {p.contact.label} · {date(p.contact.at)} · {((now - Date.parse(p.contact.at)) / day).toFixed(1)} days ago
              </p>
              {p.contact.note && <p>{p.contact.note}</p>}
              {p.history.length > 1 && (
                <>
                  <p className={layout.historyTitle}>Contact history ({p.history.length})</p>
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
            <span className={layout.tag}>No contact</span>
          )}
          {p.contact?.followUp && <span className={layout.tag}>Follow up {p.contact.followUp}</span>}
          {p.emailStatus && (
            <span className={layout.tag} title={"Email · " + p.emailStatus}>
              <Mail size={12} aria-hidden="true" />
              <span className="sr-only">Email · </span>
              {p.emailStatus}
            </span>
          )}
          {p.bookings[0] && (
            <span className={layout.tag}>
              Next {p.bookings[0].kind} · {date(p.bookings[0].start)}
            </span>
          )}
        </div>
      </div>
      <div className={layout.actions}>
        {p.resume ? (
          <a
            className={button}
            target="_blank"
            rel="noreferrer"
            title="Résumé"
            href={"/api/hiring/resume/" + p.id}
          >
            <FileText size={14} aria-hidden="true" />
            <span className="sr-only">Résumé</span>
          </a>
        ) : (
          <span className={layout.unavailable} title="Résumé unavailable">
            <FileText size={14} aria-hidden="true" />
            <span className="sr-only">Résumé unavailable</span>
          </span>
        )}
        {phone ? (
          <a className={button} href={phone.href} title={"Call " + phone.display}>
            <Phone size={14} aria-hidden="true" />
            <span className="sr-only">Call {phone.display}</span>
          </a>
        ) : (
          <span className={layout.unavailable} title="Phone unavailable">
            <Phone size={14} aria-hidden="true" />
            <span className="sr-only">Phone unavailable</span>
          </span>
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
                appointments
                  .filter((b) => (b.visitId ?? b.id) === (v.visitId ?? v.id))
                  .map((b) => b.id),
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
