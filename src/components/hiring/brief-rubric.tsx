import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { createPortal, flushSync } from "react-dom";
import { ITEM_MAX, RUBRIC, RUBRIC_ITEMS, stressSuggestion, type MockRubric, type RubricItem, type StressTicks } from "@/lib/hiring/marking-sheet";
import { BAND_LABELS, RUBRIC_GUIDE, STRESS_ELEMENTS } from "@/lib/hiring/rubric-guide";
import type { BriefPending } from "./brief";
import c from "./booking.module.css";
import b from "./brief.module.css";

// The printed levels are 1, 4, 7 and 10. A score between two levels takes the colour of the nearer one.
const band = (score: number) => (score >= 9 ? 3 : score >= 6 ? 2 : score >= 3 ? 1 : 0);
const LEVELS = BAND_LABELS.map((label, index) => ({ label, index })).reverse();
// The four bands over the ten buttons, lowest first: the scores each one covers and its name without the printed score.
const BANDS = [[1, 2], [3, 5], [6, 8], [9, 10]].map(([from, to], index) => ({ from, to, name: LEVELS[index].label.replace(/ \(\d+\)$/, "") }));
const LABELS = Object.fromEntries(RUBRIC.flatMap(({ items }) => items.map(([id, label]) => [id, label]))) as Record<RubricItem, string>;
const clock = () => new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
type Draft = { items: Partial<Record<RubricItem, number>>; comments: string; ticks: StressTicks };

/** The interviewer's score form for one mock. The server checks the scores again and calculates the total. */
export function BriefRubric({ saved, form, url, editCount, lastSent, decisionSent, pending, setPending, onEdit, onSent, onDiscard, notesHost, onGuide, shown = true }: {
  saved: MockRubric | null;
  form: "wait" | "open" | "closed";
  url: string;
  editCount: number;
  lastSent: { total: number; max: number; editCount: number } | null;
  decisionSent: boolean;
  pending: BriefPending;
  setPending: (pending: BriefPending) => void;
  onEdit: () => void;
  onSent: (total: number) => void;
  onDiscard: () => void;
  /** Beside the sheet on a wide page: the notes box and the meaning of the score in focus go here, so they stay in view. */
  notesHost?: HTMLElement | null;
  /** Opens the guide (the Stress Test role-play) from its row. */
  onGuide?: () => void;
  /** The Score view is the one on screen. */
  shown?: boolean;
}) {
  const [items, setItems] = useState<Partial<Record<RubricItem, number>>>(() => Object.fromEntries(RUBRIC_ITEMS.flatMap((id) => (saved?.items[id] ? [[id, saved.items[id]]] : []))));
  const [comments, setComments] = useState(saved?.comments ?? "");
  const [ticks, setTicks] = useState<StressTicks>(() => saved?.stressTest ?? { listens: false, explains: false, plan: false });
  const [state, setState] = useState<"idle" | "sent">("idle");
  const [editing, setEditing] = useState(!lastSent);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<RubricItem | null>(null);
  // The score the head points at or has in focus: its level text shows beside the sheet.
  const [look, setLook] = useState<{ id: RubricItem; label: string; score: number } | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  // The time of a send made on this page, for its receipt. A later visit has no time to show.
  const [sentAt, setSentAt] = useState<string | null>(null);
  const [noStore, setNoStore] = useState(false);
  // The notes box in the send bar grows on its first use and then keeps its size: a box that shrinks when she
  // taps Send moves the button from under her thumb.
  const [notesOpen, setNotesOpen] = useState(false);
  // Scores that are not sent yet stay in this browser, so a reload in the middle of a mock does not lose them.
  const draftKey = `hiring-brief-draft:${url}`;
  const restored = useRef(false);
  // Changes to scores already sent are kept for this tab only (sessionStorage), so opening another row and coming back
  // does not lose them, and no copy stays on a shared device (Sol and critic reviews, round 18).
  const editedAfterSend = lastSent !== null && lastSent.editCount !== editCount;
  const apply = (draft: Partial<Draft>) => {
    const score = (id: RubricItem) => Number(draft.items?.[id]);
    setItems(Object.fromEntries(RUBRIC_ITEMS.filter((id) => Number.isInteger(score(id)) && score(id) >= 1 && score(id) <= ITEM_MAX).map((id) => [id, score(id)])));
    setComments(typeof draft.comments === "string" ? draft.comments : "");
    const kept = { listens: !!draft.ticks?.listens, explains: !!draft.ticks?.explains, plan: !!draft.ticks?.plan };
    setTicks(kept);
  };
  // Sent scores compared by value, whether they came from the server or from this form's own send.
  const baseOf = (sent: Partial<Draft> | null) => sent && JSON.stringify({ items: RUBRIC_ITEMS.map((id) => Number(sent.items?.[id]) || 0), comments: sent.comments ?? "" });
  // The scores last sent, so "Discard changes" can put them back.
  const sentCopy = useRef<Partial<Draft> | null>(saved ? { items: saved.items as Draft["items"], comments: saved.comments, ticks: saved.stressTest } : null);
  useEffect(() => {
    const read = (store: Storage) => {
      const draft = JSON.parse(store.getItem(draftKey) ?? "null") as (Partial<Draft> & { base?: string | null }) | null;
      return draft && typeof draft.items === "object" && draft.items ? draft : null;
    };
    try {
      // Sent scores come from the server. A copy left from an edit after a send must not stay on a shared device.
      if (saved) localStorage.removeItem(draftKey);
      if (!restored.current) {
        restored.current = true;
        const edit = read(sessionStorage);
        // Only over scores that were sent, and only while they can still change: with none on the server, a sent
        // recommendation or a closed form, the copy is stale (critic and code reviews, rounds 19–20). It must also have
        // been made over the scores the server has now, not over scores another device has since replaced (round 25).
        if (edit && lastSent && !decisionSent && form !== "closed" && edit.base === baseOf(sentCopy.current)) {
          apply(edit);
          setEditing(true);
          onEdit();
        } else if (edit) sessionStorage.removeItem(draftKey);
        if (!edit && !saved) {
          const draft = read(localStorage);
          if (draft) apply(draft);
        }
      } else if (state !== "sent") {
        if (editedAfterSend) sessionStorage.setItem(draftKey, JSON.stringify({ items, comments, ticks, base: baseOf(sentCopy.current) }));
        else if (!lastSent) {
          localStorage.setItem(draftKey, JSON.stringify({ items, comments, ticks } satisfies Draft));
          if (Object.keys(items).length || comments) setSavedAt(clock());
        }
      }
    } catch {
      // Private mode or a full store: the form still works, without the copy, and says so.
      setNoStore(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onEdit is a new function each render; it runs once, on restore
  }, [draftKey, saved, state, items, comments, ticks, editedAfterSend, lastSent]);
  const feedback = useRef<HTMLParagraphElement>(null);
  const summary = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const byPointer = useRef(false);
  const waitForTen = useRef<number | undefined>(undefined);
  // The score box she left for the notes, so Esc puts her back there.
  const backTo = useRef(0);
  const sendBar = useRef<HTMLDivElement>(null);
  const sentTotal = lastSent?.editCount === editCount ? lastSent.total : null;
  // After a change to sent scores: put the sent scores back and drop the tab copy (critic review, round 19).
  const discard = () => {
    // Not while scores are sending: the send would then show one total while the form holds another (code review, round 25).
    if (pending) return;
    if (sentCopy.current) apply(sentCopy.current);
    try {
      sessionStorage.removeItem(draftKey);
    } catch {
      // No store, so no copy to remove.
    }
    setEditing(false);
    setState("sent");
    onDiscard();
  };
  // One box per item. Focus goes down the sheet.
  const focusRow = (index: number) => {
    const box = formRef.current?.querySelectorAll<HTMLInputElement>("[data-score-box]")[index];
    box?.focus();
    return !!box;
  };
  useEffect(() => {
    if (state !== "sent" && !error) {
      if (editing && sentTotal !== null) focusRow(0);
      return;
    }
    const message = summary.current ?? feedback.current;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    // "nearest" keeps the header (with when to recommend) in view after a send during the mock (critic review, round 13).
    message?.scrollIntoView({ block: error ? "center" : "nearest", behavior: error && !reducedMotion ? "smooth" : "instant" });
    message?.focus({ preventScroll: true });
  }, [state, error, editing, sentTotal]);
  // On a device with a keyboard the cursor starts in the first empty box when the sheet shows, so the first key is a
  // score. Not on a phone (the keypad would cover the sheet at once), and not over a control she is on.
  useEffect(() => {
    if (!shown || !window.matchMedia("(pointer: fine)").matches) return;
    // One tick later, so a draft restored from this device is in the boxes first.
    const timer = window.setTimeout(() => {
      if (document.activeElement !== document.body) return;
      [...(formRef.current?.querySelectorAll<HTMLInputElement>("[data-score-box]") ?? [])].find((box) => !box.value)?.focus({ preventScroll: true });
    });
    return () => window.clearTimeout(timer);
  }, [shown]);
  // With nothing in focus, a number key scores the first item that has no score: she need not find the sheet first.
  // Not in the Prepare view (the sheet is hidden there) and not while a send is in flight. No deps: it reads this render.
  useEffect(() => {
    const onDigit = (event: globalThis.KeyboardEvent) => {
      const first = RUBRIC_ITEMS.findIndex((id) => !items[id]);
      if (document.activeElement !== document.body || !/^[0-9]$/.test(event.key) || event.metaKey || event.ctrlKey || event.altKey) return;
      if (first < 0 || pending || !formRef.current || formRef.current.offsetParent === null) return;
      if (focusRow(first)) typed(RUBRIC_ITEMS[first], first, event.key);
      event.preventDefault();
    };
    document.addEventListener("keydown", onDigit);
    return () => document.removeEventListener("keydown", onDigit);
  });
  if (!decisionSent && form === "closed") return <p className={c.note}>Scores are recorded. Ask admin to edit scores.</p>;
  const scored = RUBRIC_ITEMS.filter((id) => items[id]).length;
  const complete = scored === RUBRIC_ITEMS.length;
  const disabled = !complete || !!pending || sentTotal !== null;
  // An old 10-item send is out of 100.
  const percent = (sent: { total: number; max: number }) => Math.round((sent.total / sent.max) * 100);
  // One unit on every screen: the review packet shows the mock as a percent, so the sheet does too.
  const sentMessage = lastSent ? `Scores sent. ${percent(lastSent)}%.` : "";
  const saveError = error && <p ref={feedback} role="alert" className={c.alert} tabIndex={-1}>{error}</p>;
  // A score of 0 clears the item, as the first stop of the old slider did.
  function selectScore(id: RubricItem, score: number) {
    if ((items[id] ?? 0) === score) return;
    const next = { ...items, [id]: score };
    if (!score) delete next[id];
    setItems(next);
    onEdit();
    if (state === "sent") setState("idle");
  }
  // Number keys score and move on (0 is 10), so 14 keys fill the sheet with the eyes on the lesson.
  // She types the score (Kevin, 30 Nov 2026). The score is on the page before focus moves, so after the last item Send
  // is ready for Enter at once.
  function changed() {
    onEdit();
    if (state === "sent") setState("idle");
  }
  function moveOn(index: number) {
    if (!focusRow(index + 1)) formRef.current?.querySelector<HTMLButtonElement>('button[type="submit"]:not(:disabled)')?.focus();
  }
  function commit(id: RubricItem, index: number, score: number) {
    flushSync(() => selectScore(id, score));
    moveOn(index);
    // After focus has moved on: the line beside the sheet says what the score she just gave means.
    setLook({ id, label: LABELS[id], score });
  }
  /**
   * What the box holds after a key. 2 to 9 is the score and the cursor moves on. 0 is 10. After 1 the box waits a moment
   * for a 0 (10); another digit goes to the next item. An empty box clears the score.
   */
  function typed(id: RubricItem, index: number, text: string, deleting = false, pasted = false, caret = text.length, key: string | null = null) {
    // A key that is not a digit (a letter, a space, a dot) changes nothing: the box keeps its score and the cursor stays.
    if (key !== null && !pasted && !/^\d+$/.test(key)) return;
    window.clearTimeout(waitForTen.current);
    const before = items[id] ?? 0;
    let digits = text.replace(/\D/g, "");
    // Only an emptied box clears the score.
    if (!digits && (text.trim() || !deleting)) return;
    // A paste is one score for this box (10, or its first digit). It does not spill into the next item.
    if (pasted && digits) return commit(id, index, digits.startsWith("10") || digits[0] === "0" ? ITEM_MAX : Number(digits[0]));
    // A digit typed beside a score that was not selected first. The cursor says which of the two is the new one.
    // Beside 2 to 9, the new digit replaces the score. In front of a 1 it replaces it too. After a 1 it is a 0 for
    // a 10, or the next item's score (the 1 stays): that case goes on to the two-digit rule below.
    if (digits.length === 2 && before > 0 && before < ITEM_MAX && text.length === 2) {
      const fresh = digits[caret === 1 ? 0 : 1];
      if (before > 1 || caret === 1) digits = fresh;
    }
    if (!digits) {
      setLook(null);
      return selectScore(id, 0);
    }
    if (digits === "0" || digits.startsWith("10") || digits === "00") return commit(id, index, ITEM_MAX);
    if (digits === "1") {
      selectScore(id, 1);
      setLook({ id, label: LABELS[id], score: 1 });
      // A 1 left by Backspace on a 10 is an edit in progress: no wait for a 0, no move.
      if (deleting) return;
      waitForTen.current = window.setTimeout(() => {
        if ((document.activeElement as HTMLElement | null)?.dataset.scoreBox === id) moveOn(index);
      }, 800);
      return;
    }
    if (digits.length === 1) return commit(id, index, Number(digits));
    // Two digits that are not 10 (a paste, or a digit soon after a 1): the first is this item's score, the second is
    // the next item's. Both go in one update: two updates from one event would each start from the same scores.
    const next = RUBRIC_ITEMS[index + 1];
    // A next item that already has a score is never overwritten from here: the new digit is this item's score.
    if (next && items[next]) return commit(id, index, Number(digits[1]) || ITEM_MAX);
    const score = Number(digits[0]) || ITEM_MAX;
    const patch = { ...items, [id]: score, ...(next ? { [next]: Number(digits[1]) || ITEM_MAX } : {}) };
    flushSync(() => {
      setItems(patch);
      changed();
    });
    moveOn(next ? index + 1 : index);
    setLook({ id, label: LABELS[id], score });
  }
  function onKey(event: KeyboardEvent<HTMLInputElement>, id: RubricItem, index: number) {
    if (pending || event.metaKey || event.ctrlKey || event.altKey) return;
    const current = items[id] ?? 0;
    if (event.key === "n" || event.key === "N") {
      // To the notes and back without the mouse: N here, Esc there.
      backTo.current = index;
      const box = formRef.current?.ownerDocument.querySelector<HTMLTextAreaElement>("textarea[data-notes]:not([hidden])");
      box?.focus();
      // New words go after the words already there.
      box?.setSelectionRange(box.value.length, box.value.length);
    } else if (event.key === "ArrowDown" || event.key === "Enter") moveOn(index);
    else if (event.key === "ArrowUp") focusRow(index - 1);
    else if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      const score = event.key === "ArrowRight" ? Math.min(ITEM_MAX, current + 1) : Math.max(1, current - 1);
      selectScore(id, score);
      setLook({ id, label: LABELS[id], score });
    } else return;
    window.clearTimeout(waitForTen.current);
    event.preventDefault();
  }
  // A tap or a drag on the bar sets the score from where it lands. The box takes the exact number.
  function onBar(event: PointerEvent<HTMLDivElement>, id: RubricItem) {
    if (pending || (event.type === "pointermove" && !event.currentTarget.hasPointerCapture(event.pointerId))) return;
    if (event.type === "pointerdown") event.currentTarget.setPointerCapture(event.pointerId);
    const box = event.currentTarget.getBoundingClientRect();
    const score = Math.max(1, Math.min(ITEM_MAX, Math.ceil(((event.clientX - box.left) / box.width) * ITEM_MAX)));
    selectScore(id, score);
    setLook({ id, label: LABELS[id], score });
  }
  async function send() {
    setPending("scores");
    setError("");
    try {
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items, comments, stressTest: ticks }) });
      const body = (await response.json().catch(() => ({}))) as { total?: number; error?: string };
      if (!response.ok || typeof body.total !== "number") setError(`The scores were not saved. ${body.error ? `${body.error.replace(/[.\s]+$/, "")}. ` : ""}Try again.`);
      else {
        sentCopy.current = { items, comments, ticks };
        try {
          localStorage.removeItem(draftKey);
          sessionStorage.removeItem(draftKey);
        } catch {
          // No store, so no copy to remove.
        }
        setEditing(false);
        setSentAt(clock());
        setState("sent");
        // Back to the top of the brief, so its header (when to recommend) shows above the short receipt (critic review, round 14).
        sendBar.current?.closest("main")?.scrollTo({ top: 0 });
        onSent(body.total);
      }
    } catch {
      setError("The scores were not saved. Check your connection, then try again.");
    } finally {
      setPending(null);
    }
  }
  if (decisionSent || (!editing && sentTotal !== null)) {
    return (
      <div ref={summary} role="group" aria-label={sentMessage || undefined} className={c.scoreSummary} tabIndex={-1}>
        {lastSent && <p aria-hidden="true">
          {decisionSent ? <span className="sr-only">Scores sent </span> : `Scores sent${sentAt ? ` ${sentAt}` : ""} · `}
          <strong>{percent(lastSent)}%</strong>
        </p>}
        {/* Her 14 scores and her notes, back beside the decision she is about to make. */}
        <dl className={b.sentItems}>
          {RUBRIC_ITEMS.filter((id) => items[id]).map((id) => (
            <div key={id} data-band={band(items[id]!)}>
              <dt>{LABELS[id]}</dt>
              <dd>{items[id]}</dd>
            </div>
          ))}
        </dl>
        {comments && <p className={b.sentNotes}>“{comments}”</p>}
        {decisionSent ? <p className={c.note}>Ask admin to edit scores.</p> : <div className={c.scoreActions}>
          <button type="button" className={c.ghost} disabled={!!pending} onClick={() => {
            setEditing(true);
            setState("idle");
          }}>
            Edit scores
          </button>
        </div>}
        {saveError}
      </div>
    );
  }
  const left = RUBRIC_ITEMS.length - scored;
  // The item a number key scores while nothing is in focus. The sheet marks it.
  const firstBlank = RUBRIC_ITEMS.findIndex((id) => !items[id]);
  const notes = (id: string, inBar = false) => (
    <label className={b.notes}>
      <span>Notes</span>
      <textarea
        id={id}
        placeholder={inBar ? "Notes" : undefined}
        data-notes=""
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          const blank = RUBRIC_ITEMS.findIndex((item) => !items[item]);
          focusRow(blank >= 0 ? blank : backTo.current);
        }}
        data-open={notesOpen || comments ? "" : undefined}
        onFocus={() => setNotesOpen(true)}
        className={c.input}
        rows={3}
        maxLength={4000}
        disabled={!!pending}
        value={comments}
        onChange={(event) => {
          setComments(event.target.value);
          changed();
        }}
      />
    </label>
  );
  const lookBand = look && BANDS.findIndex(({ from, to }) => look.score >= from && look.score <= to);
  return (
    <form
      ref={formRef}
      className={b.form}
      // Only for focus that the keyboard moved. A scroll between the press and the release of a tap moves the button
      // from under the finger, and the tap is lost.
      onPointerDownCapture={() => {
        byPointer.current = true;
        window.setTimeout(() => { byPointer.current = false; }, 500);
      }}
      onFocus={(event) => {
        const bar = sendBar.current;
        if (byPointer.current || !bar || bar.contains(event.target)) return;
        const row = event.target.closest<HTMLElement>("[data-score-row], label") ?? event.target;
        const bounds = row.getBoundingClientRect();
        const sticky = bar.getBoundingClientRect();
        // A browser does not scroll a control out from under a sticky bar.
        if (bounds.bottom > sticky.top && bounds.top < sticky.bottom) row.scrollIntoView({ block: "center", behavior: "instant" });
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (!disabled) void send();
      }}
    >
      {/* The level names stay over the ten buttons while the items scroll under them on a phone. */}
      <div className={`${b.row} ${b.head}`} aria-hidden="true">
        <span className={`${c.note} ${b.keys}`}>Type 1–9. 0 is 10.<span className={b.keysMore}> N: notes. Esc: back.</span></span>
        <div className={b.bands}>
          {BANDS.map(({ from, to, name }, band) => <span key={name} data-band={band} data-range={`${from}–${to}`} style={{ gridColumn: `${from} / ${to + 1}` }}>{name}</span>)}
        </div>
      </div>
      {RUBRIC.map(({ part, items: partItems }) => (
        <fieldset key={part} className={b.part} disabled={!!pending}>
          <legend>{part}</legend>
          {partItems.map(([id, label]) => {
            const selected = items[id] ?? 0;
            const row = RUBRIC_ITEMS.indexOf(id);
            return (
              <div key={id}>
                <div className={b.row} data-score-row="" data-next={row === firstBlank ? "" : undefined}>
                  <button type="button" className={b.item} aria-expanded={open === id} aria-label={`${label}: what each level means`} onClick={() => setOpen(open === id ? null : id)}>
                    {label}
                  </button>
                  {/* The bar shows the score and takes a tap; the box takes a typed number. */}
                  <div className={b.entry} data-band={selected ? band(selected) : undefined}>
                    <div className={b.meter} aria-hidden="true" onPointerDown={(event) => onBar(event, id)} onPointerMove={(event) => onBar(event, id)}>
                      <span style={{ width: `${(selected / ITEM_MAX) * 100}%` }} />
                    </div>
                    <input
                      className={b.box}
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      maxLength={2}
                      autoComplete="off"
                      placeholder="–"
                      aria-label={`${label}, 1 to ${ITEM_MAX}`}
                      data-score-box={id}
                      value={selected || ""}
                      // Typing replaces the score: the box selects its number when the cursor comes in.
                      onFocus={(event) => {
                        event.target.select();
                        if (selected) setLook({ id, label, score: selected });
                      }}
                      onChange={(event) => {
                        const native = event.nativeEvent as InputEvent;
                        const kind = native.inputType ?? "";
                        typed(id, row, event.target.value, kind.startsWith("delete"), kind === "insertFromPaste" || kind === "insertFromDrop", event.target.selectionStart ?? undefined, native.data ?? null);
                      }}
                      onKeyDown={(event) => onKey(event, id, row)}
                    />
                  </div>
                  {id === "stress" && (
                    <div className={b.ticks}>
                      {onGuide && <button type="button" className={b.discard} onClick={onGuide}>Role-play</button>}
                      {STRESS_ELEMENTS.map(({ key, label: element }) => (
                        <label key={key}>
                          <input
                            type="checkbox"
                            checked={ticks[key]}
                            onChange={(event) => {
                              // The ticks set the score (1, 4, 7 or 10) while it is blank or still the ticks' own score.
                              // A score she chose with the buttons stays hers.
                              const next = { ...ticks, [key]: event.target.checked };
                              setTicks(next);
                              if (!selected || selected === stressSuggestion(ticks)) selectScore(id, stressSuggestion(next));
                              changed();
                            }}
                          />
                          {element}
                        </label>
                      ))}
                    </div>
                  )}
                </div>
                {open === id && (
                  <div className={b.levels}>
                    <dl>
                      {LEVELS.map(({ label: level, index: at }) => (
                        <div key={level}>
                          <dt>{level}</dt>
                          <dd>{RUBRIC_GUIDE[id].bands[at]}</dd>
                        </div>
                      ))}
                    </dl>
                    {RUBRIC_GUIDE[id].hint && <p className={c.note}><em>{RUBRIC_GUIDE[id].hint}</em></p>}
                  </div>
                )}
              </div>
            );
          })}
        </fieldset>
      ))}
      <div ref={sendBar} className={b.sendBar}>
        {state === "sent" && <p ref={feedback} role="status" className={c.success} tabIndex={-1}>{sentMessage}</p>}
        {saveError}
        {/* On a narrow page the notes ride in this bar, one tap from any item. On a wide page they sit beside the sheet. */}
        {!notesHost && notes("brief-notes", true)}
        {sentTotal !== null ? (
          <button type="button" className={c.ghost} onClick={() => {
            try {
              sessionStorage.removeItem(draftKey);
            } catch {
              // No store, so no copy to remove.
            }
            setEditing(false);
            setState("sent");
          }}>
            Back to sent scores
          </button>
        ) : (
          <div className={b.sendLine}>
            <p role="status" className={b.sendState}>
              {lastSent ? "Changes not sent" : left ? (
                // Goes to the first item with no score, so none is skipped.
                <button type="button" className={b.left} onClick={() => focusRow(RUBRIC_ITEMS.findIndex((id) => !items[id]))}>{left} left</button>
              ) : <strong className={b.total}>{Math.round((RUBRIC_ITEMS.reduce((sum, id) => sum + (items[id] ?? 0), 0) / (RUBRIC_ITEMS.length * ITEM_MAX)) * 100)}%</strong>}
            </p>
            {lastSent && sentCopy.current && <button type="button" className={b.discard} disabled={!!pending} onClick={discard}>Discard changes</button>}
            {/* While she scores: where the draft is. At the send: that a send is not final. */}
            <p className={`${c.note} ${b.sendNote}`}>
              {/* Not beside "not saved": the draft is on this device, the send is what failed. */}
              {!lastSent && !error && (noStore ? "This browser keeps no draft. " : savedAt ? `Saved on this device ${savedAt}. ` : "")}
              {!lastSent && error && "Your scores are still here. "}
              {(lastSent || !left) && "You can edit scores until you decide."}
            </p>
            <button type="submit" className={c.button} disabled={disabled}>
              {pending === "scores" ? "Sending…" : "Send scores"}
            </button>
          </div>
        )}
      </div>
      {notesHost && createPortal(
        <>
          {notes("brief-notes-side")}
          {/* What the score in focus means, in the rubric's own words. One line of height is always kept, so nothing jumps. */}
          <p className={b.meaning} aria-hidden="true">
            {look && lookBand !== null && lookBand >= 0 && <><strong>{look.label} · {look.score} {BANDS[lookBand].name}.</strong> {RUBRIC_GUIDE[look.id].bands[3 - lookBand]}</>}
          </p>
        </>,
        notesHost,
      )}
    </form>
  );
}
