import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { NextResponse } from "next/server";

vi.mock("@/lib/auth-edge", () => ({
  edgeAuth: <T>(handler: T) => handler,
}));

vi.mock("@/lib/auth-session", () => ({ validateSessionAccess: vi.fn() }));

import middleware from "@/proxy";
import { validateSessionAccess } from "@/lib/auth-session";
import { TEACHER_EMAIL_LOGO_PATH } from "@/lib/teacher-emails/brand";

beforeEach(() => {
  vi.mocked(validateSessionAccess).mockReset().mockImplementation(async (session) => session);
});

function makeReq(pathname: string, isAuth = false, search = "", allowedPages?: string[] | null) {
  const prefixedSearch = search ? `?${search}` : "";
  return {
    nextUrl: { pathname, search: prefixedSearch, searchParams: new URLSearchParams(search) },
    url: `http://localhost${pathname}${prefixedSearch}`,
    auth: isAuth ? { user: { email: "kevhsh7@gmail.com", allowedPages } } : null,
  };
}

describe("middleware — TCOV-06 part 2 (bypass paths)", () => {
  it("lets a signed-in tutor reach paper reviews without opening Hiring", async () => {
    const status = async (path: string, signedIn = true) =>
      (await middleware(makeReq(path, signedIn, "", ["/progress-tests"]) as never, {} as never) as Response).status;
    expect(await status("/paper-reviews", false)).toBe(307);
    expect(await status("/paper-reviews")).toBe(200);
    expect(await status("/hiring")).toBe(307);
    expect(await status("/api/hiring")).toBe(403);
  });

  it("exposes only token booking routes and keeps hiring administration private",async()=>{
    for(const path of ["/hiring/book/token","/hiring/book/token/help","/api/hiring/book/token","/hiring/brief/token","/api/hiring/brief/token/resume","/api/hiring/brief/token/paper","/api/hiring/brief/token/pdf-runtime/worker-legacy.mjs","/api/hiring/brief/token/rubric","/api/hiring/brief/token/decision","/hiring/paper-check/token","/api/hiring/paper-check/token","/api/hiring/paper-check/token/paper","/api/hiring/paper-check/token/runtime/worker-legacy.mjs"]) {
      const response=await middleware(makeReq(path) as never,{} as never) as Response;
      expect(response.status).toBe(200);expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
    }
    for(const path of ["/hiring","/api/hiring","/api/hiring/google/connect","/hiring/book/token/extra","/hiring/inbox","/hiring/book/token/help/extra",
      "/hiring/brief","/hiring/brief/token/extra","/api/hiring/brief/token","/api/hiring/brief/token/resume/extra","/api/hiring/brief/token/pdf-runtime","/api/hiring/brief/token/pdf-runtime/a/b","/api/hiring/brief/token/rubric/extra","/api/hiring/brief/token/decision/extra","/api/hiring/resume/token","/hiring/paper-check","/hiring/paper-check/token/extra","/api/hiring/paper-check/token/paper/extra","/api/hiring/paper-check/token/runtime/a/b"]) {
      const response=await middleware(makeReq(path) as never,{} as never) as Response;
      expect([307,401]).toContain(response.status);
    }
  });
  it("exposes candidate onboarding links without exposing the HR workspace or case API", async () => {
    for (const path of ["/hiring/onboarding/signed.token", "/hiring/onboarding/shortToken_-1", "/api/hiring/onboarding/shortToken_-1/line", "/api/hiring/onboarding/signed.token",
      "/api/hiring/onboarding/signed.token/line", "/api/hiring/onboarding/line-callback"]) {
      const response = await middleware(makeReq(path) as never, {} as never) as Response;
      expect(response.status).toBe(200);
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    }
    for (const path of ["/hiring/onboarding", "/api/hiring/onboarding", "/api/hiring/onboarding/line-callback/extra"]) {
      const response = await middleware(makeReq(path) as never, {} as never) as Response;
      expect(response.status).toBe(307);
    }
  });
  it.each(["/api/integrations/progress-export", "/api/integrations/progress-mail"])("passes the exact Progress integration route to its secret check: %s", async pathname => {
    const response = await middleware(makeReq(pathname) as never, {} as never) as Response;
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(validateSessionAccess).not.toHaveBeenCalled();
  });

  it.each(["/api/integrations/progress-export/extra", "/api/integrations/progress-mail-extra", "/api/integrations/other"])("keeps sign-in for neighboring integration paths: %s", async pathname => {
    const response = await middleware(makeReq(pathname) as never, {} as never) as Response;
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toContain("/login");
  });
  it.each(["/class-capture", "/class-capture/draft", "/api/class-capture/sessions", "/api/class-capture/captures/draft"])("passes authenticated capture requests to fresh feature authorization: %s", async pathname => {
    const response = await middleware(makeReq(pathname, true, "", ["/progress-tests"]) as never, {} as never) as Response;
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });

  it.each(["/api/class-capture", "/api/class-capture/sessions"])("returns JSON 401 for signed-out capture APIs: %s", async pathname => {
    const response = await middleware(makeReq(pathname) as never, {} as never) as Response;
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Unauthorized" });
  });

  it("does not coarse-pass a capture-like sibling namespace", async () => {
    const response = await middleware(makeReq("/api/class-capture-admin", true, "", ["/progress-tests"]) as never, {} as never) as Response;
    expect(response.status).toBe(403);
  });

  it.each(["/api/admin/sync-wise", "/api/class-assignments/run", "/api/class-assignments/runs/run-1/publish",
    "/api/data-health/jobs/wise_snapshot/run", "/api/data-health/jobs/classroom_morning/run"])("returns JSON 401 for a classroom operation without a cookie: %s", async pathname => {
    const response = await middleware(makeReq(pathname) as never, {} as never) as Response;
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Unauthorized" });
  });
  it.each(["false", "true"])("serves the exact teacher-email logo without a session during maintenance=%s", async (maintenance) => {
    vi.stubEnv("MAINTENANCE_MODE", maintenance);
    try {
      const response = await middleware(makeReq(TEACHER_EMAIL_LOGO_PATH) as never, {} as never) as Response;
      expect(response.status).toBe(200);
      expect(response.headers.get("location")).toBeNull();
      expect(validateSessionAccess).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.each(["/brand/email/v3/private.png", `${TEACHER_EMAIL_LOGO_PATH}/extra`, "/brand/logo-horizontal.png"])("does not expose neighboring brand paths: %s", async (pathname) => {
    const response = await middleware(makeReq(pathname) as never, {} as never) as Response;
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toContain("/login");
  });

  it.each(["/api/line/webhook", "/api/email/resend-webhook", "/api/internal/sync-wise", "/api/auth/session", "/schedule/token", "/feedback/abc.def"])("does not read account access on public route %s even with a cookie", async (pathname) => {
    await middleware(makeReq(pathname, true) as never, {} as never);
    expect(validateSessionAccess).not.toHaveBeenCalled();
  });

  it.each(["/api/payroll", "/api/admin/users"])("rejects a revoked session at %s", async (pathname) => {
    vi.mocked(validateSessionAccess).mockResolvedValue(null);
    const response = await middleware(makeReq(pathname, true) as never, {} as never) as Response;
    expect(response.status).toBe(401);
  });

  it("redirects a revoked page session to a fresh login", async () => {
    vi.mocked(validateSessionAccess).mockResolvedValue(null);
    const response = await middleware(makeReq("/search", true) as never, {} as never) as Response;
    expect(response.headers.get("location")).toContain("/login");
  });

  it("uses current database page restrictions instead of the old cookie", async () => {
    vi.mocked(validateSessionAccess).mockResolvedValue({ user: { role: "admin", allowedPages: ["/search"] } } as never);
    const response = await middleware(makeReq("/api/payroll", true) as never, {} as never) as Response;
    expect(response.status).toBe(403);
  });

  it("/login bypasses auth", async () => {
    const res = await middleware(makeReq("/login") as never, {} as never) as Response;

    expect(res).toBeInstanceOf(NextResponse);
    expect(res.headers.get("location")).toBeNull();
  });

  it("/api/auth/callback/google bypasses auth", async () => {
    const res = await middleware(makeReq("/api/auth/callback/google") as never, {} as never) as Response;

    expect(res.headers.get("location")).toBeNull();
  });

  it("/api/internal/sync-wise bypasses middleware auth", async () => {
    const res = await middleware(makeReq("/api/internal/sync-wise") as never, {} as never) as Response;

    expect(res.headers.get("location")).toBeNull();
  });

  it("/api/search/assistant bypasses middleware so the route can return API auth errors", async () => {
    const res = await middleware(makeReq("/api/search/assistant") as never, {} as never) as Response;

    expect(res.headers.get("location")).toBeNull();
  });

  it("/api/email/resend-webhook bypasses middleware so Resend can post signed delivery events", async () => {
    const res = await middleware(makeReq("/api/email/resend-webhook") as never, {} as never) as Response;

    expect(res.headers.get("location")).toBeNull();
  });

  it("/api/line/webhook bypasses middleware so LINE can post signed webhook events", async () => {
    const res = await middleware(makeReq("/api/line/webhook") as never, {} as never) as Response;

    expect(res.headers.get("location")).toBeNull();
  });

  it("/api/line/contacts/oa-resolver/worklist bypasses middleware so extension token auth can run", async () => {
    const res = await middleware(
      makeReq("/api/line/contacts/oa-resolver/worklist") as never,
      {} as never,
    ) as Response;

    expect(res.headers.get("location")).toBeNull();
  });

  it("/api/line/contacts/oa-resolver/runs/:runId/rows bypasses middleware so extension token auth can run", async () => {
    const res = await middleware(
      makeReq("/api/line/contacts/oa-resolver/runs/11111111-1111-1111-1111-111111111111/rows") as never,
      {} as never,
    ) as Response;

    expect(res.headers.get("location")).toBeNull();
  });

  it("/api/line/contacts/oa-resolver/runs still requires app auth", async () => {
    const res = await middleware(
      makeReq("/api/line/contacts/oa-resolver/runs", false) as never,
      {} as never,
    ) as Response;

    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/login");
  });

  it("/api/line/contacts/oa-resolver/runs/:runId/commit still requires app auth", async () => {
    const res = await middleware(
      makeReq("/api/line/contacts/oa-resolver/runs/11111111-1111-1111-1111-111111111111/commit", false) as never,
      {} as never,
    ) as Response;

    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/login");
  });

  it("non-public route /search redirects to /login when unauthenticated, with callbackUrl preserved", async () => {
    const res = await middleware(makeReq("/search", false) as never, {} as never) as Response;

    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/login");
    expect(res.headers.get("location")).toContain("callbackUrl=%2Fsearch");
  });

  it("redirects unauthenticated learning-plan reports to login with callbackUrl preserved", async () => {
    const res = await middleware(
      makeReq("/learning-plans/report", false) as never,
      {} as never,
    ) as Response;

    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/login");
    expect(res.headers.get("location")).toContain(
      "callbackUrl=%2Flearning-plans%2Freport",
    );
  });

  it("preserves query string in callbackUrl when redirecting to login", async () => {
    const res = await middleware(makeReq("/search", false, "tutors=g1,g2") as never, {} as never) as Response;

    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain(
      "callbackUrl=%2Fsearch%3Ftutors%3Dg1%2Cg2",
    );
  });

  it("non-public route /search passes through when authenticated", async () => {
    const res = await middleware(makeReq("/search", true) as never, {} as never) as Response;

    expect(res.headers.get("location")).toBeNull();
  });

  it.each(["/onsite-foot-traffic", "/api/onsite-foot-traffic", "/api/onsite-foot-traffic/export"])(
    "%s passes through for a restricted user with Foot Traffic access",
    async (pathname) => {
      const res = await middleware(
        makeReq(pathname, true, "", ["/onsite-foot-traffic"]) as never,
        {} as never,
      ) as Response;
      expect(res.headers.get("location")).toBeNull();
    },
  );

  it("denies the Foot Traffic API to a restricted user without the page grant", async () => {
    const res = await middleware(
      makeReq("/api/onsite-foot-traffic", true, "", ["/progress-tests"]) as never,
      {} as never,
    ) as Response;
    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toEqual({ error: "Forbidden" });
  });

  it.each(["/learning-plans", "/learning-plans/report"])(
    "%s passes through for full-access admins",
    async (pathname) => {
      const res = await middleware(
        makeReq(pathname, true, "", null) as never,
        {} as never,
      ) as Response;

      expect(res.headers.get("location")).toBeNull();
    },
  );

  it.each(["/learning-plans", "/learning-plans/report"])(
    "%s passes through for restricted admins with the matching prefix",
    async (pathname) => {
      const res = await middleware(
        makeReq(pathname, true, "", ["/learning-plans"]) as never,
        {} as never,
      ) as Response;

      expect(res.headers.get("location")).toBeNull();
    },
  );

  it.each(["/learning-plans", "/learning-plans/report"])(
    "coarse-passes authenticated restricted users at %s so the fresh page guard can decide",
    async (pathname) => {
      const res = await middleware(
        makeReq(pathname, true, "", ["/progress-tests"]) as never,
        {} as never,
      ) as Response;

      expect(res.headers.get("location")).toBeNull();
    },
  );

  it("does not coarse-pass a similarly prefixed page", async () => {
    const res = await middleware(
      makeReq("/learning-plans-extra", true, "", ["/progress-tests"]) as never,
      {} as never,
    ) as Response;

    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("http://localhost/progress-tests");
  });

  it.each(["/api/learning-plans", "/api/learning-plans/report"])(
    "does not map the Learning Plans page exception onto API namespace %s",
    async (pathname) => {
      const res = await middleware(
        makeReq(pathname, true, "", ["/learning-plans"]) as never,
        {} as never,
      ) as Response;

      expect(res.status).toBe(403);
      await expect(res.json()).resolves.toEqual({ error: "Forbidden" });
    },
  );

  it("root / redirects to login when unauthenticated", async () => {
    const res = await middleware(makeReq("/", false) as never, {} as never) as Response;

    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/login");
    expect(res.headers.get("location")).toContain("callbackUrl=%2F");
  });

  it("root / passes through for full-access admins", async () => {
    const res = await middleware(makeReq("/", true, "", null) as never, {} as never) as Response;

    expect(res.headers.get("location")).toBeNull();
  });

  it("root / redirects single-page restricted users to their landing page", async () => {
    const res = await middleware(
      makeReq("/", true, "", ["/progress-tests"]) as never,
      {} as never,
    ) as Response;

    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("http://localhost/progress-tests");
  });

  it("root / passes through for multi-page restricted users", async () => {
    const res = await middleware(
      makeReq("/", true, "", ["/progress-tests", "/student-promotions"]) as never,
      {} as never,
    ) as Response;

    expect(res.headers.get("location")).toBeNull();
  });

  it("/api/home/summary passes through for authenticated restricted users", async () => {
    const res = await middleware(
      makeReq("/api/home/summary", true, "", ["/progress-tests"]) as never,
      {} as never,
    ) as Response;

    expect(res.headers.get("location")).toBeNull();
  });
});

describe("middleware — admissions page + API gating", () => {
  it("/admissions passes through for /admissions-restricted users", async () => {
    const res = await middleware(
      makeReq("/admissions", true, "", ["/admissions"]) as never,
      {} as never,
    ) as Response;

    expect(res.headers.get("location")).toBeNull();
  });

  it("/api/admissions/* passes through for /admissions-restricted users", async () => {
    const res = await middleware(
      makeReq("/api/admissions/cases", true, "", ["/admissions"]) as never,
      {} as never,
    ) as Response;

    expect(res.headers.get("location")).toBeNull();
  });

  it.each(["/api/us-universities/search", "/us-universities/166027"])(
    "allows an Admissions-only user to open the IPEDS reference at %s",
    async (path) => {
      const response = await middleware(makeReq(path, true, "", ["/admissions"]) as never, {} as never) as Response;
      expect(response.status).toBe(200);
      expect(response.headers.get("location")).toBeNull();
    },
  );

  it("root / redirects single-page admissions users to /admissions", async () => {
    const res = await middleware(
      makeReq("/", true, "", ["/admissions"]) as never,
      {} as never,
    ) as Response;

    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("http://localhost/admissions");
  });

  it("admissions-restricted users get 403 JSON on other API namespaces", async () => {
    const res = await middleware(
      makeReq("/api/payroll", true, "", ["/admissions"]) as never,
      {} as never,
    ) as Response;

    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toEqual({ error: "Forbidden" });
  });

  it("admissions-restricted users are redirected off other pages to their landing page", async () => {
    const res = await middleware(
      makeReq("/search", true, "", ["/admissions"]) as never,
      {} as never,
    ) as Response;

    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("http://localhost/admissions");
  });

  it("unauthenticated /api/admissions/* requires app auth like every other API path", async () => {
    const res = await middleware(
      makeReq("/api/admissions/cases", false) as never,
      {} as never,
    ) as Response;

    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/login");
  });
});

// ── MAINT-04: maintenance gate ─────────────────────────────────────────────

/** Like makeReq, but lets a test choose the signed-in email (bypass tests). */
function makeMaintReq(pathname: string, email: string | null = null) {
  return {
    nextUrl: { pathname, search: "", searchParams: new URLSearchParams() },
    url: `http://localhost${pathname}`,
    auth: email ? { user: { email, allowedPages: null } } : null,
  };
}

afterEach(() => {
  delete process.env.MAINTENANCE_MODE;
  delete process.env.MAINTENANCE_BYPASS_EMAILS;
});

describe("middleware — maintenance mode OFF (default)", () => {
  it("leaves /search on its normal unauthenticated login redirect", async () => {
    const res = await middleware(makeMaintReq("/search") as never, {} as never) as Response;

    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("/login");
  });

  it("still lets LINE post to /api/line/webhook", async () => {
    const res = await middleware(makeMaintReq("/api/line/webhook") as never, {} as never) as Response;

    expect(res.status).not.toBe(503);
    expect(res.headers.get("location")).toBeNull();
  });

  it.each(["", "false", "TRUE", "1", "ture"])(
    "treats MAINTENANCE_MODE=%j as off — the flag fails open",
    async (value) => {
      process.env.MAINTENANCE_MODE = value;

      const res = await middleware(makeMaintReq("/api/line/webhook") as never, {} as never) as Response;

      expect(res.status).not.toBe(503);
    },
  );
});

describe("middleware — maintenance mode ON", () => {
  it("gates /search ahead of the auth redirect, for unauthenticated visitors", async () => {
    process.env.MAINTENANCE_MODE = "true";

    const res = await middleware(makeMaintReq("/search") as never, {} as never) as Response;

    // 503, not the usual 307 to /login — proof the gate runs above the auth check.
    expect(res.status).toBe(503);
    expect(res.headers.get("location")).toBeNull();
  });

  it("gates /search for a signed-in admin who is not on the bypass list", async () => {
    process.env.MAINTENANCE_MODE = "true";

    const res = await middleware(
      makeMaintReq("/search", "someone@else.com") as never,
      {} as never,
    ) as Response;

    expect(res.status).toBe(503);
  });

  it.each([
    "/api/internal/sync-wise",
    "/api/internal/cron-watchdog",
    "/api/internal/post-class-feedback-backfill",
    "/api/internal/class-assignments/morning",
  ])("keeps the cron path %s running", async (pathname) => {
    process.env.MAINTENANCE_MODE = "true";

    const res = await middleware(makeMaintReq(pathname) as never, {} as never) as Response;

    expect(res.status).not.toBe(503);
    expect(res.headers.get("location")).toBeNull();
  });

  it("keeps a parent schedule link rendering", async () => {
    process.env.MAINTENANCE_MODE = "true";

    const res = await middleware(makeMaintReq("/schedule/tok123") as never, {} as never) as Response;

    expect(res.status).not.toBe(503);
    expect(res.headers.get("location")).toBeNull();
  });

  it.each(["/login", "/api/auth/callback/google"])(
    "keeps %s reachable so a bypass admin can sign in",
    async (pathname) => {
      process.env.MAINTENANCE_MODE = "true";

      const res = await middleware(makeMaintReq(pathname) as never, {} as never) as Response;

      expect(res.status).not.toBe(503);
    },
  );

  it("gates /api/line/webhook — the gate outranks the public allowlist", async () => {
    process.env.MAINTENANCE_MODE = "true";

    const res = await middleware(makeMaintReq("/api/line/webhook") as never, {} as never) as Response;

    // isPublicRoute allowlists this path, so a gate placed after it would let
    // the webhook through. Blocking it is deliberate: LINE does not redeliver,
    // so inbound OA messages during a window are lost, not queued.
    expect(res.status).toBe(503);
  });

  it("gates the authenticated /student-schedule admin page", async () => {
    process.env.MAINTENANCE_MODE = "true";

    const res = await middleware(
      makeMaintReq("/student-schedule", "someone@else.com") as never,
      {} as never,
    ) as Response;

    // The trailing slash on the "/schedule/" exemption is what separates this
    // from the public parent page.
    expect(res.status).toBe(503);
  });

  it("returns JSON on API paths and HTML on page paths", async () => {
    process.env.MAINTENANCE_MODE = "true";

    const api = await middleware(makeMaintReq("/api/compare") as never, {} as never) as Response;
    const page = await middleware(makeMaintReq("/search") as never, {} as never) as Response;

    expect(api.headers.get("content-type")).toContain("application/json");
    expect(api.headers.get("retry-after")).toBe("3600");
    expect(page.headers.get("content-type")).toContain("text/html");
    await expect(page.text()).resolves.toContain("down for maintenance");
  });

  it.each(["/search", "/api/payroll", "/data-health"])(
    "lets a bypass-listed admin reach %s",
    async (pathname) => {
      process.env.MAINTENANCE_MODE = "true";
      process.env.MAINTENANCE_BYPASS_EMAILS = "kevhsh7@gmail.com";

      const res = await middleware(
        makeMaintReq(pathname, "kevhsh7@gmail.com") as never,
        {} as never,
      ) as Response;

      expect(res.status).not.toBe(503);
      expect(res.headers.get("location")).toBeNull();
    },
  );

  it("gates everyone when the bypass list is unset — fail-closed", async () => {
    process.env.MAINTENANCE_MODE = "true";

    const res = await middleware(
      makeMaintReq("/search", "kevhsh7@gmail.com") as never,
      {} as never,
    ) as Response;

    expect(res.status).toBe(503);
  });
});
