import "server-only";
import { auth } from "@/lib/auth";
import { HiringError } from "../model";

/**
 * Staff hiring is stricter than tutor Hiring: heads of department have `/hiring` for tutor mocks and must not see office
 * applicants. A full-access admin, or an admin whose allowed pages list `/hiring/staff`, may open it.
 */
export async function requireStaffHiringAdmin() {
  const session = await auth();
  if (!session?.user?.email) throw new HiringError(401, "Sign in to view staff hiring.");
  const pages = session.user.allowedPages;
  if (session.user.role !== "admin" || (pages && !pages.includes("/hiring/staff")))
    throw new HiringError(403, "Staff hiring access is required.");
  return session.user.email.trim().toLowerCase();
}
