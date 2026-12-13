import { describe, expect, it } from "vitest";
import { STAFF_CRITERIA, screenOutcome, staffCriteria } from "../criteria";

// Made-up scores only. The four roles by SEEK job id.
const people = STAFF_CRITERIA["95977289"];
const strategy = STAFF_CRITERIA["95977323"];
const marketing = STAFF_CRITERIA["95580121"];
const talent = STAFF_CRITERIA["96088431"];
const outcome = (criteria: typeof people, scores: (number | null)[], extra: { seekStage?: string; statesNoExperience?: boolean } = {}) =>
  screenOutcome(criteria, { scores, ...extra }).outcome;

describe("staff screening criteria", () => {
  it("has four equal dimensions with five anchors for each of the four roles", () => {
    expect(Object.keys(STAFF_CRITERIA).sort()).toEqual(["95580121", "95977289", "95977323", "96088431"]);
    for (const [id, criteria] of Object.entries(STAFF_CRITERIA)) {
      expect(criteria.seekJobId).toBe(id);
      expect(criteria.dimensions).toHaveLength(4);
      for (const dimension of criteria.dimensions) {
        expect(dimension.weight).toBe(0.25);
        expect(dimension.anchors).toHaveLength(5);
      }
    }
    expect([people.status, strategy.status, marketing.status, talent.status]).toEqual(["draft", "measured", "measured", "draft"]);
  });

  it("returns null for an unknown SEEK job id", () => {
    expect(staffCriteria("99999999")).toBeNull();
    expect(staffCriteria("95977323")).toBe(strategy);
  });

  it("passes at the pass line of each role and not below it", () => {
    for (const criteria of [people, marketing, talent]) {
      expect(outcome(criteria, [4, 4, 3, 3])).toBe("pass"); // 3.50
      expect(outcome(criteria, [4, 3, 3, 3])).toBe("look_again"); // 3.25
    }
    expect(outcome(marketing, [4, 4, 3, null])).toBe("pass"); // 3.67 from three scores
    expect(outcome(strategy, [4, 4, 3, null])).toBe("pass"); // 11/3 is the line: a thirds average must not miss it
    expect(outcome(strategy, [4, 4, 4, 3])).toBe("pass"); // 3.75
    expect(outcome(strategy, [4, 4, 3, 3])).toBe("look_again"); // 3.50 is below 3.67
  });

  it("reports the average, the count of scores and a reason", () => {
    const result = screenOutcome(strategy, { scores: [5, 4, null, 3] });
    expect(result).toMatchObject({ outcome: "pass", average: 4, scored: 3 });
    expect(result.reason).toContain("4.00");
  });

  it("treats a blank score as not enough evidence, never as zero", () => {
    expect(screenOutcome(marketing, { scores: [5, 5, null, null] })).toMatchObject({ outcome: "look_again", average: null, scored: 2 });
    expect(screenOutcome(strategy, { scores: [5, null, null, null] })).toMatchObject({ outcome: "look_again", average: null, scored: 1 });
    expect(screenOutcome(talent, { scores: [] })).toMatchObject({ outcome: "look_again", average: null, scored: 0 });
    // A value that is not a score from 1 to 5 is blank too.
    expect(screenOutcome(strategy, { scores: [5, 5, 0, Number.NaN] })).toMatchObject({ outcome: "look_again", scored: 2 });
  });

  it("holds a pass at look again when an earlier SEEK stage is Not Suitable", () => {
    for (const criteria of [people, strategy, marketing]) {
      expect(outcome(criteria, [5, 5, 5, 5], { seekStage: "Not Suitable" })).toBe("look_again");
      expect(outcome(criteria, [5, 5, 5, 5], { seekStage: "Inbox" })).toBe("pass");
    }
    // Talent Acquisition has no measured hold in this version.
    expect(outcome(talent, [5, 5, 5, 5], { seekStage: "Not Suitable" })).toBe("pass");
  });

  it("Strategy & Ops and Talent Acquisition: not pass at an average of 2.33 or lower, with 3 or 4 scores", () => {
    for (const criteria of [strategy, talent]) {
      expect(outcome(criteria, [3, 2, 2, null])).toBe("not_pass"); // 7/3 is the line
      expect(outcome(criteria, [2, 2, 2, 2])).toBe("not_pass");
      expect(outcome(criteria, [3, 3, 2, 2])).toBe("look_again"); // 2.50
      expect(outcome(criteria, [1, 1, null, null])).toBe("look_again"); // too few scores to reject
      expect(outcome(criteria, [1, 1, 1, 1], { seekStage: "Not Suitable" })).toBe("not_pass"); // the hold only stops a pass
    }
  });

  it("Marketing: not pass when 1 or more scores exist and none is above 2", () => {
    expect(outcome(marketing, [2, 2, 1, 2])).toBe("not_pass");
    expect(outcome(marketing, [2, null, null, null])).toBe("not_pass");
    expect(outcome(marketing, [3, 1, 1, 1])).toBe("look_again");
    expect(outcome(marketing, [null, null, null, null])).toBe("look_again");
  });

  it("People Development: not pass only when the applicant states no experience and no score is above 2", () => {
    expect(outcome(people, [2, 1, 2, 2], { statesNoExperience: true })).toBe("not_pass");
    expect(outcome(people, [null, null, null, null], { statesNoExperience: true })).toBe("not_pass");
    expect(outcome(people, [2, 1, 2, 2])).toBe("look_again");
    expect(outcome(people, [3, 1, 2, 2], { statesNoExperience: true })).toBe("look_again");
  });
});
