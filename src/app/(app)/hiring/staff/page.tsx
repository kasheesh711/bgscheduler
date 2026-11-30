import { Suspense } from "react";
import { redirect } from "next/navigation";
import { HiringError } from "@/lib/hiring/model";
import { requireStaffHiringAdmin } from "@/lib/hiring/staff/access";
import { staffDashboard } from "@/lib/hiring/staff/service";
import { StaffHiring } from "@/components/hiring/staff-hiring";

export const metadata = { title: "Staff hiring | BeGifted Ops", robots: { index: false, follow: false } };

async function Body() {
  try {
    await requireStaffHiringAdmin();
  } catch (error) {
    if (typeof error === "object" && error !== null && (error as { digest?: unknown }).digest === "HANGING_PROMISE_REJECTION") throw error;
    if (error instanceof HiringError && error.status === 401) redirect("/login?callbackUrl=%2Fhiring%2Fstaff");
    if (error instanceof HiringError) return <p role="alert" className="p-6">Staff hiring access is required.</p>;
    throw error;
  }
  return <StaffHiring initial={await staffDashboard()} />;
}

export default function Page() {
  return (
    <section className="min-h-0 flex flex-1 flex-col overflow-auto">
      <Suspense fallback={<p role="status" className="p-6">Loading staff hiring…</p>}>
        <Body />
      </Suspense>
    </section>
  );
}
