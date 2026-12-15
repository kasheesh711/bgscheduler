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

  it("keeps a Hire recommendation out of paper entry when the account lacks review access", () => {
    const pending = {
      ...data("2026-11-24T02:30:00.000Z"),
      candidates: [{ id: "c1", name: "Sample Tutor" }],
      headDecisions: [{ candidateId: "c1", decision: "hire", head: "Peat", reason: "Clear examples." }],
    } as unknown as HiringData;
    expect(html(pending)).not.toContain("Open assessment");
    expect(html({ ...pending, reviewAccess: { hr: true, gift: false } })).toContain("Open final review");
  });

  it("shows the sender Gift's recent sign-offs, and nothing to Gift herself (Kevin, 30 Nov 2026)", () => {
    const sent = new Date().toISOString();
    const base = {
      ...data("2026-11-24T02:30:00.000Z"),
      candidates: [{ id: "c1", name: "Sample Rattan" }, { id: "c2", name: "Sample Old" }],
      headDecisions: [{ candidateId: "c1", decision: "hire", at: "2025-12-01T00:00:00.000Z" }, { candidateId: "c2", decision: "hire", at: "2025-12-01T00:00:00.000Z" }],
      decisions: [
        { id: "d1", candidateId: "c1", decision: "hire", status: "sent", reason: "", sentAt: sent, createdAt: sent },
        { id: "d2", candidateId: "c2", decision: "hire", status: "sent", reason: "", sentAt: "2026-01-01T00:00:00.000Z", createdAt: "2026-01-01T00:00:00.000Z" },
      ],
    };
    const sender = html({ ...base, reviewAccess: { hr: true, gift: false } } as unknown as HiringData);
    expect(sender).toContain("Gift decided");
    expect(sender).toContain("Sample Rattan");
    expect(sender).toContain("Approved");
    expect(sender).not.toContain("Sample Old");
    expect(html({ ...base, reviewAccess: { hr: false, gift: true } } as unknown as HiringData)).not.toContain("Gift decided");
  });
});
