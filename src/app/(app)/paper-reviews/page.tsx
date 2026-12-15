import { Suspense } from "react";
import { notFound } from "next/navigation";
import { auth } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { assignedPaperReviews } from "@/lib/hiring/paper-check";
import { resolveTeacherCanonicalKeys } from "@/lib/progress-tests/teacher-access";

async function MyPapers() {
  const user = (await auth())?.user;
  if (!user?.email || (user.role !== "teacher" && user.role !== "admin")) notFound();
  if (user.role === "admin" && user.allowedPages && !user.allowedPages.includes("/hiring")) notFound();
  const keys = await resolveTeacherCanonicalKeys(user.email);
  const papers = await assignedPaperReviews(getDb(), keys, new Date());
  if (!papers.length) return <p className="text-muted-foreground">You have no papers to re-mark.</p>;
  return (
    <ul className="divide-y rounded-xl border bg-card">
      {papers.map((paper) => (
        <li key={paper.resultId} className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <h2 className="font-medium">{paper.name} · {paper.subject}</h2>
            <p className="text-sm text-muted-foreground">Score {paper.percent}% · Pass mark {paper.passMark}%</p>
          </div>
          {paper.path ? (
            <a href={paper.path + "?from=reviews"} aria-label={`Re-mark ${paper.subject} for ${paper.name}`}
              className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">
              Re-mark paper
            </a>
          ) : <p>Ask Hiring for a new link.</p>}
        </li>
      ))}
    </ul>
  );
}

export default function PaperReviewsPage() {
  return (
    <section className="mx-auto w-full max-w-3xl space-y-4 overflow-y-auto py-5">
      <h1 className="text-2xl font-semibold">My paper reviews</h1>
      <Suspense fallback={<p role="status">Loading papers…</p>}><MyPapers /></Suspense>
    </section>
  );
}
