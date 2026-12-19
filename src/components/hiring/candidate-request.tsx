"use client";

import { useState } from "react";
import { MOCK_REQUEST, MOCK_TIMES } from "@/lib/hiring/model";
import c from "./booking.module.css";

export function CandidateRequest({ token, topics, visit, days, askTimes, appointments }: {
  days: string[];
  appointments: { id: string; kind: string; when: string }[];
  askTimes: boolean;
  token: string;
  topics: readonly string[];
  visit: { title: string; when: string; confirmed: boolean } | null;
}) {
  const [topic, setTopic] = useState(askTimes ? MOCK_REQUEST : "");
  const mock = topic === MOCK_REQUEST;
  const [exact, setExact] = useState(false);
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
        body: JSON.stringify(form ? { type: "request", topic: form.get("topic"), message: form.get("message") ?? "",
          change: exact ? { ids: appointments.map(a => a.id), times: form.getAll("timeRequested") } : undefined,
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
    {sent ? <p role="status">We received your request. Check your email for confirmation of any change.</p> :
      <form className="grid min-w-0 grid-cols-1 gap-5" onSubmit={event => { event.preventDefault(); void submit(new FormData(event.currentTarget)); }}>
        <div><h2 className="text-xl font-semibold">Send a request</h2>
          <p className={c.note}>You can ask for a change or raise a concern. We will email you when we confirm a change.</p></div>
        <label className="grid min-w-0 grid-cols-1 gap-2 font-medium">What do you need?
          <select className="w-full min-w-0 rounded-lg border bg-white p-3 font-normal" name="topic" required value={topic} onChange={e => { setTopic(e.target.value); setExact(false); }}>
            <option value="" disabled>Choose a topic</option>
            {topics.map(topic => <option key={topic}>{topic}</option>)}
          </select>
        </label>
        {appointments.length > 0 && (topic === "Cancel a booking" || topic === "Reschedule") && <fieldset className="grid min-w-0 gap-3 rounded-xl border p-4">
          <legend className="px-2 font-semibold">Your visit in Bangkok time</legend>
          {appointments.map(a => <p key={a.id}>{a.kind === "paper" ? "Paper test" : "Mock teaching"} · {a.when}</p>)}
          <label className="flex items-start gap-3">
            <input className="mt-1 size-5 shrink-0" type="checkbox" checked={exact} onChange={e => setExact(e.target.checked)} />
            {topic === "Cancel a booking" ? "Cancel all appointments shown above. Keep my application open."
              : "Move my visit to the exact times below if available. I will attend in person and can meet the teaching commitment."}
          </label>
          {exact && topic === "Reschedule" && <>
            <p className={c.note}>Enter each start time in Bangkok time. Repeat the current time for any appointment you want to keep.</p>
            {appointments.map(a => <label key={a.id} className="grid gap-1">{a.kind === "paper" ? "Paper test" : "Mock teaching"}
              <input type="datetime-local" required name="timeRequested" className="min-w-0 rounded-lg border bg-white p-3" />
            </label>)}
          </>}
          {!exact && <p className={c.note}>For any other change, describe your request below.</p>}
        </fieldset>}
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
        {!exact && <label className="grid min-w-0 grid-cols-1 gap-2 font-medium">Message{mock && " (optional)"}
          <textarea className="w-full min-w-0 rounded-lg border bg-white p-3 font-normal" name="message" required={!mock} maxLength={2000} rows={5}
            placeholder={mock ? "Add any other details here." : "If you need a new time, include the dates and times that work for you."} />
        </label>}
        <button disabled={busy} className={visit && !confirmed ? c.ghost : c.button}>Send request</button>
      </form>}
    {error && <p role="alert" className={c.alert}>{error}</p>}
  </>;
}
