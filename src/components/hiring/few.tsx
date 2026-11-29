import s from "./few.module.css";

/** A count under this many is marked "few", as on the funnel page. */
const FEW = 5;
/** Put it at the end of its clause: "… passed (few)." Nothing for zero. */
export const Few = ({ n, unit = "people" }: { n: number; unit?: string }) => n > 0 && n < FEW ? <> <span className={s.few} role="img" aria-label="(few: small sample)" title={`Fewer than 5 ${unit}`}>(few)</span></> : null;
