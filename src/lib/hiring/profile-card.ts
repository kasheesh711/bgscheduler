import { z } from "zod";
import { PAPER_LEVELS, SUBJECTS, type HiringConfig, type PaperLevel, type Subject } from "./model";
import { computeSheet, passRulesFor, type PaperHistory, type PaperMarks } from "./marking-sheet";

export type CardInput = {
  preferredName: string;
  profileText: string;
  profileFacts: string;
  passedSubjects: Subject[];
  waiverSubject: Subject | null;
  papers: { subject: Subject; marks: PaperMarks | null; history: PaperHistory | null }[];
};
export type CardFacts = {
  ok: true;
  name: string;
  subjects: string[];
  curricula: string[];
  profileText: string;
  profileFacts: string;
};
export type CardText = {
  education: { degree: string; place: string }[];
  experience: string | null;
  achievements: string[];
  subjects: string[];
  curricula: string[];
};

const NO_PAPER = "No passed paper on record" as const;
const SCIENCE: Subject[] = ["Physics", "Chemistry", "Biology"];
const TOP: { level: PaperLevel; label: string }[] = [
  { level: "AS / A-Level", label: "A-Level" },
  { level: "IB SL / HL", label: "IB" },
  { level: "AP", label: "AP" },
];

function passedLevels(
  paper: CardInput["papers"][number],
  rules: HiringConfig["paperPassRules"],
): PaperLevel[] {
  if (paper.marks) {
    return computeSheet(paper.marks, passRulesFor({ paperPassRules: rules }, paper.subject))
      .levels.filter((l) => l.result === "passed")
      .map((l) => l.level);
  }
  const named = (paper.history?.levels ?? "").split(/[,;]/).map((s) => s.trim());
  return PAPER_LEVELS.filter((level) => named.includes(level));
}

export function cardFacts(input: CardInput, rules: HiringConfig["paperPassRules"]): CardFacts | { ok: false; error: typeof NO_PAPER } {
  const passed = new Set<Subject>(input.passedSubjects);
  if (input.waiverSubject) passed.add(input.waiverSubject);
  const ordered = SUBJECTS.filter((s) => passed.has(s));
  const levels = new Set(input.papers.filter((p) => passed.has(p.subject)).flatMap((p) => passedLevels(p, rules)));
  const tops = TOP.filter((t) => levels.has(t.level)).map((t) => t.label);
  const curricula = [
    ...(levels.has("Key Stage 3") || levels.has("IGCSE / GCSE") || tops.length ? ["Key Stage"] : []),
    ...(levels.has("IGCSE / GCSE") || tops.length ? ["IGCSE"] : []),
    ...tops,
  ];
  if (!ordered.length || !curricula.length) return { ok: false, error: NO_PAPER };
  const subjects: string[] = ordered.some((s) => SCIENCE.includes(s)) ? ["Science", ...ordered] : [...ordered];
  return {
    ok: true,
    name: `Kru ${input.preferredName}`,
    subjects,
    curricula,
    profileText: input.profileText,
    profileFacts: input.profileFacts ?? "",
  };
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((v, i) => v === b[i]);

export function checkCard(
  text: CardText,
  facts: CardFacts,
): { ok: true; starterPage: 1 | 2 | 3 | 4 } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const experience = text.experience?.trim() || null;
  const achievements = text.achievements.map((a) => a.trim());
  if (text.education.length > 2) errors.push("Education has more than 2 lines");
  const parts = text.education.flatMap((e) => [e.degree.trim(), e.place.trim()]);
  if (parts.some((p) => !p)) errors.push("An education degree or place is blank");
  if (parts.some((p) => p.length > 80)) errors.push("An education degree or place is over 80 characters");
  // Backticks and newlines break the Canva prompt's text boxes.
  if ([...parts, experience ?? "", ...achievements].some((p) => /[`\r\n]/u.test(p))) errors.push("Card text has a backtick or a line break");
  if (experience && experience.length > 170) errors.push("Experience is over 170 characters");
  if (achievements.length > 3) errors.push("More than 3 achievements");
  if (achievements.some((a) => a.length > 40)) errors.push("An achievement is over 40 characters");
  if (!same(text.subjects, facts.subjects)) errors.push("Subjects differ from the passed subjects");
  if (!same(text.curricula, facts.curricula)) errors.push("Curricula differ from the passed levels");
  if (errors.length) return { ok: false, errors };
  const starterPage = experience ? (achievements.length ? 1 : 3) : achievements.length ? 2 : 4;
  return { ok: true, starterPage };
}

export const cardTextSchema = z.object({
  education: z.array(z.object({ degree: z.string(), place: z.string() })),
  experience: z.string().nullable(),
  achievements: z.array(z.string()),
  subjects: z.array(z.string()),
  curricula: z.array(z.string()),
});

/** Trims text, drops blank achievements and turns blank experience into null, before checking or storing. */
export function parseCardText(json: string | unknown): CardText {
  const t = cardTextSchema.parse(typeof json === "string" ? JSON.parse(json) : json);
  return {
    ...t,
    experience: t.experience?.trim() || null,
    achievements: t.achievements.map((a) => a.trim()).filter(Boolean),
  };
}
