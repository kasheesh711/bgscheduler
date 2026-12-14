import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  businessDates,
  configSchema,
  DEFAULT_WEIGHTS,
  parseSeekFolderCounts,
  stageSchema,
  tokenKindSchema,
  subscriptionAuthSchema,
  type PreScreen,
} from "../model";
import { bookingToken, readBookingToken } from "../tokens";
import { beginOnboardingLine, readOnboardingLineSession, verifyOnboardingLine } from "../onboarding-line";
import {
  availabilityFraction,
  degreeEligible,
  englishLevel,
  hardStops,
  visitSubject,
  preScreenAssessmentSchema,
  preScreenPoints,
  profileScore,
  workRightsPenalty,
  topHiringSubject,
  assessmentSchema,
  assessmentOutputSchema,
  preScreenOutputSchema,
  assessWithBriefs,
  assessWithEvidence,
  briefOutputSchema,
  briefProblem,
  validateBriefs,
  validateAssessment,
  BRIEF_SYSTEM,
  validatePreScreenAssessment,
  workRightsAccepted,
  PRE_SCREEN_SYSTEM,
  ASSESSMENT_SYSTEM,
  type Assessment,
} from "../scoring";
import { profileGate } from "../insights";
import { indexedSlotAvailable } from "../availability";
import type { IndexedTutorGroup } from "@/lib/search/index";
import { redactProfile } from "../../../../scripts/hiring-seek";

const assessment: Assessment = {
  criteria: (
    ["degree", "subject", "curriculum", "teaching", "english"] as const
  ).map((id) => ({
    id,
    result: id === "curriculum" ? "unknown" : "met",
    evidence: id === "curriculum" ? "" : id,
    reason: "Source evidence",
  })),
  subjects: [
    { subject: "Mathematics", evidence: "Mathematics", relevant: true },
  ],
  universities: [],
  summary: "Evidence reviewed",
};
const words = (n: number) => Array.from({ length: n }, (_, i) => `w${i}`).join(" ");
const briefsOf = (text: string) => ({ degree: text, subject: text, curriculum: text, teaching: text, english: text });
const pre: PreScreen = {
  sourceRow: 2,
  submittedAt: "2026-10-30",
  degree: "Bachelor's, Master's",
  field: "Mathematics",
  subjects: "Mathematics",
  curricula: "IGCSE",
  yearGroups: "Year 10",
  english: "Native",
  englishEvidence: "CEFR C2",
  experience: "5+ years",
  portfolio: "",
  availability:
    "Weekday Afternoon (12:00-17:00), Weekend Morning (before 12:00)",
  weeklyHours: "20",
  motivation: "Teaching",
  teachingApproach: "Check understanding",
};

describe("hiring decision boundaries", () => {
  it("removes PDF null bytes without losing the surrounding profile evidence", () => {
    expect(
      redactProfile("Example Tutor\nMathematics\0 teacher\nภาษาไทย", "Example Tutor"),
    ).toBe("[candidate]\nMathematics teacher\nภาษาไทย");
  });
  it("reads total folder counts rather than new counts and refuses incomplete source coverage", () => {
    const labels = [
      "Inbox\n331 New\n1,362",
      "Prescreen\n45",
      "Shortlist\n72",
      "Interview\n0",
      "Offer\n0",
      "Accept\n0",
      "Not Suitable\n158",
    ];
    expect(parseSeekFolderCounts(labels)[0]).toEqual({
      status: "Inbox",
      count: 1362,
    });
    expect(parseSeekFolderCounts(labels)[3].count).toBe(0);
    expect(
      parseSeekFolderCounts(
        labels.map((value) => value.replaceAll("\n", "")),
      )[0].count,
    ).toBe(1362);
    expect(() => parseSeekFolderCounts(labels.slice(1))).toThrow(/counts/);
  });
  it("accepts only a signed-in Claude subscription for automatic scoring", () => {
    expect(
      subscriptionAuthSchema.safeParse({
        loggedIn: true,
        authMethod: "claude.ai",
        subscriptionType: "max",
      }).success,
    ).toBe(true);
    expect(
      subscriptionAuthSchema.safeParse({
        loggedIn: true,
        authMethod: "api_key",
      }).success,
    ).toBe(false);
    expect(
      subscriptionAuthSchema.safeParse({
        loggedIn: false,
        authMethod: "claude.ai",
        subscriptionType: "max",
      }).success,
    ).toBe(false);
  });
  it("uses the user's editable weights and refuses weights that do not total 100", () => {
    expect(profileScore(assessment, DEFAULT_WEIGHTS)).toBe(60);
    const changed = {
      degree: 10,
      subject: 10,
      curriculum: 50,
      teaching: 10,
      english: 20,
    };
    expect(profileScore(assessment, changed)).toBe(50);
    // The work-rights points come off the total, and the score stops at 0.
    const penalties = configSchema.parse({ workRightsPenalties: [{ answer: "Temporary  Visa", points: 10 }] });
    expect(workRightsPenalty("temporary visa", penalties)).toBe(10);
    expect(workRightsPenalty("other", penalties)).toBe(0);
    expect(workRightsPenalty(null, penalties)).toBe(0);
    expect(profileScore(assessment, DEFAULT_WEIGHTS, 0, 10)).toBe(50);
    expect(profileScore(assessment, DEFAULT_WEIGHTS, 0, 100)).toBe(0);
    expect(
      configSchema.safeParse({
        profileWeights: { ...DEFAULT_WEIGHTS, english: 19 },
      }).success,
    ).toBe(false);
  });
  it("parses a stored config without the new keys", () => {
    const c = configSchema.parse({});
    expect(c.onsiteLimits).toEqual({ perWeek: 3, unbooked: 2, perHeadPerWeek: 2, perSubject: 2 });
    expect(c.preScreenLimits).toEqual({ perDay: 5, perWeek: 15, waiting: 15, perSubject: 3 });
    expect(c.preScreenThreshold).toBeNull();
    expect(c.acceptedWorkRights).toEqual(["I have permanent work rights with no restrictions"]);
    expect(c.seenWorkRights).toEqual([]);
    expect(c.subjectPriority[0]).toEqual({ subject: "Mathematics", hiring: true });
    expect([c.visitStartMinute, c.visitEndMinute, c.resumeRetentionMonths]).toEqual([600, 960, 12]);
    expect(c.preScreenFollowUp).toEqual({ remindDays: 3, expireDays: 7 });
    expect(c.onsiteFollowUp).toEqual({ remindDays: 3, expireDays: 7 });
  });
  it("refuses pre-screen weights that do not total 100", () => {
    const w = configSchema.parse({}).preScreenWeights;
    expect(Object.values(w).reduce((n, v) => n + v, 0)).toBe(100);
    expect(configSchema.safeParse({ preScreenWeights: { ...w, degree: 11 } }).success).toBe(false);
    expect(configSchema.safeParse({ preScreenThreshold: 101 }).success).toBe(false);
  });
  it("knows the visit stages and token kind", () => {
    for (const s of ["onsite_invited", "onsite_booked", "no_reply", "no_booking"]) expect(stageSchema.safeParse(s).success).toBe(true);
    expect(stageSchema.safeParse("nope").success).toBe(false);
    expect(tokenKindSchema.parse("visit")).toBe("visit");
  });
  it("new assessments need briefs; stored rows without them still parse", () => {
    const ids = ["degree", "subject", "curriculum", "teaching", "english"];
    const briefed = {
      schools: [],
      ...assessment,
      briefSummary: "The tutor holds a maths degree.",
      criteria: assessment.criteria.map((c) => ({ ...c, brief: "Short line." })),
    };
    // A stored row has no briefs and must parse, unchanged.
    expect(assessmentSchema.safeParse(assessment).success).toBe(true);
    expect(validateAssessment(assessment, "degree subject teaching english Mathematics")).toEqual(assessment);
    // The model's schema asks for them; its output without them does not parse.
    expect(assessmentOutputSchema.safeParse(assessment).success).toBe(false);
    expect(assessmentOutputSchema.safeParse(briefed).success).toBe(true);
    const json = JSON.stringify(z.toJSONSchema(assessmentOutputSchema, { target: "draft-07" }));
    expect(json).toMatch(/briefSummary/);
    expect(json).toMatch(/"brief"/);
    // A stored row that has them keeps them.
    const kept = validateAssessment(briefed, "degree subject teaching english Mathematics");
    expect(kept.briefSummary).toBe(briefed.briefSummary);
    expect(kept.criteria.map((c) => c.brief)).toEqual(ids.map(() => "Short line."));
    // Briefs in model output are checked against the limits, and a missing one is a problem.
    expect(briefProblem(briefed)).toBeNull();
    expect(briefProblem(assessment)).toMatch(/briefSummary is missing/);
    expect(briefProblem({ ...briefed, briefSummary: words(26) })).toMatch(/briefSummary has 26 words\. The limit is 25/);
    expect(briefProblem({ ...briefed, criteria: briefed.criteria.map((c, i) => (i === 1 ? { ...c, brief: words(16) } : c)) })).toMatch(/subject has 16 words\. The limit is 15/);
  });
  it("refuses a summary over 25 words or a brief over 15 words", () => {
    expect(() => validateBriefs({ briefSummary: words(26), briefs: briefsOf(words(3)) })).toThrow(/briefSummary has 26 words/);
    expect(() => validateBriefs({ briefSummary: words(3), briefs: { ...briefsOf(words(3)), english: words(16) } })).toThrow(/english has 16 words/);
    expect(() => validateBriefs({ briefSummary: words(3), briefs: { ...briefsOf(words(3)), degree: "" } })).toThrow(/degree is missing/);
    expect(() => validateBriefs({ briefSummary: words(3), briefs: { degree: words(3) } })).toThrow();
    // Extra spaces and new lines do not add words.
    expect(() => validateBriefs({ briefSummary: `  ${words(25).replace(/ /g, " \n ")}  `, briefs: briefsOf(words(15)) })).not.toThrow();
  });
  it("accepts text at exactly the limits", () => {
    const out = validateBriefs({ briefSummary: words(25), briefs: { ...briefsOf(words(15)), written: words(15) } });
    expect(out.briefSummary.split(" ")).toHaveLength(25);
    expect(out.briefs.written).toBe(words(15));
    expect(briefOutputSchema.safeParse({ briefSummary: words(1), briefs: briefsOf(words(1)) }).success).toBe(true);
  });
  it("asks for briefs in the same call, retries a violation with the exact count, then keeps the assessment without briefs", async () => {
    const good = { ...assessment, briefSummary: words(5), criteria: assessment.criteria.map((c) => ({ ...c, brief: words(5) })) };
    const long = { ...good, briefSummary: words(31) };
    const feedbacks: string[] = [];
    const answers = [long, good];
    const fixed = await assessWithBriefs(async (feedback) => {
      feedbacks.push(feedback);
      return answers.shift();
    });
    expect(fixed).toEqual(good);
    expect(feedbacks[0]).toBe("");
    expect(feedbacks[1]).toMatch(/briefSummary has 31 words\. The limit is 25/);
    expect(feedbacks[1]).toMatch(/not source evidence/);
    // Three retries after the first call, then the briefs are dropped and nothing else changes.
    let calls = 0;
    const kept = (await assessWithBriefs(async () => (calls++, long))) as Record<string, unknown>;
    expect(calls).toBe(4);
    expect(kept).toEqual(assessment);
    expect("briefSummary" in kept).toBe(false);
    expect((kept.criteria as object[]).some((c) => "brief" in c)).toBe(false);
    // An answer with no briefs at all is a violation too, not a pass.
    calls = 0;
    expect(await assessWithBriefs(async () => (calls++, assessment))).toEqual(assessment);
    expect(calls).toBe(4);
  });
  it("retries quote wrappers with validation feedback and retains valid evidence", async () => {
    const source = "degree subject curriculum teaching english Mathematics";
    const bad = { ...assessment, criteria: assessment.criteria.map((c, i) => i ? c : { ...c, evidence: '\"degree\"' }) };
    const feedbacks: string[] = [];
    const failures: unknown[] = [];
    const value = await assessWithEvidence(async (feedback, attempt) => {
      feedbacks.push(feedback);
      return attempt === 1 ? bad : assessment;
    }, value => validateAssessment(value, source), async (error, value, attempt) => {
      failures.push({ error: error.message, value, attempt });
    });
    expect(value).toEqual(assessment);
    expect(feedbacks).toHaveLength(2);
    expect(feedbacks[1]).toContain("Assessment evidence does not occur in the source.");
    expect(failures).toEqual([{ error: "Assessment evidence does not occur in the source.", value: bad, attempt: 1 }]);
  });
  it("bounds invalid-evidence retries and never accepts the invalid final answer", async () => {
    const bad = { ...assessment, criteria: assessment.criteria.map(c => ({ ...c, evidence: "invented" })) };
    const failures: number[] = [];
    const value = await assessWithEvidence(async () => bad,
      value => validateAssessment(value, "original source"),
      async (_error, _value, attempt) => { failures.push(attempt); });
    expect(failures).toEqual([1, 2, 3]);
    expect(() => validateAssessment(value, "original source")).toThrow();
  });
  it("does not throw on a broken criterion entry: validation then holds that one candidate", async () => {
    const broken = { ...assessment, criteria: [null, ...assessment.criteria.slice(1)] };
    const kept = await assessWithBriefs(async () => broken);
    expect(kept).toEqual(broken);
    expect(() => validateAssessment(kept, "degree subject teaching english Mathematics")).toThrow();
  });
  it("tells the model to write short STE lines, and the rewrite prompt forbids new facts and quotes", () => {
    expect(ASSESSMENT_SYSTEM).toMatch(/briefSummary/);
    expect(ASSESSMENT_SYSTEM).toMatch(/25 words/);
    expect(ASSESSMENT_SYSTEM).toMatch(/15 words/);
    expect(BRIEF_SYSTEM).toMatch(/ASD-STE100/);
    expect(BRIEF_SYSTEM).toMatch(/active voice/);
    expect(BRIEF_SYSTEM).toMatch(/no new fact|Add no new fact/i);
    expect(BRIEF_SYSTEM).toMatch(/quotes/);
    expect(BRIEF_SYSTEM).toMatch(/25 words/);
    expect(BRIEF_SYSTEM).toMatch(/15 words/);
  });
  it("requires exact source evidence and rejects duplicate criteria", () => {
    const source = "degree subject teaching english Mathematics";
    expect(validateAssessment(assessment, source)).toEqual(assessment);
    expect(() =>
      validateAssessment(
        {
          ...assessment,
          summary: "Valid",
          subjects: [
            {
              subject: "Physics",
              relevant: true,
              evidence: "invented evidence",
            },
          ],
        },
        source,
      ),
    ).toThrow(/source/);
    expect(() =>
      validateAssessment(
        { ...assessment, criteria: Array(5).fill(assessment.criteria[0]) },
        source,
      ),
    ).toThrow(/duplicate/);
  });
  it("accepts combined degrees and handles Native without inventing a CEFR level", () => {
    expect(degreeEligible("Bachelor's, Master's")).toBe(true);
    expect(degreeEligible("Below Bachelor's")).toBe(false);
    expect(englishLevel("Native", "")).toBe(5);
    expect(englishLevel("Native", "CEFR C2")).toBe(5);
  });
  it("adds the weekend days for the test, and they do not use up the five business dates", () => {
    // Saturday 31 Oct 2026, 06:00 Bangkok.
    const dates = businessDates(new Date("2026-10-30T23:00:00Z"), ["2026-11-03"], 5, true);
    expect(dates).toEqual(["2026-11-01", "2026-11-02", "2026-11-04", "2026-11-05", "2026-11-06", "2026-11-07", "2026-11-08", "2026-11-09"]);
  });
  it("returns the next whole Bangkok business days (four weeks by default) and respects closures", () => {
    const all = businessDates(new Date("2026-10-30T23:00:00Z"));
    expect(all).toHaveLength(20);
    expect(all.at(-1)).toBe("2026-11-27");
    expect(businessDates(new Date("2026-10-30T23:00:00Z"), [], 5)).toEqual([
      "2026-11-02",
      "2026-11-03",
      "2026-11-04",
      "2026-11-05",
      "2026-11-06",
    ]);
    expect(
      businessDates(new Date("2026-10-30T23:00:00Z"), ["2026-11-03"], 5),
    ).toEqual([
      "2026-11-02",
      "2026-11-04",
      "2026-11-05",
      "2026-11-06",
      "2026-11-09",
    ]);
  });
  it("rejects tampered and expired booking capabilities", () => {
    const now = new Date("2026-10-31T00:00:00Z"),
      expiry = new Date("2026-11-02T00:00:00Z");
    const token = bookingToken(
      "00000000-0000-4000-8000-000000000001",
      "mock",
      expiry,
      "test-secret",
    );
    expect(token).toHaveLength(50);
    expect(() => bookingToken("not-a-uuid", "mock", expiry, "test-secret")).toThrow();
    // Short links store the kind's position, so links already sent need this order (append only).
    expect(tokenKindSchema.options).toEqual(["paper", "mock", "visit", "paper-visit", "two-day", "brief", "call", "contract", "onboarding", "paper-check", "retest", "staff-interview", "contact", "staff-contact", "attendance", "staff-attendance"]);
    expect(readBookingToken(token, now, "test-secret")).toEqual({
      id: "00000000-0000-4000-8000-000000000001", kind: "mock", exp: expiry.getTime() / 1000,
    });
    expect(readBookingToken(bookingToken("00000000-0000-4000-8000-000000000001", "paper-check", expiry, "test-secret"), now, "test-secret").kind).toBe("paper-check");
    const flipped = token.slice(0, 5) + (token[5] === "A" ? "B" : "A") + token.slice(6);
    expect(() => readBookingToken(flipped, now, "test-secret")).toThrow();
    // A link sent before 25 Nov 2026 (payload.signature) still opens until it expires.
    const payload = Buffer.from(JSON.stringify({ id: "00000000-0000-4000-8000-000000000001", kind: "brief", exp: expiry.getTime() / 1000 })).toString("base64url");
    const old = `${payload}.${createHmac("sha256", "test-secret").update(payload).digest("base64url")}`;
    expect(readBookingToken(old, now, "test-secret").kind).toBe("brief");
    expect(() => readBookingToken(old, expiry, "test-secret")).toThrow();
    expect(() => readBookingToken(token + "x", now, "test-secret")).toThrow();
    expect(() => readBookingToken(token, expiry, "test-secret")).toThrow();
    expect(() => readBookingToken(token, now, "wrong-secret")).toThrow();
  });
  it("needs complete leave coverage and no dated clash, but no Wise working hours", () => {
    const group: IndexedTutorGroup = {
      id: "g",
      canonicalKey: "Peat",
      displayName: "Peat",
      supportedModes: ["onsite"],
      qualifications: [],
      wiseRecords: [],
      availabilityWindows: [
        {
          weekday: 1,
          startMinute: 600,
          endMinute: 960,
          modality: "onsite",
          wiseTeacherId: "w",
        },
      ],
      leaves: [],
      leavesCompleteThrough: new Date("2026-11-10"),
      sessionBlocks: [],
      dataIssues: [],
    };
    expect(indexedSlotAvailable(group, "2026-11-02", 600, 660)).toBe(true);
    // Wise working hours are not used: online-only or empty windows do not block.
    expect(
      indexedSlotAvailable(
        {
          ...group,
          availabilityWindows: group.availabilityWindows.map((window) => ({
            ...window,
            modality: "online",
          })),
        },
        "2026-11-02",
        600,
        660,
      ),
    ).toBe(true);
    expect(
      indexedSlotAvailable(
        { ...group, availabilityWindows: [] },
        "2026-11-02",
        600,
        660,
      ),
    ).toBe(true);
    const withIssue = (type: string, message: string) =>
      indexedSlotAvailable(
        { ...group, dataIssues: [{ type, message }] },
        "2026-11-02",
        600,
        660,
      );
    expect(withIssue("alias", "identity_collision: x")).toBe(false);
    expect(withIssue("completeness", "Wise session s1 references teacher u absent from the teacher roster.")).toBe(false);
    expect(withIssue("completeness", 'Failed to fetch availability for teacher "Peat": 500')).toBe(true);
    expect(withIssue("tag", 'Unmapped Wise tag: "x"')).toBe(true);
    expect(
      indexedSlotAvailable(
        { ...group, leavesCompleteThrough: null },
        "2026-11-02",
        600,
        660,
      ),
    ).toBe(false);
    const block = {
      startTime: new Date("2026-11-02T03:30:00Z"),
      endTime: new Date("2026-11-02T04:30:00Z"),
      weekday: 1,
      startMinute: 630,
      endMinute: 690,
      isBlocking: true,
      wiseTeacherId: "w",
    };
    expect(
      indexedSlotAvailable(
        { ...group, sessionBlocks: [block] },
        "2026-11-02",
        600,
        660,
      ),
    ).toBe(false);
    // The same class as the UTC production sync stores it: the Bangkok wall clock as if it were UTC.
    const stored = { ...block, startTime: new Date("2026-11-02T10:30:00Z"), endTime: new Date("2026-11-02T11:30:00Z") };
    expect(indexedSlotAvailable({ ...group, sessionBlocks: [stored] }, "2026-11-02", 600, 660)).toBe(false);
    expect(indexedSlotAvailable({ ...group, sessionBlocks: [stored] }, "2026-11-02", 1020, 1080)).toBe(true);
    expect(
      indexedSlotAvailable(
        { ...group, sessionBlocks: [{ ...block, isBlocking: false }] },
        "2026-11-02",
        600,
        660,
      ),
    ).toBe(true);
    expect(
      indexedSlotAvailable(
        {
          ...group,
          // Leave 10:30–11:30 as the UTC production sync stores it: the Bangkok wall clock as if it were UTC.
          leaves: [
            {
              startTime: new Date("2026-11-02T10:30:00Z"),
              endTime: new Date("2026-11-02T11:30:00Z"),
            },
          ],
        },
        "2026-11-02",
        600,
        660,
      ),
    ).toBe(false);
  });
});

// The call step has its own tests in insights.test.ts.
const config = configSchema.parse({ callThreshold: null });
const answer = "I have permanent work rights with no restrictions";
const form = (extra: Partial<PreScreen> = {}): PreScreen => ({
  ...pre,
  english: "Upper-Intermediate (B2)",
  englishEvidence: "",
  availability: "Weekday Evening (17:00-21:00), Weekend Morning (before 12:00)",
  weeklyHours: "40+",
  ...extra,
});

describe("pre-screen scoring", () => {
  it("treats Native as C2 only from the form field", () => {
    expect(englishLevel("Native", "")).toBe(5);
    expect(englishLevel("Upper-Intermediate (B2)", "Native-English")).toBe(3);
    expect(englishLevel("Non-native speaker", "")).toBeNull();
  });
  it("scores availability", () => {
    expect(availabilityFraction(form())).toBe(1);
    expect(availabilityFraction(form({ weeklyHours: "11-20" }))).toBeCloseTo(0.8);
    expect(
      availabilityFraction(form({ availability: "Weekday Morning (before 12:00)", weeklyHours: "1-10" })),
    ).toBeCloseTo(0.1);
    // A weekday option and a weekend option are different choices: "17:00" in the weekend option is not a weekday.
    expect(
      availabilityFraction(form({ availability: "Weekday Morning (before 12:00), Weekend Afternoon (12:00-17:00)", weeklyHours: "1-10" })),
    ).toBeCloseTo(0.1);
    expect(availabilityFraction(form({ weeklyHours: "" }))).toBeCloseTo(0.5);
  });
  it("lets the form's English choice decide, and uses the evidence only for a blank field", () => {
    expect(englishLevel("Intermediate (B1)", "IELTS 8.0")).toBe(2);
    expect(englishLevel("Intermediate (B1)", "I teach C1 classes")).toBe(2);
    expect(englishLevel("Upper-Intermediate (B2)", "CEFR C2")).toBe(3);
    expect(englishLevel("Advanced (C1)", "")).toBe(4);
    expect(englishLevel("Native", "B1")).toBe(5);
    expect(englishLevel("", "CEFR C1")).toBe(4);
    expect(englishLevel("   ", "")).toBeNull();
    // A filled field with no recognised level is not replaced by free text.
    expect(englishLevel("Other", "CEFR C2")).toBeNull();
    const b1 = hardStops(form({ english: "Intermediate (B1)", englishEvidence: "IELTS 8.0" }), answer, ["Biology"], config);
    expect(b1.stops.length).toBeGreaterThan(0);
    expect(b1.subjects).toEqual([]);
  });
  it("reads each real degree choice", () => {
    for (const degree of ["Bachelor's", "Master's", "PhD", "Bachelor's, Master's"]) {
      expect(degreeEligible(degree)).toBe(true);
      expect(hardStops(form({ degree }), answer, ["Biology"], config).stops).toEqual([]);
    }
    expect(degreeEligible("Below Bachelor's")).toBe(false);
    expect(hardStops(form({ degree: "Below Bachelor's" }), answer, ["Biology"], config).stops).toHaveLength(1);
  });
  it("keeps every subject the candidate ticked, whatever the AI's subject check says", () => {
    // Joei, 22 Nov 2026: ticked EFL/ESL and History; the AI marked EFL/ESL not relevant and the visit went to History.
    const heads = configSchema.parse({
      callThreshold: null,
      interviewers: [{ canonicalKey: "Tito", email: "tito@example.com", subjects: ["EFL/ESL", "History"] }],
      subjectPriority: [
        { subject: "EFL/ESL", hiring: true },
        { subject: "History", hiring: true },
      ],
    });
    expect(visitSubject(form({ subjects: "EFL/ ESL, History", english: "Native" }), answer, heads)).toBe("EFL/ESL");
    // The English level hard stop still removes an English subject.
    expect(visitSubject(form({ subjects: "EFL/ ESL, History", english: "Upper-Intermediate (B2)" }), answer, heads)).toBe("History");
  });
  it("scores each real weekly-hours band", () => {
    const only = (weeklyHours: string) => availabilityFraction(form({ weeklyHours })) - 0.5;
    expect(only("1-10") / 0.5).toBeCloseTo(0.2);
    expect(only("11-20") / 0.5).toBeCloseTo(0.6);
    expect(only("20-40") / 0.5).toBeCloseTo(1);
    expect(only("40+") / 0.5).toBeCloseTo(1);
  });
  it("applies the time-slot rule to the real form values", () => {
    const stops = (availability: string) => hardStops(form({ availability }), answer, ["Biology"], config).stops;
    expect(stops("Weekday Afternoon (12:00-17:00), Weekend Morning (before 12:00)")).toEqual([]);
    expect(stops("Weekday Evening (17:00-21:00), Weekend Evening (17.00-21.00)")).toEqual([]);
    expect(stops("Weekday Morning (before 12:00), Weekend Afternoon (12:00-17:00)")).toHaveLength(1);
    expect(stops("Weekend Morning (before 12:00), Weekend Afternoon (12:00-17:00), Weekend Evening (17.00-21.00)")).toHaveLength(1);
    expect(stops("Weekday Morning (before 12:00), Weekday Afternoon (12:00-17:00), Weekday Evening (17:00-21:00)")).toHaveLength(1);
  });
  it("adds the eight parts with the editable weights", () => {
    const six = {
      ...assessment,
      criteria: [
        ...assessment.criteria.map((c) => ({ ...c, result: c.id === "degree" ? ("partial" as const) : ("met" as const) })),
        { id: "written" as const, result: "met" as const, evidence: "", reason: "Specific" },
      ],
    };
    const w = config.preScreenWeights;
    const p = preScreenPoints(six, w, 0.5, 0.8);
    expect(p).toEqual({
      degree: 5,
      subject: 10,
      curriculum: 15,
      teaching: 15,
      english: 15,
      prestige: 5,
      written: 15,
      availability: 8,
      total: 88,
    });
    // A missing criterion scores nothing.
    expect(preScreenPoints({ ...six, criteria: six.criteria.slice(0, 5) }, w, 0, 0).written).toBe(0);
  });
  it("matches work-rights answers exactly after trimming and case", () => {
    expect(workRightsAccepted(answer, [answer])).toBe(true);
    expect(workRightsAccepted(`  ${answer.toUpperCase()}  `, [answer])).toBe(true);
    expect(workRightsAccepted("I am a long term / permanent resident with eligibility for a work permit", [answer])).toBe(false);
    expect(workRightsAccepted(null, [answer])).toBe(false);
    expect(workRightsAccepted("", [answer])).toBe(false);
    expect(workRightsAccepted(answer, [])).toBe(false);
  });
  it("does not stop on an unrelated degree field", () => {
    const result = hardStops(form({ field: "Fine Art" }), answer, ["Mathematics"], config);
    expect(result.stops).toEqual([]);
    expect(result.subjects).toEqual(["Mathematics"]);
  });
  it("stops on no bachelor, B1 for Biology, no weekend, and an unaccepted work-rights answer", () => {
    expect(hardStops(form({ degree: "Below Bachelor's" }), answer, ["Biology"], config).stops).toHaveLength(1);
    expect(hardStops(form({ degree: "" }), answer, ["Biology"], config).stops).toHaveLength(1);
    expect(hardStops(form({ english: "Intermediate (B1)" }), answer, ["Biology"], config).stops.length).toBeGreaterThan(0);
    expect(hardStops(form({ english: "" }), answer, ["Biology"], config).stops.length).toBeGreaterThan(0);
    expect(hardStops(form({ availability: "Weekday Evening (17:00-21:00)" }), answer, ["Biology"], config).stops).toHaveLength(1);
    expect(hardStops(form({ availability: "Weekend Morning (before 12:00)" }), answer, ["Biology"], config).stops).toHaveLength(1);
    expect(hardStops(form(), "I am a long term / permanent resident with eligibility for a work permit", ["Biology"], config).stops).toHaveLength(1);
    expect(hardStops(form(), null, ["Biology"], config).stops).toHaveLength(1);
    expect(hardStops(form(), answer, [], config).stops).toHaveLength(1);
    expect(hardStops(form(), answer, ["Biology"], config).stops).toEqual([]);
  });
  it("stops EFL/ESL at B2 and passes Biology at B2", () => {
    const mixed = hardStops(form(), answer, ["EFL/ESL", "Biology"], config);
    expect(mixed.stops).toEqual([]);
    expect(mixed.subjects).toEqual(["Biology"]);
    const english = hardStops(form(), answer, ["EFL/ESL", "IELTS"], config);
    expect(english.stops).toHaveLength(1);
    expect(english.subjects).toEqual([]);
    expect(hardStops(form({ english: "Advanced (C1)" }), answer, ["EFL/ESL"], config).subjects).toEqual(["EFL/ESL"]);
    expect(hardStops(form({ english: "Native" }), answer, ["IELTS"], config).stops).toEqual([]);
  });
  it("keeps the portfolio rule for Art", () => {
    expect(hardStops(form(), answer, ["Art & Design Technology"], config).stops).toHaveLength(1);
    const ok = hardStops(form({ portfolio: "https://example.com/work" }), answer, ["Art & Design Technology", "Biology"], config);
    expect(ok.stops).toEqual([]);
    expect(ok.subjects).toEqual(["Art & Design Technology", "Biology"]);
    expect(hardStops(form(), answer, ["Art & Design Technology", "Biology"], config).subjects).toEqual(["Biology"]);
  });
  it("accepts a six-criterion pre-screen assessment and asks the model for the short lines", () => {
    const six = {
      ...assessment,
      criteria: [
        ...assessment.criteria,
        { id: "written", result: "met", evidence: "Check understanding", reason: "Specific actions" },
      ],
    };
    const source = "degree subject teaching english Mathematics Check understanding";
    const written = "Check understanding";
    expect(validatePreScreenAssessment(six, source, written).criteria).toHaveLength(6);
    expect(preScreenAssessmentSchema.safeParse(assessment).success).toBe(false);
    expect(() => validatePreScreenAssessment({ ...six, criteria: [...assessment.criteria, assessment.criteria[0]] }, source, written)).toThrow(/duplicate/);
    expect(() => validatePreScreenAssessment({ ...six, criteria: [...six.criteria.slice(0, 5), { ...six.criteria[5], evidence: "invented" }] }, source, written)).toThrow(/source/);
    const json = JSON.stringify(z.toJSONSchema(preScreenOutputSchema, { target: "draft-07" }));
    expect(json).toMatch(/briefSummary/);
    expect(preScreenOutputSchema.safeParse(six).success).toBe(false);
    expect(preScreenOutputSchema.safeParse({ ...six, schools: [], briefSummary: "Short.", criteria: six.criteria.map((c) => ({ ...c, brief: "Short." })) }).success).toBe(true);
  });
  it("checks written evidence against the two written answers only", () => {
    const source = "motivation: I like teaching\nteachingApproach: Ask what went wrong first\n\nApplication education and experience:\nTaught at Springfield School for ten years";
    const written = "I like teaching\nAsk what went wrong first";
    const base = (degree: string, evidence: string) => ({
      ...assessment,
      subjects: [],
      criteria: [
        ...assessment.criteria.map((c) => ({ ...c, evidence: c.id === "degree" ? degree : "I like teaching" })),
        { id: "written", result: "met", evidence, reason: "Specific" },
      ],
    });
    expect(validatePreScreenAssessment(base("I like teaching", "Ask what went wrong first"), source, written).criteria[5].evidence).toBe("Ask what went wrong first");
    // The quote is in the source (the CV) but not in the written answers.
    expect(() => validatePreScreenAssessment(base("I like teaching", "Taught at Springfield School"), source, written)).toThrow(/written/i);
    // Other criteria may still quote the whole source.
    expect(validatePreScreenAssessment(base("Taught at Springfield School", "I like teaching"), source, written).criteria).toHaveLength(6);
  });
  it("tells the model to count native only in the english field", () => {
    expect(PRE_SCREEN_SYSTEM).toContain(
      "Count the word native only in the english field. In any other text it is not evidence of proficiency.",
    );
  });
  it("tells the model to score written answers on content only and keeps the rule against inferring English", () => {
    expect(PRE_SCREEN_SYSTEM.startsWith(ASSESSMENT_SYSTEM)).toBe(true);
    expect(PRE_SCREEN_SYSTEM).toMatch(/written/);
    expect(PRE_SCREEN_SYSTEM).toMatch(/diagnos/i);
    expect(PRE_SCREEN_SYSTEM).toMatch(/grammar/i);
    expect(PRE_SCREEN_SYSTEM).toMatch(/Do not infer language proficiency from nationality or a name/);
  });
});

describe("profile gate", () => {
  const strong = assessment;
  const base = {
    email: "a@example.com",
    previouslyContacted: false,
    workRightsAnswer: answer,
    profileAssessment: strong,
    universityAssessment: null,
  };
  const gate = (extra = {}, over = {}) => profileGate({ ...base, ...extra }, { ...config, profileThreshold: 60, ...over });
  it("passes with a partial degree and names the subject", () => {
    const partial = { ...strong, criteria: strong.criteria.map((c) => (c.id === "degree" || c.id === "subject" ? { ...c, result: "partial" as const } : c)) };
    expect(gate({ profileAssessment: partial }, { profileThreshold: 0 })).toEqual({ eligible: true, reasons: [], short: [], review: [], subject: "Mathematics", awaitingCall: false });
    expect(gate().eligible).toBe(true);
  });
  it("refuses a not_met degree, a low score, and a missing assessment", () => {
    const failed = { ...strong, criteria: strong.criteria.map((c) => (c.id === "degree" ? { ...c, result: "not_met" as const } : c)) };
    expect(gate({ profileAssessment: failed }, { profileThreshold: 0 }).eligible).toBe(false);
    expect(gate({}, { profileThreshold: 61 }).eligible).toBe(false);
    expect(gate({ profileAssessment: null }).eligible).toBe(false);
  });
  it("refuses an unaccepted or missing work-rights answer, no email and no relevant subject", () => {
    expect(gate({ workRightsAnswer: "other" }).reasons).toHaveLength(1);
    expect(gate({ workRightsAnswer: null }).eligible).toBe(false);
    expect(gate({ email: null }).eligible).toBe(false);
    expect(gate({ profileAssessment: { ...strong, subjects: [{ ...strong.subjects[0], relevant: false }] } }).eligible).toBe(false);
  });
  it("separates what a setting can cure from what goes to review", () => {
    const notMet = { ...strong, criteria: strong.criteria.map((c) => (c.id === "degree" ? { ...c, result: "not_met" as const } : c)) };
    const closed = { subjectPriority: [{ subject: "Mathematics" as const, hiring: false }] };
    // A setting or a re-read cures these, so they wait.
    expect(gate({}, closed)).toMatchObject({ eligible: false, review: [], subject: null });
    expect(gate({ workRightsAnswer: "other" })).toMatchObject({ eligible: false, review: [] });
    expect(gate({ workRightsAnswer: null })).toMatchObject({ eligible: false, review: [] });
    expect(gate({}, { profileThreshold: 99 })).toMatchObject({ eligible: false, review: [] });
    expect(gate({ profileAssessment: null })).toMatchObject({ eligible: false, review: [] });
    // These do not change with a setting.
    expect(gate({ profileAssessment: notMet }, { profileThreshold: 0 }).review).toHaveLength(1);
    expect(gate({ profileAssessment: { ...strong, subjects: [] } }).review).toHaveLength(1);
    expect(gate({ profileAssessment: { ...strong, subjects: [{ ...strong.subjects[0], relevant: false }] } }, closed).review).toHaveLength(1);
    expect(gate({ email: null }).review).toHaveLength(1);
    expect(gate({ previouslyContacted: true }).review).toHaveLength(1);
    expect(gate({ workRightsAnswer: null, email: null }).reasons).toHaveLength(2);
  });
  it("counts a subject missing from the saved list as not hiring", () => {
    expect(topHiringSubject(["Mathematics"], [])).toBeNull();
    expect(topHiringSubject(["Mathematics", "Physics"], [{ subject: "Physics", hiring: true }])).toBe("Physics");
    expect(gate({}, { subjectPriority: [{ subject: "Physics", hiring: true }] })).toMatchObject({ eligible: false, review: [], subject: null });
  });
  it("refuses a not-hiring subject and earlier contact, and picks the highest-ranked hiring subject", () => {
    const two = { ...strong, subjects: [
      { subject: "Physics" as const, evidence: "Physics", relevant: true },
      { subject: "Mathematics" as const, evidence: "Mathematics", relevant: true },
    ] };
    const priority = (list: [string, boolean][]) => ({ subjectPriority: list.map(([subject, hiring]) => ({ subject: subject as "Physics", hiring })) });
    expect(gate({ profileAssessment: { ...strong } }, priority([["Mathematics", false]])).eligible).toBe(false);
    expect(gate({ previouslyContacted: true }).eligible).toBe(false);
    expect(gate({ profileAssessment: two }, priority([["Mathematics", true], ["Physics", true]])).subject).toBe("Mathematics");
    expect(gate({ profileAssessment: two }, priority([["Physics", true], ["Mathematics", true]])).subject).toBe("Physics");
    expect(gate({ profileAssessment: two }, priority([["Mathematics", false], ["Physics", true]]))).toMatchObject({ eligible: true, subject: "Physics" });
  });
});

it("keeps LINE Login bound to the candidate browser and rejects a mismatched LINE identity response", async () => {
  vi.stubEnv("HIRING_ONBOARDING_ENABLED", "true");
  vi.stubEnv("HIRING_LINE_LOGIN_ID", "1234");
  vi.stubEnv("HIRING_LINE_LOGIN_SECRET", "local-only");
  const mockedFetch = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", mockedFetch);
  try {
    const { url, cookie } = beginOnboardingLine("test.token");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(readOnboardingLineSession(cookie, "wrong-state")).toBeNull();
    const state = url.searchParams.get("state");
    expect(readOnboardingLineSession(cookie, state, Date.now() + 600_001)).toBeNull();
    const session = readOnboardingLineSession(cookie, state)!;
    const profile = { iss: "https://access.line.me", aud: "1234", exp: Date.now() / 1000 + 600, sub: `U${"1".repeat(32)}` };
    mockedFetch.mockResolvedValueOnce(Response.json({ id_token: "dev-only-token" }))
      .mockResolvedValueOnce(Response.json({ ...profile, nonce: "different-token-nonce" }));
    await expect(verifyOnboardingLine("code", session)).rejects.toMatchObject({ status: 403 });
    mockedFetch.mockResolvedValueOnce(Response.json({ id_token: "dev-only-token" }))
      .mockResolvedValueOnce(Response.json({ ...profile, nonce: session.nonce }));
    await expect(verifyOnboardingLine("code", session)).resolves.toMatchObject({ sub: profile.sub });
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

it("lets the mock teaching follow the test on the same day after the grading gap, or on a later day", async () => {
  const { mockCanFollow } = await import("../model");
  const examEnd = "2026-11-30T05:00:00.000Z"; // 12:00 Bangkok
  expect(mockCanFollow(examEnd, "2026-11-30T04:00:00.000Z")).toBe(false); // during the test
  expect(mockCanFollow(examEnd, "2026-11-30T05:00:00.000Z")).toBe(false); // no time to grade
  expect(mockCanFollow(examEnd, "2026-11-30T05:15:00.000Z")).toBe(true);
  expect(mockCanFollow(examEnd, "2026-11-30T06:00:00.000Z")).toBe(true); // 13:00 the same day
  expect(mockCanFollow(examEnd, "2026-12-01T03:00:00.000Z")).toBe(true); // a later day
  expect(mockCanFollow(examEnd, "2026-11-27T06:00:00.000Z")).toBe(false); // an earlier day
});
