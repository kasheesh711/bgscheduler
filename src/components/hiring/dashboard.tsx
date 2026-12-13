"use client";

import Link from "next/link";
import dynamic from "next/dynamic";

import { Component, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ComponentProps, type MouseEvent, type ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import type { RecordTab } from "./candidate-inspector";
import recordStyle from "./candidate-record.module.css";
import { CandidateFinder } from "./candidate-finder";
import {
  ArrowLeft, BriefcaseBusiness, CalendarDays, ChartColumn, ChartNoAxesColumnIncreasing,
  ChevronDown, ChevronRight, FileChartColumn, Layers3, LayoutGrid, TrendingUp, UserRoundCheck, UsersRound,
} from "lucide-react";
import { signIn } from "next-auth/react";
import { isRoleView, nickname } from "@/lib/hiring/role-views";
import { headName } from "@/lib/hiring/run-sheet";
import { GOOGLE_FREEBUSY_SCOPE, GOOGLE_SCOPES, type HiringConfig, type Stage, type Subject } from "@/lib/hiring/model";
import { assessmentRows } from "@/lib/hiring/assessment-view";
import { buildInsights, readyToInvite } from "@/lib/hiring/insights";
import { buildFunnel } from "@/lib/hiring/funnel";
import { dedupePriority, headDaysNotice } from "@/lib/hiring/rules";
import { candidateExtras, holdNote, workerWarning } from "@/lib/hiring/status";
import { campaignNames } from "@/lib/hiring/seek-view";
import type { dashboard, hiringCandidateRecord } from "@/lib/hiring/service";
import { HIRING_REPORTS, HIRING_VIEWS as VIEWS, hiringReportHref, restoreHiringScroll, saveHiringScroll } from "./hiring-report-nav";
import { CandidateTable, focusCandidateResults } from "./candidate-table";
import { EvidenceChart, LimitMeters, ScoreChart, SubjectChart } from "./pipeline-charts";

import { CapacityScreen } from "./capacity-screen";
import { OverviewAnalytics } from "./overview-analytics";
import type { CapacityReport } from "@/lib/hiring/capacity";
import { DemoBar, useDemoState, type DemoView } from "./demo-bar";
import { demoFetchInstalled, installDemoFetch } from "@/lib/hiring/demo";
import { KeptState } from "./kept-state";
import { nextRecordRead, readHiringRecord, type RecordRead } from "./record-read";
import { TabSkeleton } from "./tab-skeleton";
import css from "./dashboard.module.css";
import nav from "./pipeline-nav.module.css";

// Each tab's code loads apart from the dashboard. The dashboard starts the open tab's load beside its data load (`preload`),
// and the skeleton names the tab and has its shape, so nothing waits twice or moves when the code arrives.
const once = <T,>(load: () => Promise<T>) => {
  let promise: Promise<T> | undefined;
  // A failed load (a deploy replaced the file) is not kept, so the next try fetches again.
  return () => (promise ??= load().catch((error) => {
    promise = undefined;
    throw error;
  }));
};
/** A tab whose code did not load says so and offers a reload, instead of the whole page failing. */
class TabError extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <div role="alert" className={css.loading}>
        <p>Could not load this tab.</p>
        <button type="button" className={`${css.primary} ${css.retry}`} onClick={() => window.location.reload()}>Reload the page</button>
      </div>
    ) : this.props.children;
  }
}
const CHUNKS = {
  seek: once(() => import("./seek-screen")),
  calls: once(() => Promise.all([import("./calls-screen"), import("./role-screens")])),
  roles: once(() => import("./role-screens")),
  prescreen: once(() => import("./prescreen-screen")),
  visitday: once(() => import("./run-sheet-screen")),
  assessment: once(() => import("./assessment-screen")),
  // One unit, so the email-log jump does not land before the panel has its height.
  setup: once(() => Promise.all([import("./setup-panel"), import("./operations-rail")])),
  inspector: once(() => import("./candidate-inspector")),
};
const CHUNK_OF: Partial<Record<string, keyof typeof CHUNKS>> = {
  seek: "seek", calls: "calls", prescreen: "prescreen", visitday: "visitday", assessment: "assessment", setup: "setup",
  hr: "roles", admin: "roles", heads: "roles", mock: "roles", review: "roles", offer: "roles",
};
const skeleton = (name: string) => function Loading() {
  return <TabSkeleton label={`Loading hiring: ${name}…`} />;
};
const SeekScreen = dynamic(() => CHUNKS.seek().then((m) => m.SeekScreen), { loading: skeleton(VIEWS.seek) });
const CallsScreen = dynamic(() => CHUNKS.calls().then(([m]) => m.CallsScreen), { loading: skeleton(VIEWS.calls) });
const TodayCalls = dynamic(() => CHUNKS.calls().then(([, m]) => m.TodayCalls), { loading: () => null });
const AdminScreen = dynamic(() => CHUNKS.roles().then((m) => m.AdminScreen), { loading: skeleton(VIEWS.admin) });
const HeadsScreen = dynamic(() => CHUNKS.roles().then((m) => m.HeadsScreen), { loading: skeleton(VIEWS.heads) });
const HrScreen = dynamic(() => CHUNKS.roles().then((m) => m.HrScreen), { loading: skeleton(VIEWS.hr) });
const HiringReviewScreen = dynamic(() => CHUNKS.roles().then((m) => m.HiringReviewScreen), { loading: skeleton(VIEWS.review) });
const PreScreenScreen = dynamic(() => CHUNKS.prescreen().then((m) => m.PreScreenScreen), { loading: skeleton(VIEWS.prescreen) });
const RunSheetScreen = dynamic(() => CHUNKS.visitday().then((m) => m.RunSheetScreen), { loading: skeleton(VIEWS.visitday) });
const AssessmentScreen = dynamic(() => CHUNKS.assessment().then((m) => m.AssessmentScreen), { loading: skeleton(VIEWS.assessment) });
// Rules and setup with its rail, as one unit: the email-log jump lands only once the whole tab has its height.
const SetupTab = dynamic(() => CHUNKS.setup().then(([{ SetupPanel }, { OperationsRail }]) => function SetupTab({ rail, meters, ...panel }:
  ComponentProps<typeof SetupPanel> & { rail: ComponentProps<typeof OperationsRail> | null; meters: ReactNode }) {
  return <>
    <SetupPanel {...panel} />
    {/* Moved from the Overview (25 Nov 2026): send limits and system state, beside the rules that set them. */}
    {rail && <div className={css.layout}>
      <div className={css.main}>{meters}</div>
      <OperationsRail {...rail} />
    </div>}
  </>;
}), { loading: skeleton(VIEWS.setup) });
const CandidateInspector = dynamic(() => CHUNKS.inspector().then((m) => m.CandidateInspector), {
  loading: () => <p role="status" className={css.loading}>Loading candidate record…</p>,
});

export type HiringData = Awaited<ReturnType<typeof dashboard>> & {
  inboxAccess?: boolean;
  reviewAccess?: { hr: boolean; gift: boolean };
  /** The head who is signed in, so /hiring opens on their own Heads screen. Null for other staff. */
  viewerHead?: string | null;
  /** The head who gives the final sign-off (Gift). Their Heads screen lists the final reviews too. */
  finalReviewer?: string | null;
  google: { connected: boolean; email: string; lastError: string | null; callCalendar: "readable" | "reconnect" | "unreadable" };
};
export type HiringCandidate = HiringData["candidates"][number];
/** One candidate with everything the open panels show (evidence, reasons, notes), from `?candidateId=…&record=1`. */
export type HiringRecord = Awaited<ReturnType<typeof hiringCandidateRecord>>;
export type PreScreenFilter = "all" | "Queued" | "Sent" | "Replied" | "No reply" | "Visit booked";
export type CandidateFilter = {
  stage: Stage | "all" | "ready";
  prescreen: PreScreenFilter;
  bucket: number | null;
  subject: Subject | null;
  /** Only these candidates, such as the stuck ones from the pipeline board. */
  ids?: string[];
  /** What `ids` are, for the filter line ("Stuck" when absent). */
  label?: string;
  timingEvidence?: Record<string, string>;
};
export type Command = (body: unknown, onReload?: (data: HiringData | null) => void, onError?: (message: string, status?: number) => void) => Promise<boolean>;
export const NO_FILTER: CandidateFilter = { stage: "all", prescreen: "all", bucket: null, subject: null };

export type HiringView = keyof typeof VIEWS;
// Kevin, 24 Nov 2026: there is no HR team now. SEEK intake and HR calls are retired from the tabs, and the HR role screen
// has no button. The screens stay in the code, and `?view=seek`, `?view=calls` and `?view=hr` still open them: Gift's
// review link uses `?view=hr`.
const STEPS = ["prescreen", "assessment", "mock", "review", "offer"] as const;
const WORKSPACE = [
  ["overview", ChartNoAxesColumnIncreasing], ["candidates", UsersRound], ["visitday", CalendarDays], ["capacity", Layers3],
] as const;
const REPORTS = [
  ["current-funnel", ChartColumn], ["paper-results", FileChartColumn], ["ats-outcomes", TrendingUp],
] as const;
const MORE_TOOLS = ["setup", "admin", "heads"] as const;
const TOOL_HINTS = { setup: "Scores, limits and messages", admin: "Rooms and papers", heads: "Mock teaching and decisions" } as const;
function closeToolsMenu(menu: HTMLDetailsElement) {
  menu.open = false;
  menu.querySelector("summary")?.focus({ preventScroll: true });
}

function dismissToolsMenu(event: KeyboardEvent<HTMLDetailsElement>) {
  if (event.key !== "Escape" || !event.currentTarget.open) return;
  event.preventDefault();
  event.stopPropagation();
  closeToolsMenu(event.currentTarget);
}
function ToolsMenu({ label, children, className, panelClass }: {
  label: ReactNode; children: ReactNode; className: string; panelClass: string;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const keyboard = useRef(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const menu = ref.current;
    if (!open || !menu) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !menu.contains(event.target)) {
        if (menu.contains(document.activeElement)) closeToolsMenu(menu);
        else menu.open = false;
      }
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);
  return <details ref={ref} className={className}
    onKeyDown={dismissToolsMenu}
    onBlur={(event) => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
    }}
    onToggle={(event) => {
      const menu = event.currentTarget;
      setOpen(menu.open);
      if (menu.open && keyboard.current) close.current?.focus({ preventScroll: true });
      keyboard.current = false;
    }}>
    <summary onKeyDown={(event) => {
      if (event.key === "Enter" || event.key === " ") keyboard.current = true;
    }}>{label}</summary>
    <div className={panelClass}>
      <button ref={close} type="button" className={nav.closeTools} onClick={() => {
        if (ref.current) closeToolsMenu(ref.current);
      }}>Close menu <kbd>Esc</kbd></button>
      {children}
    </div>
  </details>;
}

/** Keep the handoff or scope visible when the title alone does not explain it. */
const PURPOSE: Record<Exclude<HiringView, "hr" | "heads" | "offer" | "prescreen">, string> = {
  // The Overview's chart names its own purpose.
  overview: "",
  candidates: "",
  capacity: "",
  seek: "Check applications and ATS scores.",
  calls: "Record call outcomes and notes.",
  visitday: "",
  assessment: "",
  mock: "",
  review: "Kevin sends the behavioral assessment to Gift for a decision.",
  setup: "Changes apply to all hiring views.",
  admin: "Check visits, print papers and upload scans.",
};
/** The browser remembers a role screen, so /hiring opens on it the next time. */
const ROLE_KEY = "hiring-role-view";
function remember(name: string | null) {
  try {
    if (name) window.localStorage.setItem(ROLE_KEY, name);
    else window.localStorage.removeItem(ROLE_KEY);
  } catch {
    // Storage can be blocked. The link still opens the screen.
  }
}

function subscribeToReviewLink(change: () => void) {
  window.addEventListener("hashchange", change);
  window.addEventListener("popstate", change);
  return () => {
    window.removeEventListener("hashchange", change);
    window.removeEventListener("popstate", change);
  };
}

/**
 * `head`: the signed-in head, known before the data loads, so a head never sees the full dashboard first.
 * `fullAccess`: the signed-in admin has no page limit, so as a head they keep the way to the full dashboard.
 */
export function HiringDashboard({ head = null, fullAccess = false }: { head?: string | null; fullAccess?: boolean } = {}) {
  const [data, setData] = useState<HiringData | null>(null);
  const [config, setConfig] = useState<HiringConfig | null>(null);
  const [configRevision, setConfigRevision] = useState(0);
  const [error, setError] = useState("");
  const [retrying, setRetrying] = useState(false);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const search = useSearchParams();
  const pathname = usePathname();
  const routeId = pathname.match(/^\/hiring\/candidates\/([a-zA-Z0-9_-]+)\/?$/)?.[1];
  const originView = search.get("from");
  const param = routeId ? (originView && Object.hasOwn(VIEWS, originView) && !isRoleView(originView) ? originView : "candidates") : search.get("view");
  // ?head=Ek: staff open that head's screen as the head sees it.
  const headParam = search.get("head");
  // Demo mode (?demo=1): a made-up candidate, and every hiring request is answered in the browser. See demo.ts.
  const demo = search.get("demo") === "1";
  // Before any child effect can send a request. The call does nothing after the first time.
  if (demo) installDemoFetch();
  // A menu link can leave demo mode with no page load. The real page must never read demo answers, so load it again.
  useEffect(() => {
    if (!demo && demoFetchInstalled()) window.location.reload();
  }, [demo]);
  const demoStep = useDemoState();
  const [briefOpen, setBriefOpen] = useState(false);
  const [newReportTab, setNewReportTab] = useState(false);
  const hash = useSyncExternalStore(subscribeToReviewLink, () => window.location.hash, () => null);
  const reviewLink = param === "hr" && hash ? /^#review-(.+)$/.exec(hash)?.[1] : undefined;
  const giftOnly = !!data?.reviewAccess?.gift && !data.reviewAccess.hr;
  const linkedReview = data?.reviewAccess?.gift ? reviewLink : undefined;
  // Gift's review email link opens her Heads screen with that review open, when she is a head; else the review screen.
  const view: HiringView = giftOnly && linkedReview ? ((data?.viewerHead ?? head) ? "heads" : "review") : param && Object.hasOwn(VIEWS, param) ? (param as HiringView) : (data?.viewerHead ?? head ?? headParam) ? "heads" : "overview";
  const giftReview = view === "review" && giftOnly;
  const offer = view === "offer";
  const prescreen = view === "prescreen";
  const showCandidates = view === "overview" || view === "candidates";
  const offerLoadFailed = offer && (data ? data.offers == null : !!error);
  const loaded = !!data;
  // Start the open tab's code beside the data load, not after it.
  useEffect(() => {
    const chunk = CHUNK_OF[view] ?? (showCandidates ? "inspector" : undefined);
    if (chunk) void CHUNKS[chunk]();
  }, [view, showCandidates]);
  // The Calls "oldest" count reads this clock, set once per page load, as when the hidden tab mounted with the data.
  const [loadedAt] = useState(() => Date.now());
  const [overviewOpened, setOverviewOpened] = useState(false);
  useEffect(() => {
    if (loaded && showCandidates) setOverviewOpened(true);
  }, [loaded, showCandidates]);
  const [messageKey, setMessageKey] = useState<string | null>();
  // Next.js keeps useSearchParams in step with pushState, and this does not reload the page.
  const setView = (name: HiringView, keepRole = false) => {
    if (name !== "setup") setMessageKey(undefined);
    // Leaving a role screen for the full dashboard forgets it. Opening one remembers it.
    if (!keepRole && !demo) remember(isRoleView(name) ? name : null);
    if (name !== view) window.history.pushState(null, "", `?view=${name}${demo ? "&demo=1" : ""}`);
  };
  const role = isRoleView(view);
  useEffect(() => {
    // The demo must not change the screen that the real /hiring opens on.
    if (demo || hash === null || (reviewLink && (!loaded || giftOnly))) return;
    if (isRoleView(param)) return remember(param);
    // A signed-in head always opens on their own list, never on a role screen the browser saved.
    if (param || head || headParam) return;
    try {
      const saved = window.localStorage.getItem(ROLE_KEY);
      if (isRoleView(saved)) window.history.replaceState(null, "", `?view=${saved}`);
    } catch {
      // As in remember().
    }
  }, [demo, param, hash, reviewLink, loaded, giftOnly, head, headParam]);
  const selected = routeId ?? (showCandidates ? search.get("candidate") : null);
  // In-page history changes keep the server title from the first URL.
  useEffect(() => {
    document.title = selected ? "Candidate | BeGifted Ops" : "Tutor Hiring | BeGifted Ops";
  }, [selected]);
  const section = search.get("section");
  const recordTab: RecordTab = section === "resume" || section === "paper" || section === "mock" ||
    section === "activity" || section === "actions" ? section : "profile";
  const returnTarget = useRef<HTMLElement | null>(null);
  const openRecord = useCallback((id: string, tab: RecordTab = "profile") => {
    const params = new URLSearchParams({ from: view });
    if (tab !== "profile") params.set("section", tab);
    if (demo) params.set("demo", "1");
    const href = `/hiring/candidates/${encodeURIComponent(id)}?${params}`;
    if (selected) {
      window.history.replaceState(null, "", href);
    } else {
      const active = document.activeElement;
      returnTarget.current = active instanceof HTMLElement ? active : null;
      window.history.pushState(null, "", href);
    }
  }, [demo, selected, view]);
  const [recordAttempt, setRecordAttempt] = useState(0);
  const [recordRead, setRecordRead] = useState<RecordRead | null>(null);
  const [assessmentVisit, setAssessmentVisit] = useState<string | null>(null);
  const openResume = useCallback((id: string) => openRecord(id, "resume"), [openRecord]);
  const [filter, setFilter] = useState<CandidateFilter>(NO_FILTER);
  const [previousResults, setPreviousResults] = useState<{ filter: CandidateFilter; opener: HTMLElement | null } | null>(null);
  // Read once by the Capacity tab; the Overview forecast compares with its hire-now numbers.
  const [capacity, setCapacity] = useState<CapacityReport | null>(null);
  // Head ticks not saved yet. They live here, not in the setup panel, so a tab switch does not drop them.
  const [dayDrafts, setDayDrafts] = useState<Record<string, boolean[]>>({});
  // Only the open tab is mounted. What each tab shows (its search, filters, open item) waits here for its return.
  const [kept] = useState(() => new Map<string, unknown>());
  useEffect(() => {
    // The panel of another candidate starts fresh, as a new panel did before.
    for (const key of [...kept.keys()]) if (key.startsWith("inspector.") && !key.startsWith(`inspector.${selected}.`)) kept.delete(key);
  }, [kept, selected]);

  const configLoaded = useRef(false);
  async function load(keepConfig = false): Promise<HiringData> {
    const response = await fetch("/api/hiring", { cache: "no-store" });
    const value = await response.json();
    if (!response.ok) throw new Error(value.error);
    // The open tab's code, started beside the request, is in before its data shows.
    const chunk = CHUNK_OF[view];
    // A slow or failed file never holds the data back for long; the tab then shows its own skeleton or error.
    if (chunk) await Promise.race([CHUNKS[chunk]().catch(() => {}), new Promise((resolve) => setTimeout(resolve, 3000))]);
    setData(value);
    // A candidate decision must not discard setup edits that are not yet saved.
    if (!keepConfig || !configLoaded.current) {
      configLoaded.current = true;
      // The server refuses a subject listed twice, so the draft drops the repeat and a save can repair it.
      setConfig({ ...value.config, subjectPriority: dedupePriority(value.config.subjectPriority) });
      // A save must carry the revision these edits started from, so a stale save gets a 409.
      setConfigRevision(value.revision);
    }
    return value;
  }
  const reload = async () => { await load(true); };
  const [retryFocus, setRetryFocus] = useState(false);
  const clearRetryFocus = useCallback(() => setRetryFocus(false), []);
  /**
   * The list reload after a command, with the open record read beside it so the row and the panel change together.
   * If they disagree on the revision (a write landed between the two reads), the list loads once more.
   */
  async function reloadWithRecord(keepConfig: boolean): Promise<HiringData> {
    const id = openRecordId.current;
    const [value, fresh] = await Promise.all([load(keepConfig), id ? readHiringRecord(id) : Promise.resolve(null)]);
    if (!id) return value;
    setRecordRead((last) => nextRecordRead(last, id, fresh));
    const row = value.candidates.find((c) => c.id === id) ?? value.assessmentCandidates?.find((c) => c.id === id);
    return fresh && row && fresh.revision !== row.revision ? load(keepConfig) : value;
  }
  // In demo mode a new step is a new payload.
  useEffect(() => {
    // One quiet retry before an error: a short outage then never shows (critic review, round 22).
    // After a short wait, so a waking database or a cold start is covered too (critic review, round 23).
    load(true).catch(() => new Promise((resolve) => setTimeout(resolve, 1500)).then(() => load(true))).catch((e) => setError(e.message));
  }, [demoStep]);
  const command: Command = async (body, onReload, onError) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/hiring", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok && onError) {
        const value = await response.json().catch(() => null);
        onError(typeof value?.error === "string" ? value.error : "", response.status);
        // A refused time change often means the candidate changed. The panel stays open, so it needs the new revision.
        if ((body as { action?: string }).action === "move_visit") await reloadWithRecord(true).catch(() => null);
        return false;
      }
      const value = await response.json();
      if (!response.ok) throw new Error(value.error);
      const action = (body as { action: string }).action;
      if (action === "call_notes") {
        const { id } = body as { id: string };
        const notes = value.notes as NonNullable<NonNullable<HiringCandidate["callReview"]>["notes"]>;
        setData((current) => current && {
          ...current,
          candidates: current.candidates.map((candidate) => candidate.id === id
            ? { ...candidate, callReview: { good: null, tries: [], ...candidate.callReview, notes } }
            : candidate),
        });
        return true;
      }
      let saved = "Saved.";
      if (action === "head_days") {
        // The server checked the revision before it saved, so the new one belongs to this draft. A head with no
        // attendance record also has a new fallback week, which the draft must carry or the next save would undo it.
        // This comes before the reload, so a failed reload does not leave the old revision.
        const key = (body as { key: string }).key;
        setConfigRevision(value.revision);
        if (value.fallbackWeek)
          setConfig((c) =>
            c && { ...c, interviewers: c.interviewers.map((i) => (i.canonicalKey === key ? { ...i, fallbackWeek: value.fallbackWeek } : i)) },
          );
        saved = headDaysNotice(value.affectedVisits === undefined ? 0 : value.affectedVisits);
      }
      if (onReload) {
        onReload(await reloadWithRecord(true).catch(() => null));
        return true;
      }
      setNotice(saved);
      // The save is done. If only the reload fails, say so, and do not call the save a failure.
      await reloadWithRecord(action !== "settings").catch(() => setError("Saved, but the page could not refresh. Reload this page."));
      return true;
    } catch (e) {
      const message = e instanceof Error ? e.message : "Could not save.";
      if (onError) onError("");
      else setError(message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  async function connect() {
    // The Google sign-in leaves the page, so demo mode does not start it.
    if (demo) return setNotice("This part is not in the demo.");
    setBusy(true);
    setError("");
    try {
      if (!config) return;
      await signIn(
        "google",
        { callbackUrl: "/hiring" },
        {
          prompt: "consent",
          access_type: "offline",
          include_granted_scopes: "true",
          login_hint: config.connectedEmail,
          scope: [
            "openid",
            "email",
            "profile",
            "https://www.googleapis.com/auth/drive.file",
            ...GOOGLE_SCOPES,
            // Lets Hiring read free and busy time on the people@ calendar for the HR call list.
            GOOGLE_FREEBUSY_SCOPE,
          ].join(" "),
        },
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not connect.");
      setBusy(false);
    }
  }

  const { observedAt, ready } = useMemo(() => ({
    observedAt: new Date(),
    ready: new Set(data?.candidates.filter((c) => readyToInvite(c, data.config)).map((c) => c.id) ?? []),
  }), [data]);
  const showOverview = showCandidates || overviewOpened;
  const needsInsights = showOverview || view === "setup";
  const insights = useMemo(
    () => data && needsInsights ? buildInsights(data, observedAt, ready.size) : null,
    [data, needsInsights, observedAt, ready],
  );
  // Built once per load for the Overview table and analytics, which each built it before.
  const funnel = useMemo(() => data && showOverview ? buildFunnel(data, observedAt) : null, [data, showOverview, observedAt]);
  const extras = useMemo(
    () =>
      data
        ? candidateExtras(
            data.candidates,
            data.outbox,
            data.bookings,
            ready,
            new Date(),
            new Set(Object.keys(data.holds).filter((id) => data.holds[id].funnel === "onsite")),
          )
        : new Map(),
    [data, ready],
  );
  const clashes = useMemo(() => new Set(data?.visitClashes.candidateIds ?? []), [data]);
  const holds = useMemo(
    () =>
      new Map(
        data?.candidates.flatMap((c) => {
          const note = holdNote(c, data.holds[c.id], data.config);
          return note ? [[c.id, note] as const] : [];
        }) ?? [],
      ),
    [data],
  );
  function showTableFilter(next: CandidateFilter) {
    setFilter(next);
    focusCandidateResults();
  }

  // The list holds no evidence or notes. The panel draws from the list row at once and fills them from the one-candidate
  // read, which starts with the page (it needs no list) and again with each list reload after a command.
  const restricted = !fullAccess && (data?.viewerHead || head || giftOnly);
  const recordId = data && !role && !giftReview && !restricted ? selected : null;
  const openRecordId = useRef(recordId);
  openRecordId.current = recordId;
  useEffect(() => {
    if (!recordId) return;
    const request = new AbortController();
    void readHiringRecord(recordId, request.signal).then((fresh) => {
      if (!request.signal.aborted) setRecordRead((last) => nextRecordRead(last, recordId, fresh));
    });
    return () => request.abort();
  }, [recordAttempt, recordId]);
  const sameRecord = recordRead?.id === selected ? recordRead : null;
  const recordPending = !!recordId && !sameRecord;
  const listRow = selected ? data?.candidates.find((c) => c.id === selected) ?? data?.assessmentCandidates?.find((c) => c.id === selected) : undefined;
  const detail = sameRecord?.record;
  const candidate = detail && (!listRow || detail.revision >= listRow.revision) ? detail : listRow;
  function closeRecord() {
    if (restricted) window.history.replaceState(null, "", "/hiring");
    else if (routeId && returnTarget.current) window.history.back();
    else window.history.replaceState(null, "", `/hiring?view=${view}${demo ? "&demo=1" : ""}`);
  }
  useLayoutEffect(() => {
    if (selected || !returnTarget.current) return;
    const target = returnTarget.current;
    returnTarget.current = null;
    const fallback = document.getElementById("hiring-candidate-results") ?? document.querySelector<HTMLElement>('[role="search"] input');
    (target !== document.body && target.getClientRects().length ? target : fallback)?.focus({ preventScroll: true });
  }, [selected]);
  const openEmailLog = (key: string | null) => {
    setMessageKey(key);
    setView("setup");
  };
  const step = STEPS.findIndex((name) => name === view) + 1;
  const surface = useRef<HTMLDivElement>(null);
  const switchView = (name: HiringView) => {
    if (name !== view && surface.current) surface.current.scrollTop = 0;
    setView(name);
  };
  function openClashCalendar() {
    kept.set("assessment.mode", "calendar");
    setAssessmentVisit(null);
    switchView("assessment");
  }
  const reportFrom = param && Object.hasOwn(VIEWS, param) ? view : "dashboard";
  const scrollKey = `workspace:${reportFrom}`;
  useLayoutEffect(() => {
    if (loaded && !demo) return restoreHiringScroll(scrollKey, surface.current);
  }, [loaded, demo, scrollKey]);
  const personalHead = data?.viewerHead ?? head;
  const paperChecksDue = fullAccess && personalHead && data
    ? data.paperChecks.filter((check) => check.head === personalHead && !check.done && check.path).length
    : null;
  const personalTask = paperChecksDue === null ? "Your mock teaching and decisions" : paperChecksDue === 0
    ? "No papers to re-mark" : `${paperChecksDue} ${paperChecksDue === 1 ? "paper" : "papers"} to re-mark`;
  const chooseWorkspace = (event: MouseEvent<HTMLAnchorElement>, name: HiringView) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const menu = event.currentTarget.closest("details");
    if (menu) closeToolsMenu(menu);
    switchView(name);
  };
  const workspaceLink = (name: HiringView, label: string, icon?: ReactNode, hint?: string, descriptionId?: string) => (
    <a key={name} href={`/hiring?view=${name}${demo ? "&demo=1" : ""}`} aria-label={label}
      aria-current={view === name ? "page" : undefined} aria-describedby={descriptionId} onClick={(event) => chooseWorkspace(event, name)}>
      {icon}<span>{label}{hint && <small id={descriptionId}>{hint}</small>}</span>
    </a>
  );
  const staffTools = (phone: boolean) => <>
    {MORE_TOOLS.map((name) => workspaceLink(name, name === "heads" && personalHead ? "My list" : VIEWS[name], null,
      name === "heads" && personalHead ? personalTask : TOOL_HINTS[name], `hiring-${phone ? "phone" : "desktop"}-${name}-task`))}
    {data && <small className={nav.settings}>SEEK {campaignNames(data.config.seekJobs)} · Threshold {data.config.profileThreshold}/100<br />
      Automation {data.config.enabled ? "on" : "paused"} · Messages {data.config.deliveryEnabled ? "on" : "paused"}
    </small>}
    {!demo && <label className={nav.reportPreference}>
      <input type="checkbox" checked={newReportTab} onChange={(event) => setNewReportTab(event.target.checked)} />
      <span>Open reports in new tabs</span>
    </label>}
    {!demo && <a href="/hiring?demo=1" target="_blank" rel="noopener" aria-label="Practice demo, opens in a new tab">
      <span>Practice demo ↗<small>Sample data</small></span>
    </a>}
  </>;
  const relatedPages = <div className={nav.related}>
    {!demo && data?.inboxAccess && <Link href="/hiring/inbox" prefetch={false}>Candidate inbox</Link>}
    {fullAccess && !demo && <Link href="/hiring/staff" prefetch={false} aria-label="Staff hiring: office roles">
      <UsersRound aria-hidden />Staff hiring
    </Link>}
    {!demo && data?.reviewAccess?.hr && <Link href="/hiring/onboarding" prefetch={false} aria-label="Tutor onboarding and Experts access">
      <UserRoundCheck aria-hidden />Onboarding
    </Link>}
  </div>;
  const navigation = (phone: boolean) => (
    <nav className={nav.tools} aria-label="Hiring tools">
      <div className={nav.toolGroup} role="group" aria-label="Workspace">
        <span className={nav.groupLabel} aria-hidden>Workspace</span>
        {WORKSPACE.map(([name, Icon]) => workspaceLink(name, VIEWS[name], <Icon aria-hidden />))}
      </div>
      <nav className={nav.toolGroup} aria-label="Hiring steps">
        <span className={nav.groupLabel} aria-hidden>Hiring steps</span>
        <ol className={nav.steps} role="list">
          {STEPS.map((name, index) => (
            <li key={name}>
              <button type="button" data-review={name === "review" ? "" : undefined} aria-pressed={view === name} onClick={(event) => {
                const menu = event.currentTarget.closest("details");
                if (menu) closeToolsMenu(menu);
                switchView(name);
              }}>
                <span aria-hidden>{index + 1}</span>{VIEWS[name]}
              </button>
            </li>
          ))}
        </ol>
      </nav>
      {!demo && <div className={nav.toolGroup} role="group" aria-label="Hiring reports">
        <span className={nav.groupLabel} aria-hidden>Reports</span>
        {REPORTS.map(([report, Icon]) =>
          <Link key={report} href={hiringReportHref(report, reportFrom)} prefetch={false} scroll={false}
            target={newReportTab ? "_blank" : undefined} rel={newReportTab ? "noopener" : undefined}
            onNavigate={() => saveHiringScroll(scrollKey, surface.current)}>
            <Icon aria-hidden />{HIRING_REPORTS[report]}
          </Link>)}
      </div>}
      <div className={nav.utilities}>
        {relatedPages}
        {phone ? <div className={nav.toolGroup} role="group" aria-label="More tools">
          <span className={nav.groupLabel} aria-hidden>More tools</span>
          {staffTools(true)}
        </div> : <ToolsMenu className={nav.moreTools} panelClass={nav.moreItems}
          label={<><LayoutGrid aria-hidden /><span>More tools</span><ChevronRight aria-hidden /></>}>
          {relatedPages}
          {staffTools(false)}
        </ToolsMenu>}
      </div>
    </nav>
  );
  const worker = data && workerWarning(data.config.enabled, data.workerAt);
  const clashCount = data?.visitClashes.bookingIds?.length || clashes.size;
  const paused = data && [
    !data.config.enabled && "Automation paused",
    !data.config.deliveryEnabled && "Messages paused",
  ].filter(Boolean).join(" · ");

  if ((param === "hr" && hash === null) || (reviewLink && !loaded && !error)) return <TabSkeleton label="Loading hiring…" />;

  const candidateTable = showCandidates && data && insights && funnel && (
    <CandidateTable
      candidates={data.candidates}
      funnel={funnel}
      insights={insights}
      ready={ready}
      extras={extras}
      holds={holds}
      clashes={clashes}
      weights={data.config.profileWeights}
      threshold={data.config.profileThreshold}
      filter={filter}
      setFilter={setFilter}
      onReturnFromFinding={filter.ids && previousResults ? () => {
        setFilter(previousResults.filter);
        setPreviousResults(null);
        if (previousResults.opener?.getClientRects().length) previousResults.opener.focus();
        else focusCandidateResults();
      } : undefined}
      selected={selected}
      onSelect={openRecord}
      onOpenResume={openResume}
    />
  );

  return (
    <KeptState value={kept}>
    {(!selected || returnTarget.current) && <div data-view={view} hidden={!!selected} className={css.surface} data-heads-review={view === "heads" || view === "review" ? "" : undefined} data-offer={offer ? "" : undefined} data-prescreen={prescreen ? "" : undefined}>
      {!role && <header className={nav.desktop}>
        <div className={nav.brand}><BriefcaseBusiness aria-hidden />Tutor hiring</div>
        {navigation(false)}
      </header>}
      {!role && !giftReview && (view !== "review" || loaded || !!error) && <header className={nav.mobile}>
        <ToolsMenu className={nav.menu} panelClass={nav.phonePanel}
          label={<>
            {step ? <span className={nav.stepNumber}>{step} </span> : <BriefcaseBusiness aria-hidden size={20} />}
            <span>{VIEWS[view]}</span><span className="sr-only">, hiring menu</span><ChevronDown aria-hidden size={18} />
          </>}>
          {navigation(true)}
        </ToolsMenu>
      </header>}
      <div ref={surface} data-workspace className={css.workspace}>
      {demo && !selected && <DemoBar onStep={(name: DemoView) => setView(name, true)} briefOpen={briefOpen} setBriefOpen={setBriefOpen} />}
      <header className={css.topbar} data-role={role || giftReview ? "" : undefined}>
        <div>
          <h1 className={css.title}>
            {view === "heads" && personalHead ? "My list" : VIEWS[view]}
          </h1>
          {view === "heads" && data?.viewerHead && <p className={css.subtitle}>{nickname(headName(data.viewerHead, data.tutors))}</p>}
          {role && !demo && data?.inboxAccess && <Link className="text-sm underline" href="/hiring/inbox">Candidate inbox</Link>}
          {role && view !== "heads" && !demo && data?.reviewAccess?.hr &&
            <Link className="text-sm underline underline-offset-4" href="/hiring/onboarding">Tutor onboarding and Experts access</Link>}
        </div>
        {!role && !demo && !giftReview && <CandidateFinder onOpen={openRecord} />}
        {showCandidates && data && <time className={css.snapshot} dateTime={observedAt.toISOString()}>
          Loaded {observedAt.toLocaleTimeString("en-GB", { timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit" })} Bangkok
        </time>}
        <div role="status" className={css.notice}>{view === "setup" || prescreen ? "" : notice}</div>
        {((role && !(view === "heads" && personalHead && !fullAccess)) || giftReview) &&
          <div className={`${css.viewSwitch} ${giftReview ? css.phoneOnly : ""}`}>
            <button type="button" onClick={() => switchView("overview")}><ArrowLeft size={16} aria-hidden />Full dashboard</button>
          </div>}
      </header>
      {view !== "hr" && view !== "heads" && view !== "offer" && view !== "prescreen" && !giftReview && PURPOSE[view] && (
        <p className={css.purpose}>{PURPOSE[view]}</p>
      )}
      {/* A head's failed first load has its own message and retry below. */}
      {error && view !== "setup" && !prescreen && !offerLoadFailed && !(view === "heads" && !data) && (
        <p role="alert" className={css.alert}>
          {error}
        </p>
      )}
      {!role && data?.workerError && (
        <p role="alert" className={css.alert}>
          {data.workerError}
        </p>
      )}
      <div className={css.alertRow}>
      {!role && view !== "overview" && (worker || paused) && <div className={css.systemStatus}>
        {paused && !giftReview && <span>{paused}</span>}
        {worker && <span role="alert" title={worker} aria-label={worker}>{worker.split(". ")[0].replace("Automation is on, but the worker", "Automation")}</span>}
      </div>}
      {!role && view !== "setup" && data && data.configProblems.length > 0 && (
        <p role="alert" className={css.alert}>
          The worker stopped. Check Rules and setup. {data.configProblems.join(" ")}
        </p>
      )}
      {view !== "hr" && view !== "overview" && view !== "assessment" && data && (clashCount > 0 || data.visitClashes.stale) && (
        <p role="alert" className={css.clashNotice}>
          {clashCount ? `${clashCount} visit clash${clashCount === 1 ? "" : "es"} · Bookings unchanged` : "Old or missing Wise data may hide clashes."}
          {!role ? <button type="button" aria-label="Check calendar for Paper test clashes" className={css.alertLink} onClick={openClashCalendar}>Check calendar</button>
            : " Check the Paper test calendar."}
        </p>
      )}
      </div>
      {/* Outside the main load: this tab reads its own endpoint, so it opens at once and survives a failed load. */}
      <div hidden={view !== "capacity"} className={css.viewPane}>
        <CapacityScreen active={view === "capacity"} onReport={setCapacity} />
      </div>
      {offerLoadFailed || (prescreen && !data && error) ? (
        <div className={css.loading}>
          <p role="alert" className={css.offerLoadAlert}>{prescreen ? "Could not load pre-screen." : "Could not load offers."}</p>
          <button type="button" className={`${css.primary} ${css.retry} ${css.offerRetry}`} aria-disabled={retrying || undefined} onClick={async () => {
            if (retrying) return;
            setRetrying(true);
            try {
              await load(true);
              setError("");
              window.requestAnimationFrame(() => document.getElementById(prescreen ? "prescreen-queue" : "approved-offers")?.focus());
            } catch (error) {
              setError(error instanceof Error ? error.message : "Could not load the list.");
            } finally {
              setRetrying(false);
            }
          }}>Try again</button>
          <p role="status">{retrying ? (prescreen ? "Loading pre-screen…" : "Loading offers…") : ""}</p>
        </div>
      ) : !data || !config ? (
        error ? (
          view === "heads" ? (
            // A head cannot check the setup, so the list offers a retry and names who to ask (Sol review, round 18).
            // The button stays while it retries, so focus is not lost; on success focus moves to the list (Sol review, round 20).
            <div className={css.loading}>
              <p role="alert">Could not load your hiring list.</p>
              <button type="button" className={`${css.primary} ${css.retry}`} aria-disabled={retrying || undefined} onClick={() => {
                if (retrying) return;
                setRetrying(true);
                load(true).then(() => {
                  setError("");
                  // HeadsScreen moves focus when it is drawn: its code can arrive after the data.
                  setRetryFocus(true);
                }).catch((e) => setError(e.message)).finally(() => setRetrying(false));
              }}>Try again</button>
              <p role="status">{retrying ? "Loading your hiring list…" : "If it fails again, ask BeGifted admin."}</p>
            </div>
          ) : (
            <p role="status" className={css.loading} hidden={view === "capacity"}>
              Check the hiring setup and reload this page.
            </p>
          )
        ) : (
          <TabSkeleton label={view === "heads" ? "Loading your hiring list…" : `Loading hiring: ${VIEWS[view]}…`} hidden={view === "capacity"} />
        )
      ) : (
        <TabError key={view}>
        {view === "setup" && (
          <SetupTab rail={insights && { data, insights, busy, connect, onSelect: openRecord, messageKey }}
            meters={<LimitMeters usage={data.usage} headMocks={data.headMocks} config={data.config} tutors={data.tutors} />}
            data={data}
            config={config}
            revision={configRevision}
            setConfig={setConfig}
            busy={busy}
            connect={connect}
            command={command}
            dayDrafts={dayDrafts}
            setDayDrafts={setDayDrafts}
            error={error}
            notice={notice}
          />
        )}
        {/* Only the open tab is mounted; its filters and open item wait in `kept` (see kept-state.tsx). */}
        {view === "seek" && <div className={css.viewPane}>
          <SeekScreen
            data={data}
            extras={extras}
            holds={holds}
            onOpenRecord={openRecord}
            command={command}
            busy={busy}
          />
        </div>}
        {view === "calls" && <div className={css.viewPane}>
          <TodayCalls data={data} command={command} busy={busy} />
          <CallsScreen loadedAt={loadedAt} data={data} extras={extras} holds={holds} onOpenRecord={openRecord} command={command} busy={busy} />
        </div>}
        {prescreen && <PreScreenScreen data={data} extras={extras} command={command} busy={busy}
          reload={() => load(true)} onOpenEmailLog={openEmailLog} onOpenOverview={() => setView("overview")} />}
        {view === "hr" && <HrScreen data={data} command={command} busy={busy} linkedReview={linkedReview} onOpenResults={() => setView("assessment", true)} />}
        {view === "admin" && <AdminScreen data={data} reload={reload} onOpenResults={(id) => {
          setAssessmentVisit(id);
          setView("assessment", true);
        }} />}
        {(view === "heads" || view === "mock") && <HeadsScreen data={data} showSchedule={view === "mock" && fullAccess} onOpenRecord={openRecord} head={view === "heads" ? data.viewerHead : undefined} open={linkedReview} reload={reload} focusOnMount={retryFocus} onFocused={clearRetryFocus} />}
        {(view === "review" || view === "offer") && (
          <HiringReviewScreen key={view} data={data} offers={view === "offer"} linkedReview={linkedReview} reload={reload}
            onOpenEmailLog={openEmailLog}
            onFinalReview={() => setView("review")} onOpenResults={(id) => {
              const rows = assessmentRows(data.bookings, data.papers, data.mocks).filter((row) => row.candidateId === id);
              setAssessmentVisit((rows.find((row) => row.mockAt) ?? rows[0])?.key ?? null);
              setView("assessment");
            }} />
        )}
        {view === "visitday" && <div className={css.viewPane}>
          <RunSheetScreen data={data} onOpenRecord={openRecord} />
        </div>}
        {view === "assessment" && <div className={css.viewPane}>
          <AssessmentScreen data={data} selectedVisit={assessmentVisit} onSelectVisit={setAssessmentVisit} onOpenRecord={openRecord} command={command} reload={reload} busy={busy} />
        </div>}
        {showCandidates && insights && funnel && <div className={css.layout}>
          <div className={css.main}>
            {view === "candidates" ? candidateTable : <>
              <OverviewAnalytics
                data={data}
                now={observedAt}
                funnel={funnel}
                capacity={capacity}
                onOpen={openRecord}
                onPaperTest={openClashCalendar}
                onShow={(ids, label, opener, timingEvidence) => {
                  // An empty list shows nobody, so a zero count never opens the whole table.
                  setPreviousResults({
                    filter: filter.ids && previousResults ? previousResults.filter : filter,
                    opener: opener ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null),
                  });
                  showTableFilter({ ...NO_FILTER, ids: [...ids], label, timingEvidence });
                }}
              >
                {/* The table is the main work surface, so it sits right under the pipeline chart. The charts follow and read the same filter. */}
                {candidateTable}
              </OverviewAnalytics>
              <div className={css.charts}>
                <ScoreChart
                  insights={insights}
                  threshold={data.config.profileThreshold}
                  filter={filter}
                  setFilter={showTableFilter}
                />
                <EvidenceChart insights={insights} />
                <SubjectChart insights={insights} filter={filter} setFilter={showTableFilter} />
              </div>
            </>}
          </div>
        </div>}
        </TabError>
      )}
      </div>
    </div>}
    {selected && (
      <div className={`${css.surface} ${recordStyle.page}`}>
        {demo && <DemoBar record onStep={(name) => window.history.replaceState(null, "", `/hiring?view=${name}&demo=1`)}
          briefOpen={briefOpen} setBriefOpen={setBriefOpen} />}
        <header className={recordStyle.bar}>
          <button type="button" className={recordStyle.back} aria-label={`Back to ${restricted ? "Hiring" : VIEWS[view]}`} onClick={closeRecord}>
            <ArrowLeft aria-hidden size={18} /><span>{restricted ? "Hiring" : VIEWS[view]}</span>
          </button>
          {recordId && !demo && <CandidateFinder onOpen={openRecord} />}
        </header>
        {!data ? (
          <div className={recordStyle.loading}>
            {error ? <><p role="alert">{error}</p><button type="button" className={css.secondary} onClick={() => void load(true).catch(e => setError(e.message))}>Try again</button></>
              : <p role="status">Loading candidate…</p>}
          </div>
        ) : !recordId ? (
          <p className={recordStyle.loading}>Candidate access is required.</p>
        ) : <TabError key={recordId}>
          {candidate ? (
            <CandidateInspector
              key={candidate.id}
              candidate={candidate}
              data={data}
              initialTab={recordTab}
              onTab={(tab) => openRecord(recordId, tab)}
              record={sameRecord?.record ?? null}
              recordFailed={!!sameRecord?.failed}
              onRetryRecord={() => setRecordAttempt((attempt) => attempt + 1)}
              extras={extras.get(candidate.id)}
              hold={holds.get(candidate.id)}
              seekJobId={data.config.seekJobs[0].jobId}
              weights={data.config.profileWeights}
              preWeights={data.config.preScreenWeights}
              busy={busy}
              error={error}
              notice={notice}
              command={command}
              onClose={closeRecord}
              retentionMonths={data.config.resumeRetentionMonths}
            />
          ) : <div className={recordStyle.loading}>
            {recordPending ? <p role="status">Loading candidate record…</p> : <>
              <p role="alert">Could not load the candidate record.</p>
              <button className={css.secondary} type="button" onClick={() => setRecordAttempt((attempt) => attempt + 1)}>Try again</button>
            </>}
          </div>}
        </TabError>}
      </div>
    )}
    </KeptState>
  );
}
