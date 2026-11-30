import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/hiring/current-funnel/route";
import { auth } from "@/lib/auth";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ getDb: vi.fn(() => ({})) }));
vi.mock("next/server", async (actual) => ({ ...(await actual<typeof import("next/server")>()), after: vi.fn() }));
vi.mock("../worker", () => ({ deliverOutbox: vi.fn() }));
vi.mock("../service", () => ({ audit: vi.fn(), reviewCandidate: vi.fn(), settings: vi.fn(), HiringEmailPreview: class {} }));
vi.mock("../current-funnel", () => ({
  currentFunnel: vi.fn(async () => ({
    now: "2026-11-29T05:00:00.000Z",
    rows: [],
    journeys: [{ id: "j", name: "Sample", atsScore: null, subjects: ["Physics"], reached: ["SEEK"], scoreExit: null, status: "new", waived: false, reviews: [], signedAt: null }],
    stages: [],
    seekTimings: [],
  })),
}));

const get = (query: string) => GET(new Request(`https://app.example.com/api/hiring/current-funnel${query}`));

const as = (user: Record<string, unknown> | null) => vi.mocked(auth).mockResolvedValue((user && { user }) as never);
beforeEach(() => vi.mocked(auth).mockReset());

describe("GET /api/hiring/current-funnel", () => {
  it("sends the full report by default and the page view only for shape=2, both no-store", async () => {
    as({ email: "staff@example.com", role: "admin", allowedPages: ["/hiring"] });
    const [full, view] = await Promise.all([get(""), get("?shape=2")]);
    expect([full.headers.get("Cache-Control"), view.headers.get("Cache-Control")]).toEqual(["no-store", "no-store"]);
    const [a, b] = await Promise.all([full.json(), view.json()]);
    expect(a.shape).toBeUndefined();
    expect(a.journeys[0].reached).toEqual(["SEEK"]);
    expect(b.shape).toBe(2);
    expect(b.journeys[0]).toEqual({ id: "j", subjects: ["Physics"], reached: 1, name: "Sample", atsScore: null, status: "new" });
  });

  it("refuses both shapes to the same people", async () => {
    for (const user of [null, { email: "staff@example.com", role: "user" }, { email: "staff@example.com", role: "admin", allowedPages: ["/search"] }]) {
      as(user);
      expect([(await get("")).status, (await get("?shape=2")).status]).toEqual(user ? [403, 403] : [401, 401]);
    }
  });
});
