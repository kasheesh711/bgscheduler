import type { HiringRecord } from "./dashboard";

/** The last one-candidate read. `failed` is the newest read's outcome; a failed re-read keeps the record it had. */
export type RecordRead = { id: string; record: HiringRecord | null; failed: boolean };

/** A failed re-read of the same person keeps the last record (the error shows beside it); with nothing to keep it is null. */
export function nextRecordRead(last: RecordRead | null | undefined, id: string, fresh: HiringRecord | null): RecordRead {
  if (fresh) return { id, record: fresh, failed: false };
  return { id, record: last?.id === id ? last.record : null, failed: true };
}

/** GET /api/hiring?candidateId=…&record=1. Null on any failure; the caller checks its own abort signal. */
export async function readHiringRecord(id: string, signal?: AbortSignal): Promise<HiringRecord | null> {
  try {
    const response = await fetch(`/api/hiring?candidateId=${encodeURIComponent(id)}&record=1`, { cache: "no-store", signal });
    return response.ok ? (((await response.json()) as { candidate: HiringRecord | null }).candidate ?? null) : null;
  } catch {
    return null;
  }
}
