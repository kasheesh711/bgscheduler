import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
import type { HiringData } from "../dashboard";
import { HrScreen } from "../role-screens";

const data = (end: string) => ({
  config: { callThreshold: null },
  candidates: [], callOrder: [], decisions: [], headDecisions: [],
  calls: [{ candidateId: "c1", start: end, end }],
}) as unknown as HiringData;

const html = (d: HiringData) => renderToStaticMarkup(<HrScreen data={d} command={async () => false} busy={false} onOpenResults={() => {}} />);

describe("HrScreen with HR calls off (Gift's review link)", () => {
  it("shows only the review list when every call on record has ended", () => {
    const page = html(data("2026-11-24T02:30:00.000Z"));
    expect(page).not.toContain("calls");
  });
});
