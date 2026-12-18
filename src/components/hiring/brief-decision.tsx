"use client";

import { useEffect, useId, useRef, useState } from "react";
import { OfferTerms } from "./offer-terms";
import { OFFER_LETTERS, OFFER_TYPES, type OfferType } from "@/lib/hiring/offer-letters";
import type { BriefPending } from "./brief";
import { REJECT_REASONS, reasonOf, rejectionWaits, withReason, withoutReason } from "./decision-words";
import c from "./booking.module.css";
import b from "./brief.module.css";

type Decision = "hire" | "reject";
const WORD: Record<Decision, string> = { hire: "Hire", reject: "Reject" };

/**
 * One pair of words on every screen: Hire and Reject. A head's Hire goes to Gift for final review; on Gift's own mock
 * it sends the offer at once. Reject emails the candidate. The line under each button says what is sent.
 */
export function BriefDecision({ owner = false, offerSent = false, signIn, sent, onSent, url, hasScores, unsent, pending, setPending }: {
  owner?: boolean;
  /** The recorded Hire sent the offer. A recommendation Gift gave before 25 Nov 2026 did not. */
  offerSent?: boolean;
  signIn?: string;
  sent: Decision | null;
  onSent: (decision: Decision) => void;
  url: string;
  hasScores: boolean;
  unsent: boolean;
  pending: BriefPending;
  setPending: (pending: BriefPending) => void;
}) {
  const [reason, setReason] = useState("");
  // A head's words to Gift with a Hire: she reads them at the top of the review packet. Apart from the reject note,
  // so a note from a Reject she backed out of never goes out with a Hire.
  const [hireNote, setHireNote] = useState("");
  const [offerType, setOfferType] = useState<OfferType | null>(null);
  // The note and its reasons show only after she picks Reject.
  const [rejecting, setRejecting] = useState(false);
  const [needLetter, setNeedLetter] = useState(false);
  const [justSent, setJustSent] = useState(false);
  const [error, setError] = useState("");
  const noteId = useId();
  const note = useRef<HTMLTextAreaElement>(null);
  const recorded = useRef<HTMLParagraphElement>(null);
  const failed = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error) failed.current?.focus();
  }, [error]);
  const sentHere = useRef(false);
  const reasonTooShort = reason.trim().length < 5;
  // Reject and Back each remove the button that was pressed, so focus goes to the first control of the new step.
  const steps = useRef<HTMLDivElement>(null);
  const wasRejecting = useRef(rejecting);
  useEffect(() => {
    if (wasRejecting.current !== rejecting) steps.current?.querySelector<HTMLElement>(rejecting ? "[aria-pressed]" : "[data-reject]")?.focus();
    wasRejecting.current = rejecting;
  }, [rejecting]);
  useEffect(() => {
    if (sent && sentHere.current) recorded.current?.focus();
  }, [sent]);
  async function send(decision: Decision) {
    setPending("recommendation");
    setError("");
    try {
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ decision, reason: decision === "hire" ? hireNote : reason, ...(owner && decision === "hire" ? { offerType } : {}) }) });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (response.ok) {
        sentHere.current = true;
        setJustSent(true);
        onSent(decision);
      } else setError(`The decision was not saved. ${body.error ? `${body.error.replace(/[.\s]+$/, "")}. ` : ""}Try again.`);
    } catch {
      setError("The decision was not saved. Check your connection, then try again.");
    } finally {
      setPending(null);
    }
  }
  if (!hasScores && !sent) return <p className={c.note}>Send your scores first.</p>;
  if (sent) {
    // What was sent, and when. Only a decision made on this page knows the hour; a later visit says less.
    const next = sent === "reject" ? (justSent ? `The rejection email goes to the candidate ${rejectionWaits() ? "at 18:00 today" : "now"}.` : "The candidate gets a rejection email.")
      : owner && (offerSent || justSent) ? `The ${offerType ? `${OFFER_LETTERS[offerType].label} ` : ""}offer email and the signing link are on their way to the candidate.`
      : "Kevin prepares the review for Gift.";
    return (
      <div className={c.field}>
        <p ref={recorded} role="status" className={c.success} tabIndex={-1}>
          <strong>{sent === "hire" ? (owner && (offerSent || justSent) ? "Hired." : "Hire.") : "Rejected."}</strong> {next} To change it, ask Kevin.
        </p>
        {error && <p role="alert" className={c.alert}>{error}</p>}
      </div>
    );
  }
  return (
    <div className={c.field} ref={steps}>
      {/* A failed send shows at the top of the panel, in view, and takes focus. */}
      {error && <p ref={failed} role="alert" tabIndex={-1} className={c.alert}>{error}</p>}
      {/* Changed scores that are not sent would be lost at the decision: she sends or discards them first. */}
      {unsent && <p className={c.alert} role="status">Send or discard your score changes first.</p>}
      {owner && !rejecting && (
        <fieldset className={`${b.choices} ${b.offerChoices}`} disabled={!!pending}>
          <legend>Offer letter</legend>
          {OFFER_TYPES.map((type) => (
            <label key={type} className={b.choice}>
              <input type="radio" name="offer-type" className={b.choiceInput} checked={offerType === type} onChange={() => {
                setOfferType(type);
                setNeedLetter(false);
              }} />
              {OFFER_LETTERS[type].label}
            </label>
          ))}
        </fieldset>
      )}
      {!rejecting && !signIn && (
        <label className={c.field}>
          <span>{owner ? "Note (optional)" : "Note for Gift (optional)"}</span>
          <textarea className={c.input} rows={2} maxLength={1000} value={hireNote} disabled={pending === "recommendation"} onChange={(event) => setHireNote(event.target.value)} />
        </label>
      )}
      {!rejecting ? (
        <div className={b.decide}>
          <div>
            {signIn ? <a className={c.button} href={signIn}>Sign in to send the offer</a> : (
              // Not disabled without a letter: a tap says what is missing.
              // With no letter chosen the button looks off and the line under it says why; a tap repeats it for a screen reader.
              <button type="button" className={c.button} disabled={!!pending || unsent} aria-disabled={owner && !offerType ? true : undefined} aria-describedby={`${noteId}-hire`} onClick={() => {
                if (owner && !offerType) return setNeedLetter(true);
                void send("hire");
              }}>
                {WORD.hire}
              </button>
            )}
            <p id={`${noteId}-hire`} className={c.note} role={needLetter ? "alert" : undefined}>{owner ? (offerType ? "Emails the offer and a signing link to the candidate now. You cannot undo it." : "Choose an offer letter first.") : "Goes to Gift for final review."}</p>
          </div>
          <div>
            <button type="button" data-reject="" className={`${c.ghost} ${c.reject}`} disabled={!!pending || unsent} aria-describedby={`${noteId}-reject`} onClick={() => {
              // Words she already wrote carry over to the reject note.
              if (!reason.trim() && hireNote.trim()) setReason(hireNote);
              setRejecting(true);
              setNeedLetter(false);
            }}>
              {WORD.reject}
            </button>
            <p id={`${noteId}-reject`} className={c.note}>Emails a rejection to the candidate.</p>
          </div>
        </div>
      ) : (
        <div className={c.field}>
          <div className={b.reasons} role="group" aria-label="Reason">
            {REJECT_REASONS.map((known) => (
              <button key={known} type="button" disabled={!!pending} aria-pressed={reasonOf(reason) === known} onClick={() => setReason(withReason(reason, known))}>{known}</button>
            ))}
            <button type="button" disabled={!!pending} onClick={() => {
              // "Other" takes a chosen reason's words off the note; her own words stay.
              setReason(withoutReason(reason));
              note.current?.focus();
            }}>Other</button>
          </div>
          <label className={c.field}>
            <span>Reason (at least 5 letters)</span>
            <textarea ref={note} className={c.input} rows={2} maxLength={1000} value={reason} disabled={pending === "recommendation"} onChange={(event) => setReason(event.target.value)} />
          </label>
          <div className={b.decide}>
            <div>
              <button type="button" className={`${c.ghost} ${c.reject}`} disabled={!!pending || reasonTooShort || unsent} aria-describedby={`${noteId}-send`} onClick={() => void send("reject")}>
                {WORD.reject}
              </button>
              <p id={`${noteId}-send`} className={c.note}>Emails a rejection to the candidate {rejectionWaits() ? "at 18:00 today. To change it, ask Kevin before then." : "now. You cannot undo it."}</p>
            </div>
            <div>
              <button type="button" className={c.ghost} disabled={!!pending} onClick={() => setRejecting(false)}>Back</button>
            </div>
          </div>
        </div>
      )}
      {pending === "recommendation" && <p role="status" className={c.note}>Sending…</p>}
      {/* The letter's terms come after the buttons, so Hire and its warning stay in view on a short screen. */}
      {owner && !rejecting && offerType && <OfferTerms className={c.note} text={OFFER_LETTERS[offerType].terms} />}
    </div>
  );
}
