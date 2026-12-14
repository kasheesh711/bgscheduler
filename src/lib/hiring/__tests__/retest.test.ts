import { describe, expect, it } from "vitest";
import { computeSheet } from "../marking-sheet";
import { retestEmail, retestKey, retestScore, retestSubjects } from "../retest";
import { readBookingToken, bookingToken } from "../tokens";

const config = {
  subjectPriority: [
    { subject: "Mathematics" as const, hiring: true },
    { subject: "Thai" as const, hiring: true },
    { subject: "Biology" as const, hiring: true },
    { subject: "Chemistry" as const, hiring: false },
    { subject: "Psychology" as const, hiring: true },
  ],
  interviewers: [
    { subjects: ["Mathematics", "Thai", "Chemistry"] },
    { subjects: ["Psychology"] },
  ],
};

describe("retestSubjects", () => {
  it("keeps ticked subjects that are hiring, have a head and were never sat, highest priority first", () => {
    // Biology has no head, Chemistry is not hiring, Thai was the failed paper, English Language is not in the priority list.
    expect(retestSubjects(["Psychology", "Biology", "Chemistry", "Thai", "Mathematics", "English Language"], ["Thai"], config as never)).toEqual([
      "Mathematics",
      "Psychology",
    ]);
  });
  it("is empty when nothing is left", () => {
    expect(retestSubjects(["Thai"], ["Thai"], config as never)).toEqual([]);
  });
});

describe("retestScore", () => {
  const q = (marks: number, max: number, level = "IGCSE / GCSE" as const) => ({ id: String(Math.random()), level, attempted: true, readable: true, marks, max, reason: "" });
  it("gives the marks, the percent and the saved pass mark", () => {
    const sheet = computeSheet({ questions: [q(20, 30), q(15, 20)] }, new Map([["IGCSE / GCSE", 80]]));
    expect(retestScore(sheet)).toEqual({ score: "35 out of 50 marks (70%)", passMark: "80%" });
  });
  it("gives each level's figures when several levels were sat, as a paper passes on any one level", () => {
    const sheet = computeSheet({ questions: [q(7, 10), q(5, 10, "AS / A-Level" as never)] }, new Map([["IGCSE / GCSE", 80], ["AS / A-Level", 70]]));
    expect(retestScore(sheet)).toEqual({
      score: "IGCSE / GCSE: 7 out of 10 marks (70%); AS / A-Level: 5 out of 10 marks (50%)",
      passMark: "80% (IGCSE / GCSE), 70% (AS / A-Level)",
    });
  });
  it("names a required Mathematics level that was not answered", () => {
    const sheet = computeSheet(
      { questions: [q(19, 21, "Key Stage 3" as never), { ...q(0, 49), attempted: false }] },
      new Map([["Key Stage 3", 80], ["IGCSE / GCSE", 80]]), ["Key Stage 3", "IGCSE / GCSE"],
    );
    expect(retestScore(sheet).score).toBe("Key Stage 3: 19 out of 21 marks (90.5%); IGCSE / GCSE: not answered");
  });
});

describe("retestEmail", () => {
  it("states the failed subject, the score, the pass mark and the link", () => {
    const email = retestEmail({
      name: "Athisaya",
      failed: "Thai",
      score: { score: "35 out of 50 marks (70%)", passMark: "80%" },
      subjects: ["Mathematics", "Psychology"],
      url: "https://bgscheduler.vercel.app/hiring/book/abc",
      location: "Gaysorn",
      days: 30,
    });
    for (const text of ["Thai", "35 out of 50 marks (70%)", "The pass mark is 80%", "Mathematics, Psychology", "https://bgscheduler.vercel.app/hiring/book/abc", "one retest"])
      expect(email.text).toContain(text);
    expect(email.html).toContain("https://bgscheduler.vercel.app/hiring/book/abc");
  });
});

describe("retest link", () => {
  it("is its own link kind, and older kinds keep their index", () => {
    const id = "11111111-2222-4333-8444-555555555555";
    const exp = new Date("2026-12-30T00:00:00Z");
    expect(readBookingToken(bookingToken(id, "retest", exp, "s"), new Date("2026-12-01T00:00:00Z"), "s")).toMatchObject({ id, kind: "retest" });
    expect(readBookingToken(bookingToken(id, "two-day", exp, "s"), new Date("2026-12-01T00:00:00Z"), "s").kind).toBe("two-day");
    expect(retestKey(id)).toBe(`${id}:retest-invite`);
  });
});
