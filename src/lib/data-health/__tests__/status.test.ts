import { afterEach, describe, expect, it, vi } from "vitest";
import { CRON_JOBS, effectiveCronJob, getCronJobDefinition, type CronJobDefinition } from "../cron-registry";
import { evaluateCronJobStatus, type RunEvidence } from "../status";

function job(key: string) {
  const value = getCronJobDefinition(key);
  if (!value) throw new Error(`Missing job ${key}`);
  return value;
}

function run(overrides: Partial<RunEvidence> = {}): RunEvidence {
  return {
    status: overrides.status ?? "success",
    startedAt: overrides.startedAt ?? new Date("2026-06-01T01:00:00.000Z"),
    finishedAt: overrides.finishedAt ?? new Date("2026-06-01T01:04:00.000Z"),
    errorSummary: overrides.errorSummary ?? null,
  };
}

describe("cron status evaluation", () => {
  it("uses inferred run evidence before audit rows accumulate", () => {
    const latest = run();
    const result = evaluateCronJobStatus({
      job: job("wise_snapshot"),
      now: new Date("2026-06-01T01:20:00.000Z"),
      latestInvocation: null,
      latestCronInvocation: null,
      latestRun: latest,
      latestSuccessfulRun: latest,
      latestFailedRun: null,
      runningRun: null,
    });

    expect(result.status).toBe("healthy");
    expect(result.proof).toBe("inferred");
    expect(result.healthDetail).toContain("run-table");
  });

  it("marks interval crons late after the expected window is missed", () => {
    const latest = run({
      startedAt: new Date("2026-06-01T00:00:00.000Z"),
      finishedAt: new Date("2026-06-01T00:04:00.000Z"),
    });
    const result = evaluateCronJobStatus({
      job: job("wise_snapshot"),
      now: new Date("2026-06-01T02:50:00.000Z"),
      latestInvocation: null,
      latestCronInvocation: null,
      latestRun: latest,
      latestSuccessfulRun: latest,
      latestFailedRun: null,
      runningRun: null,
    });

    expect(result.status).toBe("late");
  });

  it("evaluates daily Bangkok windows without rolling 24-hour shortcuts", () => {
    const latest = run({
      startedAt: new Date("2026-05-31T10:00:00.000Z"),
      finishedAt: new Date("2026-05-31T10:10:00.000Z"),
    });
    const result = evaluateCronJobStatus({
      job: job("classroom_morning"),
      now: new Date("2026-06-01T00:20:00.000Z"),
      latestInvocation: null,
      latestCronInvocation: null,
      latestRun: latest,
      latestSuccessfulRun: latest,
      latestFailedRun: null,
      runningRun: null,
    });

    expect(result.status).toBe("healthy");
    expect(result.lastExpectedAt?.toISOString()).toBe("2026-05-31T10:00:00.000Z");
  });

  it("evaluates the weekly hiring recruitment Monday Bangkok window", () => {
    const latest = run({
      startedAt: new Date("2026-06-15T02:00:00.000Z"),
      finishedAt: new Date("2026-06-15T02:08:00.000Z"),
    });
    const result = evaluateCronJobStatus({
      job: job("hiring_recruitment"),
      now: new Date("2026-06-15T02:30:00.000Z"),
      latestInvocation: null,
      latestCronInvocation: null,
      latestRun: latest,
      latestSuccessfulRun: latest,
      latestFailedRun: null,
      runningRun: null,
    });

    expect(result.status).toBe("healthy");
    expect(result.lastExpectedAt?.toISOString()).toBe("2026-06-15T02:00:00.000Z");
    expect(result.nextExpectedAt?.toISOString()).toBe("2026-06-22T02:00:00.000Z");
  });

  it("marks the weekly hiring recruitment cron late after the Monday window is missed", () => {
    const latest = run({
      startedAt: new Date("2026-06-08T02:00:00.000Z"),
      finishedAt: new Date("2026-06-08T02:08:00.000Z"),
    });
    const result = evaluateCronJobStatus({
      job: job("hiring_recruitment"),
      now: new Date("2026-06-15T04:00:00.000Z"),
      latestInvocation: null,
      latestCronInvocation: null,
      latestRun: latest,
      latestSuccessfulRun: latest,
      latestFailedRun: null,
      runningRun: null,
    });

    expect(result.status).toBe("late");
    expect(result.lastExpectedAt?.toISOString()).toBe("2026-06-15T02:00:00.000Z");
    expect(result.lateAfterAt?.toISOString()).toBe("2026-06-15T03:00:00.000Z");
  });

  it("marks long-running jobs as failing after maxDuration plus buffer", () => {
    const running = run({
      status: "running",
      startedAt: new Date("2026-06-01T01:00:00.000Z"),
      finishedAt: null,
    });
    const evaluateAt = (now: string) => evaluateCronJobStatus({
      job: job("wise_snapshot"),
      now: new Date(now),
      latestInvocation: null,
      latestCronInvocation: null,
      latestRun: running,
      latestSuccessfulRun: null,
      latestFailedRun: null,
      runningRun: running,
    });

    expect(evaluateAt("2026-06-01T01:07:00.000Z").status).toBe("running");
    expect(evaluateAt("2026-06-01T01:13:00.000Z").status).toBe("running");

    const stuck = evaluateAt("2026-06-01T01:15:00.000Z");
    expect(stuck.status).toBe("failing");
    expect(stuck.healthDetail).toContain("maxDuration");
  });

  it("recovers from an older failure after a later success", () => {
    const success = run({
      startedAt: new Date("2026-06-01T01:00:00.000Z"),
      finishedAt: new Date("2026-06-01T01:03:00.000Z"),
    });
    const failure = run({
      status: "failed",
      startedAt: new Date("2026-06-01T00:30:00.000Z"),
      finishedAt: new Date("2026-06-01T00:31:00.000Z"),
      errorSummary: "Earlier failure",
    });
    const result = evaluateCronJobStatus({
      job: job("wise_snapshot"),
      now: new Date("2026-06-01T01:20:00.000Z"),
      latestInvocation: null,
      latestCronInvocation: null,
      latestRun: success,
      latestSuccessfulRun: success,
      latestFailedRun: failure,
      runningRun: null,
    });

    expect(result.status).toBe("healthy");
  });
});


describe("retired shared-data health", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("shows the last successful manual-only copy even after a skipped tick", () => {
    vi.stubEnv("CREDIT_CONTROL_MODE", "retired");
    const previous = run({ startedAt: new Date("2026-09-09T23:20:00Z"), finishedAt: new Date("2026-09-09T23:25:00Z") });
    const now = new Date("2026-09-11T03:00:00Z");
    const result = evaluateCronJobStatus({ job: job("credit_control"), now,
      latestInvocation: null, latestCronInvocation: { receivedAt: now, finishedAt: now, outcome: "skipped", responseStatus: 200, durationMs: 1, errorSummary: null },
      latestRun: previous, latestSuccessfulRun: previous, latestFailedRun: null, runningRun: null });
    expect(result.status).toBe("manual-only");
    expect(result.nextExpectedAt).toBeNull();
    expect(result.lastSuccessAt).toEqual(previous.finishedAt);
  });
  it("reports paused alerts without stale or failure alarms", () => {
    vi.stubEnv("CREDIT_CONTROL_MODE", "retired");
    const result = evaluateCronJobStatus({ job: job("line_credit_digest"), now: new Date(),
      latestInvocation: null, latestCronInvocation: null, latestRun: run({ status: "failed" }), latestSuccessfulRun: null,
      latestFailedRun: run({ status: "failed" }), runningRun: null });
    expect(result.status).toBe("paused"); expect(result.nextExpectedAt).toBeNull();
    expect(result.healthDetail).toBe("Automatic credit alerts are paused; saved preferences are retained.");
  });
});

describe("paused job health detail", () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ["wise_snapshot", "WISE_CLASSROOM_AUTOMATION_ENABLED", "Paused by owner; scheduled runs are skipped until it is enabled."],
    ["classroom_morning", "WISE_CLASSROOM_AUTOMATION_ENABLED", "Paused by owner; scheduled runs are skipped until it is enabled."],
    ["feedback_autowriter", "FEEDBACK_AUTOWRITER_ENABLED", "Feedback autowriter disabled; scheduled runs are skipped until it is enabled."],
    // Manual-only: no schedule to skip, so the reason stands alone.
    ["tutor_sit_ins", "TUTOR_SIT_INS_ENABLED", "Tutor Sit-ins disabled"],
  ])("%s states its own pause reason instead of the credit-alert sentence", (key, envName, detail) => {
    vi.stubEnv(envName, undefined);
    const result = evaluateCronJobStatus({
      job: job(key),
      now: new Date("2026-06-01T01:20:00.000Z"),
      latestInvocation: null,
      latestCronInvocation: null,
      latestRun: null,
      latestSuccessfulRun: null,
      latestFailedRun: null,
      runningRun: null,
    });

    expect(result.status).toBe("paused");
    expect(result.healthDetail).toBe(detail);
    expect(result.healthDetail.toLowerCase()).not.toContain("credit");
  });
});

describe("every paused job states a reason", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("never falls back to a paused job's schedule text", () => {
    for (const name of ["WISE_CLASSROOM_AUTOMATION_ENABLED", "FEEDBACK_AUTOWRITER_ENABLED", "TUTOR_SIT_INS_ENABLED", "CREDIT_CONTROL_MODE",
      "PROGRESS_LINE_REMINDERS_ENABLED", "FEEDBACK_ATOM_COLLECTOR_ENABLED"]) {
      vi.stubEnv(name, undefined);
    }
    const paused: CronJobDefinition[] = CRON_JOBS.filter((definition) => effectiveCronJob(definition).paused);

    expect(paused.length).toBeGreaterThan(0);
    for (const definition of paused) {
      const result = evaluateCronJobStatus({
        job: definition,
        now: new Date("2026-06-01T01:20:00.000Z"),
        latestInvocation: null,
        latestCronInvocation: null,
        latestRun: null,
        latestSuccessfulRun: null,
        latestFailedRun: null,
        runningRun: null,
      });
      expect(result.status, definition.key).toBe("paused");
      if (definition.paused) {
        // Paused in the registry itself (a moved job): the detail (its cadenceLabel) must equal its stated
        // reason, manualRunDisabledReason, so schedule text can never stand in for the reason.
        expect(result.healthDetail, definition.key).toBe(definition.manualRunDisabledReason);
        continue;
      }
      // An env switch pause must set its own reason label; the schedule text is not a reason.
      expect(effectiveCronJob(definition).cadenceLabel, definition.key).not.toBe(definition.cadenceLabel);
      expect(result.healthDetail.startsWith(definition.cadenceLabel), definition.key).toBe(false);
    }
  });
});
