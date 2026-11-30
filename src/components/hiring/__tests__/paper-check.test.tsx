import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BookingShell } from "../booking";
import { PaperCheck, PaperVerdict } from "../paper-check";

const view = {
  id: "r1",
  name: "Ann <Example>",
  subject: "Physics",
  head: "Kru Ek",
  aiPercent: 67.5,
  passMark: 70,
  overrideFrom: 60,
  mock: "Sat 28 Nov, 12:00 (Bangkok)",
  updatedAt: "2026-11-24T03:00:00.000Z",
  done: null,
  open: true,
  comment: "Lost marks on units.",
  questions: [1, 2, 3, 4].map((n) => ({ id: String(n), level: "IGCSE / GCSE", max: 10, marks: n === 4 ? 6 : 7, reason: n === 4 ? "Wrong units." : "Method correct." })),
} as unknown as Parameters<typeof PaperCheck>[0]["view"];
// The page works out the server's sheet from view.rules and view.required; the samples have one level at view.passMark.
const html = (patch: { rules?: unknown; required?: unknown } & object = {}) => {
  const merged = { ...view, ...patch } as typeof view;
  const rules = merged.passMark === null ? [] : [["IGCSE / GCSE", merged.passMark]];
  return renderToStaticMarkup(<PaperCheck view={{ ...merged, rules: patch.rules ?? rules, required: patch.required ?? [] } as typeof view} token="t" />);
};
/** The words a reader sees, with the tags taken out. */
const text = (markup: string) => markup.replace(/<[^>]+>/g, "").replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/\s+/g, " ");

describe("PaperCheck", () => {
  it("has one header line: the name, then the task, subject, AI score, pass mark and mock time", () => {
    const page = html();
    expect(page).toContain("<h1");
    expect(page).toContain("Ann &lt;Example&gt;");
    // The page names its task in two words, the same two as the row in her list.
    expect(text(page)).toContain("Ann <Example>Mark paper · Physics · AI 67.5% · Pass mark 70% · Mock: Sat 28 Nov, 12:00 (Bangkok)");
    // A pass sends the candidate on to mock teaching, so the header says when none is booked yet.
    expect(text(html({ mock: null, passMark: null }))).toContain("Mark paper · Physics · AI 67.5% · No mock booked");
    // Each dot belongs to the fact after it, so the CSS can keep a fact whole and hide a dot that would start a line.
    expect(page.match(/<span><span class="[^"]*dot[^"]*"> · <\/span>/g)).toHaveLength(4);
    // No block of labelled facts, and the note is beside the paper.
    expect(page).not.toContain("<dl");
    expect(text(page)).toContain("Marked paperPersonal data. Do not share.");
  });

  it("keeps each question's level, maximum, AI mark and AI reason, the full paper link and the comment", () => {
    const page = html();
    expect(page.match(/IGCSE \/ GCSE/g)).toHaveLength(4);
    expect(page.match(/of 10/g)).toHaveLength(4);
    expect(page).toContain("AI gave 6: Wrong units.");
    expect(page).toContain('href="/api/hiring/paper-check/t/paper" target="_blank" rel="noreferrer"');
    // A comment that came with the page is the AI marker's, and the label says so.
    expect(page).toContain("AI’s comment (you can change it)");
    expect(page).not.toContain("Comment (optional)");
    expect(html({ comment: "" })).toContain("Comment (optional)");
    expect(page).toContain("Lost marks on units.");
    // Half-mark buttons beside each mark, named for a screen reader.
    expect(page).toContain('aria-label="Question 4: half a mark more"');
    expect(page).toContain('aria-label="Question 4: half a mark less"');
    // − and + are out of the tab order: Tab goes from mark to mark, and the arrow keys move a mark by half (step 0.5).
    expect(page.match(/<button type="button" tabindex="-1"[^>]*aria-label="Question \d: half a mark (less|more)"/g)).toHaveLength(8);
    expect(page.match(/<input[^>]*type="number"[^>]*step="0.5"/g)).toHaveLength(4);
    expect(text(page)).toContain("Your marksHalf marks allowed");
    // Each button says its step, so "+" is not read as one whole mark.
    expect(page.match(/>−½<\/button>/g)).toHaveLength(4);
    expect(page.match(/>\+½<\/button>/g)).toHaveLength(4);
  });

  it("keeps each question's name on the line of its buttons: the name, then the mark row, with nothing between", () => {
    const page = html();
    // The label and the mark row are the first two cells of the row's grid; the maximum and the level are the line under them.
    expect(page.match(/<li class="[^"]*question[^"]*"[^>]*><label for="q-\d" class="[^"]*label[^"]*">Question \d<\/label><div class="[^"]*markRow[^"]*">/g)).toHaveLength(4);
    expect(text(page)).toContain("of 10 · IGCSE / GCSEAI gave 6: Wrong units.");
    const css = readFileSync("src/components/hiring/paper-check.module.css", "utf8");
    expect(css).toMatch(/\.question \{\s*display: grid;\s*grid-template-columns: minmax\(0, 1fr\) auto;/);
  });

  it("opens the paper large on a phone and comes back, with one button each way", () => {
    const page = html();
    expect(page).toMatch(/<button type="button" class="[^"]*readPaper[^"]*"><span>Read paper<\/span><\/button>/);
    expect(page).toMatch(/<button type="button" class="[^"]*backToMarks[^"]*">← Back to marks<\/button>/);
    // The marks stay mounted while the paper is open (CSS hides them), so a changed mark is still there after coming back.
    const css = readFileSync("src/components/hiring/paper-check.module.css", "utf8");
    expect(css).toMatch(/\.split\[data-reading\] \.marks > :not\(\.submit\) \{\s*display: none;/);
    expect(readFileSync("src/components/hiring/paper-check.tsx", "utf8")).not.toMatch(/reading \? null|!reading &&/);
  });

  it("says before the save what the save will do, with one button that names the result", () => {
    const page = html();
    expect(text(page)).toContain("AI 67.5% → You 67.5% → Not passed");
    expect(text(page)).toContain("Sends the rejection email. Saving is final.");
    // A save that rejects says so on the button, in the reject colour. A pass has the plain button.
    expect(page.match(/<button[^>]*class="[^"]*saveFail[^"]*"[^>]*>Save: Not passed<\/button>/g)).toHaveLength(1);
    const pass = html({ questions: view.questions.map((q) => ({ ...q, marks: 7 })) });
    expect(pass).toMatch(/<button[^>]*>Save: Pass<\/button>/);
    expect(pass).not.toContain("saveFail");
    // No pass mark for the subject: no result to name.
    expect(html({ passMark: null })).toMatch(/<button[^>]*>Save marks<\/button>/);
    expect(page).not.toMatch(/Submit my marks|>Save marks</);
    // An untouched page keeps no copy, so it does not say that it does.
    expect(page).not.toContain("Changes kept on this device");
    // A near miss inside the allowed distance can pass anyway; outside it the choice is not shown.
    expect(page).toContain("Pass anyway");
    expect(html({ overrideFrom: 68 })).not.toContain("Pass anyway");
    expect(page).not.toMatch(/head override|Go to question/);
  });

  it("asks once before a save that rejects, and says what to do when a save fails", () => {
    const source = readFileSync("src/components/hiring/paper-check.tsx", "utf8");
    expect(source).toContain("if (fails && !window.confirm(`Save these marks? ${view.name} does not pass. The rejection email goes to the candidate.`)) return;");
    expect(source.match(/window\.confirm/g)).toHaveLength(1);
    expect(source).toContain("Your marks were not saved. ${body.error ?");
    expect(source).toContain("Changes kept on this device until you save.");
    // The count for the reason: how many more, and nothing when it is enough.
    expect(source).toContain("Write {reasonLeft} more character");
  });

  it("does not show a pass for a Mathematics paper that fails a required level", () => {
    // Kevin, 30 Nov 2026: KS3 90% and IGCSE 60% is not a pass at 80%; the best level alone would read as one.
    const questions = [["Key Stage 3", 9], ["IGCSE / GCSE", 6]].map(([level, marks], n) => ({ id: String(n + 1), level, max: 10, marks, reason: "" }));
    const rules = [["Key Stage 3", 80], ["IGCSE / GCSE", 80]];
    const page = text(html({ subject: "Mathematics", questions, passMark: 80, rules, required: ["Key Stage 3", "IGCSE / GCSE"] }));
    expect(page).toContain("Save: Not passed");
    expect(page).not.toContain("Save: Pass");
  });

  it("decides pass on the exact figure, as the server does, and never shows a rounded-up pass", () => {
    // 20 of 30 is 66.666…%. Rounded it reads 66.7, which is over a pass mark of 66.67; exact it is under.
    const three = [7, 7, 6].map((marks, n) => ({ id: String(n + 1), level: "IGCSE / GCSE", max: 10, marks, reason: "" }));
    const under = text(html({ questions: three, passMark: 66.67, overrideFrom: 60 }));
    expect(under).toContain("Not passed");
    expect(under).toContain("Save: Not passed");
    expect(under).not.toContain("66.7%");
    expect(under).toContain("You 66.6%");
    // Pass anyway is still offered: the exact figure is in its range.
    expect(under).toContain("Pass anyway");
    // At the pass mark exactly, it passes.
    expect(text(html({ questions: three, passMark: 66.6, overrideFrom: 60 }))).toContain("Save: Pass");
  });

  it("names the question to fix when a mark is missing", () => {
    const page = html({ questions: view.questions.map((q) => (q.id === "2" ? { ...q, marks: null } : q)) });
    expect(page).toContain("Question 2 needs a mark from 0 to 10.");
    expect(page).toMatch(/<button[^>]*disabled=""[^>]*>Save marks/);
    expect(page).not.toContain("saveFail");
  });

  it("shows the recorded check and no form when the check is done", () => {
    const done = { passed: true, percent: 72, head: "Kru Ek", override: null };
    expect(html({ done })).toContain("Kru Ek marked this paper: 72%. Pass.");
    expect(html({ done: { ...done, passed: false, percent: 65 } })).toContain("65%. Not passed.");
    expect(html({ done: { ...done, override: "Strong lesson plan and clear voice." } })).toContain("Pass by override.");
    for (const page of [html({ done }), html({ open: false })]) {
      expect(page).not.toContain("Save marks");
      expect(page).not.toContain("<input");
      expect(page).toContain("Personal data. Do not share.");
    }
    // The receipt is compact and has the way back to her list.
    expect(html({ done })).toMatch(/<div role="status" tabindex="-1" class="[^"]*receipt[^"]*" data-result="pass">/);
    expect(html({ done: { ...done, passed: false } })).toContain('data-result="fail"');
    // Who can change a save, and one next step as a button.
    expect(text(html({ done }))).toContain("To change it, ask Kevin.My hiring list");
    expect(html({ done })).toMatch(/<a class="[^"]*button[^"]*receiptBack[^"]*" href="\/hiring\?view=heads">My hiring list<\/a>/);
    // The task is done, so the header no longer names it.
    expect(text(html({ done }))).not.toContain("Mark paper");
  });

  it("says the paper needs no check when the check is closed", () => {
    expect(html({ open: false })).toContain("This paper no longer needs a check.");
  });
});

describe("PaperVerdict", () => {
  const line = (result: Parameters<typeof PaperVerdict>[0]["result"], you = 72) => text(renderToStaticMarkup(<PaperVerdict ai={67.5} you={you} result={result} />));
  it("has three forms, each with what happens next", () => {
    expect(line("pass")).toBe("AI 67.5% → You 72% → PassGoes on to mock teaching. Saving is final.");
    expect(line("fail", 65)).toBe("AI 67.5% → You 65% → Not passedSends the rejection email. Saving is final.");
    expect(line("override", 65)).toBe("AI 67.5% → You 65% → Pass anywayGoes on to mock teaching. Saving is final.");
    // No pass mark for the subject: the score alone.
    expect(line(null)).toBe("AI 67.5% → You 72%Saving is final.");
  });
});

describe("BookingShell for the paper check", () => {
  it("has the plain shell of the interviewer brief: no banner", () => {
    const page = renderToStaticMarkup(<BookingShell kind="paper-check">x</BookingShell>);
    expect(page).not.toContain("BeGifted Education");
    expect(page).not.toContain("<header");
    expect(page).toContain('data-brief=""');
    expect(renderToStaticMarkup(<BookingShell kind="paper-check" bare>x</BookingShell>)).toContain('data-bare=""');
    // The other pages keep their banner.
    expect(renderToStaticMarkup(<BookingShell kind="brief">x</BookingShell>)).toContain("BeGifted Education");
  });
});
