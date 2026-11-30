import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
import { bandSize, riverAxis } from "../overview-priorities";

describe("Overview river", () => {
  it("sizes bands by the square root with a 3% floor", () => {
    expect(bandSize(115, 115)).toBe(78);
    expect(bandSize(1, 115)).toBe(Math.max(3, 78 * Math.sqrt(1 / 115)));
    expect(bandSize(0, 115)).toBe(3);
  });
  it("centres every band on the largest band's middle line, which touches the top", () => {
    expect(riverAxis([64, 30, 10])).toBe(34);
    expect(riverAxis([])).toBe(2);
  });
});
