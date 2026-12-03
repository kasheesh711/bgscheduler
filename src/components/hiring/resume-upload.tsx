"use client";

import { useEffect, useState } from "react";
import { CircleCheck, Upload } from "lucide-react";
import { ApiError, BookingLoading, BookingShell, failure } from "./booking";
import c from "./booking.module.css";
import s from "./candidate.module.css";

/** The candidate's own résumé upload page (`resume` link). One PDF or Word file; a new upload replaces the old one. */
export function ResumeUpload({ token }: { token: string }) {
  const [view, setView] = useState<{ name: string; uploaded: string | null } | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [done, setDone] = useState("");
  useEffect(() => {
    fetch(`/api/hiring/book/${token}`, { cache: "no-store" })
      .then(async (r) => {
        const body = await r.json();
        if (!r.ok) throw new ApiError(body.error);
        setView(body);
      })
      .catch((e) => setError(failure(e, "Could not open this page.")));
  }, [token]);
  async function choose(file: File | undefined) {
    if (!file) return;
    // Larger bodies never reach the server (4.5 MB request limit), so the reason is given here.
    if (file.size > 4 * 1024 * 1024) return setError("Choose a file smaller than 4 MB.");
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      const r = await fetch(`/api/hiring/book/${token}`, { method: "POST", body: form });
      const body = await r.json();
      if (!r.ok) throw new ApiError(body.error);
      setDone(file.name);
    } catch (e) {
      setError(failure(e, "The upload failed."));
    } finally {
      setBusy(false);
    }
  }
  const uploaded = done || view?.uploaded;
  return (
    <BookingShell kind="resume">
      {!view && !error && <BookingLoading />}
      {view && (
        <>
          <p className={c.note}>Dear {view.name}, please upload your résumé (CV) here. Use one PDF or Word (.docx) file, 4 MB or smaller.</p>
          <label className={s.drop}>
            <input
              className={c.hidden}
              type="file"
              accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              disabled={busy}
              onChange={(e) => choose(e.target.files?.[0])}
            />
            <Upload aria-hidden size={18} />
            <span>
              <b>{busy ? "Uploading…" : uploaded || "Upload your résumé"}</b>
              <small>{uploaded ? "Uploaded. Choose again to replace it." : "PDF or Word (.docx), 4 MB max"}</small>
            </span>
          </label>
        </>
      )}
      {done && (
        <p role="status" className={c.success}>
          <CircleCheck aria-hidden />
          <span>Thank you. We received your résumé.</span>
        </p>
      )}
      {error && <p role="alert" className={c.alert}>{error}</p>}
    </BookingShell>
  );
}
