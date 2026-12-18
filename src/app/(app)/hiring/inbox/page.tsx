import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { revalidatePath } from "next/cache";
import { asc, desc, eq, isNotNull, isNull, or, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { hiringRequests as requests, hiringCandidates as c, hiringStaffCandidates as staff } from "@/lib/db/schema";
import { requireHiringAdmin } from "@/lib/hiring/access";
import { INBOX_OWNER, recordProcessing } from "@/lib/hiring/contact";
import { MOCK_REQUEST, runtimeWritesAllowed } from "@/lib/hiring/model";
import { bangkok } from "@/lib/hiring/service";

export const metadata = { title: "Candidate inbox | BeGifted Ops" };

async function setResolved(id: string, resolved: boolean) {
  "use server";
  if (await requireHiringAdmin() !== INBOX_OWNER || !runtimeWritesAllowed()) notFound();
  await getDb().update(requests).set({ resolvedAt: resolved ? new Date() : null }).where(eq(requests.id, id));
  revalidatePath("/hiring/inbox");
}

async function logOutcome(id: string, form: FormData) {
  "use server";
  await recordProcessing(getDb(), await requireHiringAdmin(), id, form.get("outcome"));
  revalidatePath("/hiring/inbox");
}

type Props = { searchParams: Promise<{ resolved?: string; topic?: string; processed?: string }> };
async function Inbox({ searchParams }: Props) {
  if (await requireHiringAdmin() !== INBOX_OWNER) notFound();
  const { resolved: state, topic, processed: view } = await searchParams;
  const processed = view === "1";
  const resolved = !processed && state === "1";
  const mock = !processed && !resolved && topic === "mock";
  const active = processed ? "Processed" : resolved ? "Resolved" : mock ? "Mock times" : "Open";
  const tabs = { Open: "", "Mock times": "?topic=mock", Processed: "?processed=1", Resolved: "?resolved=1" };
  const all = await getDb().select({ request: requests, name: c.name, email: c.email, subject: c.visitSubject,
    staffName: staff.name, staffEmail: staff.email }).from(requests)
    .leftJoin(c, eq(requests.candidateId, c.id)).leftJoin(staff, eq(requests.staffCandidateId, staff.id))
    .where(processed ? or(isNotNull(requests.resolvedAt), sql`jsonb_array_length(${requests.processingHistory}) > 0`)
      : resolved ? isNotNull(requests.resolvedAt) : isNull(requests.resolvedAt))
    .orderBy(processed ? desc(sql`greatest((${requests.processingHistory}->0->>'at')::timestamptz, ${requests.resolvedAt})`)
      : resolved ? desc(requests.resolvedAt) : asc(requests.createdAt));
  const rows = mock ? all.filter(row => row.request.topic === MOCK_REQUEST) : all;
  return <>
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div><Link className="text-sm underline underline-offset-4" href="/hiring">Back to Hiring</Link>
        <h1 className="mt-2 text-2xl font-semibold">Candidate inbox</h1></div>
      <nav aria-label="Candidate requests" className="flex flex-wrap gap-4">
        {Object.entries(tabs).map(([label, query]) =>
          <Link key={label} className="py-2 aria-current:font-semibold aria-current:underline underline-offset-8"
            aria-current={active === label ? "page" : undefined} href={`/hiring/inbox${query}`}>
            {label}{active === label && ` (${rows.length})`}
          </Link>)}
      </nav>
    </header>
    <p className="text-sm text-muted-foreground">{processed
      ? "Hiring logs linked replies, matching booking actions and status changes here. Open requests still pause automatic retirement."
      : resolved ? "Reopen a request to pause automatic retirement again."
      : "Open requests pause automatic retirement. Hiring logs linked replies and matching booking actions automatically."}</p>
    {!rows.length && <p className="rounded-xl border p-6">{mock ? "No open mock teaching requests." : `No ${active.toLowerCase()} requests.`}</p>}
    {rows.map(({ request: r, name, email, subject, staffName, staffEmail }) => (
      <article key={r.id} id={`request-${r.id}`} className="grid gap-3 rounded-xl border bg-card p-5 shadow-sm target:ring-2 target:ring-primary">
        <header className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-semibold">{r.topic} · {name ?? staffName}</h2>
          <time className="text-sm text-muted-foreground">{bangkok(r.createdAt)} Bangkok</time>
        </header>
        <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{r.message}</p>
        {(r.processingHistory.length > 0 || r.resolvedAt) && <section aria-label="Processing history"
          className="grid gap-3 rounded-lg border-l-4 border-[#2526AC] bg-[#FAF9F4] p-4 text-sm text-[#151932]">
          <strong>{r.resolvedAt ? `Resolved · ${bangkok(r.resolvedAt)} Bangkok` : "Processed · Retirement on hold"}</strong>
          {r.processingHistory.map(({ at, actor, outcome }, index) =>
            <div key={index} className="grid gap-1">
              <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{outcome}</p>
              <p className="text-xs text-slate-600">{actor} · <time dateTime={at}>{bangkok(new Date(at))} Bangkok</time></p>
            </div>)}
        </section>}
        <details className="text-sm">
          <summary className="cursor-pointer py-2 font-medium text-primary">Add a private note</summary>
          <form action={logOutcome.bind(null, r.id)} className="grid gap-2">
            <label>Optional details or actions outside Hiring
              <textarea className="mt-2 block w-full rounded-lg border bg-background p-3" name="outcome" required maxLength={2000} />
            </label>
            <p className="text-muted-foreground">This private note does not send a message or change the retirement hold.</p>
            <button disabled={!runtimeWritesAllowed()} className="justify-self-start rounded-lg border px-4 py-3 font-medium">Save to Processed</button>
          </form>
        </details>
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <Link className="underline underline-offset-4" href={r.candidateId ? `/hiring/candidates/${r.candidateId}` : "/hiring/staff"}>
            {r.candidateId ? subject ?? "Candidate record" : "Staff hiring"} ↗</Link>
          {(email || staffEmail) && <a className="break-all underline underline-offset-4" href={`mailto:${email ?? staffEmail}`}>{email ?? staffEmail}</a>}
          <form className="ml-auto" action={setResolved.bind(null, r.id, !r.resolvedAt)}>
            <button disabled={!runtimeWritesAllowed()} className="rounded-lg bg-primary px-4 py-3 font-medium text-primary-foreground">{r.resolvedAt ? "Reopen" : "Mark resolved"}</button>
          </form>
        </div>
        {!r.resolvedAt && r.alertStatus !== "sent" && <p className="text-xs text-muted-foreground">Email alert {r.alertStatus === "review" ? "needs review" : r.alertStatus}</p>}
      </article>
    ))}
  </>;
}

export default function Page(props: Props) {
  return <section className="mx-auto grid min-h-0 w-full max-w-3xl content-start gap-5 overflow-auto p-2 sm:p-6">
    <Suspense fallback={<p role="status">Loading inbox…</p>}><Inbox {...props} /></Suspense>
  </section>;
}
