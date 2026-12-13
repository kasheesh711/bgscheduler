import { beforeEach, describe, expect, it, vi } from "vitest";
import { auth } from "@/lib/auth";
import { configSchema } from "../model";
import { GET } from "@/app/api/hiring/route";
import { dashboard, hiringCandidateRecord } from "../service";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ cacheLife: vi.fn(), cacheTag: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ getDb: vi.fn(() => ({})) }));
vi.mock("next/server", async (actual) => ({ ...(await actual<typeof import("next/server")>()), after: vi.fn() }));
vi.mock("../worker", () => ({ deliverBookingMessages: vi.fn() }));
vi.mock("../google", () => ({ googleConnectionStatus: vi.fn(async () => ({ connected: true })) }));
vi.mock("@/lib/progress-tests/teacher-access", () => ({ resolveTeacherCanonicalKeys: vi.fn(async () => []) }));
vi.mock("../service", () => ({
  settings: vi.fn(async () => ({ config: configSchema.parse({}) })),
  dashboard: vi.fn(async () => ({ config: configSchema.parse({}), candidates: [] })),
  hiringCandidateRecord: vi.fn(async (_db: unknown, id: string) => ({ id, reviewNote: "Note" })),
  callCalendarState: vi.fn(async () => "readable"),
  candidateById: vi.fn(),
}));

const ID = "00000000-0000-4000-8000-000000000001";
const get = (query: string) => GET(new Request(`https://app.example.com/api/hiring${query}`));
const as = (user: Record<string, unknown> | null) => vi.mocked(auth).mockResolvedValue((user && { user }) as never);

beforeEach(() => {
  vi.mocked(auth).mockReset();
  vi.mocked(dashboard).mockClear();
  vi.mocked(hiringCandidateRecord).mockClear();
});

describe("GET /api/hiring list and one-candidate reads", () => {
  it("refuse the same people", async () => {
    for (const user of [null, { email: "staff@example.com", role: "user" }, { email: "staff@example.com", role: "admin", allowedPages: ["/search"] }]) {
      as(user);
      const status = user ? 403 : 401;
      expect((await get("")).status).toBe(status);
      expect((await get(`?candidateId=${ID}&record=1`)).status).toBe(status);
    }
    expect(dashboard).not.toHaveBeenCalled();
    expect(hiringCandidateRecord).not.toHaveBeenCalled();
  });

  it("let the same people read, with no-store", async () => {
    as({ email: "staff@example.com", role: "admin", allowedPages: ["/hiring"] });
    const list = await get("");
    const record = await get(`?candidateId=${ID}&record=1`);
    expect([list.status, record.status]).toEqual([200, 200]);
    expect([list.headers.get("Cache-Control"), record.headers.get("Cache-Control")]).toEqual(["no-store", "no-store"]);
    expect(await record.json()).toEqual({ candidate: { id: ID, reviewNote: "Note" } });
  });
});
