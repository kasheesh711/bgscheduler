"use client";

import { useRef, useState } from "react";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { mockCanFollow } from "@/lib/hiring/model";
import type { Command } from "./dashboard";
import css from "./dashboard.module.css";

type Time = { date: string; start: string; end: string; head?: string | null };
type Times = {
  subject: string;
  exam: { start: string; end: string; ahead: boolean } | null;
  mock: { start: string; end: string; head: string | null } | null;
  tests: Time[];
  mocks: Time[];
  gapMinutes: number;
  checkedAt: string | null;
  notice: string | null;
};

const ZONE = { timeZone: "Asia/Bangkok" } as const;
const hour = (value: string) => new Date(value).toLocaleTimeString("en-GB", { ...ZONE, hour: "2-digit", minute: "2-digit" });
const day = (value: string) => new Date(value).toLocaleDateString("en-GB", { ...ZONE, weekday: "short", day: "numeric", month: "short" });
const range = (t: { start: string; end: string }) => `${day(t.start)}, ${hour(t.start)}–${hour(t.end)}`;
const same = (a: string, b: string) => Date.parse(a) === Date.parse(b);

/** Days first, then the open times of the chosen day. Every time comes from the server's open list. */
function DayTimes({ legend, items, current, currentHead, lost, value, onChange, empty }: {
  legend: string;
  items: Time[];
  /** The booked time: marked "Booked now". */
  current: string;
  /** The head who holds the booked mock teaching. The same hour with another head is a change. */
  currentHead?: string | null;
  /** The booked time is no longer open under the rules. */
  lost?: boolean;
  /** The chosen new time, or "" to keep the booked one. */
  value: string;
  onChange: (start: string) => void;
  empty: string;
}) {
  const days = [...new Set(items.map((i) => i.date))].sort();
  const [picked, setPicked] = useState("");
  // The booked hour offered with another head is not the booking.
  const isBooked = (i: Time) => same(i.start, current) && (!i.head || !currentHead || i.head === currentHead);
  const pressed = (i: Time) => (value ? same(i.start, value) : isBooked(i));
  const shown = value || current;
  const active = days.includes(picked) ? picked : (items.find((i) => same(i.start, shown))?.date ?? days[0]);
  return (
    <fieldset className="mt-3 grid gap-2">
      <legend className="text-sm font-medium">{legend}</legend>
      <p className="text-sm">
        Booked now: {day(current)}, {hour(current)}.{" "}
        {value && <button type="button" className={css.inlineLink} onClick={() => { onChange(""); setPicked(""); }}>Keep the booked time</button>}
      </p>
      {lost && (
        <p className="text-sm text-destructive">
          The booked time is not open under the rules now{currentHead ? ` (${currentHead} is not in the office, or has a class or leave)` : ""}. Choose a time below.
        </p>
      )}
      {!days.length && <p className="text-sm text-muted-foreground">{empty}</p>}
      <div className={css.timeChips} role="group" aria-label={`${legend}: day`}>
        {days.map((d) => (
          <button key={d} type="button" aria-pressed={d === active} className={css.timeChip} onClick={() => setPicked(d)}>
            {day(`${d}T12:00:00+07:00`)}
          </button>
        ))}
      </div>
      <div className={css.timeChips} role="group" aria-label={`${legend}: time`}>
        {items.filter((i) => i.date === active).map((i) => {
          const booked = isBooked(i);
          return (
            <button key={i.start} type="button" aria-pressed={pressed(i)} className={css.timeChip} onClick={() => onChange(booked ? "" : i.start)}>
              {hour(i.start)}–{hour(i.end)}
              {i.head ? ` · ${i.head}` : ""}
              {booked ? " · Booked now" : ""}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

/**
 * Staff change a candidate's test or mock teaching time (Kevin, 10 Dec 2026). The lists hold only times that pass every
 * booking rule, and the server checks the choice again when it saves.
 */
export function ChangeTime({ candidate, command, busy }: { candidate: { id: string; name: string; revision: number }; command: Command; busy: boolean }) {
  const [open, setOpen] = useState(false);
  const [times, setTimes] = useState<Times | null>(null);
  const [error, setError] = useState("");
  const [test, setTest] = useState("");
  const [mock, setMock] = useState("");
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(false);
  // Only the newest read counts: a slow earlier read must not replace it.
  const reads = useRef(0);
  async function load() {
    const read = ++reads.current;
    setLoading(true);
    setTimes(null);
    setTest("");
    setMock("");
    try {
      const response = await fetch(`/api/hiring?visitTimes=${candidate.id}`);
      const value = await response.json();
      if (!response.ok) throw new Error(value.error);
      if (read === reads.current) setTimes(value);
    } catch (e) {
      if (read === reads.current) setError(e instanceof Error && e.message ? e.message : "The times could not be read. Try again.");
    } finally {
      if (read === reads.current) setLoading(false);
    }
  }
  // The mock teaching must follow the test that will stand: the new one, or the booked one.
  const testEnd = times?.tests.find((t) => same(t.start, test))?.end ?? times?.exam?.end;
  const mocks = times?.mocks.filter((m) => !testEnd || mockCanFollow(testEnd, m.start)) ?? [];
  const mockStands = mock || times?.mock?.start;
  const clash = !!testEnd && !!mockStands && !mockCanFollow(testEnd, mockStands);
  const chosen = (list: Time[] | undefined, start: string) => list?.find((t) => same(t.start, start));
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setError("");
        if (next) void load();
        // A read still on its way belongs to the closed panel.
        else {
          reads.current++;
          setLoading(false);
        }
      }}
    >
      <DialogTrigger className={css.secondary}>Change time</DialogTrigger>
      <DialogContent className={`${css.surface} max-h-[90vh] overflow-y-auto sm:max-w-2xl`}>
        <DialogTitle>Change appointment time</DialogTitle>
        <DialogDescription>
          {candidate.name}
          {times ? ` · ${times.subject}` : ""}. Bangkok time. The lists show only times that are open under the booking rules, from the next working day.
        </DialogDescription>
        {loading && <p className="text-sm text-muted-foreground">Reading the open times…</p>}
        {times?.notice && <p role="alert" className="text-sm text-destructive">{times.notice}</p>}
        {times && (
          <>
            {times.exam && (times.exam.ahead ? (
              <DayTimes
                legend="Test"
                items={times.tests}
                current={times.exam.start}
                value={test}
                onChange={(start) => {
                  setTest(start);
                  // A chosen mock teaching that no longer follows the new test leaves the list, so it is dropped.
                  const end = times.tests.find((t) => same(t.start, start))?.end ?? times.exam!.end;
                  if (mock && !mockCanFollow(end, mock)) setMock("");
                }}
                empty="No test time is open."
              />
            ) : (
              <p className="mt-3 text-sm">Test: {range(times.exam)}. It has started, so it cannot change.</p>
            ))}
            {times.mock && (
              <DayTimes
                legend={`Mock teaching${times.mock.head ? ` (now with ${times.mock.head})` : ""}`}
                items={mocks}
                current={times.mock.start}
                currentHead={times.mock.head}
                lost={!times.notice && !times.mocks.some((m) => same(m.start, times.mock!.start) && (!m.head || !times.mock!.head || m.head === times.mock!.head))}
                value={mock}
                onChange={setMock}
                empty={`No mock teaching time is open${times.exam ? " after this test" : ""}. The head must be in the office and free.`}
              />
            )}
            <p className="mt-2 text-xs text-muted-foreground">
              {times.mock && `A head has times only on saved office days, with no class, leave or other booking. The mock teaching starts at least ${times.gapMinutes} minutes after the test ends. `}
              {times.checkedAt ? `The first 5 working days were checked against live Wise at ${hour(times.checkedAt)}. Live Wise is checked again when you save.` : times.mock ? "From the 30-minute Wise copy. Live Wise is checked when you save." : ""}
            </p>
            <dl className={css.facts} aria-label="Change">
              {times.exam && test && <div><dt>Test</dt><dd>{range(times.exam)} → {range(chosen(times.tests, test)!)}</dd></div>}
              {times.mock && mock && <div><dt>Mock teaching</dt><dd>{range(times.mock)}{times.mock.head ? ` · ${times.mock.head}` : ""} → {range(chosen(times.mocks, mock)!)}{chosen(times.mocks, mock)!.head ? ` · ${chosen(times.mocks, mock)!.head}` : ""}</dd></div>}
            </dl>
            {clash && <p role="alert" className="text-sm text-destructive">The booked mock teaching is before this test ends. Choose a new mock teaching time too.</p>}
            <label className={css.fieldLabel}>
              Reason
              <textarea className={css.textarea} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why the time changes. The candidate does not see this." />
            </label>
          </>
        )}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {!times && !loading && error && <button type="button" className={css.secondary} onClick={() => { setError(""); void load(); }}>Try again</button>}
        <div className={css.decisionActions}>
          <button
            type="button"
            className={css.primary}
            disabled={busy || !times || (!test && !mock) || clash || reason.trim().length < 5}
            onClick={async () => {
              setError("");
              const saved = await command(
                { action: "move_visit", id: candidate.id, revision: candidate.revision, ...(test ? { start: test } : {}), ...(mock ? { mockStart: mock } : {}), reason },
                undefined,
                (message) => {
                  setError(message || "The time was not changed. Try again.");
                  // A refused time has left the list: read it again.
                  void load();
                },
              );
              if (saved) {
                setReason("");
                setOpen(false);
              }
            }}
          >
            Save and email the candidate
          </button>
          <DialogClose className={css.secondary}>Close</DialogClose>
        </div>
        <p className={css.inspectorMeta}>
          {(test || mock) && reason.trim().length < 5 && "Write a reason of at least 5 characters. "}
          Saving emails the candidate, updates the calendar events, and tells the head on LINE when the mock teaching moves.
        </p>
      </DialogContent>
    </Dialog>
  );
}
