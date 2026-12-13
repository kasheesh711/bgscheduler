import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/db", () => ({ getDb: vi.fn(() => ({})) }));
vi.mock("@/lib/hiring/print-pack", async () => {
  const actual = await vi.importActual<typeof import("@/lib/hiring/print-pack")>("@/lib/hiring/print-pack");
  return { ...actual, printItems: vi.fn() };
});

import { printItems, readPrintToken } from "@/lib/hiring/print-pack";
import { GET } from "../route";

const candidateId = "6f1c3c55-2d0e-4b7a-9c4e-1f2a3b4c5d6e";
const item = {
  bookingId: "b1", candidateId, name: "Test Person", subject: "Mathematics",
  start: new Date("2026-11-30T03:00:00Z"), end: new Date("2026-11-30T05:00:00Z"), head: null, mockAt: null, fileId: "f1",
};

function request(authorization?: string, search = "") {
  return new NextRequest(`http://test.local/api/internal/hiring-print-items${search}`, {
    headers: authorization ? { authorization } : {},
  });
}

describe("GET /api/internal/hiring-print-items", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    process.env.HIRING_PRINT_DEVICE_SECRET = "device-secret";
    process.env.AUTH_SECRET = "auth-secret";
    process.env.CRON_SECRET = "cron-secret";
    vi.mocked(printItems).mockResolvedValue([item]);
  });

  it("returns 503 when the device secret is not configured", async () => {
    delete process.env.HIRING_PRINT_DEVICE_SECRET;
    expect((await GET(request("Bearer anything"))).status).toBe(503);
    expect(printItems).not.toHaveBeenCalled();
  });

  it("returns 401 for a missing, wrong, CRON_SECRET or AUTH_SECRET bearer", async () => {
    for (const header of [undefined, "Bearer wrong", "Bearer device-secret-x", "device-secret", "Bearer cron-secret", "Bearer auth-secret"]) {
      expect((await GET(request(header))).status, String(header)).toBe(401);
    }
    expect(printItems).not.toHaveBeenCalled();
  });

  it("rejects a malformed candidateId", async () => {
    expect((await GET(request("Bearer device-secret", "?candidateId=x"))).status).toBe(400);
  });

  it("returns today's items with a per-candidate print token", async () => {
    const res = await GET(request("Bearer device-secret", `?candidateId=${candidateId}`));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(vi.mocked(printItems).mock.calls[0][2]).toBe(candidateId);
    expect(body.items[0]).toMatchObject({ bookingId: "b1", subject: "Mathematics", start: "2026-11-30T03:00:00.000Z" });
    expect(readPrintToken(body.items[0].token)).toEqual({ date: body.date, candidateId });
  });

  it("returns 500 without details when the read fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(printItems).mockRejectedValueOnce(new Error("postgres://secret"));
    const res = await GET(request("Bearer device-secret"));
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("postgres");
  });
});
