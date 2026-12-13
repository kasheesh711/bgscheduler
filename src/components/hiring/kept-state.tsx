"use client";

import { createContext, useContext, useEffect, useState } from "react";

/**
 * The dashboard mounts only the open tab. A tab keeps its filters, search and open item here, so a tab change
 * still keeps them, as it did when hidden tabs stayed mounted. Outside the dashboard this is a plain useState.
 * Limits: the key is read only at mount; a value set in the same update that unmounts the tab is not written.
 */
export const KeptState = createContext<Map<string, unknown> | null>(null);

export function useKeptState<T>(key: string, initial: T | (() => T)) {
  const kept = useContext(KeptState);
  const [value, setValue] = useState<T>(() =>
    kept?.has(key) ? (kept.get(key) as T) : typeof initial === "function" ? (initial as () => T)() : initial,
  );
  useEffect(() => {
    kept?.set(key, value);
  }, [kept, key, value]);
  return [value, setValue] as const;
}
