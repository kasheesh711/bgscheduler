import { describe, expect, it } from "vitest";
import { nextRecordRead } from "../record-read";
import type { HiringRecord } from "../dashboard";

const record = (id: string, revision = 1) => ({ id, revision }) as unknown as HiringRecord;

describe("nextRecordRead", () => {
  it("takes a fresh record", () => {
    expect(nextRecordRead(null, "a", record("a"))).toEqual({ id: "a", record: record("a"), failed: false });
  });
  it("keeps the last record of the same person when a re-read fails", () => {
    const last = nextRecordRead(null, "a", record("a", 3));
    expect(nextRecordRead(last, "a", null)).toEqual({ id: "a", record: record("a", 3), failed: true });
    expect(nextRecordRead(nextRecordRead(last, "a", null), "a", record("a", 4))).toEqual({ id: "a", record: record("a", 4), failed: false });
  });
  it("never shows another person's record after a failed read", () => {
    const last = nextRecordRead(null, "a", record("a"));
    expect(nextRecordRead(last, "b", null)).toEqual({ id: "b", record: null, failed: true });
  });
});
