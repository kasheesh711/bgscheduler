/** Words that every Hire / Reject screen shares, so one thing has one name on all of them. */

/** One tap fills the reject note. "Other" only moves the cursor to the note. */
export const REJECT_REASONS = ["Subject knowledge", "Delivery", "English", "Conduct"] as const;
export const reasonOf = (note: string) => REJECT_REASONS.find((label) => note === label || note.startsWith(`${label}: `));

/** The note without a reason button's words: what "Other" leaves, so she writes her own reason. */
export function withoutReason(note: string) {
  const earlier = reasonOf(note);
  return (earlier ? note.slice(earlier.length + 2) : note).trim();
}

/** A reason button writes its words in front of the note. Text she typed stays; a reason from an earlier tap is replaced. */
export function withReason(note: string, label: string) {
  const earlier = reasonOf(note);
  const typed = (earlier ? note.slice(earlier.length + 2) : note).trim();
  return typed ? `${label}: ${typed}` : label;
}

/**
 * The server holds a rejection email until 18:00 Bangkok time on the same day, and sends it at once after 18:00
 * (rejectionSendAt in src/lib/hiring/decisions.ts, a server-only file). The same test here chooses the words she reads.
 */
export const rejectionWaits = (now = new Date()) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Bangkok", hour: "2-digit", hourCycle: "h23" })
  .formatToParts(now).find(({ type }) => type === "hour")?.value) < 18;
