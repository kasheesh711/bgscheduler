import { beforeEach, expect, it, vi } from "vitest";

const files = vi.hoisted(() => ({ storeResume: vi.fn(), sniffResume: vi.fn() }));
const service = vi.hoisted(() => ({ audit: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ getDb: vi.fn() }));
vi.mock("../resume-files", () => files);
vi.mock("../service", () => service);

import type { Database } from "@/lib/db";
import { RESUME_LINK_MAX_BYTES, resumeLinkView, uploadResumeByLink } from "../resume-link";
import { bookingToken } from "../tokens";

const ID = "00000000-0000-4000-8000-000000000001";
const later = new Date(Date.now() + 86400000);
const row = { id: ID, name: "Pat Example", stage: "pre_screen", resumeName: null, resumePath: null };
const db = (rows: unknown[] = [row]) =>
  ({ select: () => ({ from: () => ({ where: async () => rows }) }) }) as unknown as Database;
const pdf = (size = 10) => new File([Buffer.concat([Buffer.from("%PDF-"), Buffer.alloc(size)])], "My CV.pdf");

beforeEach(() => {
  vi.clearAllMocks();
  process.env.AUTH_SECRET = "test-secret";
  process.env.HIRING_WRITES_ENABLED = "true";
  files.sniffResume.mockReturnValue({ type: "application/pdf", extension: "pdf" });
});

it("opens only a résumé link, and shows the candidate's name", async () => {
  expect(await resumeLinkView(bookingToken(ID, "resume", later), db())).toEqual({ kind: "resume", name: "Pat Example", uploaded: null });
  await expect(resumeLinkView(bookingToken(ID, "two-day", later), db())).rejects.toMatchObject({ status: 400 });
  await expect(resumeLinkView(bookingToken(ID, "resume", later), db([]))).rejects.toMatchObject({ status: 404 });
});

it("stores a PDF as the candidate's résumé and records who sent it", async () => {
  expect(await uploadResumeByLink(bookingToken(ID, "resume", later), pdf(), db())).toEqual({ uploaded: "My CV.pdf" });
  expect(files.storeResume).toHaveBeenCalledWith(ID, expect.objectContaining({ name: "My CV.pdf" }), expect.anything());
  expect(service.audit).toHaveBeenCalledWith(expect.anything(), "candidate", "resume-upload", ID, expect.objectContaining({ replaced: false }));
});

it("refuses no file, a file over 4 MB and a file that is not PDF or Word, before storage", async () => {
  const token = bookingToken(ID, "resume", later);
  await expect(uploadResumeByLink(token, null, db())).rejects.toMatchObject({ status: 400 });
  await expect(uploadResumeByLink(token, pdf(RESUME_LINK_MAX_BYTES), db())).rejects.toMatchObject({ status: 400 });
  files.sniffResume.mockReturnValue(null);
  await expect(uploadResumeByLink(token, pdf(), db())).rejects.toMatchObject({ status: 400 });
  expect(files.storeResume).not.toHaveBeenCalled();
});

it("closes for a stopped or decided candidate, and stores nothing while hiring writes are off", async () => {
  const token = bookingToken(ID, "resume", later);
  await expect(resumeLinkView(token, db([{ ...row, stage: "stopped" }]))).rejects.toMatchObject({ status: 404 });
  await expect(uploadResumeByLink(token, pdf(), db([{ ...row, stage: "hired" }]))).rejects.toMatchObject({ status: 404 });
  process.env.HIRING_WRITES_ENABLED = "false";
  await expect(uploadResumeByLink(token, pdf(), db())).rejects.toMatchObject({ status: 503 });
  expect(files.storeResume).not.toHaveBeenCalled();
});
