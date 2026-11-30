"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import css from "./notes-popover.module.css";

/**
 * The one "Notes" control of a Hiring screen: definitions and how a figure is measured. A button opens a popover
 * over the page (it pushes no layout); Esc, the button or a tap outside closes it, and focus returns to the button.
 * The popover stays inside the viewport: on a wide screen it sits under (or, with no room, over) the button, shifted
 * to fit; on a phone it is a full-width sheet at the foot of the screen.
 */
export function NotesPopover({ children, tone = "ink", up = false }: { children: ReactNode; tone?: "ink" | "paper"; align?: "start" | "end"; up?: boolean }) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<CSSProperties>({ visibility: "hidden" });
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    if (!open || !button.current || !panel.current) return;
    const at = () => {
      const b = button.current!.getBoundingClientRect(), p = panel.current!.getBoundingClientRect();
      const vw = document.documentElement.clientWidth, vh = window.innerHeight, edge = 8;
      if (vw <= 760) return setPlace({});
      const below = vh - b.bottom - edge, above = b.top - edge;
      const goUp = (up && above >= p.height) || (below < p.height && above > below);
      setPlace({ left: Math.max(edge, Math.min(b.left, vw - p.width - edge)), top: goUp ? Math.max(edge, b.top - p.height - 6) : b.bottom + 6,
        maxHeight: (goUp ? above : below) - 6 });
    };
    at();
    window.addEventListener("resize", at);
    return () => window.removeEventListener("resize", at);
  }, [open, up]);
  useEffect(() => {
    if (!open) return;
    panel.current?.focus({ preventScroll: true });
    const close = (focus: boolean) => { setOpen(false); setPlace({ visibility: "hidden" }); if (focus) button.current?.focus({ preventScroll: true }); };
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); close(true); } };
    const away = (event: PointerEvent) => {
      if (event.target instanceof Node && !panel.current?.contains(event.target) && !button.current?.contains(event.target)) close(false);
    };
    // A tap during momentum scroll must not shut the popover at once, and scrolling its own text must not shut it:
    // close only when the page has carried the button more than 24 px, measured from where it rests 400 ms after open.
    let rest: number | null = null;
    const settle = window.setTimeout(() => { rest = button.current?.getBoundingClientRect().top ?? null; }, 400);
    const scroll = (event: Event) => {
      if (rest === null || (event.target instanceof Node && panel.current?.contains(event.target))) return;
      if (Math.abs((button.current?.getBoundingClientRect().top ?? rest) - rest) > 24) close(false);
    };
    document.addEventListener("keydown", key);
    document.addEventListener("pointerdown", away);
    document.addEventListener("scroll", scroll, true);
    return () => { window.clearTimeout(settle); document.removeEventListener("keydown", key); document.removeEventListener("pointerdown", away); document.removeEventListener("scroll", scroll, true); };
  }, [open]);
  return <span className={css.wrap} data-tone={tone}>
    <button ref={button} type="button" className={css.button} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>Notes <span aria-hidden="true">ⓘ</span></button>
    {open && <div ref={panel} id={id} role="dialog" aria-label="Notes" tabIndex={-1} className={css.panel} style={place}>{children}</div>}
  </span>;
}
