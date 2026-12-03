"use client";

import { useKeptState } from "./kept-state";
import { formatInTimeZone } from "date-fns-tz";
import { CALL_LINK_DAYS, ZONE, type HiringConfig } from "@/lib/hiring/model";
import { topHiringSubject } from "@/lib/hiring/scoring";
import { universityName } from "@/lib/hiring/seek-view";
import type { CandidateExtras } from "@/lib/hiring/status";
import type { Command, HiringCandidate, HiringData } from "./dashboard";
import { PhoneLink, SeekLinks } from "./candidate-inspector";
import { FirstUseHint } from "./first-use-hint";
import { ResumeDeck } from "./resume-deck";
import { SeekPanel } from "./seek-screen";
import css from "./dashboard.module.css";

type Holds = Map<string, { short: string; long: string[] }>;
type CallResult = "good" | "no_answer" | "bad";
const dateTime = (value: string) => formatInTimeZone(new Date(value), ZONE, "d MMM, HH:mm");
export const BAD_CALL_REASON = "Bad call before the pre-screen form.";

/** The request each button sends. A bad call is the existing Stop, so its rules stay in one place. */
export function callCommand(candidate: Pick<HiringCandidate, "id" | "revision" | "subjects">, result: CallResult) {
  return result === "bad"
    ? { action: "stop", id: candidate.id, revision: candidate.revision, subjects: candidate.subjects, reason: BAD_CALL_REASON }
    : { action: "call_result", id: candidate.id, result };
}

/**
 * Where the candidate stands with the call booking link: the booked time, else the state of the link email.
 * A booked time that has passed still shows, so HR sees a call that was missed.
 */
export function callState(
  candidateId: string,
  calls: { candidateId: string; start: string | Date }[],
  inviteOutbox: { key: string; status: string; sentAt: string | Date | null }[],
  now = new Date(),
) {
  // `calls` is newest first.
  const call = calls.find((row) => row.candidateId === candidateId);
  if (call) return `Booked ${formatInTimeZone(new Date(call.start), ZONE, "EEE d MMM, HH:mm")}`;
  const invite = inviteOutbox.find((row) => row.key === `${candidateId}:call-invite`);
  if (!invite) return "Not invited";
  // One link per candidate: neither state gets a new link from the app, so HR phones from SEEK.
  if (invite.status === "cancelled") return "Invitation cancelled. Call from SEEK";
  if (invite.status === "sent" && invite.sentAt) {
    const sent = new Date(invite.sentAt);
    const ended = now.getTime() - sent.getTime() > CALL_LINK_DAYS * 86400000;
    return `Invited ${formatInTimeZone(sent, ZONE, "d MMM")}${ended ? ". Link ended: call from SEEK" : ""}`;
  }
  return invite.status === "pending" || invite.status === "processing" ? "Invitation queued" : "Invitation not confirmed";
}

export function triesText(review: HiringCandidate["callReview"]) {
  const tries = review?.tries ?? [];
  if (!tries.length) return "Not called yet";
  return `${tries.length} no answer${tries.length > 1 ? "s" : ""} · last ${dateTime(tries.at(-1)!.at)}`;
}

/** The subject the form goes for after a good call (the gate's choice), then the other subjects the profile supports. */
export function callSubjects(
  candidate: { profileAssessment: { subjects: { subject: HiringCandidate["subjects"][number]; relevant: boolean }[] } | null },
  priority: HiringConfig["subjectPriority"],
) {
  const found = (candidate.profileAssessment?.subjects ?? []).filter((s) => s.relevant).map((s) => s.subject);
  const main = topHiringSubject(found, priority);
  return { main: main ?? "None found", other: found.filter((s) => s !== main) };
}

export function CallsScreen({
  data,
  extras,
  holds,
  onOpenRecord,
  command,
  busy,
  loadedAt,
}: {
  data: HiringData;
  extras: Map<string, CandidateExtras>;
  holds: Holds;
  onOpenRecord: (id: string) => void;
  command: Command;
  busy: boolean;
  /** When the dashboard first loaded, so the "oldest" day count is the same on every return to this tab. */
  loadedAt: number;
}) {
  const [selected, setSelected] = useKeptState<string | null>("calls.selected", null);
  const [cards, setCards] = useKeptState("calls.cards", false);
  // Each opening of the deck starts fresh, as a new mount did; a tab change keeps the open deck's choices.
  const [deckOpening, setDeckOpening] = useKeptState("calls.deck.opening", 0);
  const byId = new Map(data.candidates.map((c) => [c.id, c]));
  const rows = data.callOrder.flatMap((id) => byId.get(id) ?? []);
  const candidate = selected ? byId.get(selected) : undefined;
  const act = (c: HiringCandidate, result: CallResult) => {
    if (result === "bad" && !window.confirm(`Stop ${c.name}? Nothing is sent to them, and they leave every queue.`)) return;
    void command(callCommand(c, result));
  };
  const threshold = data.config.callThreshold;
  const oldestDays = rows.length ? Math.floor((loadedAt - Math.min(...rows.map((c) => new Date(String(c.updatedAt)).getTime()))) / 86400000) : null;

  if (cards) return <ResumeDeck keptKey={`calls.deck.${deckOpening}`} data={data} rows={rows} command={command} busy={busy} onClose={() => setCards(false)} />;
  return (
    <div className={css.layout}>
      <div className={css.main}>
        <section className={css.tableSection} aria-label="Candidates for HR to call">
          {rows.length > 0 && (
            <FirstUseHint id="hr-calls">
              HR: call the first row. Click the number in Phone. After the call, click Good call, No answer or Bad call. Bad call
              stops the candidate. Full steps: the printed HR job aid.
            </FirstUseHint>
          )}
          <p className={css.activeFilters}>
            {threshold === null
              ? "Calls are off. Set an HR call score in Rules and setup to use this list."
              : `${rows.length} to call${oldestDays === null ? "" : ` · longest unchanged ${oldestDays} d`}. Booked calls first, by time; then the highest SEEK score. A candidate at or above ${threshold} gets the pre-screen form only after a good call.`}
          </p>
          {rows.length > 0 && (
            <div className={css.tableTools}>
              <button type="button" className={css.secondary} onClick={() => { setDeckOpening((n) => n + 1); setCards(true); }}>
                Review résumés as cards
              </button>
            </div>
          )}
          <div className={css.tableScroll}>
            <table className={`${css.table} ${css.denseTable}`}>
              <thead>
                <tr>
                  <th>#</th>
                  <th>Candidate</th>
                  <th>Phone</th>
                  <th>Subject</th>
                  <th>University</th>
                  <th>SEEK score</th>
                  <th>Call booking</th>
                  <th>Calls</th>
                  <th>SEEK</th>
                  <th className={css.stickyEnd}>Result</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((c, index) => {
                  const subjects = callSubjects(c, data.config.subjectPriority);
                  return (
                    <tr key={c.id} data-selected={selected === c.id ? "" : undefined} onClick={() => setSelected(c.id)}>
                      <td className={css.num}>{index + 1}</td>
                      <td className={css.candidateCell}>
                        <button
                          type="button"
                          className={css.nameButton}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelected(c.id);
                          }}
                        >
                          {c.name}
                        </button>
                        {c.profileAssessment?.briefSummary && <span className={css.email}>{c.profileAssessment.briefSummary}</span>}
                      </td>
                      <td className={css.actionCell} onClick={(e) => e.stopPropagation()}>
                        <PhoneLink phone={c.phone} />
                      </td>
                      <td className={css.fitCell} title={[subjects.main, ...subjects.other].join(", ")}>
                        {subjects.main}
                        {subjects.other.length > 0 && <span className={css.email}>Also {subjects.other.join(", ")}</span>}
                      </td>
                      <td className={css.softCell} title={universityName(c)}>{universityName(c)}</td>
                      <td className={css.num}>{c.profileScore === null ? "–" : Math.round(c.profileScore * 10) / 10}</td>
                      <td className={css.softCell} onClick={(e) => e.stopPropagation()}>
                        {callState(c.id, data.calls, data.inviteOutbox)}
                      </td>
                      <td className={css.mutedCell}>{triesText(c.callReview)}</td>
                      <td className={css.actionCell} onClick={(e) => e.stopPropagation()}>
                        <SeekLinks candidate={c} fallbackJobId={data.config.seekJobs[0].jobId} className={css.seekButton} />
                      </td>
                      <td className={`${css.actionCell} ${css.stickyEnd}`}>
                        <div className={`${css.decisionActions} ${css.callActions}`}>
                          {(
                            [
                              ["good", "Good call", css.primary],
                              ["no_answer", "No answer", css.secondary],
                              ["bad", "Bad call", css.stopButton],
                            ] as const
                          ).map(([result, label, style]) => (
                            <button
                              key={result}
                              type="button"
                              className={style}
                              disabled={busy}
                              onClick={(e) => {
                                e.stopPropagation();
                                act(c, result);
                              }}
                            >
                              {label}
                            </button>
                          ))}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!rows.length && <p className={css.empty}>Nobody is waiting for a call.</p>}
          </div>
        </section>
      </div>
      {candidate && (
        <SeekPanel
          key={candidate.id}
          candidate={candidate}
          extra={extras.get(candidate.id)}
          hold={holds.get(candidate.id)}
          data={data}
          onClose={() => setSelected(null)}
          onOpenRecord={() => onOpenRecord(candidate.id)}
        />
      )}
    </div>
  );
}
