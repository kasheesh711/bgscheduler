import { describe, expect, it } from "vitest";
import type { PaperLevel } from "../model";
import { bestPassMark, bestPercent, canTeachUpTo, checkPaperMarks, sheetFor, checkRubric, computeSheet, LEGACY_RUBRIC_ITEMS, paperNeedsCheck, rubricNeedsCheck, rubricTotals, RUBRIC_ITEMS, stressSuggestion, type MockRubric, type PaperQuestion } from "../marking-sheet";

const q = (id: string, level: PaperLevel, marks: number | null, max = 10, patch: Partial<PaperQuestion> = {}): PaperQuestion => ({
  id, level, marks, max, reason: "Seen", attempted: true, readable: marks !== null, ...patch,
});
const rules = (entries: [PaperLevel, number][]) => new Map(entries);

describe("Mathematics needs both KS3 and IGCSE (Kevin, 30 Nov 2026)", () => {
  const config = { paperPassRules: (["Key Stage 3", "IGCSE / GCSE", "AS / A-Level"] as const).map((level) => ({ subject: "Mathematics" as const, level, percent: 80 })) };
  it("does not pass a strong KS3 with a weak IGCSE, and the check looks at the IGCSE", () => {
    // Darwin's paper: KS3 19/21, IGCSE 15/49.
    const sheet = sheetFor({ questions: [q("1", "Key Stage 3", 19, 21), q("2", "IGCSE / GCSE", 15, 49)] }, config, "Mathematics");
    expect(sheet).toMatchObject({ result: "not_passed", failedRequired: "IGCSE / GCSE", canTeachUpTo: "None" });
    expect(Math.round(bestPercent(sheet) * 10) / 10).toBe(30.6);
    expect(bestPassMark(sheet)).toBe(80);
  });
  it("does not pass when IGCSE was not tried, even with an A-Level pass", () => {
    const sheet = sheetFor({ questions: [q("1", "Key Stage 3", 9), q("2", "IGCSE / GCSE", 0, 10, { attempted: false }), q("3", "AS / A-Level", 9)] }, config, "Mathematics");
    expect(sheet).toMatchObject({ result: "not_passed", failedRequired: "IGCSE / GCSE" });
    expect(bestPercent(sheet)).toBe(0);
  });
  it("passes when both pass, and a failed A-Level keeps IGCSE as the level", () => {
    const sheet = sheetFor({ questions: [q("1", "Key Stage 3", 9), q("2", "IGCSE / GCSE", 8), q("3", "AS / A-Level", 2)] }, config, "Mathematics");
    expect(sheet).toMatchObject({ result: "passed", canTeachUpTo: "IGCSE / GCSE" });
    expect(sheet).not.toHaveProperty("failedRequired");
  });
  it("waits for a person when a required level has no pass mark", () => {
    const igcseOnly = { paperPassRules: [{ subject: "Mathematics" as const, level: "IGCSE / GCSE" as const, percent: 80 }] };
    expect(sheetFor({ questions: [q("1", "IGCSE / GCSE", 9)] }, igcseOnly, "Mathematics").result).toBe("pass_mark_missing");
  });
  it("keeps one level enough for other subjects", () => {
    const physics = { paperPassRules: config.paperPassRules.map((r) => ({ ...r, subject: "Physics" as const })) };
    expect(sheetFor({ questions: [q("1", "Key Stage 3", 19, 21), q("2", "IGCSE / GCSE", 15, 49)] }, physics, "Physics").result).toBe("passed");
  });
});

describe("computeSheet", () => {
  it("adds marks per level, with pass or not passed from the rule, and takes no result from the AI", () => {
    const sheet = computeSheet(
      { questions: [q("1", "Key Stage 3", 9), q("2", "Key Stage 3", 9), q("3", "IGCSE / GCSE", 3)] },
      rules([["Key Stage 3", 50], ["IGCSE / GCSE", 50]]),
    );
    expect(sheet.levels[0]).toEqual({ level: "Key Stage 3", scored: 18, max: 20, percent: 90, passPercent: 50, result: "passed" });
    expect(sheet.levels[1]).toMatchObject({ scored: 3, max: 10, percent: 30, result: "not_passed" });
    expect(sheet).toMatchObject({ total: 21, max: 30, result: "passed", canTeachUpTo: "Key Stage 3" });
  });
  it("treats a score exactly at the pass mark as a pass", () => {
    expect(computeSheet({ questions: [q("1", "AP", 5)] }, rules([["AP", 50]])).levels[4].result).toBe("passed");
  });
  it("says a level was not done when no question was tried, or none exists", () => {
    const sheet = computeSheet({ questions: [q("1", "IB SL / HL", 0, 10, { attempted: false })] }, rules([["IB SL / HL", 50]]));
    expect(sheet.levels[3].result).toBe("not_done");
    expect(sheet.levels[0].result).toBe("not_done");
    expect(sheet.result).toBe("not_passed");
  });
  it("does not guess a result with no pass mark, and keeps the marks", () => {
    const sheet = computeSheet({ questions: [q("1", "AP", 9)] }, rules([]));
    expect(sheet.levels[4]).toMatchObject({ scored: 9, passPercent: null, result: "pass_mark_missing" });
    expect(sheet).toMatchObject({ result: "pass_mark_missing", canTeachUpTo: "Pass mark missing for AP" });
  });
  it("names the level with no pass mark beside the highest level passed", () => {
    const sheet = computeSheet({ questions: [q("1", "IGCSE / GCSE", 9), q("2", "AS / A-Level", 9)] }, rules([["IGCSE / GCSE", 50]]));
    expect(sheet.canTeachUpTo).toBe("IGCSE / GCSE; pass mark missing for AS / A-Level");
  });
  it("compares the exact percentage, not the rounded one", () => {
    const sheet = computeSheet({ questions: [q("1", "AP", 2, 3)] }, rules([["AP", 66.7]]));
    expect(sheet.levels[4]).toMatchObject({ percent: 66.7, result: "not_passed" });
  });
  it("counts an unreadable answer as no marks", () => {
    const sheet = computeSheet({ questions: [q("1", "AP", null), q("2", "AP", 8)] }, rules([["AP", 50]]));
    expect(sheet.levels[4]).toMatchObject({ scored: 8, max: 20, percent: 40, result: "not_passed" });
  });
});

describe("canTeachUpTo", () => {
  it("shows the highest level passed, and ignores a failed lower level", () => {
    expect(canTeachUpTo(["AS / A-Level"])).toBe("AS / A-Level");
    expect(canTeachUpTo(["Key Stage 3", "IGCSE / GCSE"])).toBe("IGCSE / GCSE");
  });
  it("names each peer top level that was passed", () => {
    expect(canTeachUpTo(["AS / A-Level", "AP", "Key Stage 3"])).toBe("AS / A-Level, AP");
  });
  it("uses Other only when nothing higher passed, and None when nothing did", () => {
    expect(canTeachUpTo(["Other"])).toBe("Other");
    expect(canTeachUpTo(["Other", "Key Stage 3"])).toBe("Key Stage 3");
    expect(canTeachUpTo([])).toBe("None");
  });
});

describe("checkPaperMarks", () => {
  const marks = (questions: PaperQuestion[]) => ({ questions, comment: "", missingPages: null });
  it("passes good marks", () => {
    expect(checkPaperMarks(marks([q("1", "AP", 5), q("2", "AP", null)]))).toEqual([]);
  });
  it("refuses a mark above its maximum, below zero, a repeat, no maximum, and no questions", () => {
    expect(checkPaperMarks(marks([q("1", "AP", 11)]))[0]).toMatch(/11 marks of 10/);
    expect(checkPaperMarks(marks([q("1", "AP", -1)]))).toHaveLength(1);
    expect(checkPaperMarks(marks([q("1", "AP", 1), q("1", "AP", 1)]))[0]).toMatch(/twice/);
    expect(checkPaperMarks(marks([q("1", "AP", 0, 0)]))[0]).toMatch(/no maximum/);
    expect(checkPaperMarks(marks([]))[0]).toMatch(/No questions/);
  });
  it("refuses marks on a question that was not tried", () => {
    expect(checkPaperMarks(marks([q("1", "AP", 5, 10, { attempted: false })]))[0]).toMatch(/not tried/);
    expect(checkPaperMarks(marks([q("1", "AP", 0, 10, { attempted: false })]))).toEqual([]);
  });
  it("refuses a blank mark on an answer the AI says it could read", () => {
    expect(checkPaperMarks(marks([q("1", "AP", null, 10, { readable: true })]))[0]).toMatch(/could be read/);
  });
});

describe("paperNeedsCheck", () => {
  it("is set only by an unreadable answer or a missing page", () => {
    expect(paperNeedsCheck({ questions: [q("1", "AP", 5)], comment: "", missingPages: null })).toBe(false);
    expect(paperNeedsCheck({ questions: [q("1", "AP", null)], comment: "", missingPages: null })).toBe(true);
    expect(paperNeedsCheck({ questions: [q("1", "AP", 5)], comment: "", missingPages: "Page 3" })).toBe(true);
  });
});

describe("rubric", () => {
  const rubric = (patch: Partial<MockRubric["items"]> = {}): MockRubric => ({
    items: { ...Object.fromEntries(RUBRIC_ITEMS.map((id) => [id, 10])), ...patch } as MockRubric["items"],
    comments: "",
  });
  const legacy = (): MockRubric => ({ items: Object.fromEntries(LEGACY_RUBRIC_ITEMS.map((id) => [id, 8])) as MockRubric["items"], comments: "" });
  it("has 14 items in 5 parts, worth 140", () => {
    expect(RUBRIC_ITEMS).toHaveLength(14);
    expect(rubricTotals(rubric())).toMatchObject({ total: 140, max: 140, percent: 100, complete: true });
    expect(rubricTotals(rubric()).parts.map((p) => p.max)).toEqual([30, 30, 20, 20, 40]);
  });
  it("keeps a result from the old 10-item form valid, out of 100", () => {
    expect(checkRubric(legacy())).toEqual([]);
    expect(rubricTotals(legacy())).toMatchObject({ total: 80, max: 100, percent: 80, complete: true });
    expect(rubricTotals(legacy()).parts).toHaveLength(4);
  });
  it("needs every new item on the new form, and no required-checks answer (removed 25 Nov 2026)", () => {
    expect(checkRubric({ ...rubric(), items: { ...rubric().items, hygiene: undefined } })).toEqual(["hygiene is missing."]);
    expect(checkRubric(rubric())).toEqual([]);
    expect(rubricNeedsCheck({ ...rubric(), checksDone: null })).toBe(false);
  });
  it("suggests a Stress Test score from the ticks", () => {
    expect(stressSuggestion()).toBe(1);
    expect(stressSuggestion({ listens: true, explains: false, plan: false })).toBe(4);
    expect(stressSuggestion({ listens: true, explains: true, plan: false })).toBe(7);
    expect(stressSuggestion({ listens: true, explains: true, plan: true })).toBe(10);
  });
  it("adds parts, and a blank item scores nothing and needs a check", () => {
    const totals = rubricTotals(rubric({ accuracy: 7, pace: null }));
    expect(totals.parts[0].scored).toBe(27);
    expect(totals.parts[1].scored).toBe(20);
    expect(totals).toMatchObject({ total: 127, complete: false });
    expect(rubricNeedsCheck(rubric({ pace: null }))).toBe(true);
  });
  it("accepts a score between the printed bands, and refuses one off the scale", () => {
    expect(checkRubric(rubric({ accuracy: 8 }))).toEqual([]);
    expect(checkRubric(rubric({ accuracy: 0 }))).toHaveLength(1);
    expect(checkRubric(rubric({ accuracy: 11 }))).toHaveLength(1);
    expect(checkRubric(rubric({ accuracy: 7.5 }))).toHaveLength(1);
    expect(checkRubric({ items: { ...rubric().items, accuracy: undefined as never }, comments: "" })[0]).toMatch(/accuracy/);
  });
});
