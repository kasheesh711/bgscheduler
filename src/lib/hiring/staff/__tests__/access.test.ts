import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
import { auth } from "@/lib/auth";
import { requireStaffHiringAdmin } from "../access";

const as = (user: Record<string, unknown> | null) => vi.mocked(auth).mockResolvedValue((user ? { user } : null) as never);

describe("requireStaffHiringAdmin", () => {
  it("refuses no session, heads with only /hiring, and non-admins", async () => {
    as(null);
    await expect(requireStaffHiringAdmin()).rejects.toMatchObject({ status: 401 });
    as({ email: "head@example.com", role: "admin", allowedPages: ["/hiring"] });
    await expect(requireStaffHiringAdmin()).rejects.toMatchObject({ status: 403 });
    as({ email: "x@example.com", role: "viewer", allowedPages: null });
    await expect(requireStaffHiringAdmin()).rejects.toMatchObject({ status: 403 });
  });
  it("lets a full-access admin and a /hiring/staff admin in", async () => {
    as({ email: "Owner@Example.com", role: "admin", allowedPages: null });
    await expect(requireStaffHiringAdmin()).resolves.toBe("owner@example.com");
    as({ email: "kem@example.com", role: "admin", allowedPages: ["/hiring/staff"] });
    await expect(requireStaffHiringAdmin()).resolves.toBe("kem@example.com");
  });
});
