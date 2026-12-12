"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Search } from "lucide-react";
import css from "./dashboard.module.css";
import s from "./candidate-finder.module.css";

type Match = { id: string; name: string; email: string | null; visitSubject: string | null };
// The server returns at most 25 (searchHiringCandidates).
const LIMIT = 25;
const VIEWS = [["resume", "Résumé"], ["paper", "Paper"], ["mock", "Mock"]] as const;
type View = "profile" | typeof VIEWS[number][0];

export function CandidateFinder({ onOpen }: { onOpen: (id: string, tab: View) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const results = useId();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<{ search: string; matches: Match[] | null } | null>(null);
  const search = query.trim();

  useEffect(() => {
    function focusSearch(event: globalThis.KeyboardEvent) {
      if ((!event.metaKey && !event.ctrlKey) || event.key.toLowerCase() !== "k" || event.isComposing || event.altKey || event.shiftKey) return;
      if (!input.current?.getClientRects().length || event.defaultPrevented || document.querySelector('[role="dialog"]:not([hidden]), dialog[open]')) return;
      if (event.target !== input.current && event.target instanceof HTMLElement && event.target.closest('input, textarea, [contenteditable=true]')) return;
      event.preventDefault();
      input.current?.focus();
      input.current?.select();
      setOpen(true);
    }
    document.addEventListener("keydown", focusSearch);
    return () => document.removeEventListener("keydown", focusSearch);
  }, []);

  useEffect(() => {
    if (!search) return;
    const request = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/hiring?candidateSearch=${encodeURIComponent(search)}`, { cache: "no-store", signal: request.signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const { candidates } = (await response.json()) as { candidates: Match[] };
        if (!request.signal.aborted) setResult({ search, matches: candidates });
      } catch {
        if (!request.signal.aborted) setResult({ search, matches: null });
      }
    }, 200);
    return () => {
      clearTimeout(timer);
      request.abort();
    };
  }, [search]);

  const current = result?.search === search ? result : null;
  const matches = current?.matches ?? [];
  const status = !current ? "Searching…"
    : !current.matches ? "Could not search. Try again."
    : !matches.length ? "No candidate has this name or email."
    : matches.length === LIMIT ? "First 25 matches. Type more to narrow the list."
    : matches.length === 1 ? "1 match" : `${matches.length} matches`;

  function pick(id: string, tab: View) {
    // Return focus to the search field when the user comes back.
    input.current?.focus({ preventScroll: true });
    setOpen(false);
    onOpen(id, tab);
  }

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (!search || event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
    const { key, target } = event;
    if (key === "Escape" && open) {
      event.preventDefault();
      input.current?.focus();
      setOpen(false);
      return;
    }
    if (target === input.current) {
      if (!["ArrowDown", "ArrowUp", "Enter"].includes(key)) return;
      event.preventDefault();
      if (!open || !matches.length) {
        setOpen(true);
        return;
      }
      if (key === "Enter") return pick(matches[0].id, "profile");
    }
    if (!key.startsWith("Arrow")) return;
    event.preventDefault();
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("a, button"));
    const i = buttons.findIndex((button) => button === target);
    const columns = VIEWS.length + 1;
    if (i < 0) buttons[key === "ArrowDown" ? 0 : buttons.length - columns]?.focus();
    else if (key === "ArrowUp" && i < columns) input.current?.focus();
    else if (key === "ArrowUp") buttons[i - columns].focus();
    else if (key === "ArrowDown") buttons[i + columns]?.focus();
    else if (key === "ArrowLeft" && i % columns > 0) buttons[i - 1].focus();
    else if (key === "ArrowRight" && i % columns < columns - 1) buttons[i + 1].focus();
  }

  return (
    <div className={css.finder} role="search" aria-label="Find a candidate" onKeyDown={navigate} onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}>
      <Search className={s.icon} aria-hidden size={18} />
      <input
        ref={input}
        type="search"
        className={s.input}
        placeholder="Find a candidate"
        aria-label="Find a candidate by name or email"
        aria-controls={open && search && matches.length ? results : undefined}
        aria-haspopup="grid"
        maxLength={200}
        aria-keyshortcuts="Meta+K Control+K"
        autoComplete="off"
        value={query}
        onClick={() => setOpen(true)}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
        }}
      />
      {!query && <kbd aria-hidden className={s.shortcut}>Ctrl / ⌘ K</kbd>}
      {open && search && (
        // Safari does not focus a clicked button. Keep the input focused until the click lands.
        <div className={s.panel} onMouseDown={(event) => event.preventDefault()}>
          <div className={s.summary}>
            <span role="status">{status}</span>
            {matches.length > 0 && <span className={s.keys} aria-hidden><span>↑ ↓ Candidate</span><span>← → View</span><span>↵ Open</span></span>}
          </div>
          {matches.length > 0 && (
            <div id={results} role="grid" aria-label="Matching candidates">
              {matches.map((match, index) => (
                <div role="row" key={match.id} className={s.row}>
                  <div role="rowheader">
                    <a href={`/hiring/candidates/${encodeURIComponent(match.id)}`} className={s.identity}
                      tabIndex={index === 0 ? 0 : -1}
                      onClick={(event) => {
                        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                        event.preventDefault();
                        pick(match.id, "profile");
                      }}>
                    <span className={css.initials} data-color={match.id.charCodeAt(match.id.length - 1) % 5} aria-hidden>
                      {match.name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join("").toUpperCase()}
                    </span>
                    <span>
                      <strong>{match.name}</strong>
                      {match.visitSubject && <span className={s.subject}>{match.visitSubject}</span>}
                      {match.email && <span className={s.email}>{match.email}</span>}
                    </span>
                    </a>
                  </div>
                  {VIEWS.map(([tab, label]) => (
                    <div role="gridcell" key={tab}>
                      <button type="button" tabIndex={-1}
                        aria-label={`${label} for ${match.name}`} onClick={() => pick(match.id, tab)}>
                        {label}
                      </button>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
