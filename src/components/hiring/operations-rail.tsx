"use client";

import { useLayoutEffect, useRef } from "react";
import { workerWarning } from "@/lib/hiring/status";
import type { HiringData } from "./dashboard";
import type { Insights } from "./pipeline-charts";
import css from "./dashboard.module.css";
import styles from "./setup-panel.module.css";

const dateTime = (value: unknown) =>
  value
    ? new Date(String(value)).toLocaleString("en-GB", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Asia/Bangkok",
      })
    : "Not yet";

function Status({ label, value, good }: { label: string; value: string; good: boolean }) {
  return (
    <li className={css.statusRow}>
      <span>{label}</span>
      <span className={good ? css.goodWord : css.warnWord}>{value}</span>
    </li>
  );
}

/** Shows on every view when automation is on and the Mac worker has gone quiet. */
export function WorkerBanner({ enabled, workerAt, now, short }: { enabled: boolean; workerAt: Date | string | null; now?: Date; short?: boolean }) {
  const text = workerWarning(enabled, workerAt, now);
  return text ? (
    <p role="alert" className={css.alert}>
      {/* Short form: the first sentence without "Automation is on, but the". */}
      {short ? text.split(". ")[0].replace(/^Automation is on, but the worker/, "Worker").replace(/\.$/, "") : text}
    </p>
  ) : null;
}

export function OperationsRail({
  data,
  insights,
  busy,
  connect,
  onSelect,
  now,
  messageKey,
}: {
  data: HiringData;
  insights: Insights;
  busy: boolean;
  connect: () => void;
  onSelect: (id: string) => void;
  now?: Date;
  messageKey?: string | null;
}) {
  const messagesHeading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (messageKey === undefined && window.location.hash !== "#messages") return;
    messagesHeading.current?.scrollIntoView({ block: "center" });
    messagesHeading.current?.focus({ preventScroll: true });
  }, [messageKey]);
  const nameOf = (id: string | null) => data.candidates.find((c) => c.id === id)?.name
    ?? data.offers?.find((offer) => offer.candidateId === id)?.name ?? "Unknown candidate";
  const folders = data.workerSummary?.folders.filter((f) => f.count) ?? [];
  const folderTotal = folders.reduce((n, f) => n + f.count, 0);
  const uploadsFailed = data.workerSummary?.resumeUploadsFailed ?? 0;
  const locked = data.workerSummary?.resumeLocked ?? 0;
  const noResumeFile = data.candidates.filter((c) => c.resumeState === "none").length;
  const target = messageKey ? data.outbox.find((j) => j.key === messageKey)
    ?? data.inviteOutbox.find((j) => j.key === messageKey) : undefined;
  const problems = data.outbox.filter((j) => j.key !== messageKey && (j.status === "failed" || j.status === "uncertain"));
  const messages = target ? [target, ...problems] : problems;
  const appointments = [...data.bookings].sort(
    (a, b) => new Date(String(b.startTime)).getTime() - new Date(String(a.startTime)).getTime(),
  );
  return (
    <aside className={styles.operations} aria-label="Operations">
      <section className={css.railSection}>
        <h2 className={css.railTitle} id="setup-system" tabIndex={-1}>System</h2>
        <ul className={css.statusList}>
          <Status label="Automation" value={data.config.enabled ? "On" : "Paused"} good={data.config.enabled} />
          <Status label="Messages" value={data.config.deliveryEnabled ? "On" : "Paused"} good={data.config.deliveryEnabled} />
          <Status label="Production writes" value={data.writeGate ? "On" : "Off"} good={data.writeGate} />
          <Status label="Google" value={data.google.connected ? "Connected" : "Consent needed"} good={data.google.connected} />
          <Status label="Résumé files" value={noResumeFile ? `${noResumeFile} of ${data.candidates.length} (${Math.round((noResumeFile / data.candidates.length) * 100)}%) with no file` : "All stored"} good={!noResumeFile} />
          <li className={css.statusRow}>
            <span>Last worker run</span>
            <span className={workerWarning(data.config.enabled, data.workerAt, now) ? css.warnWord : undefined}>
              {dateTime(data.workerAt)}
            </span>
          </li>
        </ul>
        {uploadsFailed > 0 && (
          <p className={css.warnWord}>
            {uploadsFailed} résumé upload{uploadsFailed === 1 ? "" : "s"} failed
          </p>
        )}
        {locked > 0 && (
          <p className={css.warnWord}>
            SEEK asks for an upgrade to download {locked} new résumé{locked === 1 ? "" : "s"}. Read {locked === 1 ? "it" : "them"} on SEEK.
          </p>
        )}
        {!data.google.connected && (
          <button type="button" className={css.secondary} disabled={busy} onClick={connect}>
            Connect Google
          </button>
        )}
      </section>

      {data.workerSummary && (
        <section className={css.railSection}>
          <h2 className={css.railTitle}>SEEK folders</h2>
          <p className={css.railLede}>
            {data.workerSummary.scanned} read of {data.workerSummary.scanned + data.workerSummary.remaining} ({Math.round((data.workerSummary.scanned / Math.max(1, data.workerSummary.scanned + data.workerSummary.remaining)) * 100)}%) · {data.workerSummary.remaining} waiting for import
          </p>
          <div
            className={css.folderBar}
            role="img"
            aria-label={folders.map((f) => `${f.status} ${f.count}`).join(", ")}
          >
            {folders.map((f, i) => (
              <span key={f.status} data-step={i} style={{ flexGrow: f.count }} />
            ))}
          </div>
          <ul className={css.folderList}>
            {folders.map((f, i) => (
              <li key={f.status}>
                <i data-step={i} aria-hidden="true" />
                <span>{f.status}</span>
                <span className={css.num}>{f.count}</span>
                <span className={css.folderShare}>{Math.round((f.count / folderTotal) * 100)}%</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className={css.railSection}>
        <h2 className={css.railTitle}>Interviewers</h2>
        <ul className={css.railList}>
          {data.config.interviewers.map((person) => {
            const upcomingTotal = Object.values(insights.upcomingByInterviewer).reduce((a, b) => a + b, 0);
            const tutor = data.tutors.find((t) => t.canonicalKey === person.canonicalKey);
            return (
              <li key={person.canonicalKey} className={css.interviewer}>
                <span className={css.railName}>{tutor?.name ?? person.canonicalKey}</span>
                <span className={css.railMeta}>
                  {person.subjects.length} of {data.config.subjectPriority.length} {data.config.subjectPriority.length === 1 ? "subject" : "subjects"} · {upcomingTotal === 0 ? "No upcoming mocks" : `${insights.upcomingByInterviewer[person.canonicalKey]} of ${upcomingTotal} upcoming`}
                </span>
                {!tutor?.lineReady && <span className={css.warnWord}>LINE needs setup</span>}
              </li>
            );
          })}
          {!data.config.interviewers.length && <li className={css.railMeta}>No interviewers set.</li>}
        </ul>
      </section>

      <section className={css.railSection}>
        <h2 className={css.railTitle} id="setup-appointments" tabIndex={-1}>Appointments</h2>
        {appointments.length > 0 && (
          <p className={css.railLede}>
            {appointments.filter((b) => b.status === "confirmed").length} of {appointments.length} confirmed (
            {Math.round((appointments.filter((b) => b.status === "confirmed").length / appointments.length) * 100)}%)
          </p>
        )}
        {appointments.length === 0 ? (
          <p className={css.railLede}>No appointments yet.</p>
        ) : (
          <ul className={`${css.railList} ${styles.log}`} aria-label="Appointments" tabIndex={0}>
            {appointments.map((b) => (
              <li key={b.id}>
                <button type="button" className={css.railLink} onClick={() => onSelect(b.candidateId)}>
                  {nameOf(b.candidateId)}
                </button>
                <span className={css.railMeta}>
                  {dateTime(b.startTime)} · {b.kind === "mock" ? "Mock" : b.visitId ? "Exam" : "Paper"} · {b.subjects.join(", ")}
                </span>
                <span className={css.railMeta}>
                  {b.interviewerKey ?? (b.visitId ? "Office exam" : "Paper assessment")} · {b.status}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={css.railSection}>
        <h2 id="messages" ref={messagesHeading} className={css.railTitle} tabIndex={-1}>Messages</h2>
        <p className={css.railLede}>
          {insights.messages.sent} sent · {insights.messages.waiting} waiting · {insights.messages.problems} problems
        </p>
        {messageKey && !target && <p className={css.railLede}>Offer email not found in the log.</p>}
        {messages.length > 0 && (
          <ul className={`${css.railList} ${styles.log}`} aria-label="Messages and delivery problems" tabIndex={0}>
            {messages.map((j) => (
              <li key={j.key} className={j.key === messageKey ? css.selectedMessage : undefined}>
                <span className={css.railName}>{nameOf(j.candidateId)}</span>
                <span className={css.railMeta}>
                  {j.key === messageKey && /:result:/.test(j.key) ? "Offer email" : "kind" in j && typeof j.kind === "string" ? j.kind : "email"} · {j.status}
                </span>
                {j.error && <span className={css.errorText}>{j.error}</span>}
              </li>
            ))}
          </ul>
        )}
        {data.outbox.length > 0 && (
          <details className={css.railDetails}>
            <summary>Latest {Math.min(100, data.outbox.length)} of {data.outbox.length} messages</summary>
            <ul className={`${css.railList} ${styles.log}`} aria-label="Latest messages" tabIndex={0}>
              {data.outbox.slice(0, 100).map((j) => (
                <li key={j.id}>
                  <span className={css.railName}>{nameOf(j.candidateId)}</span>
                  <span className={css.railMeta}>{j.kind} · {j.status}</span>
                  {j.error && <span className={css.errorText}>{j.error}</span>}
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>

      <section className={css.railSection}>
        <h2 className={css.railTitle} id="setup-activity" tabIndex={-1}>Recent activity</h2>
        <ul className={`${css.railList} ${styles.log}`} aria-label="Recent activity" tabIndex={0}>
          {data.audit.slice(0, 12).map((row) => (
            <li key={row.id}>
              <span className={css.railName}>{row.action.replaceAll("-", " ").replaceAll("_", " ")}</span>
              <span className={css.railMeta}>
                {row.candidateId ? `${nameOf(row.candidateId)} · ` : ""}{dateTime(row.createdAt)}
              </span>
            </li>
          ))}
          {!data.audit.length && <li className={css.railMeta}>No activity yet.</li>}
        </ul>
      </section>
    </aside>
  );
}
