import { formatInTimeZone } from "date-fns-tz";
import { CalendarDays, ClipboardCheck, FileText, Mail, UserRound, type LucideIcon } from "lucide-react";
import { ZONE } from "@/lib/hiring/model";
import { OFFER_LETTERS } from "@/lib/hiring/offer-letters";
import { parseFormTimestamp } from "@/lib/hiring/status";
import type { HiringCandidate, HiringData } from "./dashboard";
import { useMinute } from "./use-minute";
import css from "./candidate-activity.module.css";

const stamp = (time: Date | string | number) => formatInTimeZone(time, ZONE, "d MMM yyyy, HH:mm");
const DELIVERY = {
  pending: "Queued", processing: "Processing", sent: "Sent", failed: "Failed", uncertain: "Send unconfirmed", cancelled: "Cancelled",
};
const EMAIL: Record<string, string> = {
  "pre-screen": "Pre-screen email", "pre-screen-reminder": "Pre-screen reminder", "call-invite": "Call invitation",
  "call-invite-reminder": "Call reminder", "visit-invite": "Visit invitation", "visit-reminder": "Visit reminder",
  "mock-invite": "Mock invitation", "retest-invite": "Retest invitation", result: "Decision email",
};
const CHANGE: Record<string, string> = {
  "move-to-review": "Moved to review", "no-reply": "Marked as no reply", "no-booking": "Marked as no booking",
  invite_onsite: "Visit invitation requested", "onsite-release": "Released from the visit queue",
  stop: "Processing stopped", advance: "Candidate advanced", send_new_link: "New link requested",
};
type Entry = { at: number; title: string; detail?: string; Icon: LucideIcon };

export function CandidateActivity({ candidate, data }: { candidate: HiringCandidate; data: HiringData }) {
  const now = useMinute() * 60_000;
  const { id, callReview, paperWaiver, preScreenOverride } = candidate;
  const decisions = data.decisions.filter(d => d.candidateId === id);
  const final = decisions.find(d => d.status === "sent");
  const heads = data.headDecisions.filter(d => d.candidateId === id);
  const offer = data.offers?.find(o => o.candidateId === id);
  const visits = [...data.bookings, ...(data.assessmentBookings ?? [])].filter(b => b.candidateId === id);
  const events: Entry[] = [];
  const appointments: Omit<Entry, "Icon">[] = [];
  const add = (when: Date | string | null | undefined, title: string, Icon: LucideIcon, detail?: string) => {
    const at = when ? +new Date(when) : NaN;
    events.push({ at, title, detail, Icon });
  };

  add(candidate.createdAt, "Candidate record created", UserRound);
  if (candidate.resumeStoredAt) add(candidate.resumeStoredAt, "Résumé stored", FileText);
  if (candidate.softRejectedAt) add(candidate.softRejectedAt, "Set aside by screening", UserRound);
  if (candidate.broughtBackAt) add(candidate.broughtBackAt, "Returned to screening", UserRound);
  const reply = candidate.preScreen && parseFormTimestamp(candidate.preScreen.submittedAt);
  if (candidate.preScreenRepliedAt || candidate.preScreen) add(candidate.preScreenRepliedAt ?? reply, "Pre-screen form received", FileText);
  if (candidate.preScreenResubmitted && reply && candidate.preScreenRepliedAt && +new Date(candidate.preScreenRepliedAt) !== +reply)
    add(reply, "Pre-screen form resubmitted", FileText);
  if (preScreenOverride) add(preScreenOverride.at, `Pre-screen score changed to ${preScreenOverride.score}/100`, ClipboardCheck, preScreenOverride.reason);
  if (paperWaiver) add(paperWaiver.at, "Paper waived", ClipboardCheck, paperWaiver.subject);
  if (candidate.paperPassedAt) add(candidate.paperPassedAt, "Paper pass recorded", ClipboardCheck, candidate.paperPassedSubjects.join(", "));
  for (const attempt of callReview?.tries ?? []) add(attempt.at, "Call attempted", UserRound);
  if (callReview?.good) add(callReview.good.at, callReview.good.manual ? "Manual pre-screen approved" : "Good call recorded", UserRound);
  for (const row of data.funnelEvents) {
    if (row.candidateId === id && CHANGE[row.action]) add(row.at, CHANGE[row.action], UserRound);
  }
  for (const row of data.audit) {
    if (row.candidateId === id && CHANGE[row.action] && !data.funnelEvents.some(f => f.candidateId === id && f.action === row.action && +new Date(f.at) === +new Date(row.createdAt)))
      add(row.createdAt, CHANGE[row.action], UserRound);
  }

  for (const b of visits) {
    const kind = b.kind === "paper" ? "Paper test" : "Mock teaching";
    const head = data.tutors.find(t => t.canonicalKey === b.interviewerKey)?.name ?? b.interviewerKey;
    const detail = [b.subjects.join(", "), head, "room" in b ? b.room : null].filter(Boolean).join(" · ");
    const title = `${kind} · ${b.status === "no_show" ? "No-show" : b.status === "cancelled" ? "Cancelled" : "Booked"}`;
    const at = +new Date(b.startTime);
    if (b.status === "confirmed" && +new Date(b.endTime) > now) appointments.push({ at, title: kind, detail });
    else add(b.startTime, title, CalendarDays, detail);
  }
  for (const call of data.calls) {
    if (call.candidateId !== id) continue;
    if (+new Date(call.end) > now) appointments.push({ at: +new Date(call.start), title: "Pre-screen call" });
    else add(call.start, "Pre-screen call · Booked", CalendarDays);
  }
  for (const call of data.missedCalls ?? []) {
    if (call.candidateId === id) add(call.start, "Pre-screen call · No-show", CalendarDays);
  }
  for (const head of heads) add(head.at, `Head recommendation · ${head.decision === "hire" ? "Hire" : "Reject"}`, ClipboardCheck, [head.head, head.reason].filter(Boolean).join(" · "));
  for (const d of decisions) {
    const label = d.status === "sent" ? d.decision === "hire" ? "Offer approved" : "Rejection approved"
      : `${d.decision === "hire" ? "Offer" : "Rejection"} draft${d.status === "replaced" ? " · Replaced" : ""}`;
    add(d.sentAt ?? d.createdAt, label, ClipboardCheck, d.status === "sent" && d.decision === "reject" ? d.reason : "");
  }
  if (offer?.uploadedAt) add(offer.uploadedAt, "Signed contract filed", FileText);
  if (offer?.submittedAt) add(offer.submittedAt, "Onboarding form received", FileText);

  // The general log is capped. The separate invitation log also includes older decision emails.
  const recent = data.outbox.filter(m => m.candidateId === id);
  const messages = [...recent, ...data.inviteOutbox.filter(m =>
    (m.candidateId === id || (!m.candidateId && m.key.startsWith(`${id}:`))) && !recent.some(r => r.key === m.key)
  )];
  for (const message of messages) {
    const key = message.key.split(":");
    const kind = "kind" in message ? message.kind : "email";
    const decision = decisions.find(d => d.outboxKey === message.key);
    const title = kind === "line" ? "LINE notification" : kind === "calendar" ? "Calendar event" : kind === "calendar_cancel" ? "Calendar cancellation"
      : decision ? decision.decision === "hire" ? "Offer email" : "Rejection email"
      : key[0] === "booking" ? key[2] === "tutor-email" ? "Tutor email" : key[2] === "hr-email" ? "HR email" : "Booking email"
      : EMAIL[key[1]] ?? "Email";
    const calendar = kind === "calendar" || kind === "calendar_cancel";
    const status = calendar && message.status === "sent" ? "Recorded" : DELIVERY[message.status];
    add(message.status === "sent" ? message.sentAt : null, `${title} · ${status}`, calendar ? CalendarDays : Mail, message.error ?? undefined);
  }

  const dated = events.filter(e => Number.isFinite(e.at)).sort((a, b) => b.at - a.at);
  const undated = events.filter(e => !Number.isFinite(e.at));
  const latest = heads[0];
  return <div className={css.activity}>
    <div className={css.summary}>
      <section>
        <h3>Appointments</h3>
        {appointments.length ? appointments.sort((a, b) => a.at - b.at).map((a, i) => <div key={i}>
          <strong>{a.title}</strong>
          <p>{stamp(a.at)} Bangkok</p>
          {a.detail && <p>{a.detail}</p>}
        </div>) : <p>No upcoming test, mock or call on file.</p>}
      </section>
      <section>
        <h3>Decision</h3>
        <strong>{final ? final.decision === "hire" ? "Offer approved" : "Rejection approved" : "No final decision on file"}</strong>
        {latest && <p>Head recommendation · {latest.decision === "hire" ? "Hire" : "Reject"}</p>}
        {final && !messages.some(m => m.key === final.outboxKey) && !offer?.emailStatus && <p>Decision email status unknown.</p>}
      </section>
      {offer && <section>
        <h3>Offer and signing</h3>
        {offer.offerType && <strong>{OFFER_LETTERS[offer.offerType].label}</strong>}
        <dl>
          <dt>Offer email</dt><dd>{offer.emailStatus ? DELIVERY[offer.emailStatus] : offer.unknown.email ? "Unknown" : "Not queued"}</dd>
          <dt>Signing</dt><dd>{offer.booking ? stamp(offer.booking.start) : offer.unknown.booking ? "Unknown" : "Unbooked"}</dd>
          <dt>Signed PDF</dt><dd>{offer.uploadedAt ?
            <a href={`/api/hiring/contracts/signed?candidateId=${encodeURIComponent(id)}&file=1`} aria-label="Download signed contract PDF">Download</a>
            : offer.unknown.pdf ? "Unknown" : "Not filed"}</dd>
          <dt>Onboarding form</dt><dd>{offer.submittedAt ? "Received" : offer.unknown.form ? "Unknown" : "Not received"}</dd>
        </dl>
      </section>}
      {data.offers === null && candidate.stage === "hired" && <p>Offer details unavailable.</p>}
      {undated.length > 0 && <section>
        <h3>Updates without a date</h3>
        {undated.map((row, i) => <div key={i}><strong>{row.title}</strong>{row.detail && <p>{row.detail}</p>}</div>)}
      </section>}
    </div>
    <section>
      <h3>Activity history</h3>
      <p className={css.note}>Bangkok time. Visit dates show bookings. Older calls, messages and staff actions may be missing.</p>
      <ol className={css.timeline}>
        {dated.map(({ at, title, detail, Icon }, index) => <li key={index}>
          <Icon size={17} aria-hidden />
          <div><strong>{title}</strong>{detail && <p>{detail}</p>}</div>
          <time dateTime={new Date(at).toISOString()}>{stamp(at)}</time>
        </li>)}
      </ol>
    </section>
  </div>;
}
