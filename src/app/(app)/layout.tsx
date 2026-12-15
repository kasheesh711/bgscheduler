import { canUseSitIns } from "@/lib/tutor-sit-ins/access";
import { creditControlActive } from "@/lib/credit-control/mode";
import { Suspense } from "react";
import { AppNav, AppNavSkeleton } from "@/components/layout/app-nav";
import { StaleSnapshotBanner } from "@/components/layout/stale-snapshot-banner";
import { PreviewBanner } from "@/components/layout/preview-banner";
import { MemeEntrySound } from "@/components/layout/meme-entry-sound";
import { auth } from "@/lib/auth";
import { isSuperAdminEmail } from "@/lib/admin-users/policy";
import { getLearningPlansAccess } from "@/lib/learning-plans/access";
import { getPostClassCapabilities } from "@/lib/post-class-feedback/access";
import { getUnearnedRevenueCapabilities } from "@/lib/unearned-revenue/access";
import { canUseAttendance } from "@/lib/tutor-attendance/access";
import { canUseClassCapture } from "@/lib/class-capture/sessions";

// Resolves the signed-in user's page access for nav filtering. Kept in its own
// async component (wrapped in <Suspense> below) so the uncached auth() call does
// not block the whole (app) route group outside a Suspense boundary — required
// by Next 16 cacheComponents. Fallback is AppNavSkeleton (no usePathname call)
// so dynamic-param routes do not trigger a prerender error on the static shell.
async function AppNavWithAccess() {
  const session = await auth();
  const [capabilities, attendanceAccess, learningPlansAccess, unearnedRevenueCapabilities, sitInAccess, classCaptureAccess] = await Promise.all([
    session?.user?.email
      ? getPostClassCapabilities(session.user.email)
      : Promise.resolve([]),
    session?.user?.email ? canUseAttendance(session.user.email) : Promise.resolve(false),
    getLearningPlansAccess(),
    session?.user?.email
      ? getUnearnedRevenueCapabilities(session.user.email)
      : Promise.resolve([]),
    session?.user?.email ? canUseSitIns(session.user.email) : Promise.resolve(false),
    session?.user?.email ? canUseClassCapture() : Promise.resolve(false),
  ]);
  return (
    <>
      {session?.user?.email?.trim().toLowerCase() === "aoengnatchasmith@gmail.com" && (
        <MemeEntrySound />
      )}
      <AppNav
        paperReviews={session?.user?.role === "teacher" || (session?.user?.role === "admin" && (!session.user.allowedPages || session.user.allowedPages.includes("/hiring")))}
        allowedPages={session?.user?.allowedPages ?? null}
        creditControlEnabled={creditControlActive()}
        attendanceAccess={attendanceAccess}
        sitInAccess={sitInAccess}
        classCaptureAccess={classCaptureAccess}
        learningPlansAccess={learningPlansAccess}
        postClassFeedbackAccess={capabilities.includes("viewer")}
        unearnedRevenueAccess={unearnedRevenueCapabilities.includes("viewer")}
        ownerAccess={session?.user?.role === "admin" && isSuperAdminEmail(session.user.email)}
      />
    </>
  );
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <PreviewBanner />
      <Suspense fallback={<AppNavSkeleton />}>
        <AppNavWithAccess />
      </Suspense>
      <Suspense fallback={null}>
        <StaleSnapshotBanner />
      </Suspense>
      <main className="flex-1 flex flex-col overflow-hidden px-4 lg:px-6 py-3">{children}</main>
    </>
  );
}
