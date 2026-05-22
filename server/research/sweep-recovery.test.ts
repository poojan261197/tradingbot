import { afterEach, describe, expect, it } from "vitest";
import { MemStorage } from "../storage";
import {
  getSweepRecoveryConfig,
  parseSweepRecoveryMode,
  recoverStrategySweeps,
  recoverStrategySweepsSafe,
} from "./sweep-recovery";
import type { IStorage } from "../storage-types";

const oldEnv = { ...process.env };

function isoMinutesAgo(minutes: number): string {
  return new Date(Date.now() - minutes * 60_000).toISOString();
}

async function createSweep(
  storage: MemStorage,
  status: string,
  updatedAt = isoMinutesAgo(120),
): Promise<number> {
  const run = await storage.createStrategySweepRun(1, {
    name: `${status} sweep`,
    status,
    strategy: "momentum",
    symbolsJson: JSON.stringify(["AAPL"]),
    startDate: "2022-01-01",
    endDate: "2026-05-17",
    configGridJson: JSON.stringify({ minSignalStrength: [0.45, 0.55] }),
    totalVariants: 2,
    completedVariants: status === "running" ? 1 : 0,
    failureReason: status === "cancel_requested" ? "Cancellation requested." : null,
    createdAt: isoMinutesAgo(130),
    updatedAt,
  });
  await storage.createStrategySweepVariant(1, {
    sweepRunId: run.id,
    variantIndex: 1,
    strategy: "momentum",
    configJson: JSON.stringify({ parameters: { minSignalStrength: 0.45 } }),
    backtestRunId: status === "running" ? 101 : null,
    tournamentRunId: status === "running" ? 201 : null,
    rank: status === "running" ? 1.2 : null,
    promotionDecision: status === "running" ? "paper_candidate" : "rejected",
    failureReasonsJson: status === "running" ? JSON.stringify([]) : null,
    aggregateMetricsJson: status === "running" ? JSON.stringify({ totalTrades: 40 }) : null,
    macroRegimeMetricsJson: null,
    status: status === "running" ? "completed" : "queued",
    errorMessage: null,
    createdAt: run.createdAt,
    updatedAt,
  });
  await storage.createStrategySweepVariant(1, {
    sweepRunId: run.id,
    variantIndex: 2,
    strategy: "momentum",
    configJson: JSON.stringify({ parameters: { minSignalStrength: 0.55 } }),
    backtestRunId: null,
    tournamentRunId: null,
    rank: null,
    promotionDecision: "rejected",
    failureReasonsJson: null,
    aggregateMetricsJson: null,
    macroRegimeMetricsJson: null,
    status: status === "cancel_requested" ? "running" : "queued",
    errorMessage: null,
    createdAt: run.createdAt,
    updatedAt,
  });
  return run.id;
}

afterEach(() => {
  process.env = { ...oldEnv };
});

describe("sweep recovery", () => {
  it("marks stale queued sweeps failed in fail_stale mode", async () => {
    const storage = new MemStorage();
    const sweepId = await createSweep(storage, "queued");

    const report = await recoverStrategySweeps(storage, {
      enabled: true,
      mode: "fail_stale",
      staleAfterMinutes: 30,
      limit: 100,
    });

    const run = await storage.getStrategySweepRun(sweepId, 1);
    const variants = await storage.listStrategySweepVariants(1, sweepId);
    expect(report.recovered).toBe(1);
    expect(run?.status).toBe("failed");
    expect(run?.failureReason).toContain("Queued sweep was stale");
    expect(variants.every((variant) => variant.status === "failed")).toBe(true);
  });

  it("marks stale running sweeps failed and preserves completed evidence", async () => {
    const storage = new MemStorage();
    const sweepId = await createSweep(storage, "running");

    await recoverStrategySweeps(storage, {
      enabled: true,
      mode: "fail_stale",
      staleAfterMinutes: 30,
      limit: 100,
    });

    const run = await storage.getStrategySweepRun(sweepId, 1);
    const variants = await storage.listStrategySweepVariants(1, sweepId);
    expect(run?.status).toBe("failed");
    expect(run?.completedVariants).toBe(1);
    expect(variants[0]!.status).toBe("completed");
    expect(variants[0]!.promotionDecision).toBe("paper_candidate");
    expect(variants[1]!.status).toBe("failed");
    expect(variants[1]!.promotionDecision).toBe("rejected");
  });

  it("marks cancel_requested sweeps canceled", async () => {
    const storage = new MemStorage();
    const sweepId = await createSweep(storage, "cancel_requested", new Date().toISOString());

    await recoverStrategySweeps(storage, {
      enabled: true,
      mode: "fail_stale",
      staleAfterMinutes: 30,
      limit: 100,
    });

    const run = await storage.getStrategySweepRun(sweepId, 1);
    const variants = await storage.listStrategySweepVariants(1, sweepId);
    expect(run?.status).toBe("canceled");
    expect(run?.failureReason).toContain("Cancellation request recovered");
    expect(variants.every((variant) => variant.status === "canceled")).toBe(true);
  });

  it("ignores completed and failed runs", async () => {
    const storage = new MemStorage();
    await createSweep(storage, "completed");
    await createSweep(storage, "failed");

    const report = await recoverStrategySweeps(storage, {
      enabled: true,
      mode: "fail_stale",
      staleAfterMinutes: 30,
      limit: 100,
    });

    expect(report.inspected).toBe(0);
    expect(report.recovered).toBe(0);
  });

  it("does not duplicate variants or execute validation during recovery", async () => {
    const storage = new MemStorage();
    const sweepId = await createSweep(storage, "queued");
    const before = await storage.listStrategySweepVariants(1, sweepId);

    await recoverStrategySweeps(storage, {
      enabled: true,
      mode: "resume_queued",
      staleAfterMinutes: 30,
      limit: 100,
    });

    const run = await storage.getStrategySweepRun(sweepId, 1);
    const after = await storage.listStrategySweepVariants(1, sweepId);
    expect(after).toHaveLength(before.length);
    expect(run?.status).toBe("failed");
    expect(run?.failureReason).toContain("does not include a complete validation gate snapshot");
  });

  it("safe recovery returns errors instead of throwing", async () => {
    const storage = {
      listActiveStrategySweepRuns: async () => {
        throw new Error("storage unavailable");
      },
    } as unknown as IStorage;

    const report = await recoverStrategySweepsSafe(storage, {
      enabled: true,
      mode: "fail_stale",
      staleAfterMinutes: 30,
      limit: 100,
    });

    expect(report.errors[0]!.message).toContain("storage unavailable");
  });

  it("parses recovery env config safely", () => {
    process.env.RESEARCH_SWEEP_RECOVERY_ENABLED = "false";
    process.env.RESEARCH_SWEEP_RECOVERY_MODE = "resume_running";
    process.env.RESEARCH_SWEEP_STALE_AFTER_MINUTES = "45";

    const config = getSweepRecoveryConfig();

    expect(config.enabled).toBe(false);
    expect(config.mode).toBe("resume_running");
    expect(config.staleAfterMinutes).toBe(45);
    expect(parseSweepRecoveryMode("surprise")).toBe("fail_stale");
  });
});
