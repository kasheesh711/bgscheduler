import { describe, expect, it } from "vitest";
import { onboardingIntake } from "../onboarding";

const base = {
  legalName: "Test Person",
  preferredName: "Test",
  phone: "+66 81 000 0000",
  onsiteEmail: "test.onsite@example.com",
  onlineEmail: "test.online@example.com",
  lineId: "test.person",
  earliestStart: "2026-12-01",
};

describe("onboardingIntake profileFacts", () => {
  it("accepts an intake without profileFacts", () => expect(onboardingIntake.parse(base).profileFacts).toBeUndefined());
  it("keeps profileFacts up to 1000 characters", () => expect(onboardingIntake.parse({ ...base, profileFacts: " IELTS 8.0 " }).profileFacts).toBe("IELTS 8.0"));
  it("rejects profileFacts over 1000 characters", () => expect(() => onboardingIntake.parse({ ...base, profileFacts: "x".repeat(1001) })).toThrow());
  it("treats an empty profileFacts as absent", () => expect(onboardingIntake.parse({ ...base, profileFacts: "  " }).profileFacts).toBeUndefined());
});
