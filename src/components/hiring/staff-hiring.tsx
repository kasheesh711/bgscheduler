"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { StaffDashboard } from "@/lib/hiring/staff/service";
import type { StaffActionInput } from "@/lib/hiring/staff/model";

type Role = StaffDashboard["roles"][number];
type Person = Role["candidates"][number];

const STAGE: Record<Person["stage"], string> = {
  new: "New", invited: "Invited", booked: "Booked", passed: "Passed", not_selected: "Not selected", no_show: "No-show", cancelled: "Cancelled",
};
const when = (iso: string | null) => (iso
  ? new Date(iso).toLocaleString("en-GB", { timeZone: "Asia/Bangkok", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
  : "—");
const hhmm = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
const minutes = (value: string) => {
  const [h, m] = value.split(":").map(Number);
  return h * 60 + m;
};
// The confirm text for each action that sends an email or changes Kem's calendar.
const ASK: Partial<Record<StaffActionInput["action"], string>> = {
  invite: "Send the interview invite email to this person?",
  newLink: "Send a new booking link? Every older link stops working.",
  rebook: "Remove the calendar event and email this person a new link to choose another time?",
  cancel: "Cancel? A booked interview is removed from the calendar and the person gets a cancellation email.",
  retry: "Try the failed calendar event or email again?",
};

export function StaffHiring({ initial }: { initial: StaffDashboard }) {
  const [data, setData] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);

  async function run(input: StaffActionInput, ask = ASK[input.action]) {
    if (ask && !window.confirm(ask)) return false;
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch("/api/hiring/staff", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "The action failed.");
      setData(body.dashboard);
      const result = body.result as { status?: string; sent?: number; failed?: string[] };
      setMessage({ kind: result.status === "failed" || result.status === "uncertain" || result.failed?.length ? "error" : "ok",
        text: result.sent !== undefined ? `${result.sent} sent.${result.failed?.length ? ` Not sent: ${result.failed.join(", ")}.` : ""}`
          : result.status === "uncertain" ? "Gmail did not confirm the email. Check admin@'s Sent folder before you send again."
          : result.status === "failed" ? "The email was refused. Check the address, then press Retry." : "Done." });
      return true;
    } catch (error) {
      setMessage({ kind: "error", text: error instanceof Error ? error.message : "The action failed." });
      return false;
    } finally {
      setBusy(false);
    }
  }

  const unreadable = data.calendars.filter((c) => !c.readable);
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 p-4 sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Staff hiring</h1>
          <p className="text-sm text-muted-foreground">Office roles. Candidates from each SEEK ad&apos;s Prescreen folder book an interview with Kem.</p>
        </div>
        <Link href="/hiring" className="text-sm font-medium underline underline-offset-4">Tutor hiring →</Link>
      </header>

      {!data.writes && (
        <p role="status" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          Sending is switched off here. You can look, but invites, bookings and calendar changes are refused.
        </p>
      )}

      <section aria-label="Interview calendars" className="rounded-md border p-3 text-sm">
        <p className="font-medium">Interview calendars (read by {data.organizer})</p>
        <ul className="mt-1 flex flex-wrap gap-x-5 gap-y-1">
          {data.calendars.map((c) => (
            <li key={c.email}>
              {c.readable ? "✓" : "✗"} {c.email}{" "}
              <span className={c.readable ? "text-muted-foreground" : "text-destructive"}>
                {c.readable ? "readable" : `not readable${c.reason ? ` (${c.reason})` : ""}`}
              </span>
            </li>
          ))}
        </ul>
        {unreadable.length > 0 && (
          <p className="mt-1 text-destructive">No times are offered until every calendar is readable. Ask the owner to share it with {data.organizer}.</p>
        )}
      </section>

      {message && (
        <p role={message.kind === "error" ? "alert" : "status"} className={message.kind === "error" ? "text-sm text-destructive" : "text-sm text-emerald-700"}>
          {message.text}
        </p>
      )}

      {data.roles.map((role) => (
        <RoleSection key={role.id} role={role} busy={busy} run={run} editing={editing === role.id}
          setEditing={(open) => setEditing(open ? role.id : null)} />
      ))}

      <div className="grid gap-4 md:grid-cols-2">
        <AddCandidate roles={data.roles} busy={busy} run={run} />
        <RoleForm busy={busy} run={run} />
      </div>
    </div>
  );
}

type Run = (input: StaffActionInput, ask?: string) => Promise<boolean>;

function RoleSection({ role, busy, run, editing, setEditing }: { role: Role; busy: boolean; run: Run; editing: boolean; setEditing: (open: boolean) => void }) {
  const toInvite = role.candidates.filter((c) => c.stage === "new" && c.actions.includes("invite"));
  const count = (stage: Person["stage"]) => role.candidates.filter((c) => c.stage === stage).length;
  return (
    <section aria-labelledby={`role-${role.id}`} className="rounded-md border">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b p-3">
        <div>
          <h2 id={`role-${role.id}`} className="text-lg font-semibold">
            {role.title} {!role.active && <span className="text-sm font-normal text-muted-foreground">(paused)</span>}
          </h2>
          <p className="text-sm text-muted-foreground">
            <a className="underline underline-offset-4" href={`https://th.employer.seek.com/candidates/?jobid=${role.seekJobId}`} target="_blank" rel="noopener noreferrer">
              SEEK {role.seekJobId}
            </a>{" "}
            · {toInvite.length} to invite · {count("invited")} invited · {count("booked")} booked
          </p>
          <p className="text-sm text-muted-foreground">
            {role.mode === "meet" ? "Google Meet" : "At the office"} · {role.minutes} min · Mon–Fri {hhmm(role.dayStartMinute)}–{hhmm(role.dayEndMinute)} ·{" "}
            {role.calendars.length} calendar{role.calendars.length === 1 ? "" : "s"}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" disabled={busy} onClick={() => setEditing(!editing)}>{editing ? "Close" : "Edit"}</Button>
          <Button size="sm" disabled={busy || !toInvite.length}
            onClick={() => run({ action: "inviteAll", roleId: role.id }, `Send the interview invite to all ${toInvite.length} people for ${role.title}?`)}>
            Send invite to all {toInvite.length}
          </Button>
        </div>
      </div>
      {editing && <div className="border-b p-3"><RoleForm role={role} busy={busy} run={run} done={() => setEditing(false)} /></div>}
      {role.candidates.length === 0 ? (
        <p className="p-3 text-sm text-muted-foreground">No candidates yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr><th className="p-2">Name</th><th className="p-2">Email</th><th className="p-2">Stage</th><th className="p-2">Interview</th><th className="p-2">Action</th></tr>
            </thead>
            <tbody>
              {role.candidates.map((person) => <PersonRow key={person.id} person={person} busy={busy} run={run} />)}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function PersonRow({ person, busy, run }: { person: Person; busy: boolean; run: Run }) {
  const [result, setResult] = useState<"passed" | "not_selected" | "no_show">("passed");
  const [note, setNote] = useState("");
  const problems = [
    ...(person.calendarError ? [`Calendar: ${person.calendarError}`] : []),
    ...person.messages.filter((m) => m.status === "failed" || m.status === "uncertain" || m.status === "sending")
      .map((m) => `${m.kind} email ${m.status === "failed" ? "failed" : "not confirmed (check admin@'s Sent folder)"}`),
  ];
  return (
    <tr className="border-t align-top">
      <td className="p-2">
        {person.name}
        {!person.seekApplicationId && <span className="block text-xs text-muted-foreground">Added by hand</span>}
        {person.seekApplicationId && !person.inPrescreen && <span className="block text-xs text-amber-700">Not in Prescreen any more</span>}
      </td>
      <td className="p-2">{person.email}</td>
      <td className="p-2">
        {STAGE[person.stage]}{person.moved && " (moved once)"}
        {person.resultNote && <span className="block text-xs text-muted-foreground">{person.resultNote}</span>}
        {problems.map((p) => <span key={p} className="block text-xs text-destructive">{p}</span>)}
      </td>
      <td className="p-2">{when(person.interviewStart)}</td>
      <td className="p-2">
        <div className="flex flex-wrap gap-1">
          {person.actions.includes("invite") && <Button size="sm" disabled={busy} onClick={() => run({ action: "invite", candidateId: person.id })}>Send invite</Button>}
          {person.actions.includes("newLink") && <Button size="sm" variant="outline" disabled={busy} onClick={() => run({ action: "newLink", candidateId: person.id })}>Send new link</Button>}
          {person.actions.includes("rebook") && <Button size="sm" variant="outline" disabled={busy} onClick={() => run({ action: "rebook", candidateId: person.id })}>Ask to rebook</Button>}
          {person.actions.includes("cancel") && <Button size="sm" variant="outline" disabled={busy} onClick={() => run({ action: "cancel", candidateId: person.id })}>Cancel</Button>}
          {person.retry && <Button size="sm" variant="outline" disabled={busy} onClick={() => run({ action: "retry", candidateId: person.id })}>Retry</Button>}
        </div>
        {person.actions.includes("result") && (
          <form className="mt-2 flex flex-wrap items-center gap-1" onSubmit={(e) => {
            e.preventDefault();
            void run({ action: "result", candidateId: person.id, result, note }, "Record this result? No email is sent.");
          }}>
            <label className="sr-only" htmlFor={`result-${person.id}`}>Result</label>
            <select id={`result-${person.id}`} className="h-8 rounded-md border px-2" value={result} onChange={(e) => setResult(e.target.value as typeof result)}>
              <option value="passed">Passed</option>
              <option value="not_selected">Not selected</option>
              <option value="no_show">No-show</option>
            </select>
            <Input aria-label="Note" className="h-8 w-40" placeholder="Note" maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
            <Button size="sm" type="submit" disabled={busy}>Save result</Button>
          </form>
        )}
      </td>
    </tr>
  );
}

function AddCandidate({ roles, busy, run }: { roles: Role[]; busy: boolean; run: Run }) {
  const [roleId, setRoleId] = useState(roles[0]?.id ?? "");
  const [name, setName] = useState(""), [email, setEmail] = useState(""), [phone, setPhone] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (await run({ action: "addCandidate", candidate: { roleId, name, email, ...(phone ? { phone } : {}) } })) {
      setName("");
      setEmail("");
      setPhone("");
    }
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-2 rounded-md border p-3 text-sm">
      <h2 className="font-semibold">Add a candidate by hand</h2>
      <p className="text-muted-foreground">For a test, or a person found outside SEEK. Nothing is sent until you press Send invite.</p>
      <label className="flex flex-col gap-1">Role
        <select className="h-9 rounded-md border px-2" value={roleId} onChange={(e) => setRoleId(e.target.value)}>
          {roles.map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1">Name<Input required minLength={2} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label className="flex flex-col gap-1">Email<Input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
      <label className="flex flex-col gap-1">Phone (optional)<Input type="tel" maxLength={40} value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
      <Button type="submit" disabled={busy || !roleId}>Add candidate</Button>
    </form>
  );
}

function RoleForm({ role, busy, run, done }: { role?: Role; busy: boolean; run: Run; done?: () => void }) {
  const [seekJobId, setSeek] = useState(role?.seekJobId ?? "");
  const [title, setTitle] = useState(role?.title ?? "");
  const [active, setActive] = useState(role?.active ?? true);
  const [mode, setMode] = useState<"meet" | "onsite">(role?.mode ?? "meet");
  const [length, setLength] = useState(String(role?.minutes ?? 30));
  const [start, setStart] = useState(hhmm(role?.dayStartMinute ?? 600));
  const [end, setEnd] = useState(hhmm(role?.dayEndMinute ?? 1020));
  const [calendars, setCalendars] = useState((role?.calendars ?? ["kem.w@begiftededucation.com", "k.waritpariya@gmail.com"]).join(", "));
  async function submit(e: FormEvent) {
    e.preventDefault();
    const ok = await run({ action: "saveRole", role: {
      ...(role && { id: role.id }), seekJobId, title, active, mode, minutes: Number(length),
      dayStartMinute: minutes(start), dayEndMinute: minutes(end), calendars: calendars.split(/[\s,]+/).filter(Boolean),
    } });
    if (ok) done?.();
  }
  return (
    <form onSubmit={submit} className={`flex flex-col gap-2 text-sm ${role ? "" : "rounded-md border p-3"}`}>
      <h2 className="font-semibold">{role ? "Role settings" : "Add a role"}</h2>
      {!role && <p className="text-muted-foreground">An office ad on SEEK. A tutor ad is refused.</p>}
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="flex flex-col gap-1">SEEK job id<Input required inputMode="numeric" value={seekJobId} onChange={(e) => setSeek(e.target.value)} /></label>
        <label className="flex flex-col gap-1">Title<Input required value={title} onChange={(e) => setTitle(e.target.value)} /></label>
        <label className="flex flex-col gap-1">Interview
          <select className="h-9 rounded-md border px-2" value={mode} onChange={(e) => setMode(e.target.value as "meet" | "onsite")}>
            <option value="meet">Google Meet</option>
            <option value="onsite">At the office</option>
          </select>
        </label>
        <label className="flex flex-col gap-1">Minutes<Input required type="number" min={15} max={120} step={15} value={length} onChange={(e) => setLength(e.target.value)} /></label>
        <label className="flex flex-col gap-1">First start<Input required type="time" step={1800} value={start} onChange={(e) => setStart(e.target.value)} /></label>
        <label className="flex flex-col gap-1">Day ends<Input required type="time" step={1800} value={end} onChange={(e) => setEnd(e.target.value)} /></label>
      </div>
      <label className="flex flex-col gap-1">Calendars (must be free; they get the invite)
        <Input required value={calendars} onChange={(e) => setCalendars(e.target.value)} />
      </label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Active (the Mac reads its Prescreen folder)</label>
      <Button type="submit" disabled={busy}>{role ? "Save role" : "Add role"}</Button>
    </form>
  );
}
