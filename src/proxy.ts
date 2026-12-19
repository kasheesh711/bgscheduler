import { edgeAuth } from "@/lib/auth-edge";
import { isClassroomOperationsApi } from "@/lib/classrooms/operations-policy";
import { validateSessionAccess } from "@/lib/auth-session";
import { isTeacherEmailAsset } from "@/lib/teacher-emails/brand";
import { isProgressTestBrandAsset } from "@/lib/progress-tests/workspace/brand";
import {
  isMaintenanceBypassEmail,
  isMaintenanceExempt,
  isMaintenanceMode,
  maintenanceResponse,
} from "@/lib/maintenance";
import { NextResponse } from "next/server";

function isPublicHiringOnboarding(pathname: string) {
  return /^\/hiring\/onboarding\/[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)?$/.test(pathname)
    || /^\/api\/hiring\/onboarding\/[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)?(?:\/line)?$/.test(pathname)
    || pathname === "/api/hiring/onboarding/line-callback";
}

function isPublicRoute(pathname: string) {
  return (
    isTeacherEmailAsset(pathname) ||
    pathname === "/brand/thea/avatar.png" ||
    isProgressTestBrandAsset(pathname) ||
    pathname.startsWith("/login") ||
    pathname.startsWith("/api/auth") ||
    pathname === "/.well-known/oauth-authorization-server" ||
    pathname === "/.well-known/oauth-protected-resource/api/internal/hiring-inbox/mcp" ||
    pathname === "/api/search/assistant" ||
    // Each exact Progress integration route checks its own shared secret.
    pathname === "/api/integrations/progress-export" ||
    pathname === "/api/integrations/progress-mail" ||
    pathname === "/api/classrooms/floor-plan-map" ||
    pathname === "/api/line/webhook" ||
    // Wise webhook: authenticated in-handler by its shared key (no session).
    pathname === "/api/wise/webhook" ||
    // Resend delivery webhook: authenticated in-handler by Svix signature.
    pathname === "/api/email/resend-webhook" ||
    // Parent schedule links are opened from a LINE message, so they carry no
    // session. Access is the capability token in the path and nothing else —
    // see src/lib/student-schedule/links.ts. Note the trailing slash: it keeps
    // the authenticated /student-schedule admin page out of this allowlist.
    pathname.startsWith("/schedule/") ||
    // Teacher feedback links from the LINE /feedback reply: the signed token in the path is the access check
    // (FB-BOT-L1, src/lib/line/feedback-bot.ts).
    /^\/feedback\/[A-Za-z0-9_.-]+$/.test(pathname) ||
    /^\/weekend-schedule\/[A-Za-z0-9_-]{43}(?:\/print)?$/.test(pathname) ||
    isPublicHiringOnboarding(pathname) ||
    /^\/hiring\/book\/[^/]+(?:\/help)?$/.test(pathname) ||
    /^\/api\/hiring\/book\/[^/]+$/.test(pathname) ||
    // The interviewer's candidate page and its résumé file: the token in the path is the access check
    // (briefView in src/lib/hiring/service.ts).
    /^\/hiring\/brief\/[^/]+$/.test(pathname) ||
    /^\/api\/hiring\/brief\/[^/]+\/(?:resume|paper)$/.test(pathname) ||
    // The pdf.js files that draw those two files on the brief page. The route checks the same token.
    /^\/api\/hiring\/brief\/[^/]+\/pdf-runtime\/[^/]+$/.test(pathname) ||
    // The interviewer's score form posts here; the same token is the access check (saveBriefRubric).
    /^\/api\/hiring\/brief\/[^/]+\/rubric$/.test(pathname) ||
    // The head's decision from the same link. It records the decision and tells HR. No email leaves.
    /^\/api\/hiring\/brief\/[^/]+\/decision$/.test(pathname) ||
    // The head's check of a near-miss paper, from a LINE link: the token in the path is the access check (paperCheckView).
    /^\/hiring\/paper-check\/[^/]+$/.test(pathname) ||
    /^\/api\/hiring\/paper-check\/[^/]+(?:\/paper|\/runtime\/[^/]+)?$/.test(pathname) ||
    // Aya's print page from the 08:30 LINE message: the token in the path is the access check (readPrintToken).
    /^\/hiring\/print\/[^/]+$/.test(pathname) ||
    /^\/api\/hiring\/print\/[^/]+\/(?:covers|paper\/[^/]+)$/.test(pathname) ||
    /^\/room\/[^/]+$/.test(pathname) ||
    pathname === "/api/room/availability" ||
    pathname === "/api/room/reservations" ||
    /^\/api\/room\/reservations\/[^/]+$/.test(pathname) ||
    pathname === "/api/line/contacts/oa-resolver/worklist" ||
    /^\/api\/line\/contacts\/oa-resolver\/runs\/[^/]+\/rows$/.test(pathname) ||
    pathname.startsWith("/api/internal/")
  );
}

/**
 * Page-level access control. `allowedPages` is null for full-access admins, so
 * this short-circuits to full access. For restricted users it matches the
 * pathname against each allowed prefix, both as a page (`/x`, `/x/...`) and as
 * its API namespace (`/api/x`, `/api/x/...`).
 *
 * @returns true when the pathname is reachable for the given allowedPages.
 */
function isPathAllowed(pathname: string, allowedPages: string[] | null): boolean {
  if (!allowedPages) return true;
  if (allowedPages.includes("/admissions") &&
    (pathname === "/api/us-universities/search" || /^\/us-universities\/\d+$/.test(pathname))) return true;
  // The owner guard checks current designation and admin status independently.
  if (pathname === "/admin/users" || pathname === "/api/admin/users") return true;
  if (pathname === "/api/home/summary") return true;
  // The page checks the signed-in tutor against each paper assignment.
  if (pathname === "/paper-reviews") return true;
  // Class Capture checks current admin grants or exact active tutor bindings
  // and session ownership inside every page/API handler.
  if (pathname === "/class-capture" || pathname.startsWith("/class-capture/") || isClassCaptureApi(pathname)) return true;
  // Every sit-in handler checks current department grants independently.
  if (pathname === "/tutor-sit-ins" || pathname.startsWith("/tutor-sit-ins/") || pathname === "/api/tutor-sit-ins" || pathname.startsWith("/api/tutor-sit-ins/")) return true;
  // Coarse authenticated pass; fresh attendance enrollment/admin checks own access.
  if (pathname === "/tutor-attendance" || pathname.startsWith("/tutor-attendance/") || pathname === "/api/tutor-attendance" || pathname.startsWith("/api/tutor-attendance/")) return true;
  // Post-class feedback uses fresh database capabilities on every page/API
  // request, so legacy JWT page prefixes must not override those grants.
  if (
    pathname === "/post-class-feedback" ||
    pathname.startsWith("/post-class-feedback/") ||
    pathname === "/api/post-class-feedback" ||
    pathname.startsWith("/api/post-class-feedback/")
  ) return true;
  // Unearned Revenue resolves dedicated viewer/access_manager grants freshly
  // from Postgres on every page and API request.
  if (
    pathname === "/unearned-revenue" ||
    pathname.startsWith("/unearned-revenue/") ||
    pathname === "/api/unearned-revenue" ||
    pathname.startsWith("/api/unearned-revenue/")
  ) return true;
  // Learning Plans uses a fresh database grant in its Server Components.
  // Coarse-pass only the authenticated page namespace here; do not broaden
  // this exception to similarly named pages or an API namespace.
  if (
    pathname === "/learning-plans" ||
    pathname.startsWith("/learning-plans/")
  ) return true;
  if (
    pathname === "/api/learning-plans" ||
    pathname.startsWith("/api/learning-plans/")
  ) return false;
  if (pathname === "/" && allowedPages.length > 1) return true;
  return allowedPages.some((page) => {
    return (
      pathname === page ||
      pathname.startsWith(`${page}/`) ||
      pathname === `/api${page}` ||
      pathname.startsWith(`/api${page}/`)
    );
  });
}

function isClassCaptureApi(pathname: string): boolean {
  return pathname === "/api/class-capture" || pathname.startsWith("/api/class-capture/");
}

export default edgeAuth(async (req) => {
  const { pathname, search } = req.nextUrl;

  // MAINT-04 — see src/lib/maintenance.ts. This MUST stay above isPublicRoute:
  // that allowlist passes /api/line/webhook, so a gate placed after it would
  // wave through the one path maintenance mode is meant to close. Off by
  // default, so this is a no-op unless MAINTENANCE_MODE is exactly "true".
  if (
    isMaintenanceMode() &&
    !isMaintenanceExempt(pathname) &&
    !isMaintenanceBypassEmail(req.auth?.user?.email)
  ) {
    return maintenanceResponse(pathname);
  }

  if (isPublicRoute(pathname)) {
    const response = NextResponse.next();
    if (isPublicHiringOnboarding(pathname) || pathname.startsWith("/room/") || pathname.startsWith("/api/room/") || pathname.startsWith("/hiring/book/") || pathname.startsWith("/api/hiring/book/") || pathname.startsWith("/hiring/brief/") || pathname.startsWith("/api/hiring/brief/") || pathname.startsWith("/hiring/paper-check/") || pathname.startsWith("/api/hiring/paper-check/") || pathname.startsWith("/hiring/print/") || pathname.startsWith("/api/hiring/print/")) {
      response.headers.set("Cache-Control", "private, no-store");
      response.headers.set("Referrer-Policy", "no-referrer");
      response.headers.set("X-Robots-Tag", "noindex, nofollow");
      // The Hiring screen frames the brief and the paper check pages itself; no other site may. Pages only: a file route
      // keeps its own stricter Content-Security-Policy, which a proxy header would replace.
      if (pathname.startsWith("/hiring/brief/") || pathname.startsWith("/hiring/paper-check/"))
        response.headers.set("Content-Security-Policy", "frame-ancestors 'self'");
    }
    return response;
  }

  // The wrapper decodes cookies only. Skip all DB work for public routes and
  // absent sessions; protected requests share server auth()'s fresh check.
  const session = await validateSessionAccess(req.auth);

  // Require auth for everything else
  if (!session) {
    if ((req.auth && pathname.startsWith("/api/")) || isClassroomOperationsApi(pathname) || isClassCaptureApi(pathname)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const loginUrl = new URL("/login", req.url);
    loginUrl.searchParams.set("callbackUrl", `${pathname}${search}`);
    return NextResponse.redirect(loginUrl);
  }

  // Page-level access control for restricted users (null = full access).
  const allowedPages = session.user?.allowedPages ?? null;
  if (allowedPages && !isPathAllowed(pathname, allowedPages)) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    // Redirect a restricted user to their landing page, guarding against a loop.
    const target = allowedPages[0];
    if (pathname !== target) {
      return NextResponse.redirect(new URL(target, req.url));
    }
  }

  return NextResponse.next();
});

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
