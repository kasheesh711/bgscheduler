import { Suspense } from "react";
import { BookingLoading, BookingShell, HiringBooking } from "@/components/hiring/booking";
import { readBookingToken } from "@/lib/hiring/tokens";
// The browser title follows the link's kind: a staff interview is not an assessment. Any other link keeps the old title.
export async function generateMetadata({ params }: { params: Promise<{ token: string }> }) {
  let staff = false;
  try {
    staff = readBookingToken((await params).token).kind === "staff-interview";
  } catch {
    // An invalid or expired link: the page says so; the title stays.
  }
  return {
    title: `Book your ${staff ? "interview" : "assessment"} | BeGifted`,
    robots: { index: false, follow: false },
    referrer: "no-referrer" as const,
  };
}
async function Body({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <HiringBooking token={token} />;
}
export default function Page(props: { params: Promise<{ token: string }> }) {
  return (
    <Suspense
      fallback={
        <BookingShell>
          <BookingLoading />
        </BookingShell>
      }
    >
      <Body {...props} />
    </Suspense>
  );
}
