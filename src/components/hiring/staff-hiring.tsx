"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { StaffDashboard } from "@/lib/hiring/staff/service";
import type { StaffActionInput } from "@/lib/hiring/staff/model";
import { bangkokDay, count, FOLLOW_UP_DAYS, followUps, interviews, personProblems, problems, results, roleFunnel, stageCounts } from "@/lib/hiring/staff/tracking";
import { staffCriteria } from "@/lib/hiring/staff/criteria";
import { useMinute } from "./use-minute";

type Role = StaffDashboard["roles"][number];
type Person = Role["candidates"][number];

const STAGE: Record<Person["stage"], string> = {
  new: "New", invited: "Invited", booked: "Booked", passed: "Passed", not_selected: "Not selected", no_show: "No-show", cancelled: "Cancelled",
};
const when = (iso: string | null) => (iso
  ? new Date(iso).toLocaleString("en-GB", { timeZone: "Asia/Bangkok", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
  : "—");
const dayLabel = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { timeZone: "Asia/Bangkok", weekday: "short", day: "numeric", month: "short" });
const timeLabel = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit" });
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

  const minute = useMinute(Date.parse(data.now));
  const now = new Date(minute * 60000);
  const [roleId, setRoleId] = useState("all");
  const unreadable = data.calendars.filter((c) => !c.readable);
  const active = data.roles.filter((r) => r.active), paused = data.roles.filter((r) => !r.active);
  // Paused roles (the test role) stay out of every count and list.
  const roles = active.filter((r) => roleId === "all" || r.id === roleId);
  const issues = problems(roles);
  return (
    <div className={`mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 sm:p-6 ${TAP}`}>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Staff hiring</h1>
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-3">
          <select aria-label="Role" className="h-11 w-full min-w-0 sm:w-auto rounded-md border px-2 text-sm sm:h-9" value={roleId} onChange={(e) => setRoleId(e.target.value)}>
            <option value="all">All roles</option>
            {active.map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}
          </select>
          <Link href="/hiring" className="text-sm font-medium underline underline-offset-4">Tutor hiring →</Link>
        </div>
      </header>

      <nav aria-label="Sections" className="flex gap-4 text-sm font-medium underline underline-offset-4 lg:hidden">
        <a href="#interviews">Interviews</a><a href="#follow-up">To follow up</a><a href="#campaigns">Campaigns</a>
      </nav>

      {!data.writes && (
        <p role="status" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          Sending is switched off here. You can look, but invites, bookings and calendar changes are refused.
        </p>
      )}
      {unreadable.length > 0 && (
        <section aria-label="Interview calendars" className="rounded-md border border-destructive/40 p-3 text-sm text-destructive">
          ✗ {unreadable.map((c) => `${c.email} ${c.reason === "notFound" ? "is not shared" : `not readable${c.reason ? ` (${c.reason})` : ""}`}`).join(", ")}.
          {" "}No times are offered until every calendar is readable: ask the owner to share it with {data.organizer}.
        </section>
      )}
      {message && (
        <p role={message.kind === "error" ? "alert" : "status"} className={message.kind === "error" ? "text-sm text-destructive" : "text-sm text-emerald-700"}>
          {message.text}
        </p>
      )}

      {issues.length > 0 && (
        <section aria-label="Problems" className="rounded-md border border-destructive/40 p-3 text-sm">
          <h2 className="font-semibold text-destructive">{issues.length} to fix</h2>
          <ul className="mt-1 divide-y">
            {issues.map(({ person, role, list }) => (
              <li key={person.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-1.5 max-sm:flex-col max-sm:items-start">
                <span><b className="font-medium">{person.name}</b> <span className="text-muted-foreground max-sm:hidden">· {role.title}</span>
                  <span className="block text-destructive">{list.join(" · ")}</span></span>
                {person.retry && <Button size="sm" variant="outline" disabled={busy} onClick={() => run({ action: "retry", candidateId: person.id })}>Retry</Button>}
              </li>
            ))}
          </ul>
        </section>
      )}

      <Campaigns roles={roles} paused={paused} free={data.free} now={now} />
      {/* On a phone the interviewer and the follow-up lists come first; the owner reads the campaigns on a desk. */}

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Interviews roles={roles} now={now} busy={busy} run={run} one={roleId !== "all"} />
        <FollowUp roles={roles} now={now} busy={busy} run={run} one={roleId !== "all"} />
      </div>

      <div className="flex flex-col gap-4 max-lg:order-2">
      {roles.map((role) => <RoleSection key={role.id} role={role} busy={busy} run={run} only={roleId !== "all"} />)}

      {paused.length > 0 && (
        <details className="rounded-md border p-3 text-sm">
          <summary className="cursor-pointer font-medium">
            Paused roles ({paused.length})
          </summary>
          <div className="mt-3 flex flex-col gap-4">
            {paused.map((role) => <RoleSection key={role.id} role={role} busy={busy} run={run} only={false} />)}
          </div>
        </details>
      )}
      <details className="rounded-md border p-3 text-sm">
        <summary className="cursor-pointer font-medium">Add a candidate by hand</summary>
        <AddCandidate roles={data.roles} busy={busy} run={run} />
      </details>
      </div>
    </div>
  );
}

// On a phone every control a finger must hit is 44 px high or more.
const TAP = "max-sm:[&_button]:min-h-11 max-sm:[&_select]:min-h-11 max-sm:[&_input:not([type=checkbox])]:min-h-11 max-sm:[&_summary]:py-3 max-sm:[&_a]:inline-block max-sm:[&_a]:py-3 max-sm:[&_label:has([type=checkbox])]:min-h-11";
const CHIP = "min-h-11 rounded-full border px-3 text-sm aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground sm:min-h-8";
type Run = (input: StaffActionInput, ask?: string) => Promise<boolean>;
const CARD = "rounded-md border";
const HEAD = "flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b p-3";

/** Kevin's view: is each campaign moving, and are there enough free times for the people still to book? */
function Campaigns({ roles, paused, free, now }: { roles: Role[]; paused: Role[]; free: StaffDashboard["free"]; now: Date }) {
  const rows = roles.map((role) => ({ role, f: roleFunnel(role.candidates, now) }));
  const sum = (key: keyof ReturnType<typeof roleFunnel>) => rows.reduce((n, r) => n + r.f[key], 0);
  const waiting = sum("notBooked") + sum("toInvite");
  return (
    <section id="campaigns" aria-label="Campaigns" className={`${CARD} max-lg:order-1`}>
      <div className={HEAD}>
        <h2 className="text-lg font-semibold">Campaigns</h2>
        <p className={`text-sm ${free && free.total < waiting ? "font-medium text-amber-700" : "text-muted-foreground"}`}>
          {free ? <><b className="text-foreground">{count(free.total, "free time")}</b> to {dayLabel(`${free.until}T05:00:00Z`)}</> : roles.length ? "Free times cannot be read now" : "No active role"}
          {" · "}{sum("notBooked")} still to book{sum("toInvite") > 0 && ` · ${sum("toInvite")} to invite`}
        </p>
      </div>
      <ul className="divide-y">
        {rows.map(({ role, f }) => <FunnelRow key={role.id} title={role.title} f={f} />)}
        {rows.length > 1 && <FunnelRow title="All roles" f={Object.fromEntries(Object.keys(rows[0].f).map((k) => [k, sum(k as keyof typeof rows[0]["f"])])) as typeof rows[0]["f"]} />}
      </ul>
      {free && (
        <div className="border-t p-3 text-xs">
        <p id="free-by-day" className="mb-1 text-muted-foreground">Free times by day</p>
        <ol aria-labelledby="free-by-day" className="grid grid-cols-5 gap-1 text-center sm:grid-cols-10">
          {free.days.map((d) => (
            <li key={d.date} className={`rounded border px-1 py-1 ${d.count ? "" : "text-muted-foreground"}`}>
              <span className="block text-muted-foreground">{dayLabel(`${d.date}T05:00:00Z`)}</span>
              <b className="text-sm">{d.count}</b>
            </li>
          ))}
        </ol>
        </div>
      )}
      {paused.length > 0 && (
        <p className="border-t p-3 text-xs text-muted-foreground">Not counted (paused): {paused.map((r) => `${r.title}, SEEK ${r.seekJobId}`).join(" · ")}</p>
      )}
    </section>
  );
}

function FunnelRow({ title, f }: { title: string; f: ReturnType<typeof roleFunnel> }) {
  const steps = [["Invited", f.invited], ["Booked", f.booked], ["Interviewed", f.interviewed], ["Passed", f.passed]] as const;
  return (
    <li className="grid gap-x-4 gap-y-2 p-3 text-sm md:grid-cols-[minmax(0,1.3fr)_minmax(0,2fr)_minmax(0,1fr)] md:items-center">
      <p><b className="font-medium">{title}</b> <span className="whitespace-nowrap text-muted-foreground">· {count(f.people, "person", "people")}</span></p>
      <dl className="grid grid-cols-2 gap-2 min-[360px]:grid-cols-4">
        {steps.map(([label, n]) => (
          <div key={label}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="text-base font-semibold tabular-nums">{n}</dd>
            <div aria-hidden className="h-1 rounded bg-muted"><div className="h-1 rounded bg-primary" style={{ width: `${f.people ? (n / f.people) * 100 : 0}%` }} /></div>
          </div>
        ))}
      </dl>
      {/* Only the late count: not booked, to invite and result needed are each said once elsewhere on the tab. */}
      <p className="text-xs md:text-right">{f.late > 0 && <b className="font-medium text-amber-700">{f.late} late to book</b>}</p>
    </li>
  );
}

/** The interviewer's view: results still to record, then the coming interviews by day, then the results given. */
function Interviews({ roles, now, busy, run, one }: { roles: Role[]; now: Date; busy: boolean; run: Run; one: boolean }) {
  // With one role chosen its name is not said again on every row.
  const of = (role: Role) => (one ? "" : ` · ${role.title}`);
  const { resultNeeded, days } = interviews(roles, now);
  const done = results(roles);
  const today = bangkokDay(now), tomorrow = bangkokDay(new Date(now.getTime() + 86400_000));
  const n = (stage: Person["stage"]) => done.filter((r) => r.person.stage === stage).length;
  return (
    <section id="interviews" aria-label="Interviews" className={CARD}>
      <div className={HEAD}>
        <h2 className="text-lg font-semibold">Interviews</h2>
        <p className="text-sm text-muted-foreground">{days.reduce((sum, d) => sum + d.items.length, 0)} to come</p>
      </div>
      {resultNeeded.length > 0 && (
        <section className="border-b bg-amber-50 p-3 text-sm">
          <h3 className="font-semibold text-amber-900">Result needed</h3>
          <ul className="mt-1 flex flex-col gap-2">
            {resultNeeded.map(({ person, role }) => (
              <li key={person.id}>
                <b className="font-medium">{person.name}</b> <span className="text-muted-foreground">{of(role)} · {when(person.interviewStart)}</span>
                <ResultForm person={person} busy={busy} run={run} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {!days.some((d) => d.date === today) && <p className="border-b p-3 text-sm text-muted-foreground">{days.length ? "No more interviews today." : "No interviews booked."}</p>}
      {days.map((d) => (
        <section key={d.date} className="border-b p-3 text-sm last:border-b-0">
          <h3 className="font-semibold">
            {d.date === today ? "Today · " : d.date === tomorrow ? "Tomorrow · " : ""}{dayLabel(d.items[0].person.interviewStart!)}
            <span className="font-normal text-muted-foreground"> · {d.items.length}</span>
          </h3>
          <ul className="mt-1">
            {d.items.map(({ person, role }) => (
              <li key={person.id} className="flex items-baseline gap-3 py-1">
                <time dateTime={person.interviewStart!} className="w-11 shrink-0 font-semibold tabular-nums">{timeLabel(person.interviewStart!)}</time>
                <span className="min-w-0 flex-1">{person.name} <span className="text-muted-foreground">{of(role)}</span>
                  {person.attendanceConfirmed && <span className="block text-emerald-700">Attendance confirmed</span>}
                  {person.calendarError && <span className="block text-destructive">No calendar event yet</span>}</span>
                {person.meetUrl && <a className="shrink-0 underline underline-offset-4" href={person.meetUrl} target="_blank" rel="noopener noreferrer">Meet</a>}
              </li>
            ))}
          </ul>
        </section>
      ))}
      {done.length > 0 && (
        <details open className="p-3 text-sm">
          <summary className="cursor-pointer font-medium">Results · {n("passed")} passed · {n("not_selected")} not selected · {n("no_show")} no-show</summary>
          <ul className="mt-1 divide-y">
            {done.map(({ person, role }) => (
              <li key={person.id} className="flex flex-wrap items-baseline justify-between gap-x-3 py-1.5">
                <span>{person.name} <span className="text-muted-foreground">{of(role)}{person.resultNote && ` · ${person.resultNote}`}</span></span>
                <span className="whitespace-nowrap"><b className={person.stage === "passed" ? "font-medium text-emerald-700" : "font-medium"}>{STAGE[person.stage]}</b>
                  <span className="text-muted-foreground"> · {dayLabel(person.interviewStart!)}</span></span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

/** On a phone the follow-up list shows this many people until "Show all" is pressed. */
const PHONE_ROWS = 5;
/** The follow-up view: invited people with no booking, the longest wait first. */
function FollowUp({ roles, now, busy, run, one }: { roles: Role[]; now: Date; busy: boolean; run: Run; one: boolean }) {
  const [filter, setFilter] = useState<"all" | "late" | "link">("all");
  const [whole, setWhole] = useState(false);
  const all = followUps(roles, now);
  const lists = { all, late: all.filter((r) => r.late), link: all.filter((r) => r.soon || r.ended) };
  const chip = (key: keyof typeof lists, label: string) => (
    <button type="button" aria-pressed={filter === key} onClick={() => setFilter(key)} className={CHIP}>
      {label} <b>{lists[key].length}</b>
    </button>
  );
  return (
    <section id="follow-up" aria-label="To follow up" className={CARD}>
      <div className={HEAD}>
        <h2 className="text-lg font-semibold">To follow up</h2>
        <div className="flex flex-wrap gap-1">{chip("all", "All")}{chip("late", `Late (${FOLLOW_UP_DAYS}+ days)`)}{chip("link", "Link ending or ended")}</div>
      </div>
      {lists[filter].length === 0 ? <p className="p-3 text-sm text-muted-foreground">Nobody.</p> : (
        <ul className="divide-y text-sm">
          {lists[filter].map(({ person, role, days, late, soon, ended }, i) => (
            <li key={person.id} className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 p-3 max-sm:grid-cols-1 ${i >= PHONE_ROWS && !whole ? "max-sm:hidden" : ""}`}>
              <div className="min-w-0">
                <p><b className="font-medium">{person.name}</b>{!one && <span className="text-muted-foreground"> · {role.title}</span>}</p>
                <p className="wrap-anywhere text-muted-foreground">
                  {person.phone && <><a className="underline underline-offset-4" href={`tel:${person.phone}`}>{person.phone}</a> · </>}{person.email}
                </p>
                <p>
                  <span className={late ? "font-medium text-amber-700" : ""}>Invited {days === 0 ? "today" : `${days} d ago`}</span>
                  {" · "}
                  <span className={soon || ended ? "font-medium text-destructive" : "text-muted-foreground"}>
                    {ended ? "link ended" : "link ends"} {person.linkExpiresAt ? dayLabel(person.linkExpiresAt) : "—"}
                  </span>
                </p>
              </div>
              {person.actions.includes("newLink") && <Button size="sm" variant="outline" className="justify-self-start" disabled={busy} onClick={() => run({ action: "newLink", candidateId: person.id })}>Send new link</Button>}
            </li>
          ))}
        </ul>
      )}
      {lists[filter].length > PHONE_ROWS && !whole && (
        <div className="border-t p-3 sm:hidden"><Button variant="outline" className="w-full" onClick={() => setWhole(true)}>Show all {lists[filter].length}</Button></div>
      )}
    </section>
  );
}

function RoleSection({ role, busy, run, only }: { role: Role; busy: boolean; run: Run; only: boolean }) {
  const [editing, setEditing] = useState(false);
  const [opened, setOpened] = useState(false);
  const open = opened || only;
  const [stage, setStage] = useState<Person["stage"] | "all">("all");
  const stages = stageCounts(role.candidates);
  // A stage that an action emptied shows everyone again.
  const shown = role.candidates.filter((c) => c.stage === stage);
  const people = shown.length ? shown : role.candidates;
  const toInvite = role.candidates.filter((c) => c.stage === "new" && c.actions.includes("invite"));
  return (
    <section aria-labelledby={`role-${role.id}`} className={CARD}>
      <div className="flex flex-wrap items-start justify-between gap-3 p-3">
        <div>
          <h2 id={`role-${role.id}`} className="text-lg font-semibold">{role.title}</h2>
          <p className="text-sm text-muted-foreground">
            <a className="underline underline-offset-4" href={`https://th.employer.seek.com/candidates/?jobid=${role.seekJobId}`} target="_blank" rel="noopener noreferrer">
              SEEK {role.seekJobId}
            </a>{" "}
            {!role.active && "· paused"}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {role.candidates.length > 0 && !only && (
            <Button variant="outline" size="sm" aria-expanded={open} onClick={() => setOpened(!opened)}>{open ? "Hide people" : `Show ${count(role.candidates.length, "person", "people")}`}</Button>
          )}
          <Button variant="outline" size="sm" disabled={busy} onClick={() => setEditing(!editing)}>{editing ? "Close" : "Edit"}</Button>
          {toInvite.length > 0 && (
            <Button size="sm" disabled={busy}
              onClick={() => run({ action: "inviteAll", roleId: role.id }, `Send the interview invite to ${toInvite.length === 1 ? "1 person" : `all ${toInvite.length} people`} for ${role.title}?`)}>
              Send invite to all {toInvite.length}
            </Button>
          )}
        </div>
      </div>
      {editing && <div className="border-t p-3"><RoleForm role={role} busy={busy} run={run} done={() => setEditing(false)} /></div>}
      {role.candidates.length === 0 ? (
        <p className="border-t p-3 text-sm text-muted-foreground">No candidates yet.</p>
      ) : open && (
        <>
        {stages.length > 1 && (
          <div role="group" aria-label="Stage" className="flex flex-wrap gap-1 border-t p-3">
            {[{ stage: "all" as const, n: role.candidates.length }, ...stages].map((s) => (
              <button key={s.stage} type="button" aria-pressed={people === role.candidates ? s.stage === "all" : s.stage === stage} onClick={() => setStage(s.stage)} className={CHIP}>
                {s.stage === "all" ? "All" : STAGE[s.stage]} <b>{s.n}</b>
              </button>
            ))}
          </div>
        )}
        {/* relative: the screen-reader-only labels in the table are absolute and must not widen the page. */}
        <div className="relative overflow-x-auto border-t">
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr><th className="p-2">Name</th><th className="p-2">Email</th><th className="p-2">Stage</th><th className="p-2">Interview</th><th className="p-2">Action</th></tr>
            </thead>
            <tbody>
              {people.map((person) => <PersonRow key={person.id} person={person} busy={busy} run={run} />)}
            </tbody>
          </table>
        </div>
        </>
      )}
      <ScreeningCriteria seekJobId={role.seekJobId} />
    </section>
  );
}

/** Read-only: how a CV for this role is judged. It changes no count, order or action on the page. */
function ScreeningCriteria({ seekJobId }: { seekJobId: string }) {
  const criteria = staffCriteria(seekJobId);
  if (!criteria) return null;
  const m = criteria.measured;
  const draft = criteria.status === "draft";
  return (
    <details className="border-t p-3 text-sm">
      <summary className="cursor-pointer font-medium">
        Screening criteria{draft && <span className="ml-2 rounded border px-1.5 py-0.5 text-xs font-normal text-muted-foreground">Draft</span>}
      </summary>
      <div className="mt-3 flex flex-col gap-3">
        <p className="text-muted-foreground">
          {m.rulePasses === null
            ? `Draft: ${m.rows} applicants in the record. Too few to measure.`
            : `Agrees with Kem's prescreen: ${m.rightPasses} of ${m.rulePasses} passes right, ${m.rightPasses} of ${m.humanPasses} found (${m.rows} applicants).${draft ? " Draft: too few passes to trust the line." : ""}`}
        </p>
        <div>
          <p className="font-medium">Four scores, 1 to 5, equal weight. Blank means not enough evidence.</p>
          <ul className="mt-1 flex flex-col gap-1">
            {criteria.dimensions.map((dimension) => (
              <li key={dimension.key}>
                <details>
                  <summary className="cursor-pointer">{dimension.label}</summary>
                  <ol className="mt-1 list-decimal pl-6 text-muted-foreground">
                    {dimension.anchors.map((anchor) => <li key={anchor}>{anchor}</li>)}
                  </ol>
                </details>
              </li>
            ))}
          </ul>
        </div>
        <dl className="grid gap-x-3 gap-y-1 sm:grid-cols-[auto_1fr]">
          <dt className="font-medium">Pass</dt><dd>{criteria.text.pass}</dd>
          <dt className="font-medium">Not pass</dt><dd>{criteria.text.notPass}</dd>
          <dt className="font-medium">Look again</dt><dd>{criteria.text.lookAgain}</dd>
        </dl>
        <div>
          <p className="font-medium">Knock-outs</p>
          <ul className="mt-1 list-disc pl-5">
            {criteria.knockouts.map((knockout) => (
              <li key={knockout.rule}>{knockout.rule} <span className="text-muted-foreground">{knockout.measured}</span></li>
            ))}
          </ul>
        </div>
      </div>
    </details>
  );
}

function ResultForm({ person, busy, run }: { person: Person; busy: boolean; run: Run }) {
  const [result, setResult] = useState<"passed" | "not_selected" | "no_show">("passed");
  const [note, setNote] = useState("");
  return (
    <form className="mt-2 flex flex-wrap items-center gap-1" onSubmit={(e) => {
      e.preventDefault();
      void run({ action: "result", candidateId: person.id, result, note }, "Record this result? No email is sent.");
    }}>
      <label className="sr-only" htmlFor={`result-${person.id}`}>Result</label>
      <select id={`result-${person.id}`} className="h-8 rounded-md border bg-background px-2" value={result} onChange={(e) => setResult(e.target.value as typeof result)}>
        <option value="passed">Passed</option>
        <option value="not_selected">Not selected</option>
        <option value="no_show">No-show</option>
      </select>
      <Input aria-label="Note" className="h-8 w-40 bg-background" placeholder="Note" maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
      <Button size="sm" type="submit" disabled={busy}>Save result</Button>
    </form>
  );
}

function PersonRow({ person, busy, run }: { person: Person; busy: boolean; run: Run }) {
  return (
    <tr className="border-t align-top">
      <td className="p-2">
        {person.name}
        {!person.seekApplicationId && <span className="block text-xs text-muted-foreground">Added by hand</span>}
        {person.alsoInvited && person.stage === "new" && <span className="block text-xs text-amber-700">Already invited for {person.alsoInvited}</span>}
      </td>
      <td className="p-2">{person.email}</td>
      <td className="p-2">
        {STAGE[person.stage]}{person.stage === "booked" && person.attendanceConfirmed && " · Attendance confirmed"}{person.moved && " (moved once)"}
        {person.resultNote && <span className="block text-xs text-muted-foreground">{person.resultNote}</span>}
        {personProblems(person).map((p) => <span key={p} className="block text-xs text-destructive">{p}</span>)}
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
        {person.actions.includes("result") && <ResultForm person={person} busy={busy} run={run} />}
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
    <form onSubmit={submit} className="mt-3 flex max-w-md flex-col gap-2">
      <p className="text-muted-foreground">Nothing is sent until you press Send invite.</p>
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

function RoleForm({ role, busy, run, done }: { role: Role; busy: boolean; run: Run; done: () => void }) {
  const [seekJobId, setSeek] = useState(role.seekJobId);
  const [title, setTitle] = useState(role.title);
  const [active, setActive] = useState(role.active);
  const [mode, setMode] = useState<"meet" | "onsite">(role.mode);
  const [length, setLength] = useState(String(role.minutes));
  const [start, setStart] = useState(hhmm(role.dayStartMinute));
  const [end, setEnd] = useState(hhmm(role.dayEndMinute));
  const [calendars, setCalendars] = useState(role.calendars.join(", "));
  const [guests, setGuests] = useState(role.guests.join(", "));
  const list = (value: string) => value.split(/[\s,]+/).filter(Boolean);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const ok = await run({ action: "saveRole", role: {
      id: role.id, seekJobId, title, active, mode, minutes: Number(length),
      dayStartMinute: minutes(start), dayEndMinute: minutes(end), calendars: list(calendars), guests: list(guests),
    } });
    if (ok) done();
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-2 text-sm">
      <h2 className="font-semibold">Role settings</h2>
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
      <label className="flex flex-col gap-1">Calendars that must be free
        <Input required value={calendars} onChange={(e) => setCalendars(e.target.value)} />
      </label>
      <label className="flex flex-col gap-1">Invite goes to
        <Input required value={guests} onChange={(e) => setGuests(e.target.value)} />
      </label>
      <label className="flex items-center gap-2"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Active (paused roles offer no times)</label>
      <Button type="submit" disabled={busy}>Save role</Button>
    </form>
  );
}
