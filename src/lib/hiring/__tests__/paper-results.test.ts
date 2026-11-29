import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ getDb: () => { throw new Error("No database in this test."); } }));
vi.mock("@/lib/hiring/paper-check", () => ({ paperChecks: async () => [] }));
vi.mock("@/lib/hiring/service", () => ({
  settings: async () => { throw new Error("Not read in this test."); },
  resumeAts: (row: { candidateId: string }) => row.candidateId === "c1" ? { score: 72.46 } : null,
}));

import type { HiringConfig } from "@/lib/hiring/model";
import { groupPaperResults, type PaperResultRow } from "@/lib/hiring/paper-results";

const question = (marks: number) => ({ id: "I1", level: "IGCSE / GCSE", marks, max: 10, reason: "Sample.", attempted: true, readable: true, points: [] });
const paper = (id: string, candidateId: string, subject: PaperResultRow["subject"], marks: number, extra: Partial<PaperResultRow> = {}): PaperResultRow => ({
  id, subject, status: "done", source: "ai", marks: { missingPages: null, comment: "Sample.", questions: [question(marks)] } as PaperResultRow["marks"],
  updatedAt: new Date("2026-11-01T00:00:00Z"), records: 1, candidateId, name: "Sample " + candidateId,
  profileAssessment: null, universityAssessment: null, workRightsAnswer: null, preScreen: null, ...extra,
});
const counted = (subject: PaperResultRow["subject"], status: PaperResultRow["status"], source: PaperResultRow["source"], records: number): PaperResultRow => ({
  id: null, subject, status, source, marks: null, updatedAt: null, records, candidateId: null, name: null,
  profileAssessment: null, universityAssessment: null, workRightsAnswer: null, preScreen: null,
});

const config = { paperPassRules: [
  { subject: "Mathematics", level: "IGCSE / GCSE", percent: 80 },
  { subject: "EFL/ESL", level: "IGCSE / GCSE", percent: 70 },
  { subject: "English Literature", level: "IGCSE / GCSE", percent: 75 },
] } as unknown as HiringConfig;

describe("groupPaperResults", () => {
  it("pins the paper-results grouping, exclusions and rounding", () => {
    const rows = [
      paper("p1", "c1", "Mathematics", 8, { preScreen: { experience: "x".repeat(160) } as PaperResultRow["preScreen"], universityAssessment: { name: "Sample University" } as PaperResultRow["universityAssessment"] }),
      paper("p2", "c2", "EFL/ESL", 6),
      paper("p3", "c3", "English Literature", 9),
      paper("p4", "c4", "Physics", 7, { status: "needs_check" }),
      paper("p5", "c5", "Chemistry", 0, { marks: null }),
      counted("Biology", "needs_check", "ai", 2),
      counted("Biology", "marking", "ai", 3),
      counted("History", "done", "tracker", 1),
      counted("History", "done", "ai", 4),
    ];
    expect(groupPaperResults(rows, config, [])).toMatchInlineSnapshot(`
      {
        "empty": [
          "Art & Design Technology",
          "Biology",
          "Business Studies",
          "Chemistry",
          "Computer Science",
          "Economics",
          "French",
          "Geography",
          "History",
          "ICT",
          "IELTS",
          "Physics",
          "Psychology",
          "Thai",
        ],
        "excludedCount": 12,
        "exclusions": {
          "historical": 1,
          "review": 3,
          "unfinished": 3,
          "unscored": 5,
        },
        "n": 3,
        "summary": [
          {
            "cutoffs": [
              70,
              75,
            ],
            "data": {
              "mean": 75,
              "median": 75,
              "scores": [
                60,
                90,
              ],
              "sd": 15,
            },
            "observations": [
              {
                "atsScore": null,
                "candidateId": "c2",
                "earned": 6,
                "experience": null,
                "maximum": 10,
                "name": "Sample c2",
                "profileSummary": "The profile does not confirm a degree. The candidate took the EFL/ESL paper. The profile does not confirm curriculum experience.",
                "score": 60,
                "subject": "EFL/ESL",
                "university": null,
              },
              {
                "atsScore": null,
                "candidateId": "c3",
                "earned": 9,
                "experience": null,
                "maximum": 10,
                "name": "Sample c3",
                "profileSummary": "The profile does not confirm a degree. The candidate took the English Literature paper. The profile does not confirm curriculum experience.",
                "score": 90,
                "subject": "English Literature",
                "university": null,
              },
            ],
            "subject": "English Language",
          },
          {
            "cutoffs": [
              80,
            ],
            "data": {
              "mean": 80,
              "median": 80,
              "scores": [
                80,
              ],
              "sd": 0,
            },
            "observations": [
              {
                "atsScore": 72.46,
                "candidateId": "c1",
                "earned": 8,
                "experience": "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx…",
                "maximum": 10,
                "name": "Sample c1",
                "profileSummary": "The profile does not confirm a degree. The candidate took the Mathematics paper. The profile does not confirm curriculum experience.",
                "score": 80,
                "subject": "Mathematics",
                "university": "Sample University",
              },
            ],
            "subject": "Mathematics",
          },
        ],
      }
    `);
  });

  it("sends a paper under a head's check to review and keeps two equal scores apart", () => {
    const rows = [paper("p1", "c1", "Mathematics", 8), paper("p2", "c2", "Mathematics", 8), paper("p3", "c3", "Physics", 9)];
    const checks = [{ resultId: "p3", percent: 90, head: "Sample head", headLabel: "Kru Sample", done: null }] as unknown as Parameters<typeof groupPaperResults>[2];
    const result = groupPaperResults(rows, config, checks);
    expect(result.exclusions).toEqual({ unfinished: 0, review: 1, historical: 0, unscored: 0 });
    expect(result.summary.map(row => [row.subject, row.data, row.observations.map(o => o.candidateId)])).toEqual([
      ["Mathematics", { scores: [80, 80], mean: 80, median: 80, sd: 0 }, ["c1", "c2"]],
    ]);
    expect([result.n, result.excludedCount]).toEqual([2, 1]);
  });
});
