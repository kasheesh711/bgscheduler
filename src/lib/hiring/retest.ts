import { hiringEmail, TWO_DAY_STEPS, VISIT_BRING, VISIT_LENGTH } from "./email";
import type { PaperSheet } from "./marking-sheet";
import { MOCK_TIMES, type HiringConfig, type Subject } from "./model";

// Kevin, 30 Nov 2026: a candidate with a counted paper fail and a sent Reject can get one retest in another subject.
// Staff click only, once per candidate ever: the outbox key is the record, and its time marks where the new visit starts.
export const retestKey = (candidateId: string) => `${candidateId}:retest-invite`;

/** Subjects a retest can be in: ticked on the form, open for hiring, with a head, and not a paper already sat. Highest priority first. */
export const retestSubjects = (
  ticked: readonly Subject[],
  sat: readonly Subject[],
  config: Pick<HiringConfig, "subjectPriority" | "interviewers">,
): Subject[] =>
  config.subjectPriority
    .filter((p) => p.hiring && ticked.includes(p.subject) && !sat.includes(p.subject) && config.interviewers.some((i) => i.subjects.includes(p.subject)))
    .map((p) => p.subject);

/**
 * The failed paper for the email: marks, percent and the saved pass mark. A paper passes on any one level, or on each required level (computeSheet),
 * so a paper with several levels sat gives each level's figures, not one total that no rule uses.
 */
export function retestScore(sheet: PaperSheet) {
  // A required level not answered is why the paper failed, so it is named too.
  const sat = sheet.levels.filter((l) => l.result !== "not_done" || l.level === sheet.failedRequired);
  const marks = (l: { scored: number; max: number; percent: number; result: string }) =>
    l.result === "not_done" ? "not answered" : `${l.scored} out of ${l.max} marks (${l.percent}%)`;
  if (sat.length === 1) return { score: marks(sat[0]), passMark: `${sat[0].passPercent}%` };
  return {
    score: sat.map((l) => `${l.level}: ${marks(l)}`).join("; "),
    passMark: sat.map((l) => `${l.passPercent}% (${l.level})`).join(", "),
  };
}

export const retestEmail = (input: {
  name: string;
  failed: Subject;
  score: ReturnType<typeof retestScore>;
  subjects: Subject[];
  url: string;
  location: string;
  days: number;
}) =>
  hiringEmail({
    subject: "BeGifted: one retest in another subject",
    hero: "visit",
    preheader: "Choose one subject, then book your test and your mock teaching.",
    title: "You can take one retest",
    tone: "ink",
    name: input.name,
    paragraphs: [
      `Thank you for taking the ${input.failed} test at BeGifted. Your score was ${input.score.score}. The pass mark is ${input.score.passMark}, so this test was not a pass.`,
      "We would like to offer you one retest in a different subject. On the booking page, choose one subject. Then book your test and your mock teaching together.",
    ],
    details: [
      { label: "Last test", value: input.failed },
      { label: "Your score", value: input.score.score },
      { label: "Pass mark", value: input.score.passMark },
      { label: "Subjects you can choose", value: input.subjects.join(", ") },
      { label: "Test and mock teaching", value: VISIT_LENGTH },
      { label: "Location", value: input.location },
      { label: "Link closes", value: `${input.days} days after this email` },
    ],
    action: { label: "Choose your subject and times", url: input.url },
    stepsHeading: "Your test and mock teaching",
    steps: TWO_DAY_STEPS,
    list: VISIT_BRING,
    after: [MOCK_TIMES, "This is your one retest. You can move your times 2 times, up to 24 hours before the test starts."],
  });
