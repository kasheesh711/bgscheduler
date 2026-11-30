"use client";

import { useEffect, useRef, useState } from "react";
import type { paperCheckView } from "@/lib/hiring/paper-check";
import { OVERRIDE_REASON_MIN } from "@/lib/hiring/model";
import { tellHiringList } from "./brief";
import { rejectionWaits } from "./decision-words";
import { PdfPages } from "./pdf-pages";
import c from "./booking.module.css";
import b from "./brief.module.css";
import k from "./paper-check.module.css";

type View = Awaited<ReturnType<typeof paperCheckView>>;
type Outcome = "passed" | "rejected" | "held" | "none" | "check";

/** The best level's percent, the same rule the server uses: one passed level is a pass. */
function bestPercent(questions: View["questions"], marks: Record<string, string>) {
  const levels = new Map<string, { scored: number; max: number; tried: boolean }>();
  for (const q of questions) {
    const level = levels.get(q.level) ?? { scored: 0, max: 0, tried: false };
    const value = Number(marks[q.id]);
    levels.set(q.level, { scored: level.scored + (Number.isFinite(value) ? value : 0), max: level.max + q.max, tried: level.tried || marks[q.id] !== "" });
  }
  return Math.max(0, ...[...levels.values()].filter((l) => l.tried && l.max > 0).map((l) => (l.scored / l.max) * 100));
}

/** After a save: the result, then what was sent and to whom. */
const RESULT: Record<Outcome, [result: string, sent: string]> = {
  passed: ["Marks saved. Pass.", "The candidate goes on to mock teaching. Admin is told in LINE."],
  rejected: ["Marks saved. Not passed.", "The rejection email is on its way to the candidate."],
  held: ["Marks saved. Not passed.", "Admin sends the result, because the candidate has another open step."],
  none: ["Your marks are saved.", ""],
  check: ["Your marks are saved.", ""],
};

/** What a save will do, in one line: the AI's score, the head's score, the result. Stays in view beside Save marks. */
export function PaperVerdict({ ai, you, result }: { ai: number; you: number; result: "pass" | "override" | "fail" | null }) {
  return (
    <p className={k.total} role="status">
      <span className={k.flow}>
        <span>AI {ai}%</span> <span>→ You <strong>{you}%</strong></span>
        {result && <> <span>→ <strong data-result={result}>{result === "pass" ? "Pass" : result === "override" ? "Pass anyway" : "Not passed"}</strong></span></>}
      </span>
      <span className={k.effect}>{result === "fail" ? "Sends the rejection email. " : result ? "Goes on to mock teaching. " : ""}Saving is final.</span>
    </p>
  );
}

/** The head's page: the marked paper, the AI's marks, and one mark for each question. Built for a phone. */
export function PaperCheck({ view, token }: { view: View; token: string }) {
  const [marks, setMarks] = useState<Record<string, string>>(() => Object.fromEntries(view.questions.map((q) => [q.id, q.marks === null ? "" : String(q.marks)])));
  const [comment, setComment] = useState(view.comment);
  // Kevin, 25 Nov 2026: a near miss can still pass on the head's word, with the reason written down.
  const [override, setOverride] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  // The server holds a rejection email until 18:00 Bangkok time; the receipt says which, as the final review does.
  const [emailWaits, setEmailWaits] = useState(false);
  // A phone: the paper opens large over the page and closes again. The marks are this page's state, so they stay.
  const [reading, setReading] = useState(false);
  const split = useRef<HTMLDivElement>(null);
  const readButton = useRef<HTMLButtonElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  // Where the marks were scrolled to when the paper opened: she comes back to the same question.
  const place = useRef<number | null>(null);
  useEffect(() => {
    if (reading) return void backButton.current?.focus();
    if (place.current === null) return;
    const page = split.current?.closest("main");
    if (page) page.scrollTop = place.current;
    place.current = null;
    readButton.current?.focus({ preventScroll: true });
  }, [reading]);
  // The height of the bar at the bottom, for the page's scroll padding: a row that takes focus stops above the bar.
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = bar.current;
    const page = element?.closest("main");
    if (!element || !page || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => page.style.setProperty("--bar-h", `${element.offsetHeight}px`));
    observer.observe(element);
    return () => observer.disconnect();
  }, [outcome]);
  // Save leaves the page with the result, so focus moves to it.
  const result = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (outcome) result.current?.focus();
  }, [outcome]);
  // Marks not sent yet stay in this browser, so opening another row and coming back loses nothing. The link token is
  // signed again on each list load, so the draft is keyed by the result, and kept only while the AI marks are the same.
  const draftKey = `hiring-paper-draft:${view.id}`;
  const [restored, setRestored] = useState(false);
  // True while this tab holds a copy of her changes, so the page can say so.
  const [kept, setKept] = useState(false);
  // The marks and comment as the page opened, so a copy is kept only after a change.
  const [start] = useState(() => JSON.stringify({ marks, comment }));
  useEffect(() => {
    // For this tab only (sessionStorage), and only after a change: marks and comments do not stay on a shared device
    // (code review, round 20).
    try {
      if (!restored) {
        setRestored(true);
        localStorage.removeItem(draftKey);
        const draft = JSON.parse(sessionStorage.getItem(draftKey) ?? "null") as { updatedAt?: string; marks?: Record<string, string>; comment?: string } | null;
        if (draft?.updatedAt === view.updatedAt && draft.marks) {
          setMarks((current) => Object.fromEntries(Object.keys(current).map((id) => [id, typeof draft.marks?.[id] === "string" ? draft.marks[id] : current[id]])));
          if (typeof draft.comment === "string") setComment(draft.comment);
        }
      } else if (outcome || view.done || !view.open || JSON.stringify({ marks, comment }) === start) {
        sessionStorage.removeItem(draftKey);
        setKept(false);
      } else {
        sessionStorage.setItem(draftKey, JSON.stringify({ updatedAt: view.updatedAt, marks, comment }));
        setKept(true);
      }
    } catch {
      // Private mode or a full store: the page still works, without the copy.
      setKept(false);
    }
  }, [draftKey, restored, start, outcome, view.done, view.open, view.updatedAt, marks, comment]);
  const bad = view.questions.filter((q) => {
    const value = Number(marks[q.id]);
    return marks[q.id] === "" || !Number.isFinite(value) || value < 0 || value > q.max;
  });
  // Pass or not on the exact figure, as the server decides it ("a rounded 66.7 must not pass 66.67", marking-sheet.ts).
  // The figure on screen is rounded for reading, and rounded down when it would read as a pass that it is not.
  const exact = bestPercent(view.questions, marks);
  const passes = view.passMark !== null && exact >= view.passMark;
  const percent = (passes || view.passMark === null || Math.round(exact * 10) / 10 < view.passMark ? Math.round(exact * 10) : Math.floor(exact * 10)) / 10;
  const canOverride = view.passMark !== null && !passes && exact >= view.overrideFrom;
  const overriding = canOverride && override;
  const reasonLeft = OVERRIDE_REASON_MIN - reason.trim().length;
  const reasonShort = overriding && reasonLeft > 0;
  // A save that sends the rejection email. The button says so, and the save asks once (as Reject does in the final review).
  const fails = view.passMark !== null && !passes && !overriding;

  async function send() {
    if (fails && !window.confirm(`Save these marks? ${view.name} does not pass. The rejection email goes to the candidate.`)) return;
    setPending(true);
    setError("");
    try {
      const response = await fetch(`/api/hiring/paper-check/${token}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ updatedAt: view.updatedAt, comment, ...(overriding ? { override: reason.trim() } : {}), marks: Object.fromEntries(view.questions.map((q) => [q.id, Number(marks[q.id])])) }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string; outcome?: Outcome };
      if (response.ok && body.outcome) {
        setEmailWaits(rejectionWaits());
        setOutcome(body.outcome);
        tellHiringList("marks");
      }
      // Her marks stay on the page. The server's words say why; the line says what to do.
      else setError(`Your marks were not saved. ${body.error ? `${body.error.replace(/\.$/, "")}. ` : ""}Try again.`);
    } catch {
      setError("Your marks were not saved. Check your connection, then try again.");
    } finally {
      setPending(false);
    }
  }

  // − and + move a mark by half a mark, inside 0 to the maximum; a typed mark that is not a half lands on one.
  const step = (q: View["questions"][number], by: number) => {
    const now = Number(marks[q.id]);
    setMarks({ ...marks, [q.id]: String(Math.min(q.max, Math.max(0, Math.round(((Number.isFinite(now) ? now : 0) + by) * 2) / 2))) });
  };

  // One slim line, as on the interviewer brief: the name, then the task and the facts. A fact stays whole when the line
  // breaks, and no dot is left at the end or the start of a line (the CSS hides a dot that starts a line).
  // After a save the task is done, so the line no longer names it. A paper with no mock booked says nothing about a mock.
  const facts = [!outcome && !view.done && "Mark paper", view.subject, `AI ${view.aiPercent}%`, view.passMark !== null && `Pass mark ${view.passMark}%`, view.mock ? `Mock: ${view.mock}` : "No mock booked"].filter((fact): fact is string => !!fact);
  const header = (
    <header className={`${b.top} ${k.top}`}>
      <div className={b.who}>
        <h1 className={b.name}>{view.name}</h1>
        <p className={`${b.when} ${k.facts}`}>
          <span>{facts.map((fact, i) => <span key={fact}>{i > 0 && <span className={k.dot}> · </span>}{fact}</span>)}</span>
        </p>
      </div>
    </header>
  );
  const personal = <p className={k.personal}>Personal data. Do not share.</p>;

  if (outcome || view.done) {
    // A compact receipt: the result, her score against the AI's, what was sent and to whom, and the way back.
    const notPassed = outcome === "rejected" || outcome === "held" || view.done?.passed === false;
    return (
      <>
        {header}
        <div role="status" tabIndex={-1} ref={result} className={k.receipt} data-result={notPassed ? "fail" : "pass"}>
          <p className={k.receiptHead}>{outcome ? RESULT[outcome][0] : `${view.done!.head} marked this paper: ${view.done!.percent}%. ${view.done!.passed ? (view.done!.override ? "Pass by override." : "Pass.") : "Not passed."}`}</p>
          {/* No-break spaces: each score stays whole when the line breaks. */}
          {outcome && <p>You&nbsp;{percent}% · AI&nbsp;{view.aiPercent}%{view.passMark !== null && ` · Pass\u00a0mark\u00a0${view.passMark}%`}</p>}
          {outcome && RESULT[outcome][1] && <p>{outcome === "rejected" && emailWaits ? "The rejection email goes to the candidate at 18:00 today." : RESULT[outcome][1]}</p>}
          {/* A save is final for her; the one person who can change it is named, as on the final review. */}
          <p>To change it, ask Kevin.</p>
          {/* The one next step. Inside the head's Hiring screen the list is beside this page, so the CSS hides the link there. */}
          <a className={`${c.button} ${k.receiptBack}`} href="/hiring?view=heads">My hiring list</a>
        </div>
        {personal}
      </>
    );
  }
  if (!view.open)
    return (
      <>
        {header}
        <p role="status" className={`${c.notice} ${k.closed}`}>This paper no longer needs a check. Admin changed the marks or closed the application.</p>
        {personal}
      </>
    );
  return (
    <>
      {header}
      {/* The page itself (main) is the scroll area: the app's body does not scroll (src/app/layout.tsx). Escape closes the large paper. */}
      <div className={k.split} ref={split} data-reading={reading ? "" : undefined} onKeyDown={reading ? (event) => { if (event.key === "Escape") setReading(false); } : undefined}>
        {/* The paper stays in view while the marks move: above them on a phone, beside them on a wide screen. Drawn on the page: a PDF frame is blank on Safari and phones. */}
        <section className={k.paper} aria-label="Marked paper">
          {/* The link sits beside the heading, not in it, so it is not part of the heading's name (code review, round 20). */}
          <div className={k.paperHead}>
            <div>
              <h2 className={k.title}>Marked paper</h2>
              {personal}
            </div>
            {/* Shown only while the paper is open large on a phone (CSS). */}
            <button type="button" ref={backButton} className={k.backToMarks} onClick={() => setReading(false)}>← Back to marks</button>
            <a className={k.fullPaper} href={`/api/hiring/paper-check/${token}/paper`} target="_blank" rel="noreferrer" aria-label="View full paper, opens in a new tab">View full paper <span aria-hidden="true">↗</span></a>
          </div>
          <div className={k.paperBox}>
            {/* A phone: the small paper is one button. A swipe on it moves the page; a tap opens the paper large, with the
                result bar still under it. The paper keeps its place when she comes back. */}
            <button type="button" ref={readButton} className={k.readPaper} onClick={() => {
              place.current = split.current?.closest("main")?.scrollTop ?? 0;
              setReading(true);
            }}><span>Read paper</span></button>
            <PdfPages src={`/api/hiring/paper-check/${token}/paper`} runtime={`/api/hiring/paper-check/${token}/runtime`} title={`Marked paper of ${view.name}`} maxPages={40} />
          </div>
        </section>
        <section className={`${b.panel} ${k.marks}`}>
          <div className={k.marksHead}>
            <h2 className={k.title}>Your marks</h2>
            <p className={k.hint}>Half marks allowed</p>
          </div>
          <ol className={k.questionList}>
            {view.questions.map((q) => {
              const value = Number(marks[q.id]);
              return (
                // A row that takes focus comes whole into the space between the paper and the bar (the page's scroll padding).
                <li key={q.id} className={k.question} data-changed={q.marks !== null && value !== q.marks ? "" : undefined}
                  onFocus={(event) => event.currentTarget.scrollIntoView({ block: "nearest" })}>
                  {/* The name is on the line of its buttons, so a row half under the paper never shows buttons with no name. */}
                  <label htmlFor={`q-${q.id}`} className={k.label}>Question {q.id}</label>
                  {/* −½ and +½ are for a finger or a mouse, and say their step. With a keyboard, Tab goes from mark to mark and the arrow keys move a mark by half. */}
                  <div className={k.markRow}>
                    <button type="button" tabIndex={-1} className={k.step} aria-label={`Question ${q.id}: half a mark less`} disabled={!(value > 0)} onClick={() => step(q, -0.5)}>−½</button>
                    <input
                      id={`q-${q.id}`}
                      className={`${c.input} ${k.mark}`}
                      type="number"
                      inputMode="decimal"
                      min={0}
                      max={q.max}
                      step={0.5}
                      value={marks[q.id]}
                      aria-invalid={bad.includes(q) || undefined}
                      aria-describedby={[`q-${q.id}-max`, (q.marks !== null || q.reason) && `q-${q.id}-ai`].filter(Boolean).join(" ")}
                      onChange={(event) => setMarks({ ...marks, [q.id]: event.target.value })}
                    />
                    <button type="button" tabIndex={-1} className={k.step} aria-label={`Question ${q.id}: half a mark more`} disabled={value >= q.max} onClick={() => step(q, 0.5)}>+½</button>
                  </div>
                  <p className={k.level}><span id={`q-${q.id}-max`}>of {q.max}</span> · {q.level}</p>
                  {/* The AI's mark and its reason stay beside the head's mark. */}
                  {(q.marks !== null || q.reason) && <p id={`q-${q.id}-ai`} className={k.reason}>{q.marks !== null ? `AI gave ${q.marks}` : "AI"}{q.reason && `: ${q.reason}`}</p>}
                </li>
              );
            })}
          </ol>
          <label className={`${c.field} ${k.comment}`}>
            {/* A comment already on the result is the AI marker's; the head may keep or change it, and it saves with the marks. */}
            <span>{view.comment ? "AI’s comment (you can change it)" : "Comment (optional)"}</span>
            <textarea className={c.input} rows={2} maxLength={4000} value={comment} onChange={(event) => setComment(event.target.value)} />
          </label>
          {/* What the save will do, and the save, stay in view while the head works down the questions. */}
          <div className={k.submit} ref={bar}>
            {/* A mark outside its range gives no true score, so the line names the question to fix and nothing else. */}
            {bad.length > 0
              ? <p className={k.fix} role="status">{bad.length === 1 ? `Question ${bad[0].id} needs a mark from 0 to ${bad[0].max}.` : `Questions ${bad.map((q) => q.id).join(", ")} need a mark.`}</p>
              : <PaperVerdict ai={view.aiPercent} you={percent} result={view.passMark === null ? null : passes ? "pass" : overriding ? "override" : "fail"} />}
            {/* Pass anyway sits beside the save, so the bar stays short on a phone. Its reason opens above them (CSS). */}
            <div className={k.saveRow}>
              {canOverride && (
                <label className={k.anyway}>
                  <input type="checkbox" checked={override} onChange={(event) => setOverride(event.target.checked)} /> Pass anyway
                </label>
              )}
              {overriding && (
                <label className={`${c.field} ${k.why}`}>
                  <span>Why?{reasonLeft > 0 && <span className={k.hint}> Write {reasonLeft} more character{reasonLeft === 1 ? "" : "s"}.</span>}</span>
                  <textarea className={c.input} rows={2} maxLength={2000} value={reason} autoFocus aria-invalid={reasonShort || undefined} onChange={(event) => setReason(event.target.value)} />
                </label>
              )}
              {/* The button names its result: a "Not passed" save sends the rejection email, so it is in the reject colour. */}
              <button type="button" className={`${c.button} ${fails && bad.length === 0 ? k.saveFail : ""}`} disabled={pending || bad.length > 0 || reasonShort} onClick={() => void send()}>
                {pending ? "Saving…" : bad.length > 0 || view.passMark === null ? "Save marks" : fails ? "Save: Not passed" : "Save: Pass"}
              </button>
            </div>
            {kept && <p className={k.kept}>Changes kept on this device until you save.</p>}
            {error && <p role="alert" className={c.alert}>{error}</p>}
          </div>
        </section>
      </div>
    </>
  );
}
