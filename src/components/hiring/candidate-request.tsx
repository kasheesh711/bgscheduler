"use client";

import { useState } from "react";
import { MOCK_REQUEST, MOCK_TIMES } from "@/lib/hiring/model";
import c from "./booking.module.css";

export function CandidateRequest({ token, topics, visit, days, askTimes }: {
  days: string[];
  askTimes: boolean;
  token: string;
  topics: readonly string[];
  visit: { title: string; when: string; confirmed: boolean } | null;
}) {
  const [mock, setMock] = useState(askTimes);
  const [count, setCount] = useState(1);
  const [confirmed, setConfirmed] = useState(visit?.confirmed);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(form?: FormData) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/hiring/book/${token}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form ? { type: "request", topic: form.get("topic"), message: form.get("message"),
          alternatives: mock ? form.getAll("date").map((date, i) => ({ date, time: form.getAll("time")[i] })) : undefined } : { type: "attendance" }),
      });
      const body = await response.json();
      if (!response.ok) setError(body.error);
      else if (form) setSent(true);
      else setConfirmed(true);
    } catch {
      setError("We could not verify your submission. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return <>
    {visit && <section className="grid gap-3 border-b pb-6">
      <h2 className="text-xl font-semibold">{visit.title}</h2>
      <p>{visit.when} (Bangkok time)</p>
      {confirmed ? <p role="status" className="font-semibold text-emerald-800">Attendance confirmed</p>
        : <button type="button" disabled={busy} className={c.button} onClick={() => submit()}>I will attend tomorrow</button>}
    </section>}
    {sent ? <p role="status">The hiring team received your request. Your booking stays the same until you receive an update.</p> :
      <form className="grid min-w-0 grid-cols-1 gap-5" onSubmit={event => { event.preventDefault(); void submit(new FormData(event.currentTarget)); }}>
        <div><h2 className="text-xl font-semibold">Send a request</h2>
          <p className={c.note}>You can ask for a change or raise a concern. Sending a request keeps your current booking in place.</p></div>
        <label className="grid min-w-0 grid-cols-1 gap-2 font-medium">What do you need?
          <select className="w-full min-w-0 rounded-lg border bg-white p-3 font-normal" name="topic" required defaultValue={askTimes ? MOCK_REQUEST : ""} onChange={e => setMock(e.target.value === MOCK_REQUEST)}>
            <option value="" disabled>Choose a topic</option>
            {topics.map(topic => <option key={topic}>{topic}</option>)}
          </select>
        </label>
        {mock && <fieldset className="grid min-w-0 grid-cols-1 gap-3">
          <legend className="mb-2 font-semibold">Suggest a weekday for mock teaching</legend>
          <p className={c.note}>{MOCK_TIMES} If none work, suggest up to three one-hour sessions. We will check with the head before we confirm a time.</p>
          {Array.from({ length: count }, (_, i) => <div key={i} className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="grid gap-1">Weekday {i + 1}
              <select required name="date" defaultValue="" className="w-full min-w-0 rounded-lg border bg-white p-3">
                <option disabled value="">Select a date</option>
                {days.map(day => <option key={day} value={day}>{new Date(day).toLocaleDateString("en-GB", { timeZone: "Asia/Bangkok", weekday: "short", day: "numeric", month: "short" })}</option>)}
              </select>
            </label>
            <label className="grid gap-1">Start (Bangkok time)
              <input type="time" name="time" required max="23:00" className="min-w-0 rounded-lg border bg-white p-3" />
            </label>
          </div>)}
          <div className="flex flex-wrap gap-4">
            {count < 3 && <button type="button" className="underline" onClick={() => setCount(count + 1)}>Add another time</button>}
            {count > 1 && <button type="button" className="underline" onClick={() => setCount(count - 1)}>Remove last time</button>}
          </div>
        </fieldset>}
        <label className="grid min-w-0 grid-cols-1 gap-2 font-medium">Message{mock && " (optional)"}
          <textarea className="w-full min-w-0 rounded-lg border bg-white p-3 font-normal" name="message" required={!mock} maxLength={2000} rows={5}
            placeholder={mock ? "Add any other details here." : "If you need a new time, include the dates and times that work for you."} />
        </label>
        <button disabled={busy} className={visit && !confirmed ? c.ghost : c.button}>Send request</button>
      </form>}
    {error && <p role="alert" className={c.alert}>{error}</p>}
  </>;
}
