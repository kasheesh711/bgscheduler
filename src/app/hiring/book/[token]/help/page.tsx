import { Suspense } from "react";
import { getDb } from "@/lib/db";
import { attendance } from "@/lib/hiring/attendance";
import { requestVisit, topics } from "@/lib/hiring/contact";
import { bangkok, settings } from "@/lib/hiring/service";
import { businessDates, HiringError, MOCK_REQUEST } from "@/lib/hiring/model";
import { readBookingToken } from "@/lib/hiring/tokens";
import { BookingShell } from "@/components/hiring/booking";
import { CandidateRequest } from "@/components/hiring/candidate-request";

export const metadata = { title: "Contact Hiring | BeGifted", robots: { index: false, follow: false }, referrer: "no-referrer" };

type Props = { params: Promise<{ token: string }>; searchParams: Promise<{ topic?: string }> };
async function Body({ params, searchParams }: Props) {
  const { token } = await params;
  let kind, visit, appointments;
  try {
    const cap = readBookingToken(token);
    kind = cap.kind;
    appointments = (await requestVisit(getDb(), cap, new Date())).map(b => ({ id: b.id, kind: b.kind, when: bangkok(b.startTime) }));
    visit = kind === "attendance" || kind === "staff-attendance" ? await attendance(getDb(), token) : null;
  } catch (error) {
    if (!(error instanceof HiringError)) throw error;
    return <p role="alert">{error.message} Use the contact link in your latest email.</p>;
  }
  const mock = ["mock", "visit", "two-day", "retest", "contact", "attendance"].includes(kind);
  const days = mock ? businessDates(new Date(), (await settings(getDb())).config.holidays) : [];
  return <CandidateRequest token={token} topics={mock ? topics : topics.filter(t => t !== MOCK_REQUEST)} visit={visit} appointments={appointments}
    days={days} askTimes={mock && (await searchParams).topic === "mock"} />;
}

export default function Page(props: Props) {
  return <BookingShell kind="contact"><Suspense fallback={<p>Loading…</p>}><Body {...props} /></Suspense></BookingShell>;
}
