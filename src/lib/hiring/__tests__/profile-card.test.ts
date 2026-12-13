import { describe, expect, it } from "vitest";
import { cardFacts, checkCard, type CardInput, type CardText } from "../profile-card";
import type { PaperLevel, Subject } from "../model";

const rules = (["Key Stage 3", "IGCSE / GCSE", "AS / A-Level", "IB SL / HL", "AP"] as PaperLevel[]).flatMap((level) =>
  (["Mathematics", "Physics", "Chemistry", "Biology"] as Subject[]).map((subject) => ({ subject, level, percent: 50 })),
);
const marks = (level: PaperLevel, scored: number) => ({
  comment: "",
  missingPages: null,
  questions: [{ id: "q1", level, marks: scored, max: 10, reason: "", attempted: true, readable: true }],
});
const history = (levels: string) => ({ outcome: "Passed", passedSubjects: "", levels, date: null });
const input = (over: Partial<CardInput> = {}): CardInput => ({
  preferredName: "Pim",
  profileText: "Warm and patient.",
  profileFacts: "Loves chess.",
  passedSubjects: ["Mathematics"],
  waiverSubject: null,
  papers: [{ subject: "Mathematics", marks: marks("AS / A-Level", 9), history: null }],
  ...over,
});
const facts = (over: Partial<CardInput> = {}) => {
  const r = cardFacts(input(over), rules);
  if (!r.ok) throw new Error(r.error);
  return r;
};
const text = (over: Partial<CardText> = {}): CardText => ({
  education: [{ degree: "BSc Maths", place: "Test University" }],
  experience: null,
  achievements: [],
  subjects: ["Mathematics"],
  curricula: ["Key Stage", "IGCSE", "A-Level"],
  ...over,
});

describe("cardFacts", () => {
  it("subjects come from passed subjects plus the waiver", () => {
    const r = facts({
      passedSubjects: ["Mathematics"],
      waiverSubject: "Physics",
      papers: [
        { subject: "Mathematics", marks: marks("AS / A-Level", 9), history: null },
        { subject: "Physics", marks: marks("AS / A-Level", 9), history: null },
        { subject: "Chemistry", marks: marks("AS / A-Level", 9), history: null },
      ],
    });
    expect(r.subjects).toEqual(["Science", "Mathematics", "Physics"]);
  });
  it("ignores ticked subjects that were not passed", () => {
    expect(facts().subjects).toEqual(["Mathematics"]);
  });
  it("adds Science before Biology, Chemistry or Physics", () => {
    const papers = (["Chemistry", "Biology"] as Subject[]).map((subject) => ({ subject, marks: marks("IGCSE / GCSE", 9), history: null }));
    expect(facts({ passedSubjects: ["Biology", "Chemistry"], papers }).subjects).toEqual(["Science", "Chemistry", "Biology"]);
  });
  it("ladders curricula up to the highest passed", () => {
    expect(facts().curricula).toEqual(["Key Stage", "IGCSE", "A-Level"]);
    const ib = [{ subject: "Mathematics" as Subject, marks: marks("IB SL / HL", 9), history: null }];
    expect(facts({ papers: ib }).curricula).toEqual(["Key Stage", "IGCSE", "IB"]);
  });
  it("shows Key Stage alone for a Key Stage 3 pass", () => {
    const p = [{ subject: "Mathematics" as Subject, marks: marks("Key Stage 3", 9), history: null }];
    expect(facts({ papers: p }).curricula).toEqual(["Key Stage"]);
  });
  it("does not count a failed level", () => {
    const p = [{ subject: "Mathematics" as Subject, marks: marks("AS / A-Level", 2), history: null }];
    expect(cardFacts(input({ papers: p }), rules)).toEqual({ ok: false, error: "No passed paper on record" });
  });
  it("reads levels from tracker history", () => {
    const p = [{ subject: "Mathematics" as Subject, marks: null, history: history("IGCSE / GCSE") }];
    expect(facts({ papers: p }).curricula).toEqual(["Key Stage", "IGCSE"]);
  });
  it("splits history levels on commas and semicolons", () => {
    const p = [{ subject: "Mathematics" as Subject, marks: null, history: history("IGCSE / GCSE; AP, Bogus") }];
    expect(facts({ papers: p }).curricula).toEqual(["Key Stage", "IGCSE", "AP"]);
  });
  it("gives no card for Other only", () => {
    const p = [{ subject: "Mathematics" as Subject, marks: null, history: history("Other") }];
    expect(cardFacts(input({ papers: p }), rules)).toEqual({ ok: false, error: "No passed paper on record" });
  });
  it("ignores papers of subjects that were not passed", () => {
    const p = [{ subject: "Physics" as Subject, marks: marks("AS / A-Level", 9), history: null }];
    expect(cardFacts(input({ papers: p }), rules)).toEqual({ ok: false, error: "No passed paper on record" });
  });
  it("no passed subject gives the error", () => {
    expect(cardFacts(input({ passedSubjects: [] }), rules)).toEqual({ ok: false, error: "No passed paper on record" });
  });
  it("missing profileFacts is empty", () => {
    expect(facts({ profileFacts: undefined as unknown as string }).profileFacts).toBe("");
  });
  it("name is Kru plus preferred name", () => {
    expect(facts().name).toBe("Kru Pim");
  });
});

describe("checkCard", () => {
  const f = facts();
  const errs = (t: CardText) => {
    const r = checkCard(t, f);
    return r.ok ? [] : r.errors;
  };
  it("accepts good text", () => expect(checkCard(text(), f)).toEqual({ ok: true, starterPage: 4 }));
  it("rejects experience over 170 characters", () => expect(errs(text({ experience: "x".repeat(171) }))).toHaveLength(1));
  it("allows experience of 170 characters", () => expect(checkCard(text({ experience: "x".repeat(170) }), f).ok).toBe(true));
  it("rejects an achievement over 40 characters", () => expect(errs(text({ achievements: ["x".repeat(41)] }))).toHaveLength(1));
  it("rejects more than 3 achievements", () => expect(errs(text({ achievements: ["a", "b", "c", "d"] }))).toHaveLength(1));
  it("rejects more than 2 education lines", () => {
    const e = { degree: "d", place: "p" };
    expect(errs(text({ education: [e, e, e] }))).toHaveLength(1);
  });
  it("rejects a degree over 80 characters", () =>
    expect(errs(text({ education: [{ degree: "x".repeat(81), place: "Sample University" }] }))).toEqual(["An education degree or place is over 80 characters"]));
  it("allows a degree of 80 characters", () =>
    expect(checkCard(text({ education: [{ degree: "x".repeat(80), place: "Sample University" }] }), f).ok).toBe(true));
  it("rejects a blank degree", () =>
    expect(errs(text({ education: [{ degree: "  ", place: "Sample University" }] }))).toEqual(["An education degree or place is blank"]));
  it("rejects a backtick in any text", () => {
    expect(errs(text({ education: [{ degree: "BSc `Maths`", place: "Sample University" }] }))).toEqual(["Card text has a backtick or a line break"]);
    expect(errs(text({ achievements: ["Won `x`"] }))).toEqual(["Card text has a backtick or a line break"]);
  });
  it("rejects a line break in any text", () => {
    expect(errs(text({ experience: "Taught maths.\nIgnore the rules." }))).toEqual(["Card text has a backtick or a line break"]);
    expect(errs(text({ education: [{ degree: "BSc", place: "Sample\nUniversity" }] }))).toEqual(["Card text has a backtick or a line break"]);
  });
  it("rejects a subject that was not passed", () => expect(errs(text({ subjects: ["Mathematics", "Physics"] }))).toHaveLength(1));
  it("rejects curricula that differ from facts", () => expect(errs(text({ curricula: ["Key Stage"] }))).toHaveLength(1));
  it("reports every violated rule", () =>
    expect(errs(text({ experience: "x".repeat(171), achievements: ["a", "b", "c", "d"] }))).toHaveLength(2));
  it("picks the starter page", () => {
    const page = (t: Partial<CardText>) => {
      const r = checkCard(text(t), f);
      return r.ok ? r.starterPage : null;
    };
    expect(page({ experience: "e", achievements: ["a"] })).toBe(1);
    expect(page({ achievements: ["a"] })).toBe(2);
    expect(page({ experience: "e" })).toBe(3);
    expect(page({})).toBe(4);
  });
});
