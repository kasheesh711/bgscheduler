import { describe, expect, expectTypeOf, it } from "vitest";
import type { dashboard } from "../service";
import { listCandidate } from "../list-candidate";
import { criterionValues, profileGate } from "../insights";
import { configSchema } from "../model";
import { highSchoolFraction, highSchoolMatch, profileScore, type Assessment, type PreScreenAssessment } from "../scoring";

const long = (word: string) => `${word} `.repeat(200).trim();
const criteria = ["degree", "subject", "curriculum", "teaching", "english"].map((id, i) => ({
  id, result: (["met", "partial", "not_met", "unknown", "met"] as const)[i], evidence: long("EVIDENCE"), reason: long("REASON"), brief: "BRIEF",
}));
const profile = {
  criteria,
  subjects: [{ subject: "Mathematics", evidence: long("SUBJECTEVIDENCE"), relevant: true }, { subject: "Physics", evidence: "x", relevant: false }],
  universities: [{ name: "Sample University", evidence: long("UNIEVIDENCE"), completedDegree: true }],
  schools: [{ name: "Sample International School", evidence: long("SCHOOLEVIDENCE") }],
  summary: long("SUMMARY"),
  briefSummary: "Short line",
} as Assessment;
const pre = { ...profile, criteria: [...criteria, { ...criteria[0], id: "written" }] } as PreScreenAssessment;
const full = {
  id: "c1", name: "Sample Person", email: "c1@example.test", stage: "new", workRightsAnswer: "I am a Thai citizen",
  profileAssessment: profile, preScreenAssessment: pre,
  universityAssessment: { name: "Sample University", country: "Thailand", fraction: 0.6, reason: long("UNIREASON"), sources: ["https://example.test"], catalogHash: "h", edition: "2026" },
  preScreen: null, profileScore: 71.5, previouslyContacted: false,
  resumeName: "cv.pdf", profileHash: "hash", reviewNote: long("NOTE"), trackerHash: "t", softRejectedNote: long("SOFT"), resumeSize: 1000,
};

describe("listCandidate", () => {
  const row = listCandidate(full);

  it("keeps exactly the fields the list views read", () => {
    expect(Object.keys(row).sort()).toEqual(["email", "id", "name", "preScreen", "preScreenAssessment", "previouslyContacted", "profileAssessment",
      "profileScore", "stage", "universityAssessment", "workRightsAnswer"]);
    expect(row.profileAssessment).toEqual({
      criteria: criteria.map(({ id, result }) => ({ id, result })),
      subjects: [{ subject: "Mathematics", relevant: true }, { subject: "Physics", relevant: false }],
      schools: [{ name: "Sample International School" }],
      briefSummary: "Short line",
    });
    expect(row.preScreenAssessment?.criteria.map((c) => c.id)).toEqual(["degree", "subject", "curriculum", "teaching", "english", "written"]);
    expect(row.universityAssessment).toEqual({ name: "Sample University", fraction: 0.6 });
  });

  it("drops every long text, so a row is a small part of the full row", () => {
    const text = JSON.stringify(row);
    for (const word of ["EVIDENCE", "REASON", "SUMMARY", "NOTE", "SOFT", "UNIREASON"]) expect(text).not.toContain(word);
    expect(text.length).toBeLessThan(JSON.stringify(full).length / 10);
  });

  it("gives the list readers the same numbers as the full row", () => {
    const config = configSchema.parse({ highSchools: [{ name: "Sample International School", aliases: [], tier: 1 }] });
    for (const [a, b] of [[row, full], [listCandidate({ ...full, profileAssessment: null, universityAssessment: null }), { ...full, profileAssessment: null, universityAssessment: null }]] as const) {
      expect(a.profileAssessment && criterionValues(a.profileAssessment)).toEqual(b.profileAssessment && criterionValues(b.profileAssessment));
      expect(highSchoolFraction(a.profileAssessment, config)).toBe(highSchoolFraction(b.profileAssessment, config));
      expect(highSchoolMatch(a.profileAssessment?.schools, config.highSchools)).toEqual(highSchoolMatch(b.profileAssessment?.schools, config.highSchools));
      expect(a.profileAssessment && profileScore(a.profileAssessment, config.profileWeights, 0.6, 0, 1))
        .toBe(b.profileAssessment && profileScore(b.profileAssessment, config.profileWeights, 0.6, 0, 1));
      expect(profileGate(a, config)).toEqual(profileGate(b, config));
    }
  });

  it("keeps a missing school list missing", () => {
    const { schools, ...old } = profile;
    expect(schools).toBeDefined();
    expect(listCandidate({ ...full, profileAssessment: old as Assessment }).profileAssessment?.schools).toBeUndefined();
  });
});

// The list row as dashboard() sends it. A new column on hiring_candidates fails this until it is placed in the list or
// in the one-candidate read on purpose (listCandidate keeps every column it does not name).
type DashboardRow = Awaited<ReturnType<typeof dashboard>>["candidates"][number];
describe("the dashboard list row", () => {
  it("has exactly these fields", () => {
    expectTypeOf<keyof DashboardRow>().toEqualTypeOf<
      "applicantId" | "broughtBackAt" | "callBooked" | "callInvited" | "callReview" | "createdAt" | "email" | "hasSourceText" | "highSchool" | "id"
      | "inviteExpiresAt" | "name" | "paperPassedAt" | "paperPassedSubjects" | "paperRecordedBy" | "paperWaiver" | "phone" | "preScreen"
      | "preScreenAssessment" | "preScreenHash" | "preScreenOverride" | "preScreenParts" | "preScreenRepliedAt" | "preScreenResubmitted"
      | "preScreenScore" | "previouslyContacted" | "profileAssessment" | "profileScore" | "queueManual" | "resumeState" | "resumeStoredAt"
      | "resumeType" | "revision" | "seekApplicationId" | "seekJobId" | "softRejectedAt" | "softRejectedFrom" | "sourceIds" | "stage"
      | "subjects" | "universityAssessment" | "updatedAt" | "visitSubject" | "workRightsAccepted" | "workRightsAnswer" | "workRightsPenalty"
      | "workRightsConfirmed" | "resumePath" | "resumeSha256"
    >();
    expect(listCandidate(full)).not.toHaveProperty("reviewNote");
  });
});
