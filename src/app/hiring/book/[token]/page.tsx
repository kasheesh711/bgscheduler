import { Suspense } from "react";
import { BookingLoading, BookingShell, HiringBooking } from "@/components/hiring/booking";
import { ResumeUpload } from "@/components/hiring/resume-upload";
import { readBookingToken } from "@/lib/hiring/tokens";
// The browser title follows the link's kind: a staff interview is not an assessment. Any other link keeps the old title.
export async function generateMetadata({ params }: { params: Promise<{ token: string }> }) {
  let kind = "";
  try {
    kind = readBookingToken((await params).token).kind;
  } catch {
    // An invalid or expired link: the page says so; the title stays.
  }
  return {
    title: kind === "resume" ? "Upload your résumé | BeGifted" : `Book your ${kind === "staff-interview" ? "interview" : "assessment"} | BeGifted`,
    robots: { index: false, follow: false },
    referrer: "no-referrer" as const,
  };
}
async function Body({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  let resume = false;
  try {
    resume = readBookingToken(token).kind === "resume";
  } catch {
    // An invalid or expired link: the booking page says so.
  }
  return resume ? <ResumeUpload token={token} /> : <HiringBooking token={token} />;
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
