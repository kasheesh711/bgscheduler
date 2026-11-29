import "server-only";
import { and, count, eq, isNotNull, not, sql } from "drizzle-orm";
import { getDb, type Database } from "@/lib/db";
import { hiringCandidates as candidates, hiringPaperResults as papers } from "@/lib/db/schema";
import { paperScore } from "@/lib/hiring/assessment-view";
import { SUBJECTS, type HiringConfig } from "@/lib/hiring/model";
import { paperChecks } from "@/lib/hiring/paper-check";
import { paperProfileSummary } from "@/lib/hiring/paper-profile-summary";
import { paperDistribution } from "@/lib/hiring/paper-distribution";
import { resumeAts, settings } from "@/lib/hiring/service";

export type PaperObservation = {
  score: number; subject: string; earned: number; maximum: number;
  candidateId: string; name: string; atsScore: number | null; university: string | null; experience: string | null; profileSummary: string;
};

// Hiring uses the English Language paper for all three English teaching tracks.
const paperGroup = (subject: string) =>
  subject === "EFL/ESL" || subject === "English Literature" ? "English Language" : subject;

/** Final papers joined to their candidate, then the other papers counted by subject, status and source. */
function paperRows(db: Database) {
  const markedAndDone = and(eq(papers.status, "done"), isNotNull(papers.marks))!;
  const excluded = db.select({
    id: sql<null>`null::uuid`, subject: papers.subject, status: papers.status, source: papers.source,
    marks: sql<null>`null::jsonb`, updatedAt: sql<null>`null::timestamptz`, records: count(),
    candidateId: sql<null>`null::uuid`, name: sql<null>`null::text`, profileAssessment: sql<null>`null::jsonb`,
    universityAssessment: sql<null>`null::jsonb`, workRightsAnswer: sql<null>`null::text`, preScreen: sql<null>`null::jsonb`,
  }).from(papers).where(not(markedAndDone)).groupBy(papers.subject, papers.status, papers.source);
  return db.select({
    id: sql<string | null>`${papers.id}`, subject: papers.subject, status: papers.status, source: papers.source,
    marks: papers.marks,
    updatedAt: sql<Date | null>`${papers.updatedAt}`.mapWith((value: string | Date | null) => typeof value === "string" ? new Date(value) : value),
    records: sql<number>`1`.mapWith(Number),
    candidateId: sql<string | null>`${candidates.id}`, name: sql<string | null>`${candidates.name}`,
    profileAssessment: candidates.profileAssessment, universityAssessment: candidates.universityAssessment,
    workRightsAnswer: candidates.workRightsAnswer, preScreen: candidates.preScreen,
  }).from(papers).innerJoin(candidates, eq(candidates.id, papers.candidateId)).where(markedAndDone).unionAll(excluded);
}

export type PaperResultRow = Awaited<ReturnType<typeof paperRows>>[number];

/** The paper-results page's one read and its grouping. Uncached: the page reads it per request behind the admin guard. */
export async function paperResults(db: Database = getDb()) {
  const [{ config }, rows, checks] = await Promise.all([settings(db), paperRows(db), paperChecks(db, new Date())]);
  return groupPaperResults(rows, config, checks);
}

/** The page's grouping, unchanged: scores per paper group, the exclusion counts, and the groups still awaiting a final score. */
export function groupPaperResults(rows: readonly PaperResultRow[], config: HiringConfig, checks: Awaited<ReturnType<typeof paperChecks>>) {
  const groups = new Map<string, PaperObservation[]>();
  const checkById = new Map(checks.map(check => [check.resultId, check]));
  const exclusions = { unfinished: 0, review: 0, historical: 0, unscored: 0 };
  for (const paper of rows) {
    if (paper.id === null || paper.candidateId === null || paper.name === null) {
      if (paper.status === "needs_check") exclusions.review += paper.records;
      else if (paper.status !== "done") exclusions.unfinished += paper.records;
      else if (paper.source === "tracker") exclusions.historical += paper.records;
      else exclusions.unscored += paper.records;
      continue;
    }
    const result = paperScore({ ...paper, id: paper.id, updatedAt: paper.updatedAt ?? undefined }, config, checkById.get(paper.id));
    if ((result.verdict !== "pass" && result.verdict !== "fail") || result.percent === null || !result.max) {
      if (result.verdict === "checking" || result.verdict === "needs_check") exclusions.review++;
      else exclusions.unscored++;
      continue;
    }
    const group = paperGroup(paper.subject);
    const observations = groups.get(group) ?? [];
    const teaching = paper.profileAssessment?.criteria.find(criterion => criterion.id === "teaching");
    const experience = paper.preScreen?.experience?.trim() || teaching?.brief || teaching?.reason || null;
    observations.push({
      score: result.percent, subject: paper.subject, earned: result.scored, maximum: result.max,
      candidateId: paper.candidateId, name: paper.name, atsScore: resumeAts(paper, config)?.score ?? null,
      university: paper.universityAssessment?.name || paper.profileAssessment?.universities?.find(u => u.completedDegree)?.name || null,
      profileSummary: paperProfileSummary(paper.preScreen, paper.profileAssessment, paper.subject),
      experience: experience && experience.length > 150 ? experience.slice(0, 149).trimEnd() + "…" : experience,
    });
    groups.set(group, observations);
  }
  const summary = [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([subject, observations]) => {
    const subjects = new Set(observations.map(o => o.subject));
    const cutoffs = [...new Set(config.paperPassRules.filter(rule => subjects.has(rule.subject)).map(rule => rule.percent))].sort((a, b) => a - b);
    const data = paperDistribution(observations.map(o => o.score))!;
    return { subject, data, cutoffs, observations };
  });
  const empty = [...new Set(SUBJECTS.map(paperGroup))].filter(group => !groups.has(group)).sort();
  const n = summary.reduce((total, row) => total + row.data.scores.length, 0);
  const excludedCount = exclusions.unfinished + exclusions.review + exclusions.historical + exclusions.unscored;
  return { summary, exclusions, empty, n, excludedCount };
}
