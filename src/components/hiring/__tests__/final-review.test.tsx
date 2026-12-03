import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { withoutReason } from "../decision-words";
import { FinalReview, pickReason, rejectionWaits, reviewBlocks, sentNote, withReason } from "../final-review";

afterEach(() => { vi.useRealTimers(); });

it.each([
  [false, true, "Hiring is paused (Automation off)", "Ask Kevin to turn it on."],
  [true, false, "Hiring is paused (Messages off)", "Ask Kevin to turn it on."],
  [false, false, "Hiring is paused (Automation and Messages off)", "Ask Kevin to turn both on."],
] as const)("explains why sign-off is paused with automation %s and messages %s", (enabled, deliveryEnabled, pausedStatus, message) => {
  expect(reviewBlocks(true, { enabled, deliveryEnabled, bookingTestCandidateId: null }, "candidate"))
    .toEqual({ approveBlock: message, rejectBlock: message, pausedStatus });
});

it("puts a reason in front of the note and keeps the text she typed", () => {
  expect(withReason("", "Delivery")).toBe("Delivery");
  expect(withReason("Spoke too fast for Year 7", "Delivery")).toBe("Delivery: Spoke too fast for Year 7");
  // A second tap replaces the first reason, not her words.
  expect(withReason("Delivery", "English")).toBe("English");
  expect(withReason("Delivery: Spoke too fast", "English")).toBe("English: Spoke too fast");
  // Her own sentence that starts with a reason word is her text.
  expect(withReason("English is weak", "Conduct")).toBe("Conduct: English is weak");
  for (const label of ["Subject knowledge", "Delivery", "English", "Conduct"]) expect(withReason("", label).trim().length).toBeGreaterThanOrEqual(5);
});

it("keeps a reason pressed when she types after it, and swaps it on a second tap", () => {
  // Path 1: reason first, then her words. The tap leaves "English: ", so what she types stays behind the reason.
  expect(pickReason("", "English")).toBe("English: ");
  expect(pickReason("English: ", "Conduct")).toBe("Conduct: ");
  expect(pickReason("English: too weak for Year 7", "Conduct")).toBe("Conduct: too weak for Year 7");
  // Path 2: her words first, then a reason.
  expect(pickReason("Spoke too fast", "Delivery")).toBe("Delivery: Spoke too fast");
  // A reason with nothing after it is sent without the ": "; her own text is sent as typed.
  expect(sentNote("English: ")).toBe("English");
  expect(sentNote("English: too weak")).toBe("English: too weak");
  expect(sentNote("Other reason: late")).toBe("Other reason: late");
});

it("Other takes the reason off the note, so she must type; a reason after Other is a full note again", () => {
  // English, then Other: the note is empty, English is no longer the reason, and Reject waits for 5 characters.
  const afterOther = withoutReason(pickReason("", "English"));
  expect(afterOther).toBe("");
  expect(afterOther.trim().length).toBeLessThan(5);
  // Her own words stay when Other takes the reason off.
  expect(withoutReason("English: too weak for Year 7")).toBe("too weak for Year 7");
  // Other, then Delivery: one tap is a valid note again, and her words stay behind the new reason.
  expect(pickReason(afterOther, "Delivery")).toBe("Delivery: ");
  expect(pickReason(afterOther, "Delivery").trim().length).toBeGreaterThanOrEqual(5);
  expect(pickReason(withoutReason("English: too weak"), "Delivery")).toBe("Delivery: too weak");
  // The Other button is wired to that rule and shows as pressed.
  const source = readFileSync("src/components/hiring/final-review.tsx", "utf8");
  expect(source).toMatch(/aria-pressed=\{other && !reasonOf\(reason\)\}[^>]*\n\s*onClick=\{\(\) => \{ setOther\(true\); setReason\(withoutReason\); noteField\.current\?\.focus\(\); \}\}>Other</);
});

it("holds the rejection email words to the server rule: 18:00 Bangkok on the same day", () => {
  expect(rejectionWaits(new Date("2026-11-30T10:59:59Z"))).toBe(true); // 17:59 Bangkok
  expect(rejectionWaits(new Date("2026-11-30T11:00:00Z"))).toBe(false); // 18:00 Bangkok
  expect(rejectionWaits(new Date("2026-11-30T17:30:00Z"))).toBe(true); // 00:30 Bangkok, the next day
});

it("tells Gift what happens after her decision, with no system words", () => {
  const hired = renderToStaticMarkup(<FinalReview id="c1" signed="hired" />);
  expect(hired).toContain("Hired. The offer email is on its way to the candidate. To change it, ask Kevin.");
  // Said once.
  expect(hired.match(/Hired\./g)).toHaveLength(1);
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-30T08:00:00Z")); // 15:00 Bangkok
  expect(renderToStaticMarkup(<FinalReview id="c1" signed="rejected" />)).toContain("Rejected. The email goes to the candidate at 18:00 today. To change it, ask Kevin.");
  vi.setSystemTime(new Date("2026-11-30T12:00:00Z")); // 19:00 Bangkok
  expect(renderToStaticMarkup(<FinalReview id="c1" signed="rejected" />)).toContain("Rejected. The email is on its way to the candidate. To change it, ask Kevin.");
  expect(reviewBlocks(false, { enabled: true, deliveryEnabled: true, bookingTestCandidateId: null }, "c1").approveBlock).toBe("This works only on the live site.");
  // Every state of the screen: no "queued", no "sign-off", no countdown, and the one word pair.
  const source = readFileSync("src/components/hiring/final-review.tsx", "utf8");
  expect(source).not.toMatch(/queued|sign-off|more characters|Approve and send offer|Reject and inform/i);
  expect(source).toContain(">Hire</button>");
  // The two browser pop-ups stay (owner decision), with the buttons' words and the candidate's name.
  expect(source).toContain("window.confirm(`Hire ${who}? The offer email goes to the candidate now.`)");
  expect(source).toContain("window.confirm(`Reject ${who}? The rejection email goes to the candidate ${rejectWhen}.`)");
  expect(source).not.toMatch(/Approve this offer letter|Reject this application/);
  // Before the tap: who gets the email, when, and that it cannot be undone.
  expect(source).toContain("Emails the offer and a signing link to the candidate now. You cannot undo it.");
  expect(source).toContain("Emails a rejection to the candidate {rejectWhen}. You cannot undo it.");
  // An old packet or a pause shows its reason in the place of the decision: no button is drawn disabled without one.
  expect(source).toContain("The evidence changed. Ask Kevin to send a new packet.");
  expect(source).not.toMatch(/disabled aria-disabled="true"/);
  // Cancel keeps the typed note.
  expect(source).not.toContain('setReason("")');
});
