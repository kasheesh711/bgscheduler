import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { revalidatePath } from "next/cache";
import { asc, desc, eq, isNotNull, isNull } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { hiringRequests as requests, hiringCandidates as c, hiringStaffCandidates as staff } from "@/lib/db/schema";
import { requireHiringAdmin } from "@/lib/hiring/access";
import { INBOX_OWNER } from "@/lib/hiring/contact";
import { MOCK_REQUEST, runtimeWritesAllowed } from "@/lib/hiring/model";
import { bangkok } from "@/lib/hiring/service";

export const metadata = { title: "Candidate inbox | BeGifted Ops" };

async function setResolved(id: string, resolved: boolean) {
  "use server";
  if (await requireHiringAdmin() !== INBOX_OWNER || !runtimeWritesAllowed()) notFound();
  await getDb().update(requests).set({ resolvedAt: resolved ? new Date() : null }).where(eq(requests.id, id));
  revalidatePath("/hiring/inbox");
}

type Props = { searchParams: Promise<{ resolved?: string; topic?: string }> };
async function Inbox({ searchParams }: Props) {
  if (await requireHiringAdmin() !== INBOX_OWNER) notFound();
  const { resolved: state, topic } = await searchParams;
  const resolved = state === "1";
  const mock = !resolved && topic === "mock";
  const all = await getDb().select({ request: requests, name: c.name, email: c.email, subject: c.visitSubject,
    staffName: staff.name, staffEmail: staff.email }).from(requests)
    .leftJoin(c, eq(requests.candidateId, c.id)).leftJoin(staff, eq(requests.staffCandidateId, staff.id))
    .where(resolved ? isNotNull(requests.resolvedAt) : isNull(requests.resolvedAt))
    .orderBy(resolved ? desc(requests.resolvedAt) : asc(requests.createdAt));
  const rows = mock ? all.filter(row => row.request.topic === MOCK_REQUEST) : all;
  return <>
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><Link className="text-sm underline underline-offset-4" href="/hiring">Back to Hiring</Link>
        <h1 className="mt-2 text-2xl font-semibold">Candidate inbox</h1></div>
      <nav className="flex flex-wrap gap-4">{["Open", "Mock times", "Resolved"].map((label, i) =>
        <Link key={label} className="py-2 aria-current:font-semibold aria-current:underline underline-offset-8"
          aria-current={i === (resolved ? 2 : mock ? 1 : 0) ? "page" : undefined}
          href={["/hiring/inbox", "/hiring/inbox?topic=mock", "/hiring/inbox?resolved=1"][i]}>
          {label}{i === (resolved ? 2 : mock ? 1 : 0) && ` (${rows.length})`}
        </Link>)}</nav>
    </header>
    {!resolved && <p className="text-sm text-muted-foreground">Open requests pause automatic retirement. Update the booking in the candidate record before you resolve a request.</p>}
    {!rows.length && <p className="rounded-xl border p-6">No {resolved ? "resolved" : mock ? "open mock teaching" : "open"} requests.</p>}
    {rows.map(({ request: r, name, email, subject, staffName, staffEmail }) => (
      <article key={r.id} id={`request-${r.id}`} className="grid gap-3 rounded-xl border bg-card p-5 shadow-sm target:ring-2 target:ring-primary">
        <header className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-semibold">{r.topic} · {name ?? staffName}</h2>
          <time className="text-sm text-muted-foreground">{bangkok(r.createdAt)} Bangkok</time>
        </header>
        <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{r.message}</p>
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <Link className="underline underline-offset-4" href={r.candidateId ? `/hiring/candidates/${r.candidateId}` : "/hiring/staff"}>
            {r.candidateId ? subject ?? "Candidate record" : "Staff hiring"} ↗</Link>
          {(email || staffEmail) && <a className="break-all underline underline-offset-4" href={`mailto:${email ?? staffEmail}`}>{email ?? staffEmail}</a>}
          <form className="ml-auto" action={setResolved.bind(null, r.id, !resolved)}>
            <button disabled={!runtimeWritesAllowed()} className="rounded-lg bg-primary px-4 py-3 font-medium text-primary-foreground">{resolved ? "Reopen" : "Mark resolved"}</button>
          </form>
        </div>
        {!resolved && r.alertStatus !== "sent" && <p className="text-xs text-muted-foreground">Email alert {r.alertStatus === "review" ? "needs review" : r.alertStatus}</p>}
      </article>
    ))}
  </>;
}

export default function Page(props: Props) {
  return <section className="mx-auto grid min-h-0 w-full max-w-3xl content-start gap-5 overflow-auto p-2 sm:p-6">
    <Suspense fallback={<p role="status">Loading inbox…</p>}><Inbox {...props} /></Suspense>
  </section>;
}
