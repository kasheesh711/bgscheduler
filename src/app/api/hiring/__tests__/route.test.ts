import { beforeEach, describe, expect, it, vi } from "vitest";
import { HiringError } from "@/lib/hiring/model";

vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: vi.fn() }));
vi.mock("@/lib/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/hiring/access", () => ({ requireHiringAdmin: vi.fn(), headKeyFor: vi.fn() }));
vi.mock("@/lib/hiring/service", () => ({ moveVisitByStaff: vi.fn(), staffVisitTimes: vi.fn(), reviewCandidate: vi.fn() }));
vi.mock("@/lib/hiring/worker", () => ({ deliverBookingMessages: vi.fn(), deliverOutbox: vi.fn() }));
vi.mock("@/lib/hiring/assessment-files", () => ({}));
vi.mock("@/lib/hiring/capacity-cache", () => ({}));
vi.mock("@/lib/hiring/marking", () => ({}));
vi.mock("@/lib/hiring/head-schedule", () => ({}));
vi.mock("@/lib/hiring/queue", () => ({}));
vi.mock("@/lib/hiring/decisions", () => ({}));
vi.mock("@/lib/hiring/final-review", () => ({}));
vi.mock("@/lib/hiring/google", () => ({}));
vi.mock("@/lib/hiring/role-views", () => ({}));

import { after } from "next/server";
import { requireHiringAdmin } from "@/lib/hiring/access";
import { moveVisitByStaff, staffVisitTimes } from "@/lib/hiring/service";
import { GET, POST } from "../route";

const ID = "7b0c2f0e-6f0a-4c7e-9a56-3f5a2f6b1c11";
const URL_ = "https://app.test/api/hiring";
const post = (body: unknown, origin = "https://app.test") =>
  POST(new Request(URL_, { method: "POST", headers: { origin, "Content-Type": "application/json" }, body: JSON.stringify(body) }));
const move = { action: "move_visit", id: ID, revision: 3, mockStart: "2026-12-02T04:00:00.000Z", reason: "The head works from home" };

describe("staff change a visit time: /api/hiring", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireHiringAdmin).mockResolvedValue("staff@example.com");
  });

  it("gives the open times to a hiring admin only, for a valid candidate id", async () => {
    vi.mocked(staffVisitTimes).mockResolvedValue({ subject: "Physics" } as never);
    const ok = await GET(new Request(`${URL_}?visitTimes=${ID}`));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("Cache-Control")).toBe("no-store");
    expect(await ok.json()).toEqual({ subject: "Physics" });
    expect(staffVisitTimes).toHaveBeenCalledWith(ID);

    expect((await GET(new Request(`${URL_}?visitTimes=not-an-id`))).status).toBe(400);
    vi.mocked(requireHiringAdmin).mockRejectedValue(new HiringError(403, "Hiring access is required."));
    expect((await GET(new Request(`${URL_}?visitTimes=${ID}`))).status).toBe(403);
    expect(staffVisitTimes).toHaveBeenCalledTimes(1);
  });

  it("saves a change with the signed-in person as the actor, then delivers the messages", async () => {
    vi.mocked(moveVisitByStaff).mockResolvedValue({ examStart: null, mockStart: move.mockStart });
    const response = await post(move);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, examStart: null, mockStart: move.mockStart });
    expect(moveVisitByStaff).toHaveBeenCalledWith(ID, move, "staff@example.com");
    expect(after).toHaveBeenCalledTimes(1);
  });

  it("refuses another site, a person with no hiring access, and a bad body, before anything is saved", async () => {
    expect((await post(move, "https://other.test")).status).toBe(403);
    for (const bad of [
      { ...move, reason: "no" },
      { ...move, id: "x" },
      { ...move, mockStart: "tomorrow at ten" },
      { ...move, start: "2026-12-02T04:00:00" },
      { ...move, extra: 1 },
      { ...move, revision: -1 },
    ])
      expect((await post(bad)).status).toBe(400);
    vi.mocked(requireHiringAdmin).mockRejectedValue(new HiringError(401, "Sign in to view hiring."));
    expect((await post(move)).status).toBe(401);
    expect(moveVisitByStaff).not.toHaveBeenCalled();
    expect(after).not.toHaveBeenCalled();
  });

  it("passes on the server's refusal as its message and status", async () => {
    vi.mocked(moveVisitByStaff).mockRejectedValue(new HiringError(409, "That mock teaching time is no longer open. Choose another time."));
    const response = await post(move);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "That mock teaching time is no longer open. Choose another time." });
    expect(after).not.toHaveBeenCalled();
  });
});
