"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import css from "./notes-popover.module.css";

/**
 * The one "Notes" control of a Hiring screen: definitions and how a figure is measured. A button opens a popover
 * over the page (it pushes no layout); Esc, the button or a tap outside closes it, and focus returns to the button.
 */
export function NotesPopover({ children, tone = "ink", align = "start" }: { children: ReactNode; tone?: "ink" | "paper"; align?: "start" | "end" }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    panel.current?.focus({ preventScroll: true });
    const close = (focus: boolean) => { setOpen(false); if (focus) button.current?.focus({ preventScroll: true }); };
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); close(true); } };
    const away = (event: PointerEvent) => {
      if (event.target instanceof Node && !panel.current?.contains(event.target) && !button.current?.contains(event.target)) close(false);
    };
    document.addEventListener("keydown", key);
    document.addEventListener("pointerdown", away);
    return () => { document.removeEventListener("keydown", key); document.removeEventListener("pointerdown", away); };
  }, [open]);
  return <span className={css.wrap} data-tone={tone}>
    <button ref={button} type="button" className={css.button} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>Notes <span aria-hidden="true">ⓘ</span></button>
    {open && <div ref={panel} id={id} role="dialog" aria-label="Notes" tabIndex={-1} className={css.panel} data-align={align}>{children}</div>}
  </span>;
}
