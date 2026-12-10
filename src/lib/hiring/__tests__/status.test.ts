import { describe, expect, it } from "vitest";
import { configSchema, type Stage } from "../model";
import { candidateExtras, holdNote, parseFormTimestamp, preScreenNote, preScreenStatus, visitText, workerWarning } from "../status";

const id = "c1";
const sent = new Date("2026-10-29T03:00:00Z");
const reminded = new Date("2026-11-01T03:00:00Z");
const job = (key: string, status = "sent", sentAt: Date | null = sent) => ({
  key,
  status,
  sentAt,
  workflowStage: "pre_screen" as string | null,
});
const candidate = (extra: Record<string, unknown> = {}) => ({
  id,
  stage: "pre_screen" as Stage,
  previouslyContacted: false,
  preScreen: null as { submittedAt: string } | null,
  ...extra,
});

describe("preScreenStatus", () => {
  it("is Not sent with no outbox row and no response", () => {
    expect(preScreenStatus(candidate({ stage: "new" }), [], false)).toEqual({
      status: "Not sent",
      sentAt: null,
      remindedAt: null,
      repliedAt: null,
    });
  });
  it("is Sent after the outbox receipt", () => {
    const result = preScreenStatus(candidate(), [job(`${id}:pre-screen`)], false);
    expect(result.status).toBe("Sent");
    expect(result.sentAt).toEqual(sent);
  });
  it("reads a sent time that came through JSON as text", () => {
    const result = preScreenStatus(candidate(), [job(`${id}:pre-screen`, "sent", sent.toISOString() as unknown as Date)], false);
    expect(result.sentAt).toEqual(sent);
  });
  it("is Reminded after a sent reminder", () => {
    const result = preScreenStatus(
      candidate(),
      [job(`${id}:pre-screen`), job(`${id}:pre-screen-reminder`, "sent", reminded)],
      false,
    );
    expect(result.status).toBe("Reminded");
    expect(result.sentAt).toEqual(sent);
    expect(result.remindedAt).toEqual(reminded);
  });
  it("ignores a reminder that is not sent", () => {
    const result = preScreenStatus(
      candidate(),
      [job(`${id}:pre-screen`), job(`${id}:pre-screen-reminder`, "pending", null)],
      false,
    );
    expect(result.status).toBe("Sent");
    expect(result.remindedAt).toBeNull();
  });
  it("is Replied whenever a response exists", () => {
    const result = preScreenStatus(
      candidate({ stage: "paper_invited", preScreen: { submittedAt: "31/10/2026, 5:00:00" } }),
      [job(`${id}:pre-screen`)],
      false,
    );
    expect(result.status).toBe("Replied");
    expect(result.repliedAt).toBe("31/10/2026, 5:00:00");
  });
  it("is Earlier contact with no app send and previouslyContacted", () => {
    expect(preScreenStatus(candidate({ stage: "new", previouslyContacted: true }), [], false).status).toBe("Earlier contact");
  });
  it("is Sent, not Earlier contact, when the app did send", () => {
    expect(preScreenStatus(candidate({ previouslyContacted: true }), [job(`${id}:pre-screen`)], false).status).toBe("Sent");
  });
  it("is No reply at stage no_reply and keeps the send time", () => {
    const result = preScreenStatus(candidate({ stage: "no_reply" }), [job(`${id}:pre-screen`)], false);
    expect(result.status).toBe("No reply");
    expect(result.sentAt).toEqual(sent);
  });
  it("is Queued when ready and not sent", () => {
    expect(preScreenStatus(candidate({ stage: "new" }), [], true).status).toBe("Queued");
  });
  it("is Queued while the pre-screen email waits in the outbox", () => {
    expect(preScreenStatus(candidate(), [job(`${id}:pre-screen`, "pending", null)], false).status).toBe("Queued");
  });
  it.each(["failed", "uncertain"])("stays Queued after a %s email, which may still reach the candidate", (status) => {
    expect(preScreenStatus(candidate(), [job(`${id}:pre-screen`, status, null)], false).status).toBe("Queued");
  });
  it("is not Queued from an outbox row whose workflow stage no longer matches the candidate", () => {
    const stale = { ...job(`${id}:pre-screen`, "pending", null), workflowStage: "pre_screen" };
    expect(preScreenStatus(candidate({ stage: "stopped" }), [stale], false).status).toBe("Not sent");
    expect(preScreenStatus(candidate({ stage: "stopped" }), [{ ...stale, status: "cancelled" }], false).status).toBe("Not sent");
    // Ready alone still gives Queued.
    expect(preScreenStatus(candidate({ stage: "new" }), [], true).status).toBe("Queued");
  });
});

describe("form timestamps", () => {
  it("reads the GMT Sheets serial returned for Aradhana's response", () => {
    expect(parseFormTimestamp("46335.31536583333")?.toISOString()).toBe("2026-11-09T07:34:07.608Z");
    for (const invalid of ["", "0", "-1", "Infinity", "1e400", "9999999999999999"])
      expect(parseFormTimestamp(invalid)).toBeNull();
  });
  it("reads d/m/yyyy, H:mm:ss as GMT and shows Bangkok time", () => {
    expect(parseFormTimestamp("31/10/2026, 18:30:05")?.toISOString()).toBe("2026-10-31T18:30:05.000Z");
    const note = preScreenNote(
      { status: "Replied", sentAt: sent, remindedAt: null, repliedAt: "31/10/2026, 18:30:05" },
      true,
    );
    expect(note).toBe("Sent 29 Oct, 10:00 · replied 1 Nov, 01:30");
  });
  it("starts the note with a capital when there is no send time", () => {
    expect(preScreenNote({ status: "Replied", sentAt: null, remindedAt: null, repliedAt: "31/10/2026, 18:30:05" })).toBe("Replied 1 Nov");
  });
  it("shows the booking page's ISO reply time in Bangkok time", () => {
    expect(preScreenNote({ status: "Replied", sentAt: sent, remindedAt: null, repliedAt: "2026-10-31T18:30:05.000Z" }, true))
      .toBe("Sent 29 Oct, 10:00 · replied 1 Nov, 01:30");
  });
  it("returns null for text it cannot read", () => {
    expect(parseFormTimestamp("last week")).toBeNull();
    expect(preScreenNote({ status: "Replied", sentAt: null, remindedAt: null, repliedAt: "last week" })).toBe("Replied");
  });
});

describe("candidateExtras visit", () => {
  const now = new Date("2026-11-04T05:00:00Z");
  const person = { id: "a", stage: "onsite_booked" as const, previouslyContacted: false, preScreen: null };
  const visit = (kind: "paper" | "mock", start: string, end: string, status = "confirmed") => ({
    candidateId: "a",
    kind,
    status,
    startTime: start,
    endTime: end,
    visitId: "v1",
  });
  const extras = (bookings: Parameters<typeof candidateExtras>[2]) => candidateExtras([person], [], bookings, new Set(), now).get("a")!;
  it("shows a current visit by its exam time, and labels it a visit", () => {
    const shown = extras([
      visit("paper", "2026-11-05T03:00:00Z", "2026-11-05T05:00:00Z"),
      visit("mock", "2026-11-05T05:00:00Z", "2026-11-05T06:00:00Z"),
    ]).visit!;
    expect(shown.startTime).toBe("2026-11-05T03:00:00Z");
    expect(visitText(shown)).toBe("Visit · 5 Nov, 10:00");
  });
  it("says a time can change only while a confirmed test or mock teaching is still ahead", () => {
    const paper = visit("paper", "2026-11-04T03:00:00Z", "2026-11-04T06:00:00Z");
    // The test has started (now is 12:00): the mock teaching later that day is still ahead.
    expect(extras([paper, visit("mock", "2026-11-04T07:00:00Z", "2026-11-04T08:00:00Z")]).visitAhead).toBe(true);
    expect(extras([paper]).visitAhead).toBe(false);
    expect(extras([visit("mock", "2026-11-05T05:00:00Z", "2026-11-05T06:00:00Z", "cancelled")]).visitAhead).toBe(false);
    // An old-flow booking in the past still shows, and has nothing to change.
    expect(extras([{ candidateId: "a", kind: "mock" as const, status: "confirmed", startTime: "2026-10-01T05:00:00Z" }]).visitAhead).toBe(false);
  });
  it("drops a visit that has ended or was cancelled, and keeps an old-flow booking as today", () => {
    expect(extras([visit("mock", "2026-11-03T05:00:00Z", "2026-11-03T06:00:00Z")]).visit).toBeNull();
    expect(extras([visit("mock", "2026-11-05T05:00:00Z", "2026-11-05T06:00:00Z", "cancelled")]).visit).toBeNull();
    const old = { candidateId: "a", kind: "mock" as const, status: "confirmed", startTime: "2026-10-01T05:00:00Z" };
    expect(extras([old]).visit).toEqual(old);
    expect(extras([old]).visitFacts).toEqual([]);
  });
  const full = (kind: "paper" | "mock", start: string, end: string) => ({
    ...visit(kind, start, end),
    interviewerKey: kind === "mock" ? "Peat" : null,
    subjects: ["Mathematics"],
  });
  it("gives the exam time, mock time, head, subject and status from the visit's two rows", () => {
    const facts = extras([
      full("paper", "2026-11-05T03:00:00Z", "2026-11-05T05:00:00Z"),
      full("mock", "2026-11-05T05:00:00Z", "2026-11-05T06:00:00Z"),
    ]).visitFacts;
    expect(facts).toEqual([
      ["Exam", "5 Nov, 10:00"],
      ["Mock", "5 Nov, 12:00"],
      ["Head", "Peat"],
      ["Subject", "Mathematics"],
      ["Status", "Confirmed"],
    ]);
  });
  it("still shows the exam time after the exam has ended", () => {
    const facts = extras([
      full("paper", "2026-11-04T02:00:00Z", "2026-11-04T04:00:00Z"),
      full("mock", "2026-11-04T04:00:00Z", "2026-11-04T06:00:00Z"),
    ]).visitFacts;
    expect(facts[0]).toEqual(["Exam", "4 Nov, 09:00"]);
    expect(facts[1]).toEqual(["Mock", "4 Nov, 11:00"]);
  });
});

describe("holdNote", () => {
  const config = configSchema.parse({ preScreenThreshold: null, callThreshold: null });
  const asEntry = (extra: Record<string, unknown> = {}) => ({
    id: "a",
    stage: "new" as Stage,
    email: "a@example.com",
    previouslyContacted: false,
    workRightsAnswer: "I have permanent work rights with no restrictions",
    profileAssessment: assessment("Physics"),
    universityAssessment: null,
    preScreen: null,
    preScreenAssessment: null,
    ...extra,
  });
  function assessment(subject: string, degree: "met" | "not_met" = "met") {
    return {
      criteria: (["degree", "subject", "curriculum", "teaching", "english"] as const).map((id) => ({
        id,
        result: id === "degree" ? degree : ("met" as const),
        evidence: "q",
        reason: "r",
      })),
      subjects: [{ subject, evidence: "q", relevant: true }],
      universities: [],
      summary: "",
    } as never;
  }
  const open = { ...config, profileThreshold: 0 };
  const form = {
    degree: "Bachelor's",
    subjects: "Physics",
    english: "Advanced (C1)",
    englishEvidence: "",
    availability: "Saturday, weekdays after 15:00",
    portfolio: "",
  } as never;
  const passing = {
    ...open,
    preScreenThreshold: 50,
    interviewers: [{ canonicalKey: "Peat", email: "peat@example.com", subjects: ["Physics" as const] }],
  } as never as typeof open;

  it("shows the queue position and the limit that holds a candidate", () => {
    const note = holdNote(asEntry(), { funnel: "pre_screen", state: "held", position: 3, limit: "perDay", subject: "Physics" }, open)!;
    expect(note.short).toBe("Queue 3 · daily limit 5");
    expect(note.long).toContain("Raise the daily limit in Rules and setup.");
    const subject = holdNote(asEntry(), { funnel: "pre_screen", state: "held", position: 1, limit: "perSubject", subject: "Physics" }, open)!;
    expect(subject.short).toBe("Queue 1 · Physics limit 3");
    const onsite = holdNote(asEntry({ stage: "pre_screen" }), { funnel: "onsite", state: "held", position: 2, limit: "unbooked", subject: "Physics" }, open)!;
    expect(onsite.short).toBe("Onsite queue 2 · not-booked limit 2");
    const missing = holdNote(asEntry(), { funnel: "onsite", state: "held", position: 4, limit: "perDay", subject: "Physics" }, open)!;
    expect(missing.short).toBe("Onsite queue 4 · daily limit");
    expect(missing.long).toContain("Raise the daily limit in Rules and setup.");
  });

  it("says a released row is next to send", () => {
    expect(holdNote(asEntry(), { funnel: "pre_screen", state: "next", position: 0, limit: null, subject: "Physics" }, open)!.short).toBe("Next to send");
  });

  it("gives the reason a new candidate is held by a setting, short in the column and in full for the panel", () => {
    const word = (e: Record<string, unknown>, c = open) => holdNote(asEntry(e), undefined, c)!;
    expect(word({ workRightsAnswer: "I am a long term / permanent resident" }).short).toBe("Work-rights answer not accepted");
    expect(word({}, { ...open, subjectPriority: open.subjectPriority.map((p) => ({ ...p, hiring: false })) }).short).toBe("Subject not hiring");
    expect(word({}, { ...open, profileThreshold: 100 }).short).toBe("Below profile threshold");
    expect(word({ profileAssessment: null }).short).toBe("Not scored");
    expect(word({ email: null }).short).toBe("No usable email");
    const several = word({ workRightsAnswer: null, email: null });
    expect(several.long).toEqual(expect.arrayContaining(["The work-rights answer is missing or not accepted.", "There is no usable email."]));
    expect(several.short).toBe("Work-rights answer not accepted +1");
  });

  it("shows nothing for a candidate who can go ahead, or one past the form", () => {
    expect(holdNote(asEntry(), undefined, open)).toBeNull();
    expect(holdNote(asEntry({ stage: "review" }), undefined, open)).toBeNull();
    expect(holdNote(asEntry({ stage: "stopped" }), undefined, open)).toBeNull();
  });

  it("says a strong profile waits for HR's call, after any reason a call cannot fix", () => {
    expect(holdNote(asEntry(), undefined, { ...open, callThreshold: 0 })).toEqual({
      short: "Waiting for a call",
      long: ["HR must call this candidate before the form can go."],
    });
    expect(holdNote(asEntry({ email: null }), undefined, { ...open, callThreshold: 0 })!.short).toBe("No usable email +1");
  });

  it("says a scored reply waits for a pass score, for the onsite step only", () => {
    const replied = asEntry({ stage: "pre_screen", preScreen: form, preScreenAssessment: assessment("Physics") });
    expect(holdNote(replied, undefined, config)!.short).toBe("Needs a pass score");
    expect(holdNote(replied, undefined, passing)).toBeNull();
    expect(holdNote(asEntry(), undefined, open)).toBeNull();
  });

  it("says why a reply waits for a setting: the subject is not hiring, or it has no head", () => {
    const replied = asEntry({ stage: "no_reply", preScreen: form, preScreenAssessment: assessment("Physics") });
    const closed = { ...passing, subjectPriority: passing.subjectPriority.map((p) => ({ ...p, hiring: false })) };
    const noHead = holdNote(replied, undefined, { ...passing, interviewers: [] })!;
    expect(noHead.short).toBe("No head for this subject");
    expect(noHead.long.join(" ")).toContain("Physics");
    const notHiring = holdNote(replied, undefined, closed)!;
    expect(notHiring.short).toBe("Subject not hiring");
    expect(notHiring.long.join(" ")).toContain("Physics");
    // A queue entry wins, and a person's review stage shows no such note.
    expect(holdNote(replied, { funnel: "onsite", state: "next", position: 0, limit: null, subject: "Physics" }, closed)!.short).toBe("Next to send");
    expect(holdNote({ ...replied, stage: "review" }, undefined, closed)).toBeNull();
  });
});

describe("workerWarning", () => {
  const now = new Date("2026-11-02T10:00:00Z");
  it("warns when automation is on and the last run is over 60 minutes old", () => {
    expect(workerWarning(true, new Date("2026-11-02T08:59:00Z"), now)).toMatch(/last ran 61 minutes ago/);
    expect(workerWarning(true, new Date("2026-11-02T06:00:00Z"), now)).toMatch(/4 hours/);
    expect(workerWarning(true, new Date("2026-10-30T10:00:00Z"), now)).toMatch(/3 days/);
  });
  it("is quiet at exactly 60 minutes, when automation is off, or for a recent run", () => {
    expect(workerWarning(true, new Date("2026-11-02T09:00:00Z"), now)).toBeNull();
    expect(workerWarning(true, new Date("2026-11-02T09:45:00Z"), now)).toBeNull();
    expect(workerWarning(false, new Date("2026-10-01T00:00:00Z"), now)).toBeNull();
  });
  it("warns when automation is on and the worker has never run", () => {
    expect(workerWarning(true, null, now)).toMatch(/has not run/);
    expect(workerWarning(false, null, now)).toBeNull();
  });
  it("reads the time from a string, as the dashboard JSON gives it", () => {
    expect(workerWarning(true, "2026-11-02T06:00:00.000Z", now)).toMatch(/4 hours/);
  });
});
