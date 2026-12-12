"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { useKeptState } from "./kept-state";
import { AnswerText } from "./answer-text";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { criterionValues, STAGE_LABELS } from "@/lib/hiring/insights";
import { ANSWER_LABELS, DEFAULT_PRE_SCREEN_WEIGHTS, isDecided, RESUME_TYPES, SUBJECTS, type HiringConfig, type Subject } from "@/lib/hiring/model";
import type { Assessment, PreScreenAssessment } from "@/lib/hiring/scoring";
import type { ListAssessment } from "@/lib/hiring/list-candidate";
import { workRightsText } from "@/lib/hiring/seek-view";
import { preScreenNote, visitText, type CandidateExtras } from "@/lib/hiring/status";
import type { Command, HiringCandidate, HiringData, HiringRecord } from "./dashboard";
import { CRITERION_LABELS, PILL_CLASS, RESULT_CLASS, RESULT_LABELS } from "./pipeline-charts";
import { Pentagon } from "./pentagon";
import { phoneView } from "@/lib/hiring/phone";
import { PdfPages } from "./pdf-pages";
import { ChangeTime } from "./change-time";
import { nextRecordRead, readHiringRecord, type RecordRead } from "./record-read";
import { BookOpen, ClipboardCheck, FileText, History, Mail, Phone, SlidersHorizontal, UserRound } from "lucide-react";
import { preScreenFinalScore } from "@/lib/hiring/prescreen-view";
import { CandidateActivity } from "./candidate-activity";
import { CandidateResults } from "./candidate-results";
import css from "./dashboard.module.css";
import r from "./candidate-record.module.css";

const POINTS = { met: 1, partial: 0.5, not_met: 0, unknown: 0 };
// Mirrors the stages reviewCandidate accepts; the server still enforces them.
const FORM_STAGES = ["new", "review"];
export const ONSITE_STAGES = ["new", "review", "pre_screen", "no_reply", "stopped"];
const PAPER_PASS_STAGES = ["paper_booked", "paper_invited", "paper_passed", "mock_booked"];
const SUBJECT_ACTIONS = ["advance", "paper_pass"];

const PRE_SCREEN_PARTS: [Exclude<keyof NonNullable<HiringCandidate["preScreenParts"]>, "total">, string][] = [
  ["degree", "Degree"],
  ["subject", "Subject"],
  ["curriculum", "Curriculum"],
  ["teaching", "Teaching"],
  ["english", "English"],
  ["prestige", "University prestige"],
  ["written", "Written answers"],
  ["availability", "Availability"],
];
const round = (n: number) => Math.round(n * 10) / 10;

function CandidatePentagon({ profile, pre }: { profile: ListAssessment<Assessment> | null; pre: ListAssessment<PreScreenAssessment> | null }) {
  const result = (a: { criteria: { id: string; result: keyof typeof RESULT_LABELS }[] }, id: string) => a.criteria.find((c) => c.id === id)?.result ?? "unknown";
  const shapes: ComponentProps<typeof Pentagon>["shapes"] = [];
  if (profile) shapes.push({ label: "Profile", values: criterionValues(profile), tone: "profile" });
  if (pre) shapes.push({ label: "Pre-screen", values: criterionValues(pre), tone: "preScreen" });
  const both = !!(profile && pre);
  const title = both
    ? "DSCTE pentagon with a Profile shape and a Pre-screen shape. Where a corner reads one result then an arrow then another, the first is the Profile result and the second is the Pre-screen result"
    : pre
      ? "DSCTE pentagon for the Pre-screen"
      : "DSCTE pentagon";
  return (
    <>
      <Pentagon
        shapes={shapes}
        size={300}
        title={title}
        labels={Object.entries(CRITERION_LABELS).map(([id, name]) => {
          const before = profile ? RESULT_LABELS[result(profile, id)] : null;
          const after = pre ? RESULT_LABELS[result(pre, id)] : null;
          const value = before === null ? after! : after === null || before === after ? before : `${before} → ${after}`;
          return { name, value };
        })}
      />
      {both && (
        <ul className={css.pentagonKey}>
          <li>
            <i className={css.keyProfile} aria-hidden="true" />
            Profile (grey)
          </li>
          <li>
            <i className={css.keyPre} aria-hidden="true" />
            Pre-screen (orange outline)
          </li>
          <li>A change reads Profile → Pre-screen</li>
        </ul>
      )}
    </>
  );
}

export function AssessmentBlock({
  title,
  score,
  assessment,
  weights,
  points,
  showEvidence,
}: {
  title: string;
  score: number | null;
  assessment: Assessment | PreScreenAssessment;
  weights: Record<string, number>;
  // Pre-screen points are calculated by the server. The profile score is weight times result.
  points?: Record<string, number>;
  showEvidence?: boolean;
}) {
  return (
    <section className={css.inspectorSection}>
      <h3 className={css.inspectorHeading}>
        {title}
        <span className={css.num}>{score === null ? "" : `${round(score)}/100`}</span>
      </h3>
      {/* Older assessments have no short summary, so they keep the long one. */}
      <p className={css.inspectorText}>{assessment.briefSummary ?? assessment.summary}</p>
      {assessment.criteria.map((c) => (
        <details key={c.id} className={css.criterion} open={showEvidence || undefined}>
          <summary>
            <i className={RESULT_CLASS[c.result]} aria-hidden="true" />
            <span>{(CRITERION_LABELS as Record<string, string>)[c.id] ?? "Written answers"}</span>
            {c.brief && <span className={`${css.inspectorText} ${r.brief}`}>{c.brief}</span>}
            <span className={css.criterionResult}>{RESULT_LABELS[c.result]}</span>
            <span className={css.num}>
              {round(points?.[c.id] ?? (weights[c.id] ?? 0) * POINTS[c.result])}/{weights[c.id] ?? 0}
            </span>
          </summary>
          <p className={css.inspectorText}>{c.reason}</p>
          <blockquote>{c.evidence || "No evidence in source."}</blockquote>
        </details>
      ))}
    </section>
  );
}

function HighSchoolPoints({ candidate, max }: { candidate: HiringCandidate; max: number }) {
  if (!candidate.profileAssessment || max <= 0) return null;
  return (
    <section className={css.inspectorSection}>
      <h3 className={css.inspectorHeading}>
        High school points
        <span className={css.num}>{round((candidate.highSchool?.fraction ?? 0) * max)}/{max}</span>
      </h3>
      <p className={css.inspectorText}>
        {candidate.highSchool
          ? `${candidate.highSchool.name} (${candidate.highSchool.tier === 1 ? "top tier" : "listed school"}).`
          : candidate.profileAssessment.schools
            ? "No listed high school found."
            : "Not read yet. This application was scored before the high-school part."}
      </p>
    </section>
  );
}

export function ProfileScoreBreakdown({ candidate, weights, showEvidence }: {
  candidate: HiringRecord;
  weights: HiringConfig["profileWeights"];
  showEvidence?: boolean;
}) {
  const university = candidate.universityAssessment;
  return (
    <>
      {candidate.profileAssessment && (
        <AssessmentBlock title={showEvidence ? "SEEK intake score" : "Why this score"} score={candidate.profileScore}
          assessment={candidate.profileAssessment} weights={weights} showEvidence={showEvidence} />
      )}
      {(candidate.profileAssessment || university) && (
        <section className={css.inspectorSection}>
          <h3 className={css.inspectorHeading}>
            University points
            <span className={css.num}>{Math.round((university?.fraction ?? 0) * weights.prestige * 100) / 100}/{weights.prestige}</span>
          </h3>
          <p className={css.inspectorText}>{university?.reason ?? "No university confirmed."}</p>
        </section>
      )}
      <HighSchoolPoints candidate={candidate} max={weights.school} />
      {candidate.profileScore !== null && candidate.workRightsPenalty > 0 && (
        <p className={css.inspectorText}>Work rights deduction: {round(candidate.workRightsPenalty)} points.</p>
      )}
    </>
  );
}

/**
 * The full record of one candidate (evidence, reasons, notes) from the one-candidate read. A new `version` (the list row
 * of a new list load) reads it again. A failed re-read keeps the last record and sets `failed`; `retry` reads again.
 */
export function useHiringRecord(id: string, version: unknown) {
  const [read, setRead] = useState<RecordRead>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    void readHiringRecord(id, request.signal).then((fresh) => {
      if (!request.signal.aborted) setRead((last) => nextRecordRead(last, id, fresh));
    });
    return () => request.abort();
  }, [id, version, attempt]);
  const same = read?.id === id ? read : undefined;
  return { record: same?.record ?? null, failed: !!same?.failed, retry: () => setAttempt((n) => n + 1) };
}

/** Loading, or a failed read with Try again. Draws nothing once a record is in and the newest read did not fail. */
export function RecordStatus({ record, failed, retry }: { record: HiringRecord | null; failed: boolean; retry: () => void }) {
  if (failed) return (
    <p role="alert" className={css.inspectorText}>
      Could not load the score details.{" "}
      <button type="button" className={css.inlineLink} onClick={retry}>Try again</button>
    </p>
  );
  return record ? null : <p role="status" className={css.inspectorText}>Loading score details…</p>;
}

/** The score breakdown of a list row, drawn once its full record is read. While a new person loads it keeps the last height. */
export function RecordBreakdown({ candidate, weights, showEvidence }: {
  candidate: HiringCandidate;
  weights: HiringConfig["profileWeights"];
  showEvidence?: boolean;
}) {
  const { record, failed, retry } = useHiringRecord(candidate.id, candidate);
  const box = useRef<HTMLDivElement>(null);
  const height = useRef(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    if (!record) el.style.minHeight = `${height.current}px`;
    else {
      el.style.minHeight = "";
      height.current = el.offsetHeight;
    }
  }, [record]);
  return (
    <div ref={box}>
      <RecordStatus record={record} failed={failed} retry={retry} />
      {record && <ProfileScoreBreakdown candidate={record} weights={weights} showEvidence={showEvidence} />}
    </div>
  );
}

export function SeekApplicationReview({ candidate, config }: { candidate: HiringCandidate; config: HiringConfig }) {
  const score = candidate.profileScore === null ? "Not scored" : `${round(candidate.profileScore)}/100`;
  const goodCall = candidate.callReview?.good;
  return (
    <Dialog>
      <DialogTrigger className={css.applicationReviewTrigger}>
        Review application <span className={css.reviewScore}>SEEK {score}</span>
      </DialogTrigger>
      <DialogContent className={`${css.surface} ${css.reviewDialog}`} showCloseButton={false}>
        <header className={css.reviewHeader}>
          <div>
            <DialogTitle className={css.reviewTitle}>Application <em>review</em></DialogTitle>
            <DialogDescription className={css.reviewCandidate}>{candidate.name}</DialogDescription>
          </div>
          <DialogClose className={css.reviewClose}>Close</DialogClose>
        </header>
        <div className={css.reviewLayout}>
          <section className={css.reviewResume} aria-label="Résumé" tabIndex={0}>
            <h3>Résumé</h3>
            <ResumePeek candidate={candidate} months={config.resumeRetentionMonths} />
          </section>
          <section className={css.reviewEvidence} aria-label="SEEK intake score" tabIndex={0}>
            {!candidate.profileAssessment && <h3>SEEK intake score <span className={css.mutedCell}>Not scored</span></h3>}
            <RecordBreakdown candidate={candidate} weights={config.profileWeights} showEvidence />
            <dl className={css.facts}>
              <div>
                <dt>Current profile minimum</dt>
                <dd>{config.profileThreshold}/100</dd>
              </div>
              <div>
                <dt>Current HR call minimum</dt>
                <dd>{config.callThreshold === null ? "Calls off" : `${config.callThreshold}/100`}</dd>
              </div>
              <div>
                <dt>Work rights</dt>
                <dd>{workRightsText(candidate)}{candidate.workRightsAnswer && (candidate.workRightsAccepted ? " · Accepted" : " · Not accepted")}</dd>
              </div>
              {goodCall && (
                <div>
                  <dt>HR call</dt>
                  <dd>{goodCall.manual ? "Manual pre-screen invitation" : "Good call recorded"}</dd>
                </div>
              )}
            </dl>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}

const RESUME_FAILED = "The résumé could not be opened. Try again.";
type ResumeCheck = { status: "checking" | "ready" } | { status: "failed"; message: string };
/** The route is asked first, so its message (deleted, gone, sign in again) reaches the panel in plain words. */
export async function checkResume(src: string): Promise<ResumeCheck> {
  try {
    const response = await fetch(src, { cache: "no-store" });
    // A session that ended redirects to the login page, which is a 200.
    if (response.redirected || response.ok) {
      await response.body?.cancel();
      return response.redirected ? { status: "failed", message: "Sign in again to open this file." } : { status: "ready" };
    }
    const value = await response.json();
    return { status: "failed", message: value.error || RESUME_FAILED };
  } catch {
    return { status: "failed", message: RESUME_FAILED };
  }
}

/** Asks the route about the file once the viewer opens, and again for each candidate. */
export function useResumeCheck(id: string, open: boolean, hasFile: boolean) {
  const [check, setCheck] = useState<ResumeCheck>({ status: "checking" });
  useEffect(() => {
    if (!open || !hasFile) return;
    let active = true;
    checkResume(`/api/hiring/resume/${encodeURIComponent(id)}`).then((result) => {
      if (active) setCheck(result);
    });
    return () => {
      active = false;
      setCheck({ status: "checking" });
    };
  }, [open, hasFile, id]);
  return check;
}

/** The extracted profile and résumé text, read on demand because the dashboard data leaves it out. */
export function useSourceText(id: string, load = true) {
  const [source, setSource] = useState<{ id: string; profileText: string } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!load) return;
    let active = true;
    fetch(`/api/hiring?candidateId=${encodeURIComponent(id)}`, { cache: "no-store" })
      .then(async (response) => {
        const value = await response.json();
        if (!response.ok) throw new Error(value.error);
        if (active) setSource(value);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [id, load]);
  return { source, error };
}

export function SourceTextBody({ id, source, error }: { id: string } & ReturnType<typeof useSourceText>) {
  if (error) return <p role="alert" className={css.errorText}>{error}</p>;
  if (source?.id !== id) return <p role="status" className={css.inspectorMeta}>Loading source text…</p>;
  if (source.profileText) return <pre>{source.profileText}</pre>;
  return <p className={css.inspectorMeta}>No extracted profile or résumé text is available for this record.</p>;
}

/** The number HR dials, in one Thai format. On a mobile, a tap opens the phone's own call screen with the number. */
export function PhoneLink({ phone, large = false }: { phone: string | null | undefined; large?: boolean }) {
  if (!phone) return <span className={css.mutedCell}>No phone number</span>;
  const view = phoneView(phone);
  return (
    <a className={large ? `${css.phoneLink} ${css.phoneLarge}` : css.phoneLink} href={view.href}>
      {view.display}
    </a>
  );
}

/** `fallbackJobId` is for a row with no saved job. Each other row links to the job it was read from. */
export function SeekLinks({
  candidate,
  fallbackJobId,
  className = css.sourceLink,
}: {
  candidate: Pick<HiringCandidate, "name" | "seekApplicationId" | "sourceIds" | "seekJobId">;
  fallbackJobId: string;
  className?: string;
}) {
  const seekJobId = candidate.seekJobId ?? fallbackJobId;
  const applicationIds = [...new Set([candidate.seekApplicationId, ...candidate.sourceIds].filter((id): id is string => !!id))];
  return applicationIds.map((id, index) => (
    <a
      key={id}
      className={className}
      href={`https://th.employer.seek.com/candidates/?jobid=${encodeURIComponent(seekJobId)}&selected=${encodeURIComponent(id)}&tab=profile`}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`View ${applicationIds.length > 1 ? `application ${index + 1} on SEEK` : "on SEEK"} for ${candidate.name} (opens in a new tab)`}
    >
      {applicationIds.length > 1 ? `View application ${index + 1} on SEEK` : "View on SEEK"}
    </a>
  ));
}

export function ResumeBody({
  id,
  name,
  state,
  type,
  months,
  check,
  onPreviewUnavailable,
}: {
  id: string;
  name: string;
  state: HiringCandidate["resumeState"];
  type: string | null;
  months: number;
  check: ResumeCheck;
  onPreviewUnavailable?: () => void;
}) {
  if (state === "deleted")
    return (
      <p className={css.inspectorMeta}>
        Original résumé deleted after {months} month{months === 1 ? "" : "s"} with no activity.
      </p>
    );
  if (state !== "available") return <p className={css.inspectorMeta}>Original résumé unavailable.</p>;
  if (check.status === "checking") return <p role="status" className={css.inspectorMeta}>Opening the file…</p>;
  if (check.status === "failed") return <p role="alert" className={css.errorText}>{check.message}</p>;
  const src = `/api/hiring/resume/${encodeURIComponent(id)}`;
  return (
    <>
      {type === RESUME_TYPES.pdf && <PdfPages key={src} src={src} title={`Original résumé of ${name}`} hasDownload onUnavailable={onPreviewUnavailable} />}
      <a className={css.sourceLink} href={src} download>
        {type === RESUME_TYPES.pdf ? "Download PDF" : "Download"}
      </a>
    </>
  );
}

export function ResumePeek({ candidate, months }: { candidate: HiringCandidate; months: number }) {
  const [textRequested, setTextRequested] = useState(false);
  const [unavailableId, setUnavailableId] = useState<string | null>(null);
  const previewUnavailable = useCallback(() => setUnavailableId(candidate.id), [candidate.id]);
  const pdf = candidate.resumeState === "available" && candidate.resumeType === RESUME_TYPES.pdf;
  const check = useResumeCheck(candidate.id, true, candidate.resumeState === "available");
  const showText = !pdf || check.status === "failed" || unavailableId === candidate.id;
  const source = useSourceText(candidate.id, showText || textRequested);
  return (
    <>
      <ResumeBody id={candidate.id} name={candidate.name} state={candidate.resumeState} type={candidate.resumeType} months={months}
        check={check} onPreviewUnavailable={candidate.hasSourceText ? previewUnavailable : undefined} />
      {showText && (
        <div className={css.sourceText}>
          <SourceTextBody id={candidate.id} {...source} />
        </div>
      )}
      {!showText && check.status === "ready" && candidate.hasSourceText && (
        <details className={css.sourceText} onToggle={(event) => {
          if (event.currentTarget.open) setTextRequested(true);
        }}>
          <summary>Extracted résumé text</summary>
          {textRequested && <SourceTextBody id={candidate.id} {...source} />}
        </details>
      )}
    </>
  );
}

const SECTIONS = [
  ["profile", "Profile", UserRound], ["resume", "Résumé", FileText],
  ["paper", "Paper test", ClipboardCheck], ["mock", "Mock teaching", BookOpen], ["activity", "Activity", History],
] as const;
export type RecordTab = typeof SECTIONS[number][0] | "actions";

export function CandidateInspector({
  candidate,
  extras,
  hold,
  seekJobId,
  weights,
  preWeights = DEFAULT_PRE_SCREEN_WEIGHTS,
  busy,
  error,
  notice,
  command,
  onClose,
  data,
  initialTab: tab = "profile",
  onTab,
  retentionMonths = 12,
  record,
  recordFailed = false,
  onRetryRecord = () => {},
}: {
  candidate: HiringCandidate;
  /** The one-candidate read: evidence, reasons and notes. Null until it lands. */
  record: HiringRecord | null;
  recordFailed?: boolean;
  onRetryRecord?: () => void;
  extras?: CandidateExtras;
  /** Queue place and limit, or the profile gate reasons. */
  hold?: { short: string; long: string[] } | null;
  seekJobId: string;
  weights: HiringConfig["profileWeights"];
  preWeights?: HiringConfig["preScreenWeights"];
  busy: boolean;
  error: string;
  notice: string;
  command: Command;
  onClose: () => void;
  data?: HiringData;
  initialTab?: RecordTab;
  onTab?: (tab: RecordTab) => void;
  retentionMonths?: number;
}) {
  // The dashboard drops these when another candidate opens, so only a tab change brings them back.
  const [subjects, setSubjects] = useKeptState<Subject[]>(`inspector.${candidate.id}.subjects`, candidate.subjects);
  const [reason, setReason] = useKeptState(`inspector.${candidate.id}.reason`, "");
  const finalScore = preScreenFinalScore(candidate);
  const [extracted, setExtracted] = useState(false);
  const noPreview = candidate.resumeType !== RESUME_TYPES.pdf || candidate.resumeState !== "available";
  const check = useResumeCheck(candidate.id, tab === "resume", candidate.resumeState === "available");
  const showText = extracted || noPreview || check.status === "failed";
  const source = useSourceText(candidate.id, tab === "resume" && showText);
  const showExtracted = useCallback(() => setExtracted(true), []);
  const fileLabel = "Original résumé" + (candidate.resumeState === "deleted" ? " (deleted)" : candidate.resumeState === "available" ? "" : " (no file yet)");
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => { heading.current?.focus({ preventScroll: true }); }, [candidate.id]);
  useEffect(() => {
    function back(event: KeyboardEvent) {
      if (event.defaultPrevented || event.key !== "Escape" || event.isComposing) return;
      if (event.target instanceof Element && event.target.closest('input,textarea,select,[role="dialog"],[role="search"],[contenteditable]')) return;
      if (!document.querySelector('[role="dialog"]:not([hidden]),dialog[open]')) onClose();
    }
    document.addEventListener("keydown", back);
    return () => document.removeEventListener("keydown", back);
  }, [onClose]);
  const university = candidate.universityAssessment;
  const visit = extras?.visit;
  // A visit that has ended no longer shows, and it counts as started.
  const started = !visit || new Date(visit.startTime) <= new Date();
  const ahead = !!visit?.visitId && !started;
  const actions = [
    // Kevin, 25 Nov 2026: a soft-rejected candidate goes back to New; the pass score no longer holds them.
    { action: "bring_back", label: "Bring back", allowed: candidate.stage === "soft_rejected" },
    {
      action: "advance",
      label: "Invite to pre-screen",
      allowed: !candidate.preScreen && FORM_STAGES.includes(candidate.stage),
    },
    {
      action: "invite_onsite",
      label: "Invite to onsite visit",
      allowed: !!candidate.preScreen && ONSITE_STAGES.includes(candidate.stage),
    },
    { action: "send_new_link", label: "Send new link", allowed: candidate.stage === "no_booking" || candidate.stage === "onsite_invited" },
    // Kevin, 30 Nov 2026: one retest in another subject after a counted paper fail. The server checks the fail, the sent
    // Reject and that no retest was sent before.
    { action: "send_retest_link", label: "Send retest link", allowed: candidate.stage === "rejected" },
    // A retest link sent by mistake, before it books. The server refuses when no link is open.
    { action: "withdraw_retest_link", label: "Withdraw retest link", allowed: candidate.stage === "rejected" },
    { action: "cancel_visit", label: "Cancel visit", allowed: ahead },
    { action: "mark_no_show", label: "Mark no-show", allowed: candidate.stage === "onsite_booked" && started },
    {
      action: "paper_pass",
      label: "Record paper pass and invite to mock",
      allowed: PAPER_PASS_STAGES.includes(candidate.stage),
    },
    // The server refuses a stop while a visit is ahead.
    { action: "stop", label: "Stop processing", allowed: !ahead && !isDecided(candidate.stage) },
  ].filter((a) => a.allowed);
  const usesSubjects = actions.some((a) => SUBJECT_ACTIONS.includes(a.action));

  return (
    <section className={r.record} aria-label={`Candidate ${candidate.name}`} data-candidate-page="">
      <header className={r.identity}>
        <span className={r.avatar} aria-hidden>{candidate.name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join("").toUpperCase()}</span>
        <div className={r.person}>
          <h1 tabIndex={-1} ref={heading}>{candidate.name}</h1>
          <p>{STAGE_LABELS[candidate.stage]}</p>
        </div>
        <div className={r.contact}>
          {candidate.subjects.length > 0 && <strong>{candidate.subjects.join(", ")}</strong>}
          <span><Mail size={16} aria-hidden />{candidate.email ? <a href={`mailto:${candidate.email}`}>{candidate.email}</a> : "Email needs review"}</span>
          {candidate.phone && <span><Phone size={16} aria-hidden /><PhoneLink phone={candidate.phone} /></span>}
          <SeekLinks candidate={candidate} fallbackJobId={seekJobId} />
        </div>
        {(actions.length > 0 || tab === "actions") && (
          <button className={r.actions} type="button" aria-pressed={tab === "actions"}
            onClick={() => onTab?.(tab === "actions" ? "profile" : "actions")}>
            <SlidersHorizontal size={16} aria-hidden /><span>Actions{reason && " •"}</span>
          </button>
        )}
      </header>
      <div className={r.reader}>
      <nav aria-label="Candidate details" className={r.tabs}>
        {SECTIONS.map(([value, label, Icon]) => (
          <button key={value} type="button" aria-label={label} aria-pressed={tab === value} onClick={() => onTab?.(value)}
            title={value === "resume" ? fileLabel : undefined}>
            <Icon size={18} aria-hidden /><span>{value === "paper" ? <>Paper<span> test</span></> : value === "mock" ? <>Mock<span> teaching</span></> : label}</span>
          </button>
        ))}
      </nav>
      <div className={r.body} hidden={tab !== "profile"}>
        <div className={r.profile}>
          <div className={r.scores}>
            {([["Profile score", candidate.profileScore], ["Pre-screen", finalScore]] as const).map(([label, score]) => (
              <div key={label}>
                <h3>{label}</h3>
                {score == null ? <p>Not scored</p> : <>
                  <strong>{round(score)}</strong><span> / 100</span>
                  <div className={r.meter} aria-hidden><i style={{ width: `${Math.max(0, Math.min(100, score))}%` }} /></div>
                </>}
              </div>
            ))}
          </div>
          <div className={r.facts}>
            <h2>Application</h2>
            <div className={r.mobileContact}>
              {candidate.subjects.length > 0 && <strong>{candidate.subjects.join(", ")}</strong>}
              {candidate.email ? <a href={`mailto:${candidate.email}`}>{candidate.email}</a> : "Email needs review"}
              {candidate.phone && <PhoneLink phone={candidate.phone} />}
              <SeekLinks candidate={candidate} fallbackJobId={seekJobId} />
            </div>
            {candidate.hasSourceText === false && <p className={css.inspectorNote}>No source text</p>}
            {candidate.callReview?.notes?.text && <details className={r.fold}><summary>HR call notes</summary><p style={{ whiteSpace: "pre-wrap" }}>{candidate.callReview.notes.text}</p></details>}
            {record?.reviewNote && <details className={r.fold}><summary>Review note</summary><p>{record.reviewNote}</p></details>}
            {candidate.preScreenOverride && (
              <details className={r.fold}>
                <summary>Staff score · {candidate.preScreenOverride.score}/100</summary>
                <p>{candidate.preScreenOverride.by} changed the score{candidate.preScreenScore != null && ` from ${candidate.preScreenScore}`}. {candidate.preScreenOverride.reason}</p>
              </details>
            )}
            {candidate.preScreen && candidate.preScreenHash && !candidate.preScreenAssessment && (
              <p className={css.inspectorNote}>Pre-screen could not be scored. Its evidence could not be verified.</p>
            )}
            <dl className={css.facts}>
              <div>
                <dt>Work rights</dt>
                <dd>
                  {candidate.workRightsAnswer ? (
                    <details>
                      <summary>{candidate.workRightsAccepted ? "Accepted" : "Not accepted"}
                        {!!candidate.workRightsPenalty && ` (−${candidate.workRightsPenalty} points)`}
                      </summary>
                      <p>{candidate.workRightsAnswer}</p>
                    </details>
                  ) : "No answer on file"}
                </dd>
              </div>
              <div>
                <dt>Earlier contact</dt>
                <dd>{candidate.previouslyContacted ? "Yes" : "No"}</dd>
              </div>
              {candidate.paperPassedSubjects.length > 0 && <div>
                <dt>Paper passed</dt>
                <dd>{candidate.paperPassedSubjects.join(", ")}</dd>
              </div>}
            </dl>
            {hold && (
              <section className={css.inspectorSection} aria-label="Why this is waiting">
                <h3 className={css.inspectorHeading}>Waiting to send</h3>
                <ul className={css.holdList}>
                  {hold.long.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </section>
            )}
            {extras && (extras.pre.status !== "Not sent" || extras.visit) && (
              <section className={css.inspectorSection}>
                <h3 className={css.inspectorHeading}>
                  Pre-screen
                  <span className={`${css.pill} ${PILL_CLASS[extras.pre.status]}`}>{extras.pre.status}</span>
                </h3>
                <p className={css.inspectorText}>{preScreenNote(extras.pre, true)}</p>
                {extras.visitFacts.length > 0 ? (
                  <dl className={css.facts} aria-label="Booked visit">
                    {extras.visitFacts.map(([label, value]) => (
                      <div key={label}>
                        <dt>{label}</dt>
                        <dd>{value}</dd>
                      </div>
                    ))}
                  </dl>
                ) : (
                  extras.visit && <p className={css.inspectorText}>Booked: {visitText(extras.visit)}</p>
                )}
                {/* The server refuses when nothing is ahead; `command` is the dashboard's, so the list reloads after a save. */}
                {extras.visitAhead && candidate.stage !== "stopped" && !isDecided(candidate.stage) && <ChangeTime candidate={candidate} command={command} busy={busy} />}
              </section>
            )}
            {candidate.preScreen && (
                  <details className={r.fold}>
                    <summary>Read the full response</summary>
                    <dl className={css.answers}>
                      {ANSWER_LABELS.map(([key, label]) => (
                        <div key={key}>
                          <dt>{label}</dt>
                          <dd>{candidate.preScreen?.[key] ? <AnswerText text={candidate.preScreen[key]!} /> : <span className={css.mutedCell}>No answer</span>}</dd>
                        </div>
                      ))}
                    </dl>
                  </details>
            )}
            {(candidate.profileAssessment || candidate.preScreenAssessment) && (
              <details className={r.fold}>
                <summary>{candidate.profileAssessment && candidate.preScreenAssessment ? "Compare profile and pre-screen" : "Assessment chart"}</summary>
                <CandidatePentagon profile={candidate.profileAssessment} pre={candidate.preScreenAssessment} />
              </details>
            )}
          </div>
          <div className={r.evidence}>
            <div className={r.evidenceTitle}>
              <h2>{candidate.profileAssessment ? "Profile evidence" : "Assessment"}</h2>
              {record?.profileAssessment?.criteria.some(c => c.brief) && (
                <label><input type="checkbox" />Show notes</label>
              )}
            </div>
            {(candidate.profileAssessment || candidate.preScreenAssessment || university) && (
              <RecordStatus record={record} failed={recordFailed} retry={onRetryRecord} />
            )}
            {record?.profileAssessment && (
              <AssessmentBlock
                title="Profile evidence"
                score={record.profileScore}
                assessment={record.profileAssessment}
                weights={weights}
              />
            )}
            {candidate.preScreenAssessment && (
              <>
                {record?.preScreenAssessment && <details className={r.fold}>
                  <summary>Pre-screen evidence</summary>
                  <AssessmentBlock
                  title="Pre-screen evidence"
                  score={record.preScreenScore}
                  assessment={record.preScreenAssessment}
                  weights={preWeights}
                  points={record.preScreenParts ?? undefined}
                /></details>}
                {candidate.preScreenParts && (
                  <details className={r.fold}>
                    <summary>Pre-screen score parts</summary>
                  <section className={css.inspectorSection}>
                    <h3 className={css.inspectorHeading}>
                      Pre-screen score parts
                      <span className={css.num}>{round(candidate.preScreenParts.total)}/100</span>
                    </h3>
                    <dl className={css.facts}>
                      {PRE_SCREEN_PARTS.map(([key, label]) => (
                        <div key={key}>
                          <dt>{label}</dt>
                          <dd className={css.num}>
                            {round(candidate.preScreenParts![key])}/{preWeights[key]}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </section>
                  </details>
                )}
              </>
            )}
            {(university || (candidate.profileAssessment && weights.school > 0)) && <details className={r.fold}>
              <summary>Education</summary>
            {university && (
              <section className={css.inspectorSection}>
                <h3 className={css.inspectorHeading}>
                  University prestige
                  <span className={css.num}>
                    {Math.round(university.fraction * weights.prestige * 100) / 100}/{weights.prestige}
                  </span>
                </h3>
                <p className={css.inspectorText}>{university.name ?? "University not confirmed"}</p>
                {record?.universityAssessment && <p className={css.inspectorText}>{record.universityAssessment.reason}</p>}
                {record?.universityAssessment?.sources.map((href) => (
                  <a className={css.sourceLink} href={href} key={href} target="_blank" rel="noreferrer">
                    Source
                  </a>
                ))}
              </section>
            )}
            <HighSchoolPoints candidate={candidate} max={weights.school} />
            </details>}
            {!candidate.profileAssessment && !candidate.preScreenAssessment && !university && (
              <p className={css.inspectorNote}>No assessment evidence on file.</p>
            )}
          </div>
        </div>
      </div>
      {tab === "resume" && (
        <section aria-label="Résumé" className={r.file}>
          <div className={r.fileBar}>
            <h3>{fileLabel}</h3>
            {!noPreview && check.status !== "failed" && (
              <button aria-label={extracted ? "View PDF" : "Extracted text from profile and résumé"} className={css.inlineLink} type="button" onClick={() => setExtracted(!extracted)}>
                {extracted ? "View PDF" : "Extracted text"}
              </button>
            )}
          </div>
          {(!extracted || noPreview || check.status !== "ready") && (
            <ResumeBody id={candidate.id} name={candidate.name} state={candidate.resumeState} type={candidate.resumeType}
              months={retentionMonths} check={check} onPreviewUnavailable={showExtracted} />
          )}
          {showText && (
            <div className={r.transcript}>
              <h3>Extracted profile and résumé</h3>
              <p className={css.inspectorMeta}>Some personal details are removed during extraction.</p>
              <SourceTextBody id={candidate.id} {...source} />
            </div>
          )}
        </section>
      )}
      {(tab === "paper" || tab === "mock") && data && (
        <div key={tab} className={r.body} role="region" aria-label={tab === "paper" ? "Paper test" : "Mock teaching"} tabIndex={0}><CandidateResults candidate={candidate} data={data} tab={tab} /></div>
      )}
      {tab === "activity" && data && (
        <div className={r.body} role="region" aria-label="Activity" tabIndex={0}><CandidateActivity candidate={candidate} data={data} /></div>
      )}
      <div className={r.body} hidden={tab !== "actions"}>
        <section className={r.decision}>
          <h3>Candidate actions</h3>
          {candidate.stage === "rejected" && <p>Use a retest link for a different subject after a failed paper. You can withdraw an unused link before the candidate books.</p>}
          {error && <p role="alert" className={css.errorText}>{error}</p>}
          {notice && <p role="status" className={css.goodWord}>{notice}</p>}
          {usesSubjects && (
            <fieldset className={css.subjectPicker}>
              <legend>Subjects</legend>
              {actions.some((a) => a.action === "advance") && (
                <p className={css.inspectorMeta}>You can leave subjects blank. The candidate selects them on the pre-screen form.</p>
              )}
              {SUBJECTS.map((subject) => (
                <label key={subject}>
                  <input
                    type="checkbox"
                    checked={subjects.includes(subject)}
                    onChange={(e) =>
                      setSubjects(e.target.checked ? [...subjects, subject] : subjects.filter((v) => v !== subject))
                    }
                  />
                  {subject}
                </label>
              ))}
            </fieldset>
          )}
          <label className={css.fieldLabel}>
            Decision evidence or reason
            <textarea
              className={css.textarea}
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={PAPER_PASS_STAGES.includes(candidate.stage)
                ? "Identify the marked paper and the subjects passed."
                : "What evidence supports this decision?"}
            />
          </label>
          {candidate.stage === "stopped" && candidate.preScreen && (
            <p className={css.inspectorMeta}>Move this candidate out of Not Suitable in SEEK first.</p>
          )}
          <div className={css.decisionActions}>
            {actions.map(({ action, label }, index) => (
              <button
                key={action}
                type="button"
                className={action === "stop" ? css.stopButton : index === 0 ? css.primary : css.secondary}
                disabled={busy || reason.trim().length < 5 || (action === "paper_pass" && !subjects.length)}
                onClick={async () => {
                  const saved = await command({
                    action,
                    id: candidate.id,
                    revision: candidate.revision,
                    subjects,
                    reason,
                  });
                  // Each decision needs its own reason, so a second click cannot send a second invitation.
                  if (saved) setReason("");
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <p className={css.inspectorMeta}>
            {reason.trim().length < 5 && "Give a reason of at least 5 characters. "}
            The system records your decision. Hiring limits and hard stops still apply.
            {actions.some(a => SUBJECT_ACTIONS.includes(a.action) || a.action === "invite_onsite") && " You can approve a score below the pass mark."}
            {actions.some(a => a.action === "stop") && " Stopping sends no rejection message."}
          </p>
        </section>
      </div>
      </div>
    </section>
  );
}
