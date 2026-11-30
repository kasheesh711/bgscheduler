import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(), usePathname: () => "/hiring/ats-outcomes" }));
import { phoneNames } from "../ats-paper-backtest";

describe("ATS phone names", () => {
  it("keeps a short name up to 15 characters and shortens longer ones to initials", () => {
    const names = phoneNames(["Sample Bea Stand", "Sample Oil Kittiphong Trial-Fixturanon"]);
    expect(names.get("Sample Bea Stand")).toBe("S. Bea Stand");
    expect(names.get("Sample Oil Kittiphong Trial-Fixturanon")).toBe("S. Oil K. T.");
  });
  it("keeps the longer short name where two people would share the initials form", () => {
    const names = phoneNames(["Sample Lin Duangporn Mimic", "Sample Lin Duangporn Match"]);
    expect(names.get("Sample Lin Duangporn Mimic")).toBe("S. Lin Duangporn Mimic");
    expect(names.get("Sample Lin Duangporn Match")).toBe("S. Lin Duangporn Match");
  });
});
