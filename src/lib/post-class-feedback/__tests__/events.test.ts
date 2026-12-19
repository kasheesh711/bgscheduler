import { describe, expect, it } from "vitest";
import { toFeedbackEventEvidence, type PostClassActivityEventRow } from "../events";
import {
  deriveEventTimingEvidence,
  eventCoverageSpanFromRun,
  feedbackSubmitterRole,
  mergeEventCoverageWindows,
} from "../policy";

/**
 * Payloads below are verbatim shapes returned by
 * `GET /institutes/{id}/events?eventName=SessionFeedbackSubmittedEvent`.
 * `payload.session` carries only `id` and, for auto-submissions,
 * `autoSubmitted` — no scheduled times and no submission id.
 */
function row(overrides: Partial<PostClassActivityEventRow> = {}): PostClassActivityEventRow {
  return {
    rowId: "row-1",
    eventId: "6a64e6263bee74fa9cfaa2a8",
    eventTimestamp: new Date("2026-07-25T16:36:54.315Z"),
    actorWiseUserId: "696e2c4343579bbada233f6b",
    actorName: "Chidchanok (Linn) Saetiaw Online",
    actorRole: "TEACHER",
    payload: {
      user: { id: "696e2c4343579bbada233f6b" },
      class: { id: "6a237b9333b96be1dd368761" },
      institute: { id: "696e1f4d90102225641cc413" },
      session: { id: "6a2e7700ee8bb3ed37766a10" },
    },
    ...overrides,
  };
}

describe("toFeedbackEventEvidence", () => {
  it("reads autoSubmitted from payload.session, the path Wise actually uses", () => {
    const evidence = toFeedbackEventEvidence("session-1", row({
      actorWiseUserId: null,
      actorName: null,
      actorRole: null,
      payload: {
        class: { id: "class-1" },
        institute: { id: "institute-1" },
        session: { id: "session-1", autoSubmitted: true },
      },
    }));
    expect(evidence.autoSubmitted).toBe(true);
    expect(feedbackSubmitterRole(evidence)).toBe("AUTO");
  });

  it("leaves autoSubmitted null for a human submission that omits the flag", () => {
    const evidence = toFeedbackEventEvidence("session-1", row());
    expect(evidence.autoSubmitted).toBeNull();
    expect(feedbackSubmitterRole(evidence)).toBe("TEACHER");
  });

  it("carries the Wise actor role through so admin submissions stay distinguishable", () => {
    const evidence = toFeedbackEventEvidence("session-1", row({ actorRole: "ADMIN" }));
    expect(evidence.actorRole).toBe("ADMIN");
    expect(feedbackSubmitterRole(evidence)).toBe("ADMIN");
  });

  it("reports no submission id, because Wise never sends one on these events", () => {
    expect(toFeedbackEventEvidence("session-1", row()).submissionId).toBeNull();
  });

  it("still honours the legacy root-level autoSubmitted fallback", () => {
    const evidence = toFeedbackEventEvidence("session-1", row({
      payload: { autoSubmitted: true, session: { id: "session-1" } },
    }));
    expect(evidence.autoSubmitted).toBe(true);
  });
});

describe("activity-event evidence end to end", () => {
  const deadlineAt = new Date("2026-07-27T16:59:59.999Z");
  const coverageFrom = new Date("2026-03-31T00:00:00.000Z");

  it("an auto-submitted event never proves the tutor met the deadline", () => {
    const events = [toFeedbackEventEvidence("session-1", row({
      actorRole: null,
      payload: { session: { id: "session-1", autoSubmitted: true } },
    }))];
    const timing = deriveEventTimingEvidence({ events, deadlineAt, eventCoverageFrom: coverageFrom });
    expect(timing.status).toBe("late");
    expect(timing.submitterRoles).toEqual(["AUTO"]);
  });

  it("a tutor event before the deadline proves on_time", () => {
    const events = [toFeedbackEventEvidence("session-1", row())];
    const timing = deriveEventTimingEvidence({ events, deadlineAt, eventCoverageFrom: coverageFrom });
    expect(timing.status).toBe("on_time");
    expect(timing.source).toBe("activity_event");
  });
});

describe("event coverage windows (D-EVT-06)", () => {
  const coverageFrom = new Date("2026-03-31T00:00:00.000Z");
  const at = (iso: string) => new Date(iso);
  // The 2026-11-04 Wise /events outage: the store stops, so the gap must not mean "late".
  const windows = mergeEventCoverageWindows([
    { start: at("2026-07-31T23:00:00Z"), end: at("2026-11-04T06:32:27Z") },
    { start: at("2026-05-27T05:00:00Z"), end: at("2026-08-01T00:00:00Z") },
    { start: at("2026-12-12T00:00:00Z"), end: at("2026-12-30T00:00:00Z") },
  ]);

  it("merges overlapping run spans and keeps real holes", () => {
    expect(windows).toEqual([
      { start: at("2026-05-27T05:00:00Z"), end: at("2026-11-04T06:32:27Z") },
      { start: at("2026-12-12T00:00:00Z"), end: at("2026-12-30T00:00:00Z") },
    ]);
  });

  it("absence proves late only inside a window", () => {
    const late = deriveEventTimingEvidence({
      events: [], deadlineAt: at("2026-10-20T16:59:59Z"), eventCoverageFrom: coverageFrom, eventCoverageWindows: windows,
    });
    expect(late.status).toBe("late");

    // Inside the gap; and just after recovery, where the class (and any
    // submission) happened before the new window opened.
    for (const deadline of ["2026-11-10T16:59:59Z", "2026-12-13T16:59:59Z"]) {
      const timing = deriveEventTimingEvidence({
        events: [], deadlineAt: at(deadline), eventCoverageFrom: coverageFrom, eventCoverageWindows: windows,
      });
      expect(timing).toMatchObject({ status: "unknown", source: "none" });
    }

    const afterRecovery = deriveEventTimingEvidence({
      events: [], deadlineAt: at("2026-12-20T16:59:59Z"), eventCoverageFrom: coverageFrom, eventCoverageWindows: windows,
    });
    expect(afterRecovery.status).toBe("late");
  });

  it("an on-time tutor event still counts inside the gap", () => {
    const timing = deriveEventTimingEvidence({
      events: [toFeedbackEventEvidence("session-1", row())],
      deadlineAt: at("2026-11-10T16:59:59Z"),
      eventCoverageFrom: coverageFrom,
      eventCoverageWindows: windows,
    });
    expect(timing.status).toBe("on_time");
  });

  it("a page-1 crawl vouches for quiet time up to its start, capped at 3 h past the newest event", () => {
    const run = (startedAt: string, newest: string, startPage: string | null = null) =>
      eventCoverageSpanFromRun({ oldest: at("2026-10-20T10:00:00Z"), newest: at(newest), startedAt: at(startedAt), startPage });

    // Quiet evening: last event 16:20Z, the :02 run covers the 16:59:59Z deadline.
    expect(run("2026-10-20T17:02:10Z", "2026-10-20T16:20:00Z").end).toEqual(at("2026-10-20T17:00:10Z"));
    // Feed answers but stopped growing: coverage stops 3 h after the newest event.
    expect(run("2026-10-21T09:02:00Z", "2026-10-20T16:20:00Z").end).toEqual(at("2026-10-20T19:20:00Z"));
    // A deep crawl (startPage > 1) proves only what it saw.
    expect(run("2026-10-20T17:02:10Z", "2026-10-20T16:20:00Z", "40").end).toEqual(at("2026-10-20T16:20:00Z"));
  });
});
