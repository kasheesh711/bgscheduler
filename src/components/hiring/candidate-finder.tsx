"use client";

import { useEffect, useState, type FocusEvent } from "react";
import { Search } from "lucide-react";
import css from "./dashboard.module.css";

type Match = { id: string; name: string; email: string | null; visitSubject: string | null };
// The server returns at most 25 (searchHiringCandidates).
const LIMIT = 25;

/** Finds any hiring candidate by name or email from every tab, then opens the candidate with the résumé shown. */
export function CandidateFinder({ onOpen }: { onOpen: (id: string) => void }) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<{ search: string; matches: Match[] | null } | null>(null);
  const search = query.trim();

  useEffect(() => {
    if (!search) return;
    const request = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/hiring?candidateSearch=${encodeURIComponent(search)}`, { cache: "no-store", signal: request.signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const { candidates } = (await response.json()) as { candidates: Match[] };
        setResult({ search, matches: candidates });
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
    : matches.length === LIMIT ? "Showing the first 25. Type more of the name." : "";

  function pick(id: string) {
    onOpen(id);
    setQuery("");
    setOpen(false);
  }

  return (
    <div className={css.finder} role="search" aria-label="Find résumé" onBlur={(event: FocusEvent<HTMLDivElement>) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
    }}>
      <Search className={css.finderIcon} aria-hidden size={16} />
      <input
        type="search"
        className={css.finderInput}
        placeholder="Find résumé by name or email"
        aria-label="Find a candidate's résumé by name or email"
        maxLength={200}
        value={query}
        onFocus={() => setOpen(true)}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") setOpen(false);
          if (event.key === "Enter" && open && matches[0] && !event.nativeEvent.isComposing) pick(matches[0].id);
        }}
      />
      {open && search && (
        // Safari does not focus a clicked button: without this the input's blur closes the list before the click lands.
        <div className={css.finderPanel} onMouseDown={(event) => event.preventDefault()}>
          {status && <p role="status" className={css.finderStatus}>{status}</p>}
          {matches.length > 0 && (
            <ul className={css.finderList} aria-label="Matching candidates">
              {matches.map((match) => (
                <li key={match.id}>
                  <button type="button" className={css.finderRow} onClick={() => pick(match.id)}>
                    <strong>{match.name}</strong>
                    <span>{[match.email, match.visitSubject].filter(Boolean).join(" · ")}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
