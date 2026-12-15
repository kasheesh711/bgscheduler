import { Suspense } from "react";
import { BookingShell } from "@/components/hiring/booking";
import { BriefGone, BriefLoading, ScheduleLink } from "@/components/hiring/brief";
import { PaperCheck } from "@/components/hiring/paper-check";
import { HiringError } from "@/lib/hiring/model";
import { paperCheckView } from "@/lib/hiring/paper-check";

// Public: the head opens this from a LINE notice, with no session. Access is the token in the path and nothing else
// (paperCheckView). Reachability needs the `/hiring/paper-check/` entry in src/proxy.ts.
export const metadata = {
  title: "Mark paper | BeGifted",
  robots: { index: false, follow: false },
  referrer: "no-referrer" as const,
};

type Props = { params: Promise<{ token: string }>; searchParams: Promise<{ embed?: string; from?: string }> };

async function Body({ params, searchParams }: Props) {
  const [{ token }, { embed, from }] = await Promise.all([params, searchParams]);
  const back = embed !== "1" && (from === "reviews" ? <a className="inline-block p-3 underline" href="/paper-reviews">← My paper reviews</a> : <ScheduleLink />);
  let view: Awaited<ReturnType<typeof paperCheckView>>;
  try {
    view = await paperCheckView(token);
  } catch (error) {
    if (!(error instanceof HiringError)) throw error;
    // The page has no banner, so an ended link still gets a page heading for a screen reader.
    return <>{back}<h1 className="sr-only">Mark paper</h1><BriefGone /></>;
  }
  return <>{back}<PaperCheck view={view} token={token} fromReviews={from === "reviews"} /></>;
}

// The head's Hiring screen opens this page inside itself with embed=1, under its own header. For the paper check
// BookingShell gives the plain shell of the interviewer brief: no banner.
async function Shell(props: Props) {
  const { embed } = await props.searchParams;
  return (
    <BookingShell kind="paper-check" bare={embed === "1"}>
      <Suspense fallback={<BriefLoading />}>
        <Body {...props} />
      </Suspense>
    </BookingShell>
  );
}

export default function Page(props: Props) {
  return (
    <Suspense fallback={<BookingShell kind="paper-check"><BriefLoading /></BookingShell>}>
      <Shell {...props} />
    </Suspense>
  );
}
