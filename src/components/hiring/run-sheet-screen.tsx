"use client";

import { useMemo, type ReactNode } from "react";
import { CalendarDays, Printer } from "lucide-react";
import { useKeptState } from "./kept-state";
import { localDate, shiftDate } from "@/lib/hiring/model";
import {
  adminPrintListMessage,
  buildRunSheet,
  headName,
  headUpcomingMessage,
  headVisits,
  MOCK_ONLY,
  NO_SUBJECT,
  pastVisits,
  printDays,
  staffGap,
  unrecordedVisits,
  upcoming,
  type RunSheetInput,
  type RunSheetRow,
} from "@/lib/hiring/run-sheet";
import css from "./dashboard.module.css";
import s from "./run-sheet-screen.module.css";

const TABS = { sheet: "Run sheet", print: "Print list", heads: "Heads", previews: "Previews" };
export type RunSheetTab = keyof typeof TABS;

const dayLabel = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const times = (r: RunSheetRow) =>
  [r.paperStart && `Paper ${r.paperStart}`, r.mockStart && `Mock ${r.mockStart}`].filter(Boolean).join(" · ");
const review = (reason: string | null) => <span className={css.warnWord}>{reason}</span>;

function Paper({ row }: { row: RunSheetRow }) {
  return (
    <>
      {row.paper ? (
        <a className={s.print} href={`/api/hiring/file/${encodeURIComponent(row.paper.id)}`} target="_blank" rel="noopener noreferrer">
          <Printer size={16} aria-hidden /> Print {row.paper.name}
        </a>
      ) : row.paperReason === MOCK_ONLY ? (
        <span className={s.muted}>Mock only</span>
      ) : (
        review(row.paperReason)
      )}
      {row.issues.map((issue) => (
        <span key={issue} className={css.errorText}>{issue}</span>
      ))}
    </>
  );
}

function Table({ head: columns, rows, empty }: { head: string[]; rows: ReactNode[][]; empty: string }) {
  if (!rows.length) return empty ? <p className={s.empty}>{empty}</p> : null;
  return (
    <div className={css.tableScroll}>
      <table className={css.sheetTable}>
        <thead>
          <tr>
            {columns.map((c) => <th key={c}>{c}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((cells, i) => (
            <tr key={i}>
              {cells.map((cell, j) => (
                <td key={j} data-label={columns[j]}><span>{cell}</span></td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Visit day: the run sheet and the role views built from it. Read only. Nothing is sent from here. */
export function RunSheetScreen({ data, now, initialTab = "sheet", onOpenRecord }: {
  data: Omit<RunSheetInput, "now">;
  now?: Date;
  initialTab?: RunSheetTab;
  onOpenRecord?: (id: string) => void;
}) {
  const [tab, setTab] = useKeptState<RunSheetTab>(`visitday.${initialTab}.tab`, initialTab);
  const [showPast, setShowPast] = useKeptState(`visitday.${initialTab}.past`, false);
  const [dateFilter, setDateFilter] = useKeptState("visitday.date", "");
  const { at, rows, unrecorded } = useMemo(() => {
    const at = now ?? new Date();
    return { at, rows: buildRunSheet({ ...data, now: at }), unrecorded: unrecordedVisits({ ...data, now: at }) };
  }, [data, now]);
  const today = localDate(at);
  const coming = upcoming(rows, today);
  const days = printDays(rows, today);
  const printRows = coming.filter((r) => r.date <= shiftDate(today, 8));
  const tests = printRows.filter((r) => r.paperStart);
  const withRoom = tests.filter((r) => r.room).length;
  const gaps = printRows.filter(staffGap).length;
  const recent = pastVisits(rows, today);
  const heads = data.config.interviewers;
  const dates = [...new Set(coming.map((r) => r.date))];
  const selected = dates.includes(dateFilter) ? dateFilter : "";
  const candidate = (r: Pick<RunSheetRow, "candidateId" | "candidateName">) => onOpenRecord ? (
    <button className={s.name} type="button" onClick={() => onOpenRecord(r.candidateId)}>{r.candidateName}</button>
  ) : r.candidateName;

  function visitDay(date: string, visits: RunSheetRow[], last = false) {
    return (
      <section key={date} className={s.day}>
        <h3>
          {last ? "Last visit day: " : date === today ? "Today · " : date === shiftDate(today, 1) ? "Tomorrow · " : ""}
          <time dateTime={date}>{dayLabel(date)}</time>
          {visits.length > 0 && <span>{visits.length} {visits.length === 1 ? "visit" : "visits"}</span>}
        </h3>
        {!visits.length ? <p className={s.empty}>No visits.</p> : (
          <table className={s.arrivals} aria-label={`Visits on ${dayLabel(date)}`}>
            <thead>
              <tr><th>Time</th><th>Candidate</th><th>Head</th><th>Room</th><th>Paper to print</th></tr>
            </thead>
            <tbody>
              {visits.map((r) => (
                <tr key={r.visitId}>
                  <td data-label="Time">
                    {r.paperStart && <span><b>{r.paperStart}</b> Paper</span>}
                    {r.mockStart && <span><b>{r.mockStart}</b> Mock</span>}
                  </td>
                  <td data-label="Candidate">
                    {candidate(r)}
                    {r.status === "confirmed" && date >= today && <span className={s.muted}>{r.attendanceConfirmed
                      ? "Attendance confirmed" : date <= shiftDate(today, 1) ? "Attendance unconfirmed" : ""}</span>}
                    {r.status !== "confirmed" && <span className={s.status}>{r.status.replaceAll("_", " ")}</span>}
                    <span className={s.subject}>{r.subject ?? review(NO_SUBJECT)}</span>
                  </td>
                  <td data-label="Head">
                    {r.hod ? r.hod.name : review(r.hodReason)}
                    {r.hod?.source === "roster" && <span className={s.muted}>Only head for this subject</span>}
                  </td>
                  <td data-label="Room">{r.room ?? (r.paperStart ? review(r.roomReason) : <span className={s.muted}>No room listed</span>)}</td>
                  <td data-label="Paper"><Paper row={r} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    );
  }

  return (
    <section className={s.schedule} aria-labelledby="visit-day-title">
      <h2 id="visit-day-title" className="sr-only">Visit day</h2>
      <div className={s.toolbar}>
        <div className={s.tabs} role="group" aria-label="Visit day views">
          {(Object.keys(TABS) as RunSheetTab[]).map((name) => (
            <button key={name} type="button" aria-pressed={tab === name} onClick={() => setTab(name)}>
              {TABS[name]}
            </button>
          ))}
        </div>
        {tab === "sheet" && dates.length > 1 && (
          <label className={s.date}>
            <CalendarDays aria-hidden size={16} />
            <select aria-label="Filter visits by date" value={selected} onChange={(e) => setDateFilter(e.target.value)}>
              <option value="">All dates</option>
              {dates.map((date) => <option key={date} value={date}>{dayLabel(date)}</option>)}
            </select>
          </label>
        )}
        {tab !== "previews" && (
          <details className={s.help}>
            <summary>Visit guide</summary>
            <p>
              {tab === "sheet" && "Check the arrivals in Bangkok time. Select a candidate to open their record. "}
              {tab === "print" && "Aya and Thea, open each paper under Tomorrow and print it. If there are no upcoming visits, check the last visit day. "}
              {tab === "heads" && "Find your name to see your next visit. A paper-only visit has no mock on that day. "}
              Tell Kevin about missing details. See the printed job aid for the full procedure.
            </p>
          </details>
        )}
      </div>

      {tab === "sheet" && (
        <>
          {unrecorded.length > 0 && (
            <details className={s.review}>
              <summary>Needs review · {unrecorded.length} booked {unrecorded.length === 1 ? "candidate has" : "candidates have"} no visit time</summary>
              <Table
                head={["Candidate", "Stage", "Subject", "Head", "Paper", "Owner"]}
                rows={unrecorded.map((u) => [
                  candidate(u), u.stage.replaceAll("_", " "), u.subject ?? review(NO_SUBJECT), u.head, u.paper, u.owner,
                ])}
                empty=""
              />
            </details>
          )}
          {!coming.length && <p className={s.empty}>No visits are booked from today.</p>}
          {(selected ? [selected] : dates).map((date) => visitDay(date, coming.filter((r) => r.date === date)))}
          {coming.length > 0 && (
            <label className={s.history}>
              <input type="checkbox" checked={showPast} onChange={(e) => setShowPast(e.target.checked)} />
              Show past visits (last 8 weeks)
            </label>
          )}
          {(!coming.length || showPast) && (recent.length > 0 ? (
            <>
              <h3 className={css.panelTitle}>Recent visits (last 8 weeks)</h3>
              {[...new Set(recent.map((r) => r.date))].map((date) => visitDay(date, recent.filter((r) => r.date === date)))}
            </>
          ) : showPast && <p className={s.empty}>No visits in the last 8 weeks.</p>)}
        </>
      )}

      {tab === "print" && (
        <>
          {!!printRows.length && (
            <p role="status" className={gaps || withRoom < tests.length ? s.review : s.summary}>
              {gaps} of {printRows.length} visits from today to {dayLabel(shiftDate(today, 8))} miss a head or a paper.{" "}
              {!tests.length ? "No paper tests." : !withRoom && tests.length === printRows.length
                ? "No visit has a room yet."
                : `Rooms assigned for ${withRoom} of ${tests.length} paper ${tests.length === 1 ? "test" : "tests"}.`}
            </p>
          )}
          {!coming.length && recent.length > 0 && visitDay(recent[0].date, recent.filter((r) => r.date === recent[0].date), true)}
          {days.map((date) => visitDay(date, coming.filter((r) => r.date === date)))}
        </>
      )}

      {tab === "heads" && heads.map((h) => {
        const next = headVisits(rows, h.canonicalKey, today);
        const past = next.length ? [] : recent.filter((r) => r.hod?.key === h.canonicalKey || (!r.mockStart && r.subjectHeads.includes(h.canonicalKey)));
        return (
          <div key={h.canonicalKey} className={s.day}>
            <h3>{headName(h.canonicalKey, data.tutors)} <span>{h.subjects.join(", ")}</span></h3>
            {!next.length && <p className={s.empty}>No upcoming mocks or paper visits.</p>}
            {past.length > 0 && <h4>Recent visits (last 8 weeks)</h4>}
            <Table
              head={["Time", "Candidate", "Subject", "Part"]}
              rows={(next.length ? next : past).map((r) => [
                `${dayLabel(r.date)} · ${times(r)}`, candidate(r), r.subject ?? review(NO_SUBJECT),
                r.mockStart ? (next.length ? "You run the mock" : "Ran the mock") : "Paper only: no mock",
              ])}
              empty=""
            />
          </div>
        );
      })}

      {tab === "previews" && (
        <>
          <p role="note" className={s.summary}>Preview only. Nothing is sent.</p>
          {days.map((date) => (
            <div key={date} className={css.sourceText}>
              <h3 className={css.panelTitle}>Aya: print list, {dayLabel(date)}</h3>
              <pre>{adminPrintListMessage(rows, date)}</pre>
            </div>
          ))}
          {heads.map((h) => (
            <div key={h.canonicalKey} className={css.sourceText}>
              <h3 className={css.panelTitle}>Head: {headName(h.canonicalKey, data.tutors)}</h3>
              <pre>{headUpcomingMessage(rows, h.canonicalKey, today, data.tutors)}</pre>
            </div>
          ))}
        </>
      )}
    </section>
  );
}
