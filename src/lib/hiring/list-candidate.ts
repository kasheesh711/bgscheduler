import type { Assessment, PreScreenAssessment } from "./scoring";

type AnyAssessment = Assessment | PreScreenAssessment;
/** The part of an AI assessment the list views read: each result, the subjects, the school names and the short summary. */
export type ListAssessment<A extends AnyAssessment> = {
  criteria: Pick<A["criteria"][number], "id" | "result">[];
  subjects: Pick<A["subjects"][number], "subject" | "relevant">[];
  schools?: { name: string }[];
  briefSummary?: string;
};

function listAssessment<A extends AnyAssessment>(a: A | null): ListAssessment<A> | null {
  return a && {
    criteria: a.criteria.map(({ id, result }) => ({ id, result })) as ListAssessment<A>["criteria"],
    subjects: a.subjects.map(({ subject, relevant }) => ({ subject, relevant })),
    schools: a.schools?.map(({ name }) => ({ name })),
    briefSummary: a.briefSummary,
  };
}

type Source = {
  profileAssessment: Assessment | null;
  preScreenAssessment: PreScreenAssessment | null;
  universityAssessment: { name: string | null; fraction: number } | null;
  resumeName: unknown;
  profileHash: unknown;
  reviewNote: unknown;
  trackerHash: unknown;
  softRejectedNote: unknown;
  resumeSize: unknown;
};

/**
 * One row of the dashboard list (GET /api/hiring). The evidence, reasons, long summaries and the stored file facts are
 * read only when one candidate is open, so they come from the one-candidate read (`?candidateId=…&record=1`).
 */
export function listCandidate<C extends Source>(c: C) {
  const {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- named only to leave them out of the row
    resumeName, profileHash, reviewNote, trackerHash, softRejectedNote, resumeSize,
    profileAssessment, preScreenAssessment, universityAssessment, ...rest
  } = c;
  return {
    ...rest,
    profileAssessment: listAssessment(profileAssessment),
    preScreenAssessment: listAssessment(preScreenAssessment),
    universityAssessment: universityAssessment && { name: universityAssessment.name, fraction: universityAssessment.fraction },
  };
}
