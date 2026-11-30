"use client";

import { useEffect, useRef, useState, useSyncExternalStore, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ITEM_MAX, RUBRIC_ITEMS, rubricTotals } from "@/lib/hiring/marking-sheet";
import { ANSWER_LABELS } from "@/lib/hiring/model";
import { QUESTION_BANK, STRESS_ELEMENTS, STRESS_SCENARIO, STRESS_STEPS } from "@/lib/hiring/rubric-guide";
import type { briefView } from "@/lib/hiring/service";
import { BriefDecision } from "./brief-decision";
import { BriefRubric } from "./brief-rubric";
import { PdfPages } from "./pdf-pages";
import c from "./booking.module.css";
import b from "./brief.module.css";

type Brief = Awaited<ReturnType<typeof briefView>>;
export type BriefPending = "scores" | "recommendation" | null;

/** The brief has its own wide page. The booking pages keep the narrow card. */
export const BriefShell = ({ children, bare = false }: { children: ReactNode; bare?: boolean }) => (
  <main className={`${c.page} ${b.shell}`} data-brief="" data-bare={bare ? "" : undefined}>
    <div className={b.wrap}>{children}</div>
  </main>
);

/** From a LINE link to the head's whole list (Kevin, 24 Nov 2026). /hiring asks for a sign-in first. */
export const ScheduleLink = () => (
  <a className={b.back} href="/hiring?view=heads">
    ← My hiring list
  </a>
);

/** Inside the head's Hiring screen (a frame), a save tells the list beside it to reload. Same origin only. */
/** Tells the head's list what was saved, so it reloads and names the save (Sol review, round 22). */
export function tellHiringList(kind: "scores" | "recommendation" | "marks") {
  if (window.parent !== window) window.parent.postMessage({ type: "hiring-saved", kind }, window.location.origin);
}

export const BriefLoading = () => (
  <p role="status" className={c.note}>
    Loading the candidate…
  </p>
);

/** One message for every failure, so a link tells nothing about a booking. */
export const BriefGone = () => (
  <p role="alert" className={c.alert}>
    This link is invalid or has expired. Ask BeGifted admin for the candidate&apos;s details.
  </p>
);

type Doc = "resume" | "paper" | "answers" | "guide";
// "Application", not "Answers": a head read it as the paper's answers (Sol review, round 19).
const DOCS: [Doc, string][] = [["resume", "Résumé"], ["paper", "Paper"], ["answers", "Application"], ["guide", "Guide"]];
const points = (value: number) => String(Math.round(value * 10) / 10);

/**
 * The interviewer's page: the score sheet for the mock, with the candidate's résumé and graded paper beside it and the
 * résumé score in parts. No contact details outside the résumé itself.
 */
export function InterviewerBrief({ brief, resumeUrl, rubricUrl, decisionUrl, pdfRuntime, compact = false, owner = false, signIn }: { brief: Brief; resumeUrl: string; rubricUrl: string; decisionUrl: string; /** The demo gives the staff copy of the pdf.js files: its link has no real token. */ pdfRuntime?: string;
  /** Inside the head's Hiring screen: a short header, so the scores and the résumé lead (Kevin, 24 Nov 2026). */ compact?: boolean;
  /** Gift's own mock: she decides and the offer goes, with no recommendation (Kevin, 25 Nov 2026). */ owner?: boolean;
  /** Where Gift signs in first when the page has no session of hers. */ signIn?: string }) {
  const [pending, setPending] = useState<BriefPending>(null);
  const [editCount, setEditCount] = useState(0);
  const [lastSent, setLastSent] = useState(() => brief.rubric ? { total: rubricTotals(brief.rubric).total, max: rubricTotals(brief.rubric).max, editCount: 0 } : null);
  const [decision, setDecision] = useState(brief.decision);
  // An in-place refresh can bring scores or a recommendation sent from another device (the phone). They replace what
  // this page showed, so it never asks for scores again over sent ones (code review, round 20).
  const serverRubric = brief.rubric ? JSON.stringify(brief.rubric) : null;
  const [seenRubric, setSeenRubric] = useState(serverRubric);
  if (serverRubric !== seenRubric) {
    setSeenRubric(serverRubric);
    if (brief.rubric) {
      // The receipt follows the server's sent scores; unsent edits on this page stay marked as unsent (critic, round 21).
      const sent = rubricTotals(brief.rubric);
      setLastSent({ total: sent.total, max: sent.max, editCount: lastSent && lastSent.editCount !== editCount ? lastSent.editCount : editCount });
    }
  }
  if (brief.decision && !decision) setDecision(brief.decision);
  // Two views of one page, picked by the clock: before the mock the files lead, from its start the score sheet does.
  const clockMode = brief.mockStarted || brief.mockEnded || !!brief.rubric || !!brief.decision || brief.form === "closed" ? "score" : "prepare";
  const [mode, setMode] = useState<"prepare" | "score">(clockMode);
  const [seenClock, setSeenClock] = useState(clockMode);
  if (clockMode !== seenClock) {
    // The list's refresh at mock start moves an open page to the sheet.
    setSeenClock(clockMode);
    setMode(clockMode);
  }
  const [doc, setDoc] = useState<Doc>("resume");
  // A link to the scores or the decision (the list's Score and Decide rows) opens the view that holds them.
  // The #part is not known on the server, so it is read after the page is in the browser.
  const linked = useSyncExternalStore(() => () => {}, () => /^#(scores|recommendation)/.test(window.location.hash), () => false);
  const [seenLinked, setSeenLinked] = useState(false);
  if (linked && !seenLinked) {
    setSeenLinked(true);
    setMode("score");
  }
  // A wide page keeps the notes beside the sheet; a narrow one keeps them in the send bar. 960 matches the stylesheet.
  const cols = useRef<HTMLDivElement>(null);
  const [notesHost, setNotesHost] = useState<HTMLElement | null>(null);
  const [wide, setWide] = useState(false);
  useEffect(() => {
    if (!cols.current) return;
    const observer = new ResizeObserver(([entry]) => setWide(entry.contentRect.width >= 960));
    observer.observe(cols.current);
    return () => observer.disconnect();
  }, []);
  const [paperOpened, setPaperOpened] = useState(false);
  const unsent = lastSent !== null && lastSent.editCount !== editCount;
  // A check for the recommendation fetches the brief again in place: the open file tab and unsent score edits stay
  // (Sol review, round 17). The head's list asks the same when its row now names another part.
  // The refresh runs as a transition, so "Checking…" shows until the new brief is on screen; then the part asked for
  // opens, or the check says the recommendation is not open yet (Sol review, round 18).
  const router = useRouter();
  const [checking, startCheck] = useTransition();
  // The list's mock-start refresh is quiet: it shows no "Checking…" (code review, round 25).
  const [, startQuiet] = useTransition();
  const [checked, setChecked] = useState(false);
  const asked = useRef<string | null>(null);
  const refresh = (part: string) => {
    asked.current = part;
    setMode("score");
    setChecked(true);
    startCheck(() => router.refresh());
  };
  useEffect(() => {
    if (checking || asked.current === null) return;
    const target = (asked.current ? document.getElementById(asked.current) : null)
      ?? (asked.current === "recommendation" && !document.activeElement?.closest("[data-check]") ? document.getElementById("recommendation-state") : null);
    asked.current = null;
    target?.scrollIntoView({ block: "start" });
    target?.focus({ preventScroll: true });
  }, [checking]);
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== window.parent || event.data?.type !== "hiring-refresh") return;
      // While a send is in flight, a fetch could return the scores from before it (code review, round 25).
      if (pending) return;
      const part = typeof event.data.part === "string" ? event.data.part : "";
      // A refresh at mock start is not a question about the recommendation, so it says nothing (critic review, round 19).
      if (!part) return startQuiet(() => router.refresh());
      asked.current = part;
      // The parts the list asks for are in the sheet's view, which the Prepare view hides.
      setMode("score");
      if (part === "recommendation") setChecked(true);
      startCheck(() => router.refresh());
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [router, pending]);
  // During the mock the page looks again each minute, so the decision opens by itself when the mock ends and she need
  // not press a button again and again. Quiet: no "Checking…", and not while a send is in flight or the tab is hidden.
  const waiting = brief.mockStarted && !brief.mockEnded && !decision;
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => {
      if (!pending && document.visibilityState === "visible") startQuiet(() => router.refresh());
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [waiting, pending, router]);
  const blocked = brief.form === "closed" && brief.mockEnded && !brief.recommendationReady && !decision;
  const earlyRecommendation = brief.form === "closed" && brief.recommendationReady;
  const paperUrl = resumeUrl.replace(/resume$/, "paper");
  const runtime = pdfRuntime ?? resumeUrl.replace(/resume$/, "pdf-runtime");
  // The visit in full, for the Prepare view. The header line already has the subject and the time.
  const facts: [string, string][] = [
    ...(brief.exam && !compact ? ([["Exam", brief.exam]] as [string, string][]) : []),
    ["Place", brief.location],
    ...(compact ? [] : ([["Interviewer", brief.interviewer ?? "To be confirmed"]] as [string, string][])),
  ];
  const recommendation = (
    <section id="recommendation" className={`${b.panel} ${b.decision}`} tabIndex={-1}>
      <h2 className={decision ? "sr-only" : b.panelTitle}>Your decision</h2>
      <BriefDecision
        owner={owner}
        offerSent={brief.offerSent}
        signIn={signIn}
        sent={decision}
        onSent={(sent) => {
          setDecision(sent);
          tellHiringList("recommendation");
        }}
        url={decisionUrl}
        hasScores={lastSent !== null || brief.form === "closed"}
        unsent={unsent}
        pending={pending}
        setPending={setPending}
      />
    </section>
  );
  const wait = !brief.mockEnded && !decision;
  // The view holds her decision once its panel is on the page: not while the scores are checked, not before they are in.
  const deciding = !!decision || ((earlyRecommendation || (brief.mockEnded && !blocked)) && (lastSent !== null || brief.form === "closed"));
  const fileUrl = doc === "resume" && brief.resume ? resumeUrl : doc === "paper" ? paperUrl : null;
  const when = brief.mockEnded || brief.decision ? "Mock teaching" : brief.mockStarted ? "Mock now" : "Upcoming mock";
  return (
    <>
      <header className={b.top}>
        <div className={b.who}>
          <h1 className={b.name}>{brief.name}</h1>
          <p className={b.when}>{brief.subject} · <span className={when === "Mock now" ? b.live : undefined}>{when}</span> · {compact ? brief.mock : `${brief.mock} (Bangkok)`}</p>
        </div>
        <div className={b.modes} role="group" aria-label="View">
          <button type="button" aria-pressed={mode === "prepare"} onClick={() => setMode("prepare")}>Prepare</button>
          {/* After the mock, with scores in, this view holds her decision, so the button says so. */}
          <button type="button" aria-pressed={mode === "score"} onClick={() => setMode("score")}>{deciding ? "Decide" : "Score"}</button>
        </div>
      </header>
      <div ref={cols} className={b.cols} data-mode={mode}>
        <div className={b.sheet}>
          {blocked && (
            // A check that ends here, with no recommendation to open, puts focus on this panel (critic review, round 20).
            <div id="recommendation-state" tabIndex={-1} className={`${b.panel} ${c.field}`}>
              <p role="status">{checking ? "Checking scores…" : brief.recommendationBlock === "checking" ? "Scores are being checked."
                : "Ask BeGifted admin to check the scores."}</p>
              {/* Stays focusable while it checks; when the recommendation opens, focus moves to it (Sol review, round 19). */}
              {brief.recommendationBlock === "checking" && (
                <button type="button" className={c.button} data-check="" aria-disabled={checking || !!pending || undefined} onClick={() => { if (!checking && !pending) refresh("recommendation"); }}>Check again</button>
              )}
            </div>
          )}
          {earlyRecommendation && recommendation}
          {!blocked && (
            <section id="scores" className={b.panel} tabIndex={-1}>
              <h2 className="sr-only">Mock scores</h2>
              <BriefRubric
                notesHost={wide && mode === "score" ? notesHost : null}
                shown={mode === "score"}
                onGuide={() => {
                  setDoc("guide");
                  document.getElementById("brief-files")?.scrollIntoView({ block: "start" });
                }}
                key={serverRubric ?? "new"}
                saved={brief.rubric}
                form={brief.form}
                url={rubricUrl}
                editCount={editCount}
                lastSent={lastSent}
                decisionSent={!!decision}
                pending={pending}
                setPending={setPending}
                onEdit={() => setEditCount((count) => count + 1)}
                // Discard is not a send: the bar shows the sent scores again, and the list is not told anything (critic, round 20).
                onDiscard={() => setLastSent((sent) => sent && { ...sent, editCount })}
                onSent={(total) => {
                  setLastSent({ total, max: RUBRIC_ITEMS.length * ITEM_MAX, editCount });
                  tellHiringList("scores");
                }}
              />
            </section>
          )}
          {brief.mockEnded && !blocked && !earlyRecommendation && recommendation}
          {wait && (
            <div className={`${b.panel} ${b.waitLine}`}>
              {/* The page looks again each minute during the mock (below), so this small button is only a faster way. */}
              <p role="status">{checking ? "Checking…" : `${checked ? "Not open yet. " : ""}Decide after the mock ends.`}</p>
              <button type="button" className={c.ghost} data-check="" aria-disabled={checking || !!pending || undefined} onClick={() => { if (!checking && !pending) refresh("recommendation"); }}>Check now</button>
            </div>
          )}
        </div>
        <section className={`${b.panel} ${b.info}`} aria-label="Visit">
          <dl className={b.facts}>
            {facts.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {brief.ats && (
            <section className={b.ats} aria-label="ATS score">
              <p className={b.atsHead}>
                <span className={b.eyebrow}>ATS score</span>
                <strong>{points(brief.ats.score)}/100</strong>
              </p>
              <ul className={b.atsParts}>
                {brief.ats.parts.map(({ name, earned, max }) => (
                  <li key={name}>
                    <span>{name}</span>
                    <span className={b.atsBar} aria-hidden="true"><span style={{ width: `${max ? (earned / max) * 100 : 0}%` }} /></span>
                    <span className={b.num}>{points(earned)}/{points(max)}</span>
                  </li>
                ))}
                {brief.ats.penalty > 0 && (
                  <li className={b.penalty}>
                    <span>Work rights</span>
                    <span />
                    <span className={b.num}>−{points(brief.ats.penalty)}</span>
                  </li>
                )}
              </ul>
            </section>
          )}
        </section>
        <aside id="brief-files" className={b.side} aria-label="Candidate files">
          <div ref={setNotesHost} className={b.notesHost} />
          <div className={`${b.panel} ${b.docs}`}>
          <div className={b.tabs}>
            {DOCS.filter(([key]) => key !== "paper" || brief.gradedPaper).map(([key, label]) => (
              <button key={key} type="button" className={b.tab} aria-pressed={doc === key} onClick={() => {
                setDoc(key);
                if (key === "paper") setPaperOpened(true);
              }}>{label}</button>
            ))}
          </div>
          {/* Every tab stays in the page while hidden, so a file is fetched once. */}
          <div className={`${b.pane} ${doc === "answers" || doc === "guide" ? b.text : ""}`}>
            {(doc === "resume" || doc === "paper") && (brief.resume || brief.gradedPaper) && (
              // The way to the whole file sits on the line above it, so the four tabs fit one row.
              <p className={`${c.note} ${b.fileLine}`}>
                Personal data. Do not share.
                {fileUrl && (
                <a className={b.open} href={fileUrl} target="_blank" rel="noreferrer" aria-label={doc === "paper" ? "Open paper (graded PDF), opens in a new tab" : brief.resume === "pdf" ? "Open résumé (PDF), opens in a new tab" : undefined}>
                  {/* Names the file, so it does not read as a second "open" for the brief (Sol review, round 16). */}
                  {doc === "resume" && brief.resume !== "pdf" ? "Download résumé (Word)" : <>{doc === "paper" ? "Open paper" : "Open résumé"} <span aria-hidden="true">↗</span></>}
                </a>
              )}
              </p>
            )}
            <div hidden={doc !== "resume"}>
              {brief.resume === "pdf" ? <PdfPages src={resumeUrl} title="Résumé" runtime={runtime} />
                : <p className={c.note}>{brief.resume ? "A Word résumé has no preview. Use the download link." : "No résumé file is stored for this candidate."}</p>}
            </div>
            {/* The server builds the graded paper on each request, so it is fetched once, on the first open of its tab. */}
            {paperOpened && <div hidden={doc !== "paper"}><PdfPages src={paperUrl} title="Graded paper" runtime={runtime} /></div>}
            <div hidden={doc !== "answers"}>{brief.answers ? (
              <dl className={c.answers}>
                {ANSWER_LABELS.map(([key, label]) => (
                  <div key={key}>
                    <dt className={c.factLabel}>{label}</dt>
                    <dd>{brief.answers?.[key] || "No answer"}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p className={c.note}>This candidate has no pre-screen reply.</p>
            )}</div>
            <div hidden={doc !== "guide"}>
                <h3 className={c.factLabel}>Stress Test: parent role-play</h3>
                <ul className={c.note}>
                  {STRESS_STEPS.map((step) => <li key={step}>{step}</li>)}
                </ul>
                <p><strong>Scenario:</strong> <em>&ldquo;{STRESS_SCENARIO}&rdquo;</em></p>
                <dl className={c.answers}>
                  {STRESS_ELEMENTS.map(({ key, label, detail }) => (
                    <div key={key}>
                      <dt className={c.factLabel}>{label}</dt>
                      <dd>{detail}</dd>
                    </div>
                  ))}
                </dl>
                <h3 className={c.factLabel}>Question bank</h3>
                <p className={c.note}>Use any of these during or after the mock. The answers are evidence for the linked item. They are not scored separately.</p>
                <ol className={c.answers}>
                  {QUESTION_BANK.map(({ question, informs, good }) => (
                    <li key={question}>
                      <p><strong>{question}</strong></p>
                      <p className={c.note}>Informs: {informs}</p>
                      <p>A good answer: {good}</p>
                    </li>
                  ))}
                </ol>
            </div>
          </div>
          </div>
        </aside>
      </div>
    </>
  );
}
