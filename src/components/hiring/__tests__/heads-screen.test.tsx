import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
import { RUBRIC_ITEMS } from "@/lib/hiring/marking-sheet";
import type { HiringData } from "../dashboard";
import { HeadsScreen } from "../role-screens";

// Monday 30 November 2026, 12:00 in Bangkok.
const NOW = new Date("2026-11-30T05:00:00.000Z");
const hours = (n: number) => new Date(NOW.getTime() + n * 3_600_000).toISOString();

const mock = (id: string, head: string, start: number, extra: object = {}) => ({
  id, kind: "mock", status: "confirmed", candidateId: `c-${id}`, interviewerKey: head, subjects: ["Mathematics"], visitId: null,
  startTime: hours(start), endTime: hours(start + 1), ...extra,
});
const person = (id: string, name: string, stage = "mock_booked") => ({ id: `c-${id}`, name, stage, visitSubject: "Mathematics", subjects: ["Mathematics"], resumeState: "pdf" });
const scored = (id: string) => ({
  bookingId: id, candidateId: `c-${id}`, subject: "Mathematics", source: "sheet", status: "done",
  rubric: { items: Object.fromEntries(RUBRIC_ITEMS.map((item) => [item, 8])), comments: "" },
});

function data(more: Partial<Record<keyof HiringData, unknown>>): HiringData {
  const bookings = (more.bookings ?? []) as { id: string }[];
  return {
    config: { interviewers: [{ canonicalKey: "Gift", subjects: ["Mathematics"], email: "" }, { canonicalKey: "Peat", subjects: ["Mathematics"], email: "" }], paperPassRules: [], resumeRetentionMonths: 6, enabled: true, deliveryEnabled: true },
    writeGate: true,
    tutors: [{ canonicalKey: "Gift", name: "Wanwisa (Gift) M", email: null }, { canonicalKey: "Peat", name: "Kru Peat", email: null }],
    finalReviewer: "Gift", reviewAccess: { hr: false, gift: true },
    bookings: [], candidates: [], library: [], headDecisions: [], decisions: [], mocks: [], paperChecks: [], reviewPackets: [],
    briefPaths: Object.fromEntries(bookings.map((b) => [b.id, `/hiring/brief/${b.id}`])),
    ...more,
  } as unknown as HiringData;
}
// The words she reads, with the no-break spaces as plain spaces.
const page = (d: HiringData, head: string) => renderToStaticMarkup(<HeadsScreen data={d} head={head} />).replace(/ /g, " ").replace(/&#x27;/g, "'");
const row = (html: string, name: string) => html.split("<li").find((part) => part.includes(name)) ?? "";
const said = (html: string, name: string) => row(html, name).replace(/<[^>]+>/g, "");
const verb = (html: string) => /data-verb=""[^>]*>([^<]+)</.exec(html)?.[1];

describe("HeadsScreen rows: when, who, what and one verb", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("Gift's final review says who said Hire, how long ago, and Decide", () => {
    const html = page(data({
      candidates: [person("r", "Reply Passed", "mock_done")],
      headDecisions: [{ candidateId: "c-r", bookingId: "old", decision: "hire", reason: "", head: "Kru Peat", draftProblem: null, at: hours(-72) }],
      reviewPackets: ["c-r"],
    }), "Gift");
    const review = row(html, "Reply Passed");
    // The age says what it counts: how long Kru Peat's Hire has waited for her.
    expect(said(html, "Reply Passed")).toContain("Waiting 3 days");
    expect(said(html, "Reply Passed")).toContain("Mathematics · Kru Peat says Hire");
    expect(verb(review)).toBe("Decide");
    expect(html).not.toMatch(/Review packet|Your decision|Yes from|Assessment tasks|Selected/);
  });

  it("a review Kevin has not made yet has no verb and says who acts", () => {
    const review = row(page(data({
      candidates: [person("r", "Reply Passed", "mock_done")],
      headDecisions: [{ candidateId: "c-r", bookingId: "old", decision: "hire", reason: "", head: "Kru Peat", draftProblem: null, at: hours(-5) }],
    }), "Gift"), "Reply Passed");
    expect(review).toContain("Kevin prepares the review");
    expect(review).toContain("Waiting 5 h");
    expect(verb(review)).toBeUndefined();
  });

  it("a ready review has no Decide while hiring is paused, and says who to ask", () => {
    const base = {
      candidates: [person("r", "Reply Passed", "mock_done")],
      headDecisions: [{ candidateId: "c-r", bookingId: "old", decision: "hire", reason: "", head: "Kru Peat", draftProblem: null, at: hours(-15) }],
      reviewPackets: ["c-r"],
    };
    const config = data({}).config;
    for (const off of [{ enabled: false }, { deliveryEnabled: false }, { enabled: false, deliveryEnabled: false }]) {
      const html = page(data({ ...base, config: { ...config, ...off } }), "Gift");
      expect(verb(row(html, "Reply Passed"))).toBeUndefined();
      expect(said(html, "Reply Passed")).toContain("Paused: ask Kevin");
      // The row stays where it was: under Final review, first to open.
      expect(html).toContain("Final review");
      expect(row(html, "Reply Passed")).toContain('data-urgent=""');
    }
    expect(said(page(data({ ...base, writeGate: false }), "Gift"), "Reply Passed")).toContain("Works only on the live site");
    // The one candidate the contract test allows can still be hired, so the row keeps its verb.
    const test = page(data({ ...base, config: { ...config, enabled: false, deliveryEnabled: false, bookingTestCandidateId: "c-r" } }), "Gift");
    expect(verb(row(test, "Reply Passed"))).toBe("Decide");
  });

  it("a paper to mark is under To do for every head; Gift's reviews keep their own heading", () => {
    const paper = (head: string) => ({ candidateId: "c-p", resultId: "res", subject: "Mathematics", head, percent: 67.5, path: "/hiring/paper-check/t", done: null, requestedAt: hours(-26) });
    const headings = (html: string) => [...html.matchAll(/<h2[^>]*>([^<]+)/g)].map((m) => m[1]);
    const peat = page(data({ candidates: [person("p", "Sample Joy")], paperChecks: [paper("Peat")] }), "Peat");
    const gift = page(data({
      candidates: [person("p", "Sample Joy"), person("r", "Reply Passed", "mock_done")], paperChecks: [paper("Gift")], reviewPackets: ["c-r"],
      headDecisions: [{ candidateId: "c-r", bookingId: "old", decision: "hire", reason: "", head: "Kru Peat", draftProblem: null, at: hours(-15) }],
    }), "Gift");
    expect(headings(peat)[0]).toBe("To do");
    expect(headings(gift).slice(0, 2)).toEqual(["To do", "Final review"]);
    expect(gift).not.toContain("Mocks and papers");
  });

  it("an ended mock keeps its day and time, then its age; with no scores it says Score, a scored one says Decide", () => {
    const html = page(data({
      bookings: [mock("a", "Peat", -3), mock("b", "Peat", -73), mock("c", "Peat", -30)],
      candidates: [person("a", "Sample Noi"), person("b", "Sample Mali"), person("c", "Sample Pim")],
      mocks: [scored("c")],
    }), "Peat");
    // The day and the whole time, start to end, are on a row that waits, with the age after them.
    expect(said(html, "Sample Noi")).toContain("Today · 09:00–10:00 · ended 2 h ago");
    expect(verb(row(html, "Sample Noi"))).toBe("Score");
    expect(said(html, "Sample Mali")).toContain("Fri 27 Nov · 11:00–12:00 · ended 3 days ago");
    expect(said(html, "Sample Pim")).toContain("Sun 29 Nov · 06:00–07:00 · ended 1 day ago");
    expect(verb(row(html, "Sample Pim"))).toBe("Decide");
    expect(row(html, "Sample Pim")).toContain("#recommendation");
    expect(html).toContain("Score and decide: ");
    expect(html).not.toMatch(/Score mock|Recommend/);
  });

  it("the next mock today says in how long, and Prepare; a mock under way says Score", () => {
    const next = page(data({ bookings: [mock("n", "Peat", 2)], candidates: [person("n", "Sample Vin")] }), "Peat");
    expect(said(next, "Sample Vin")).toContain("Today · 14:00–15:00");
    expect(said(next, "Sample Vin")).toContain("in 2 h");
    expect(verb(row(next, "Sample Vin"))).toBe("Prepare");
    const live = page(data({ bookings: [mock("n", "Peat", -0.25)], candidates: [person("n", "Sample Vin")] }), "Peat");
    expect(live).toContain("Mock now");
    expect(said(live, "Sample Vin")).toContain("now");
    expect(verb(row(live, "Sample Vin"))).toBe("Score");
  });

  it("keeps a booked candidate outside the recent list on the schedule and opens their brief for the head", () => {
    const d = data({ bookings: [mock("n", "Peat", 2)], assessmentCandidates: [person("n", "Sample Vin")] });
    vi.stubGlobal("window", { location: { search: "" }, localStorage: { getItem: () => null } });
    try {
      const schedule = renderToStaticMarkup(<HeadsScreen data={d} showSchedule onOpenRecord={vi.fn()} />);
      expect(schedule).toContain("Sample Vin");
      expect(row(page(d, "Peat"), "Sample Vin")).toContain('href="/hiring/brief/n"');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("the mocks ahead have one heading, and each row has its day and time", () => {
    const html = page(data({ bookings: [mock("n", "Peat", 50), mock("o", "Peat", 146)], candidates: [person("n", "Sample Vin"), person("o", "Sample Htoo")] }), "Peat");
    expect(html).toContain("Next mocks");
    expect(html).not.toContain("Coming up");
    expect(said(html, "Sample Vin")).toContain("Wed 2 Dec · 14:00–15:00");
    expect(verb(row(html, "Sample Vin"))).toBe("Prepare");
    expect(said(html, "Sample Htoo")).toContain("Sun 6 Dec · 14:00–15:00");
    expect(verb(row(html, "Sample Htoo"))).toBeUndefined();
  });

  it("a near-miss paper says Mark paper", () => {
    const html = page(data({
      candidates: [person("p", "Sample Joy")],
      paperChecks: [{ candidateId: "c-p", resultId: "res", subject: "Mathematics", head: "Peat", percent: 67.5, path: "/hiring/paper-check/t", done: null, requestedAt: hours(-26) }],
    }), "Peat");
    expect(said(html, "Sample Joy")).toContain("AI score 67.5%");
    expect(said(html, "Sample Joy")).toContain("1 day ago");
    // A request with no time on record shows no age, never "NaN".
    const undated = page(data({ candidates: [person("p", "Sample Joy")],
      paperChecks: [{ candidateId: "c-p", resultId: "res", subject: "Mathematics", head: "Peat", percent: 67.5, path: "/hiring/paper-check/t", done: null }] }), "Peat");
    expect(undated).not.toMatch(/NaN|ago/);
    expect(verb(row(html, "Sample Joy"))).toBe("Mark paper");
    expect(html).not.toContain("Re-mark");
  });

  it("the tags say Hire or Reject, and Hired or Rejected when Gift's own mock is final", () => {
    const bookings = [mock("y", "Peat", -50), mock("z", "Peat", -51)];
    const decisions = [
      { candidateId: "c-y", bookingId: "y", decision: "hire", reason: "", head: "Kru Peat", draftProblem: null, at: hours(-40) },
      { candidateId: "c-z", bookingId: "z", decision: "reject", reason: "", head: "Kru Peat", draftProblem: null, at: hours(-40) },
    ];
    const peat = page(data({ bookings, candidates: [person("y", "Sample Yes"), person("z", "Sample No")], headDecisions: decisions }), "Peat");
    expect(row(peat, "Sample Yes")).toMatch(/data-tone="hire">Hire</);
    expect(row(peat, "Sample No")).toMatch(/data-tone="reject">Reject</);
    expect(peat).not.toContain("Recommendation");
    const gift = page(data({
      bookings: bookings.map((b) => ({ ...b, interviewerKey: "Gift" })), headDecisions: decisions,
      candidates: [person("y", "Sample Yes", "hired"), person("z", "Sample No", "rejected")],
    }), "Gift");
    expect(row(gift, "Sample Yes")).toMatch(/data-tone="hire">Hired</);
    expect(row(gift, "Sample No")).toMatch(/data-tone="reject">Rejected</);
  });

  it("a row the head cannot finish alone says who acts, in plain words", () => {
    const html = page(data({
      bookings: [mock("m", "Peat", -3), mock("k", "Peat", -4)],
      briefPaths: { k: "/hiring/brief/k" },
      candidates: [person("m", "Sample Lost"), person("k", "Sample Lek")],
      mocks: [{ ...scored("k"), status: "marking" }],
    }), "Peat");
    expect(said(html, "Sample Lost")).toContain("Link ended with no scores: ask admin");
    expect(said(html, "Sample Lost")).toContain("Today · 09:00–10:00 · ended 2 h ago");
    expect(verb(row(html, "Sample Lost"))).toBeUndefined();
    expect(said(html, "Sample Lek")).toContain("Admin is checking the scores");
    expect(html).not.toMatch(/outcome missing|No brief yet|Brief closed|Admin checking scores/);
  });

  it("a staff preview keeps every row and its verb, with no link to the head's page", () => {
    const html = renderToStaticMarkup(<HeadsScreen head="Peat" readOnly data={data({ bookings: [mock("n", "Peat", 2), mock("a", "Peat", -3)], candidates: [person("n", "Sample Vin"), person("a", "Sample Noi")] })} />);
    expect(verb(row(html, "Sample Vin"))).toBe("Prepare");
    expect(verb(row(html, "Sample Noi"))).toBe("Score");
    expect(html).not.toContain("href=");
  });

  it("an empty list says in one line that nothing needs her", () => {
    const html = page(data({}), "Gift");
    expect(html).toContain("Nothing needs you now.");
    expect(html).toContain("No mock booked. New ones come by LINE.");
    expect(html).not.toContain("Nothing to do");
  });
});
