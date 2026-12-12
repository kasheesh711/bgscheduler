import { ArrowUpRight, ChevronDown, FileText } from "lucide-react";
import { formatInTimeZone } from "date-fns-tz";
import { paperScore, type Verdict } from "@/lib/hiring/assessment-view";
import { ITEM_MAX, REQUIRED_LEVELS, RUBRIC, rubricTotals, sheetFor } from "@/lib/hiring/marking-sheet";
import { ZONE } from "@/lib/hiring/model";
import { STRESS_ELEMENTS } from "@/lib/hiring/rubric-guide";
import type { HiringCandidate, HiringData } from "./dashboard";
import css from "./candidate-results.module.css";

type Paper = HiringData["papers"][number];
type Mock = HiringData["mocks"][number];

const VERDICT: Record<Verdict, string> = {
  pass: "Passed", fail: "Not passed", checking: "With a head for review", needs_check: "Needs a check",
  marking: "Marking in progress", failed: "Marking failed", missing_mark: "Pass mark missing", recorded: "Tracker",
};
const LEVEL = { passed: "Passed", not_passed: "Below pass mark", not_done: "Not attempted", pass_mark_missing: "Pass mark missing" };
const STATUS = { uploaded: "Waiting for marking", marking: "Marking in progress", needs_check: "Needs a check", failed: "Marking failed" };

function PaperResult({ paper, data }: { paper: Paper; data: HiringData }) {
  const check = data.paperChecks.find(row => row.resultId === paper.id);
  const score = paperScore(paper, data.config, check);
  const marks = paper.marks;
  const sheet = marks && sheetFor(marks, data.config, paper.subject);
  const required = REQUIRED_LEVELS[paper.subject] ?? [];
  const reviewed = score.head && (score.verdict === "pass" || score.verdict === "fail");
  const history = paper.history;
  if (history) return <>
    <p className={css.outcome}>{history.outcome || "Outcome not recorded"}</p>
    {history.passedSubjects && <p>Passed subjects · {history.passedSubjects}</p>}
    {history.levels && <p>Levels · {history.levels}</p>}
  </>;

  return <>
    <div className={css.score}>
      {score.percent !== null && score.max > 0 && <strong>{score.percent}%</strong>}
      <div>
        <p className={css.outcome} data-state={score.verdict}>
          {paper.stuck ? "Marking interrupted" : reviewed ? `${VERDICT[score.verdict]} after head review` : VERDICT[score.verdict]}
        </p>
        {score.level && <p>{score.level}{score.passMark !== null && ` · Pass mark ${score.passMark}%`}</p>}
      </div>
    </div>
    {score.head && <p>{score.verdict === "checking" ? "Assigned to" : "Checked by"} {score.head}</p>}
    {reviewed && sheet && (score.verdict === "pass") !== (sheet.result === "passed") &&
      <p className={css.warning}>The head’s decision differs from the result calculated from the marks below.</p>}
    {score.note && <p className={css.comment}>{score.note}</p>}
    {paper.status === "needs_check" && <p className={css.warning}>These marks are provisional. Unreadable answers count as zero.</p>}
    {marks?.missingPages && <p className={css.warning}>Missing pages · {marks.missingPages}</p>}
    {marks && paper.markSchemeUsed === false && <p className={css.warning}>Marked without a mark scheme.</p>}
    {marks && sheet && <>
      <h4>Marks by level</h4>
      {required.length > 0 && <p className={css.meta}>Required for a pass · {required.join(" and ")}</p>}
      {sheet.levels.filter(l => l.max || required.includes(l.level)).map(level => {
        const questions = marks.questions.filter(q => q.level === level.level);
        return <details key={level.level} className={css.part} data-state={level.result}>
          <summary>
            <span>{level.level}<small>{LEVEL[level.result]}{level.passPercent !== null && ` · Pass mark ${level.passPercent}%`}</small></span>
            <span className={css.track} aria-hidden>
              <i style={{ width: `${level.percent}%` }} />
              {level.passPercent !== null && <b style={{ left: `${level.passPercent}%` }} />}
            </span>
            <span className={css.value}>{level.max ? <>{level.percent}%<small>{level.scored} / {level.max}</small></> : "—"}</span>
            <ChevronDown size={16} aria-hidden />
          </summary>
          {!questions.length && <p>No questions were recorded for this level.</p>}
          {questions.map(q => <div className={css.question} key={q.id}>
            <p><strong>{q.id}</strong>{q.page != null && ` · Page ${q.page}`}</p>
            <b>{q.marks === null ? "Unreadable" : `${q.marks} / ${q.max}`}</b>
            <p>{q.attempted ? q.reason : "Not attempted"}</p>
            {q.points?.map((point, index) => <p key={index}><b>+{point.awarded}</b> {point.point}</p>)}
          </div>)}
        </details>;
      })}
      {marks.comment && <p className={css.comment}>{marks.comment}</p>}
    </>}
  </>;
}

function MockResult({ mock, data }: { mock: Mock; data: HiringData }) {
  const { history, rubric } = mock;
  const totals = rubric && rubricTotals(rubric);
  const status = mock.status === "done"
    ? !totals ? "No scores recorded" : totals.max === 100 ? "" : `${totals.percent}%`
    : STATUS[mock.status];
  const decision = mock.bookingId && data.headDecisions.find(d => d.bookingId === mock.bookingId && d.candidateId === mock.candidateId);
  if (history) return <>
    <p className={css.outcome}>{history.score != null && `${history.score} / 100 · `}{history.outcome || "Outcome not recorded"}</p>
    {history.head && <p>Head · {history.head}</p>}
    {history.comment && <p className={css.comment}>{history.comment}</p>}
  </>;

  return <>
    <div className={css.score}>
      {totals && <strong>{totals.total}<small> / {totals.max}</small></strong>}
      {(mock.stuck || status) && <p className={css.outcome}>{mock.stuck ? "Marking interrupted" : status}</p>}
    </div>
    {decision && <p>Head recommendation · {decision.decision === "hire" ? "Hire" : "Reject"}{decision.reason && ` · ${decision.reason}`}</p>}
    {rubric && totals && <>
      {!totals.complete && <p className={css.warning}>Blank scores count as zero until checked.</p>}
      <h4>Teaching rubric</h4>
      {totals.parts.map(({ part, scored, max }) => <details className={css.part} key={part}>
        <summary>
          {part}
          <span className={css.track} aria-hidden><i style={{ width: `${100 * scored / max}%` }} /></span>
          <span className={css.value}>{scored} / {max}</span>
          <ChevronDown size={16} aria-hidden />
        </summary>
        {RUBRIC.find(row => row.part === part)!.items.map(([id, label]) => <div key={id} className={css.question}>
          <span>{label}</span>
          <b>{rubric.items[id] == null ? "Unreadable" : `${rubric.items[id]} / ${ITEM_MAX}`}</b>
          {id === "stress" && rubric.stressTest && <p>Checked · {STRESS_ELEMENTS.filter(({key}) => rubric.stressTest![key]).map(({label}) => label).join(", ") || "None"}</p>}
        </div>)}
      </details>)}
      {rubric.comments && <p className={css.comment}>{rubric.comments}</p>}
    </>}
  </>;
}

export function CandidateResults({ candidate, data, tab }: {
  candidate: HiringCandidate; data: HiringData; tab: "paper" | "mock";
}) {
  const results = (tab === "paper" ? data.papers : data.mocks)
    .filter(row => row.candidateId === candidate.id)
    .sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt));
  const bookings = [...data.bookings, ...(data.assessmentBookings ?? [])].filter(b => b.candidateId === candidate.id && b.kind === tab);
  const waiver = tab === "paper" && candidate.paperWaiver;
  const passed = tab === "paper" && candidate.paperPassedSubjects.length > 0;
  const name = tab === "paper" ? "paper test" : "mock teaching";
  return <div className={css.results}>
    {waiver && <div>
      <h3>{waiver.subject} paper waived</h3>
      <p className={css.meta}>{waiver.by} · {formatInTimeZone(waiver.at, ZONE, "d MMM yyyy")}</p>
      <p>{waiver.reason}</p>
    </div>}
    {!results.length && !waiver && <div className={css.empty}>
      <FileText aria-hidden size={26} />
      <h3>{passed ? `Paper pass recorded · ${candidate.paperPassedSubjects.join(", ")}` : `No ${name} result yet`}</h3>
      {passed && <p>There is no marking sheet for this record.</p>}
      {bookings.filter(b => b.status === "confirmed").map(b => <p key={b.id}>
        {b.subjects.join(", ")} · Booked for {formatInTimeZone(b.startTime, ZONE, "d MMM yyyy, HH:mm")} Bangkok
      </p>)}
    </div>}
    {results.map(row => {
      const booking = bookings.find(b => b.id === row.bookingId);
      const date = row.history ? ["Tracker", row.history.date].filter(Boolean).join(" · ")
        : booking ? formatInTimeZone(booking.startTime, ZONE, "d MMM yyyy, HH:mm 'Bangkok'")
        : `Updated ${formatInTimeZone(row.updatedAt, ZONE, "d MMM yyyy")}`;
      const head = data.tutors.find(t => t.canonicalKey === booking?.interviewerKey);
      return <article key={row.id}>
        <header>
          <div>
            <h3>{row.subject}</h3>
            <p className={css.meta}>{date}{head && ` · ${head.name}`}</p>
          </div>
          {row.fileId && <div className={css.files}>
            {"marks" in row && row.marks && <a href={`/api/hiring/marked/${encodeURIComponent(row.id)}`} target="_blank" rel="noopener noreferrer">Marked paper <ArrowUpRight size={16} aria-hidden /></a>}
            <a href={`/api/hiring/file/${encodeURIComponent(row.fileId)}`} target="_blank" rel="noopener noreferrer">
              {tab === "paper" ? "Original scan" : "Rubric scan"} <ArrowUpRight size={16} aria-hidden />
            </a>
          </div>}
        </header>
        {row.error && <p className={css.warning}>{row.error}</p>}
        {"marks" in row ? <PaperResult paper={row} data={data} /> : <MockResult mock={row} data={data} />}
        {row.changedBy && <p className={css.meta}>Changed by {row.changedBy}</p>}
      </article>;
    })}
    {results.some(row => row.fileId) && <p className={css.meta}>Files open in a new tab. Do not sign in on a page that opens from a file.</p>}
  </div>;
}
