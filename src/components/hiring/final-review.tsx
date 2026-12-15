"use client";

import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { contractTestAllowed } from "@/lib/hiring/model";
import { OFFER_LETTERS, type OfferType } from "@/lib/hiring/offer-letters";
import { REJECT_REASONS, reasonOf, rejectionWaits, withReason, withoutReason } from "./decision-words";
import css from "./dashboard.module.css";

type Review = {
  access: { hr: boolean; gift: boolean };
  stage: string;
  callNotes: string;
  appointment: string | null;
  packet: { id: string; behavioral: string; offer: string; offerType?: OfferType | null } | null;
  /** null: the server could not check the packet just now. */
  packetValid: boolean | null;
};

export function reviewBlocks(writeGate: boolean, config: Parameters<typeof contractTestAllowed>[0], id: string) {
  const bothOff = !config.enabled && !config.deliveryEnabled;
  const paused = bothOff ? "Automation and Messages"
    : !config.enabled ? "Automation" : !config.deliveryEnabled ? "Messages" : undefined;
  const live = writeGate ? undefined : "This works only on the live site.";
  const testAllowed = contractTestAllowed(config, id);
  // Plain words first; the switch names stay, so Kevin knows which one to turn on.
  const pausedStatus = paused && !testAllowed ? `Hiring is paused (${paused} off)` : undefined;
  const instruction = paused && (testAllowed ? `Ask Kevin to turn ${paused} on.`
    : bothOff ? "Ask Kevin to turn both on." : "Ask Kevin to turn it on.");
  return { approveBlock: live ?? (testAllowed ? undefined : instruction), rejectBlock: live ?? instruction, pausedStatus };
}

type ReviewAction = { action: "submit"; behavioral: string; offerType: OfferType }
  | { action: "sign"; packetId: string; decision: "hire" | "reject"; reason: string };

async function fetchReview(url: string) {
  const response = await fetch(url, { cache: "no-store" });
  const data: Review | { error?: string } | null = await response.json().catch(() => null);
  if (!response.ok || !data || !("access" in data)) {
    throw new Error((data && "error" in data && data.error) || "Could not open the review.");
  }
  return data;
}

// One set of reasons and one rule for the email time on every Hire / Reject screen.
export { rejectionWaits, withReason } from "./decision-words";

/** A reason tap leaves "Reason: " in the note, so words she types after it keep the reason and its button stays pressed. */
export const pickReason = (note: string, label: string) => {
  const next = withReason(note, label);
  return next === label ? `${label}: ` : next;
};
/** The note as it is sent: a reason with nothing typed after it goes without the ": ". */
export const sentNote = (note: string) => {
  const label = reasonOf(note);
  return label && note.trim() === `${label}:` ? label : note;
};
/** One sentence after her decision: what was done, who gets the email and when, and who can change it. */
export const signedReceipt = (signed: "hired" | "rejected", emailWaits: boolean) => `${signed === "hired" ? "Hired. The offer email is on its way to the candidate."
  : emailWaits ? "Rejected. The email goes to the candidate at 18:00 today." : "Rejected. The email is on its way to the candidate."} To change it, ask Kevin.`;

const phoneReader = "(width < 720px)";
function subscribeToPhoneReader(change: () => void) {
  const query = window.matchMedia(phoneReader);
  query.addEventListener("change", change);
  return () => query.removeEventListener("change", change);
}

export function FinalReview({ id, signing = false, autoLoad = false, hideHeading = false, inline = false, signed, approveBlock, rejectBlock, pausedStatus, onChanged }: {
  id: string;
  /** Gift's Hiring screen: on a wide screen the packet opens at once beside her decision, so she reads and writes together
   * (Kevin, 24 Nov 2026). Opening it is still what unlocks the decision. A phone keeps the full-screen reader. */
  inline?: boolean;
  signing?: boolean;
  autoLoad?: boolean;
  hideHeading?: boolean;
  approveBlock?: string;
  rejectBlock?: string;
  pausedStatus?: string;
  /** A review signed in this session that mounts again (a phone row that moved to Just finished) keeps its receipt. */
  signed?: "hired" | "rejected";
  onChanged?: (signed: "hired" | "rejected" | false) => Promise<void>;
}) {
  const url = `/api/hiring/review/${id}`;
  const controlId = useId();
  const readButton = useRef<HTMLButtonElement>(null);
  const approveButton = useRef<HTMLButtonElement>(null);
  const decision = useRef<HTMLDivElement>(null);
  const retryButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const packetDialog = useRef<HTMLDialogElement>(null);
  const outcome = useRef<HTMLParagraphElement>(null);
  const phone = useSyncExternalStore(subscribeToPhoneReader, () => window.matchMedia(phoneReader).matches, () => false);
  const [review, setReview] = useState<Review>();
  const [behavioral, setBehavioral] = useState("");
  const [offerType, setOfferType] = useState<OfferType | "">("");
  const [draftHtml, setDraftHtml] = useState<string>();
  const [reason, setReason] = useState("");
  // "Other" is her choice until a reason button takes its place: the note then holds only her own words.
  const [other, setOther] = useState(false);
  // Reject mode belongs to one packet: a new packet opens with Approve again.
  const [rejectFor, setRejectFor] = useState<string>();
  const rejectResult = useRef<HTMLParagraphElement>(null);
  const noteField = useRef<HTMLTextAreaElement>(null);
  const rejectButton = useRef<HTMLButtonElement>(null);
  const refocusReject = useRef(false);
  // The name from the packet title, kept after the reader closes: the two pop-ups name the candidate.
  const [tutorName, setTutorName] = useState<string>();
  const [emailWaits, setEmailWaits] = useState(() => rejectionWaits());
  const [packetPage, setPacketPage] = useState<{ id: string; html: string; name: string }>();
  const [viewedId, setViewedId] = useState<string>();
  const [busy, setBusy] = useState<"review" | "packet" | "sign" | null>(null);
  const [saved, setSaved] = useState(false);
  const [signedStage, setSignedStage] = useState<"hired" | "rejected" | undefined>(signed);
  const [error, setError] = useState<{ text: string; retry?: boolean; packetLoad?: boolean }>();
  const packet = review?.packet;
  const openPage = packetPage?.id === packet?.id ? packetPage : undefined;
  const rejecting = !!packet && rejectFor === packet.id;
  // Keep the confirm step in view once Reject opens it (once, not on every keystroke).
  useEffect(() => { if (rejecting) rejectResult.current?.scrollIntoView({ block: "nearest" }); }, [rejecting]);
  // Cancel and Escape leave the reject step: the note stays for her next try, and the focus goes back to Reject.
  const cancelReject = () => { refocusReject.current = true; setRejectFor(undefined); };
  useEffect(() => {
    if (rejecting || !refocusReject.current) return;
    refocusReject.current = false;
    rejectButton.current?.focus();
  }, [rejecting]);
  const letter = packet?.offerType && packet.offerType in OFFER_LETTERS ? OFFER_LETTERS[packet.offerType] : null;
  // Keep the approved wording, including older letters. Exclude the greeting, introduction and closing.
  const paragraphs = packet?.offer.split(/\n\s*\n/);
  const offerTerms = letter && paragraphs ? paragraphs.slice(2, -3).join("\n\n") || paragraphs[2] : null;
  // A signed or closed review never shows the stale alert; the contract-signing card neither.
  const stale = !!packet && !signing && !["hired", "rejected", "stopped"].includes(review?.stage ?? "") && review?.packetValid !== true;
  const viewed = !!packet && !stale && packet.id === viewedId;
  const instruction = `${controlId}-instruction`;
  const sharedBlock = approveBlock === rejectBlock ? approveBlock : undefined;
  const approveReason = !sharedBlock && approveBlock ? `${controlId}-approve` : undefined;

  const load = useCallback(async (afterSave = false, previousPacket?: string) => {
    try {
      const data = await fetchReview(url);
      setReview(data);
      setViewedId((id) => data.packetValid && id === data.packet?.id ? id : undefined);
      if (!previousPacket || previousPacket !== data.packet?.id) {
        setBehavioral(data.packet?.behavioral ?? data.callNotes ?? "");
        setOfferType(data.packet?.offerType ?? "");
      }
      return data;
    } catch (error) {
      setError({ text: afterSave ? "Could not refresh the review." : (error instanceof Error && error.message) || "Could not open the review.", retry: true });
    }
  }, [url]);

  const loadStarted = useRef(false);
  useEffect(() => {
    if (!autoLoad || signing || loadStarted.current) return;
    loadStarted.current = true;
    void load();
  }, [autoLoad, load, signing]);
  // Also after a load, so a review that mounts again after her decision puts focus on its receipt once it shows.
  useEffect(() => {
    if (signedStage) outcome.current?.focus();
  }, [signedStage, review]);
  const autoOpened = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!openPage || !phone) return;
    packetDialog.current?.showModal();
    closeButton.current?.focus();
  }, [openPage, phone]);

  const refocus = useRef(false);
  const backTimer = useRef<number | undefined>(undefined);
  const stopBack = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => stopBack.current?.(), []);
  const [refocusTick, setRefocusTick] = useState(0);
  const closeReader = useCallback(() => {
    packetDialog.current?.close();
    setPacketPage(undefined);
    refocus.current = true;
  }, []);
  // After the reader is gone from the page: focus set while the modal dialog is still mounted is lost.
  useEffect(() => {
    if (openPage || !refocus.current) return;
    refocus.current = false;
    // A decision made in the phone reader closes it; the receipt keeps the focus.
    if (signedStage) return void outcome.current?.focus();
    const approve = approveButton.current;
    if (viewed && approve && !approve.disabled) {
      approve.focus();
    } else if (readButton.current && !readButton.current.disabled) {
      readButton.current.focus();
    } else {
      // A stale packet disables Read. Check again is the way on.
      retryButton.current?.focus();
    }
  }, [openPage, viewed, refocusTick, signedStage]);

  // An open reader leaves no stray history entry when the card unmounts.
  useEffect(() => () => {
    if (window.history.state?.hiringReviewPacket === controlId) window.history.back();
  }, [controlId]);

  const closePacket = useCallback(() => {
    if (!openPage) return;
    if (window.history.state?.hiringReviewPacket === controlId) {
      // The step back in history makes the browser drop focus, so set it again one tick after it.
      const onBack = () => {
        backTimer.current = window.setTimeout(() => {
          refocus.current = true;
          setRefocusTick((tick) => tick + 1);
        });
      };
      window.addEventListener("popstate", onBack, { once: true });
      stopBack.current = () => {
        window.removeEventListener("popstate", onBack);
        window.clearTimeout(backTimer.current);
      };
      window.history.back();
    }
    closeReader();
  }, [closeReader, controlId, openPage]);

  useEffect(() => {
    if (!openPage) return;
    function onKeyDown(event: KeyboardEvent) {
      if (!phone && !inline && event.key === "Escape" && !event.defaultPrevented) {
        event.preventDefault();
        closePacket();
      }
    }
    // The packet that opens by itself beside Gift's decision pushed no history entry, so Back does not close it.
    const onBack = inline && !phone ? undefined : closeReader;
    if (onBack) window.addEventListener("popstate", onBack);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      if (onBack) window.removeEventListener("popstate", onBack);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [openPage, phone, inline, closeReader, closePacket]);

  async function act(body?: ReviewAction) {
    setBusy(body?.action === "sign" ? "sign" : "review");
    setError(undefined);
    try {
      if (body) {
        setSaved(false);
        if (body.action === "sign") {
          const current = await fetchReview(url);
          if (current.packet?.id !== body.packetId || current.packetValid !== true) {
            if (current.packet && current.packetValid === true) {
              setReview(current);
              setBehavioral(current.packet.behavioral);
              setOfferType(current.packet.offerType ?? "");
              setError({ text: "A new packet was sent. Read it again." });
            } else {
              setReview((previous) => previous && { ...previous, packetValid: current.packet?.id === body.packetId ? current.packetValid : false });
            }
            setViewedId(undefined);
            closePacket();
            return;
          }
        }
        const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        if (!response.ok) {
          const data = await response.json().catch(() => null);
          const text = data?.error ?? "Could not save the review.";
          if (body.action === "sign") {
            const current = await load(false, body.packetId);
            if (current && (!current.packetValid || current.packet?.id !== body.packetId)) {
              closePacket();
              if (current.packet && !current.packetValid) return;
            }
            setError({ text, retry: !current });
            return;
          }
          throw new Error(text);
        }
        setSaved(true);
        setDraftHtml(undefined);
        if (body.action === "sign") {
          setEmailWaits(rejectionWaits());
          setSignedStage(body.decision === "hire" ? "hired" : "rejected");
        }
      }
      await load(!!body);
      if (body) await onChanged?.(body.action === "sign" && (body.decision === "hire" ? "hired" : "rejected")).catch(() => {
        setError((current) => current ?? { text: "Could not refresh the dashboard." });
      });
    } catch (error) {
      setError({ text: error instanceof Error ? error.message : "Could not save the review." });
    } finally {
      setBusy(null);
    }
  }

  async function readPacket(packetId: string, remember = true) {
    setBusy("packet");
    setError(undefined);
    try {
      const response = await fetch(`${url}?file=html`, { cache: "no-store" });
      if (response.status === 409) {
        const current = await load(false, packetId);
        if (!current || (current.packet && !current.packetValid)) return;
      }
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error ?? "Could not open the packet. Try again.");
      }
      const html = await response.text();
      const head = /<head\b[^>]*>/i;
      const base = '<base target="_blank">';
      // In a srcdoc frame "#…" resolves against the outer page and empties the frame; about:srcdoc keeps it inside.
      // Beside Gift's decision the packet gets a shorter masthead (data-inline), so the score tiles fit on a laptop.
      // Beside the decision, a standard offer's terms already show by Hire, so the packet hides its copy (data-terms).
      // Only Gift reads the packet here, and who sent it is no use to her (data-reviewer). HR's link and the zip keep that line.
      const inFrame = html.replaceAll('href="#', 'href="about:srcdoc#').replace("<html ", remember ? "<html data-reviewer " : offerTerms ? "<html data-reviewer data-inline data-terms " : "<html data-reviewer data-inline ");
      const source = head.test(inFrame) ? inFrame.replace(head, `$&${base}`) : inFrame.replace(/<html\b[^>]*>/i, `$&<head>${base}`);
      if (source === inFrame) throw new Error();
      const titleTag = html.match(/<title>[^<]*<\/title>/i)?.[0] ?? "";
      const name = new DOMParser().parseFromString(titleTag, "text/html").title.replace(/^Hiring review \| /, "");
      // The Back button closes a reader the head opened; the packet that opens by itself in Gift's screen has no reader to close.
      if (remember) window.history.pushState({ hiringReviewPacket: controlId }, "");
      setPacketPage({ id: packetId, html: source, name: name || "candidate" });
      setTutorName(name || undefined);
    } catch (error) {
      setError({ text: (error instanceof Error && error.message) || "Could not open the packet. Try again.", packetLoad: true });
    } finally {
      setBusy(null);
    }
  }

  /** HR sees the packet with the draft text before Gift does. Nothing is saved. */
  async function previewDraft() {
    if (!offerType) return;
    setBusy("packet");
    setError(undefined);
    try {
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "preview", behavioral, offerType }) });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? "Could not open the preview. Try again.");
      // Without the tag, a file link opens inside the preview frame.
      setDraftHtml((await response.text()).replaceAll('href="#', 'href="about:srcdoc#').replace(/<head\b[^>]*>/i, '$&<base target="_blank">'));
    } catch (error) {
      setError({ text: (error instanceof Error && error.message) || "Could not open the preview. Try again." });
    } finally {
      setBusy(null);
    }
  }

  async function checkPacket(packetId: string) {
    if (busy || stale) return;
    setBusy("review");
    const current = await load(false, packetId);
    if (current?.packet?.id === packetId) {
      if (current.packetValid) setViewedId(packetId);
      else closePacket();
    } else {
      closePacket();
      if (current) setError({ text: "A new packet was sent. Read it again." });
    }
    setBusy(null);
  }

  /**
   * A decision made in the phone reader closes the reader first: Saving…, an error and the receipt all show on the page.
   * It waits for the reader's step back in history, so a row that mounts again after the decision does not step back twice.
   */
  async function sign(decision: "hire" | "reject") {
    if (!packet || busy) return;
    if (phone && openPage) {
      // Busy before the reader closes: in the second it takes to close, the panel's own Hire must not sign again.
      setBusy("sign");
      const back = window.history.state?.hiringReviewPacket === controlId && new Promise<void>((resolve) => {
        window.addEventListener("popstate", () => resolve(), { once: true });
        window.setTimeout(resolve, 1000);
      });
      closePacket();
      await back;
    }
    // The note belongs to Reject. A note left from a cancelled Reject does not go out with a Hire.
    await act({ action: "sign", packetId: packet.id, decision, reason: decision === "reject" ? sentNote(reason) : "" });
  }
  // The pop-ups use the buttons' words and name the candidate. They stay as pop-ups (owner decision, 30 Nov 2026).
  const who = tutorName ?? "this tutor";
  const rejectWhen = rejectionWaits() ? "at 18:00 today" : "now";
  const hire = () => {
    if (window.confirm(`Hire ${who}? The offer email goes to the candidate now.`)) void sign("hire");
  };
  const reject = () => {
    if (window.confirm(`Reject ${who}? The rejection email goes to the candidate ${rejectWhen}.`)) void sign("reject");
  };

  const stage = signedStage ?? review?.stage;
  const closed = stage === "hired" || stage === "rejected" || stage === "stopped";
  const rejectReason = !sharedBlock && rejectBlock ? `${controlId}-reject` : undefined;
  const rejectHint = viewed && reason.trim().length < 5 ? `${controlId}-note` : undefined;
  const draftDisabled = behavioral.trim().length < 10 || !offerType;
  const signOffDisabled = !!busy || !viewed || !!error?.retry;
  const awaitingSignOff = !signing && review?.access.gift && !closed;
  const senderWaiting = !signing && !!review?.access.hr && !review.access.gift && !!packet && !stale && !closed;
  const inReader = phone && !!openPage;
  // Announce readiness when the phone dialog closes and the page is no longer inert.
  const ready = viewed && !sharedBlock && !error?.retry && !inReader;
  const packetTitle = openPage && `Review packet for ${openPage.name}`;
  const besideDecision = inline && !phone;
  useEffect(() => {
    // In the head list the packet opens with the row: beside the decision, or full screen on a phone, where Back closes it.
    if (!inline || closed || !packet || stale || !review?.access.gift || openPage || busy || autoOpened.current === packet.id) return;
    autoOpened.current = packet.id;
    void readPacket(packet.id, !besideDecision);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- readPacket is a plain function; the guard runs it once per packet.
  }, [inline, besideDecision, closed, packet, stale, review, openPage, busy]);
  const packetFrame = openPage && (
    <iframe title={packetTitle} srcDoc={openPage.html}
      className={phone ? "block h-full min-h-0 w-full border-0" : undefined}
      sandbox="allow-popups allow-popups-to-escape-sandbox"
      onLoad={() => void checkPacket(openPage.id)} />
  );
  const described = (...ids: (string | undefined)[]) => ids.filter(Boolean).join(" ") || undefined;
  /**
   * Hire and Reject: in Gift's panel, in the bar of the phone reader (Reject first, Hire by the thumb), and as the sender's
   * view-only preview. Reject asks for its reason only once chosen (Kevin, 30 Nov 2026).
   */
  const actions = (where: "panel" | "bar" | "preview") => {
    const preview = where === "preview";
    // Both blocked for one reason: the reason shows in their place (blockedCard), not two dead buttons.
    if (!packet || (sharedBlock && !preview)) return null;
    const hireGroup = (!rejecting || preview) && <div key="hire">
      <button type="button" ref={preview ? undefined : approveButton} className={css.primary} disabled={preview || signOffDisabled || !!approveBlock}
        aria-describedby={preview ? undefined : described(instruction, approveReason, `${controlId}-approve-result`)} onClick={hire}>Hire</button>
      <p id={`${controlId}-approve-result`} className={where === "bar" ? "sr-only" : css.consequence}>Emails the offer and a signing link to the candidate now. You cannot undo it.</p>
      {approveReason && <p id={approveReason} className={css.inspectorMeta}>{approveBlock}</p>}
    </div>;
    const rejectGroup = <div key="reject" className={css.rejectGroup}
      onKeyDown={rejecting && !preview ? (event) => {
        if (event.key !== "Escape" || busy === "sign") return;
        // Escape leaves the reject step only: not the phone reader, not the packet.
        event.preventDefault();
        cancelReject();
      } : undefined}>
      {!rejecting || preview ? (
        <button type="button" ref={preview ? undefined : rejectButton} className={css.secondary} disabled={preview || signOffDisabled || !!rejectBlock} aria-describedby={preview ? undefined : described(instruction, rejectReason)}
          onClick={() => setRejectFor(packet.id)}>Reject</button>
      ) : <>
        {/* One tap gives the reason, so a rejection needs no typing. The note still needs 5 characters and is sent as before. */}
        <div role="group" aria-label="Reason" className={css.reasons}>
          {REJECT_REASONS.map((label, index) => (
            <button key={label} type="button" autoFocus={index === 0} aria-pressed={reasonOf(reason) === label} disabled={busy === "sign"}
              onClick={() => { setOther(false); setReason((note) => pickReason(note, label)); }}>{label}</button>
          ))}
          {/* Other takes a chosen reason off the note and waits for her words: five characters, as for any note. */}
          <button type="button" aria-pressed={other && !reasonOf(reason)} disabled={busy === "sign"}
            onClick={() => { setOther(true); setReason(withoutReason); noteField.current?.focus(); }}>Other</button>
        </div>
        <label className={css.fieldLabel}>
          <span id={rejectHint}>Note (5+ characters)</span>
          <textarea ref={noteField} className={css.textarea} rows={2} maxLength={2000} value={reason} readOnly={busy === "sign"} disabled={!viewed}
            onChange={(event) => setReason(event.target.value)} />
        </label>
        <button type="button" className={`${css.secondary} ${css.rejectConfirm}`} disabled={signOffDisabled || reason.trim().length < 5 || !!rejectBlock}
          aria-describedby={described(instruction, rejectReason, rejectHint, `${controlId}-reject-result`)} onClick={reject}>Reject</button>
        <p id={`${controlId}-reject-result`} className={css.consequence} ref={rejectResult}>Emails a rejection to the candidate {rejectWhen}. You cannot undo it.</p>
        <button type="button" className={css.textButton} disabled={busy === "sign"} onClick={cancelReject}>Cancel</button>
      </>}
      {rejectReason && <p id={rejectReason} className={css.inspectorMeta}>{rejectBlock}</p>}
    </div>;
    return where === "bar" ? [rejectGroup, hireGroup] : [hireGroup, rejectGroup];
  };
  // Gift's panel; the sender (Kevin) sees the same panel as a preview with nothing to press (Kevin, 30 Nov 2026).
  const decisionPanel = (preview: boolean) => packet && (
    <div className={css.decisionPanel} data-preview={preview ? "" : undefined} ref={preview ? undefined : decision} tabIndex={preview ? undefined : -1}>
      <p className={css.decisionEyebrow}>Your decision</p>
      <h4 className={css.decisionQuestion}>Hire this tutor?</h4>
      {/* She approves these terms, so they show in full under the offer's name. */}
      {letter && <p className={css.offerName}><span className={css.offerTag}>{letter.label} offer</span></p>}
      {letter && offerTerms && <p className={css.offerTerms} style={{ whiteSpace: "pre-line" }}>{offerTerms}</p>}
      <div className={css.signOffActions}>{actions(preview ? "preview" : "panel")}</div>
      {!preview && busy === "sign" && <p role="status" className={css.inspectorMeta}>Saving…</p>}
    </div>
  );
  const blockedWords = [pausedStatus && `${pausedStatus}.`, sharedBlock].filter(Boolean).join(" ");
  // What Hire sends, in the phone reader's bar: there the line under Hire has no room.
  const barNote = error && !error.packetLoad ? error.text : blockedWords || (rejecting ? "" : `Hire emails the ${letter ? `${letter.label} offer` : "offer"} now. You cannot undo it.`);
  // An old packet, or hiring paused: the reason and the one thing to do, in the place of the decision. No dead buttons.
  const staleWords = review?.packetValid === null ? "Could not check the packet just now."
    : review?.access.hr ? "The evidence changed. Send a new packet to Gift." : "The evidence changed. Ask Kevin to send a new packet.";
  const blockedCard = packet && (stale || sharedBlock) && (
    <div className={css.decisionPanel} data-blocked="">
      {awaitingSignOff && <p className={css.decisionEyebrow}>{stale && review?.packetValid !== null ? "Old packet" : "You cannot decide now"}</p>}
      <p id={instruction} role="status" className={css.blockedWords}>{stale ? staleWords : blockedWords}</p>
      {stale && <button type="button" ref={retryButton} className={`${css.primary} min-h-11 min-w-11`} disabled={!!busy} onClick={() => void act()}>Check again</button>}
    </div>
  );
  const packetLinks = !signing && review && packet && (
    <div className={`${css.decisionActions} ${css.packetActions}`}>
      {(besideDecision && openPage) || (stale && awaitingSignOff) ? null : review.access.gift ? (
        <button type="button" className={viewed || closed ? css.textButton : css.primary} ref={readButton} aria-expanded={!!openPage} aria-disabled={!!busy || !!openPage}
          aria-controls={openPage ? `${controlId}-packet` : undefined}
          onClick={() => { if (!busy && !openPage) void readPacket(packet.id); }}>{viewed ? "Read packet again" : "Read review packet"}</button>
      ) : <a className={css.secondary} href={`${url}?file=html`} target="_blank" rel="noreferrer">Read review packet</a>}
      {busy === "packet" && <p role="status" className={css.inspectorMeta}>Opening packet…</p>}
      {error?.packetLoad && <p role="alert" className={css.errorText}>{error.text}</p>}
      {openPage && !besideDecision && (phone ? (
        <dialog ref={packetDialog} id={`${controlId}-packet`} aria-label={packetTitle}
          className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden border-0 bg-white p-0 open:grid"
          onCancel={(event) => { event.preventDefault(); closePacket(); }}>
          <div className="flex justify-end border-b px-3 py-2">
            <button type="button" ref={closeButton} className={`${css.secondary} min-h-11 min-w-11 shrink-0`} onClick={closePacket}>Close packet</button>
          </div>
          {packetFrame}
          {/* She decides without leaving the reader (Kevin, 30 Nov 2026). Reject opens its reason step in this bar. */}
          {awaitingSignOff && !stale && (
            <div className={css.readerBar}>
              {barNote && <p className={css.barNote}>{barNote}</p>}
              <div className={css.signOffActions} data-rejecting={rejecting ? "" : undefined}>{actions("bar")}</div>
            </div>
          )}
        </dialog>
      ) : (
        <div className={css.packetPanel} id={`${controlId}-packet`}>
          <button type="button" className={css.secondary} onClick={closePacket}>Close packet</button>
          {packetFrame}
        </div>
      ))}
      {/* The files of an old packet are not served, so the link is not drawn. */}
      {!stale && <a className={css.secondary} href={`${url}?file=zip`} aria-label="Download files (packet and attachments)">Download files</a>}
    </div>
  );
  return (
    <section className={signing ? css.finalReview : `${css.inspectorSection} ${css.finalReview}`} id={`review-${id}`} aria-label={signing ? "Contract signing" : "Final hiring review"}
      data-inline={besideDecision ? (openPage || (awaitingSignOff && !stale && !error?.packetLoad) ? "" : "alone") : undefined}>
      {!signing && !hideHeading && <h3 className={css.inspectorHeading}>Final hiring review</h3>}
      {/* The evidence comes first in the reading and tab order; CSS puts it on the left and her decision in a narrow right column. */}
      {/* The packet holds nine tab stops. A keyboard user goes past them to Hire with one key. */}
      {besideDecision && openPage && awaitingSignOff && !blockedCard && (
        <a className={css.skipDecision} href={`#review-${id}`} onClick={(event) => {
          event.preventDefault();
          const hireButton = approveButton.current;
          (hireButton && !hireButton.disabled ? hireButton : decision.current)?.focus();
        }}>Skip to the decision</a>
      )}
      {besideDecision && openPage && <div className={css.inlinePacket} id={`${controlId}-packet`}>{packetFrame}</div>}
      {!review && !error && (autoLoad || busy
        ? <p className={css.inspectorMeta} role="status">Loading the review…</p>
        : <button type="button" className={css.secondary} onClick={() => void act()}>{signing ? "Check contract signing" : "Open final review"}</button>)}
      {(awaitingSignOff || stale) && packet && (blockedCard || <>
        {/* Once she can decide, the buttons say so; the status stays for a screen reader. */}
        <p id={instruction} className={ready ? "sr-only" : css.inspectorMeta} role="status">{ready ? "Packet read. Hire, or choose a reason and reject."
          : viewed && error?.retry ? "Retry the check first." : "Read the packet first."}</p>
      </>)}
      {!besideDecision && packetLinks}
      {senderWaiting && <>
        <p className={css.reviewStatus} role="status">Sent to Gift. Waiting for her decision.</p>
        <details className={css.giftPreview}>
          <summary>Preview Gift’s screen (view only)</summary>
          {decisionPanel(true)}
        </details>
      </>}
      {!signing && review?.access.hr && !closed && (
        <>
          <label className={css.fieldLabel}>Behavioral assessment from the pre-screen call
            <textarea className={css.textarea} rows={5} maxLength={10000} value={behavioral} onChange={(event) => { setBehavioral(event.target.value); setDraftHtml(undefined); }} />
          </label>
          <label className={css.fieldLabel}>Offer letter
            <select className={css.textarea} value={offerType} onChange={(event) => { setOfferType(event.target.value as OfferType | ""); setDraftHtml(undefined); }}>
              <option value="">Select a standard letter</option>
              {Object.entries(OFFER_LETTERS).map(([type, { label }]) => <option key={type} value={type}>{label}</option>)}
            </select>
          </label>
          <p className={css.inspectorMeta}>Preview the packet to read the letter. Scheduling adds the contract booking link after approval.</p>
          <div className={`${css.decisionActions} mt-2`}>
            <button type="button" className={css.secondary} disabled={!!busy || draftDisabled} onClick={() => void previewDraft()}>Preview packet</button>
            <button type="button" className={awaitingSignOff && packet && !stale ? css.secondary : css.primary} disabled={!!busy || draftDisabled}
              onClick={() => { if (offerType) void act({ action: "submit", behavioral, offerType }); }}>Send to Gift</button>
          </div>
          {draftHtml && (
            <div className={css.packetPanel}>
              <button type="button" className={css.secondary} onClick={() => setDraftHtml(undefined)}>Close preview</button>
              <iframe title="Packet preview" srcDoc={draftHtml} sandbox="allow-popups allow-popups-to-escape-sandbox" />
            </div>
          )}
        </>
      )}
      {awaitingSignOff && (packet ? (
        // One decision panel (Mobbin: Deel, Aboard approval panels): the question, the offer, one primary button.
        // While the phone reader is open its bar holds the same buttons, so the panel behind it is not drawn twice.
        !inReader && !blockedCard && decisionPanel(false)
      ) : <p>Waiting for the packet. <button type="button" className={css.secondary} disabled={!!busy} onClick={() => void act()}>Check again</button></p>)}
      <p ref={outcome} role="status" tabIndex={-1} className={css.receipt}>{closed && (stage === "hired" ? (review?.appointment
        ? `Contract signing booked for ${new Date(review.appointment).toLocaleString("en-GB", { timeZone: "Asia/Bangkok", dateStyle: "medium", timeStyle: "short" })} (Bangkok).`
        : packet || signedStage ? (signedStage ? signedReceipt("hired", emailWaits) : "Offer approved.") : "There is no contract booking on record.")
        : stage === "rejected" ? (signedStage ? signedReceipt("rejected", emailWaits) : "Application rejected.") : "Application stopped.")}</p>
      {saved && !signedStage && <p role="status">Saved.</p>}
      {error && !error.packetLoad && <div role="alert" className={css.errorText}>
        <p>{error.text}</p>
        {error.retry && <button type="button" className={css.secondary} disabled={!!busy} onClick={() => void act()}>Retry</button>}
      </div>}
      {/* Beside the packet, her decision comes before the file link. */}
      {besideDecision && packetLinks}
    </section>
  );
}
