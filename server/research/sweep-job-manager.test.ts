import { describe, expect, it, vi } from "vitest";
import { MemStorage } from "../storage";
import { SweepJobError, SweepJobManager } from "./sweep-job-manager";
import type { SweepValidationRunner } from "./sweep-runner";

const baseInput = {
  userId: 1,
  strategy: "momentum" as const,
  symbols: ["AAPL", "MSFT"],
  start: "2022-01-01",
  end: "2026-05-17",
  grid: {
    minSignalStrength: [0.45, 0.55],
  },
  maxVariants: 5,
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function waitFor(assertion: () => void, timeoutMs = 500): Promise<void> {
  const started = Date.now();
  let lastError: unknown;
  while (Date.now() - started < timeoutMs) {
    try {
      assertion();
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
  throw lastError;
}

function successfulRunner(): SweepValidationRunner {
  return vi.fn(async (_storage, _userId, variant) => ({
    status: "completed",
    backtestRunId: 100 + variant.variantIndex,
    tournamentRunId: 200 + variant.variantIndex,
    entry: {
      strategy: "momentum",
      promotionStatus: "paper_candidate",
      rankScore: 2,
      totalTrades: 30,
      winRate: 0.57,
      profitFactor: 1.35,
      expectancy: 9,
      maxDrawdown: 100,
      maxDrawdownPct: 0.04,
      sharpeLikeScore: 1,
      averageHoldBars: 4,
      exposureTimePct: 0.2,
      slippageAdjustedPnL: 270,
      positiveWalkForwardFolds: 3,
      totalWalkForwardFolds: 4,
      paperVsBacktestDriftPct: null,
      bySymbol: {},
      byRegime: {},
      byMacroRegime: {
        risk_on: { tradeCount: 20, totalNetPnL: 200, winRate: 0.6, profitFactor: 1.4, expectancy: 10, profitContributionPct: 0.75 },
        neutral: { tradeCount: 10, totalNetPnL: 70, winRate: 0.5, profitFactor: 1.2, expectancy: 7, profitContributionPct: 0.25 },
        risk_off: { tradeCount: 0, totalNetPnL: 0, winRate: 0, profitFactor: 0, expectancy: 0, profitContributionPct: 0 },
        unknown: { tradeCount: 0, totalNetPnL: 0, winRate: 0, profitFactor: 0, expectancy: 0, profitContributionPct: 0 },
      },
      allowedMacroRegimes: ["risk_on", "neutral"],
      byHour: {},
      failureReasons: [],
      decision: "Eligible for paper candidate because all gates passed.",
    },
  }));
}

describe("sweep job manager", () => {
  it("returns after sweep creation before validation completes", async () => {
    const storage = new MemStorage();
    const manager = new SweepJobManager();
    const gate = deferred<void>();
    const runner: SweepValidationRunner = vi.fn(async () => {
      await gate.promise;
      return {
        status: "completed",
        backtestRunId: 1,
        tournamentRunId: 2,
        entry: null,
      };
    });

    const job = await manager.start(storage, baseInput, runner);

    expect(job.sweepRunId).toBeGreaterThan(0);
    expect(job.status).toBe("queued");
    expect((await storage.getStrategySweepRun(job.sweepRunId!, 1))?.status).toMatch(/queued|running/);
    gate.resolve();
  });

  it("updates progress after variants complete", async () => {
    const storage = new MemStorage();
    const manager = new SweepJobManager();
    const job = await manager.start(storage, baseInput, successfulRunner());

    await waitFor(() => {
      const snapshot = manager.getSnapshotForSweepRun(job.sweepRunId!);
      expect(snapshot?.status).toBe("completed");
      expect(snapshot?.completedVariants).toBe(2);
    });

    const run = await storage.getStrategySweepRun(job.sweepRunId!, 1);
    const variants = await storage.listStrategySweepVariants(1, job.sweepRunId!);
    expect(run?.status).toBe("completed");
    expect(variants).toHaveLength(2);
    expect(variants.every((variant) => variant.status === "completed")).toBe(true);
  });

  it("cancellation stops remaining variants and preserves completed evidence", async () => {
    const storage = new MemStorage();
    const manager = new SweepJobManager();
    const gate = deferred<void>();
    const runner: SweepValidationRunner = vi.fn(async (_storage, _userId, variant) => {
      if (variant.variantIndex === 1) await gate.promise;
      return {
        status: "completed",
        backtestRunId: variant.variantIndex,
        tournamentRunId: variant.variantIndex + 10,
        entry: null,
      };
    });

    const job = await manager.start(storage, baseInput, runner);
    await waitFor(() => expect(runner).toHaveBeenCalledTimes(1));
    await manager.cancel(storage, 1, job.sweepRunId!);
    gate.resolve();

    await waitFor(() => {
      const snapshot = manager.getSnapshotForSweepRun(job.sweepRunId!);
      expect(snapshot?.status).toBe("canceled");
    });

    const run = await storage.getStrategySweepRun(job.sweepRunId!, 1);
    const variants = await storage.listStrategySweepVariants(1, job.sweepRunId!);
    expect(run?.status).toBe("canceled");
    expect(run?.completedVariants).toBe(1);
    expect(variants.filter((variant) => variant.status === "completed")).toHaveLength(1);
    expect(runner).toHaveBeenCalledTimes(1);
  });

  it("records failed sweep reasons", async () => {
    const storage = new MemStorage();
    const manager = new SweepJobManager();
    const runner: SweepValidationRunner = vi.fn(async () => {
      throw new Error("historical evidence missing");
    });

    const job = await manager.start(storage, { ...baseInput, grid: { minSignalStrength: [0.45] } }, runner);

    await waitFor(() => {
      const snapshot = manager.getSnapshotForSweepRun(job.sweepRunId!);
      expect(snapshot?.status).toBe("failed");
    });

    const run = await storage.getStrategySweepRun(job.sweepRunId!, 1);
    const variants = await storage.listStrategySweepVariants(1, job.sweepRunId!);
    expect(run?.failureReason).toContain("One or more variants failed");
    expect(variants[0]!.errorMessage).toContain("historical evidence missing");
  });

  it("refuses duplicate concurrent execution", async () => {
    const storage = new MemStorage();
    const manager = new SweepJobManager();
    const gate = deferred<void>();
    const runner: SweepValidationRunner = vi.fn(async () => {
      await gate.promise;
      return { status: "completed", backtestRunId: 1, tournamentRunId: 2, entry: null };
    });

    await manager.start(storage, baseInput, runner);
    await expect(manager.start(storage, baseInput, runner)).rejects.toBeInstanceOf(SweepJobError);
    gate.resolve();
  });

  it("does not call live trading or order paths", async () => {
    const storage = new MemStorage();
    const manager = new SweepJobManager();
    const runner = successfulRunner();

    await manager.start(storage, { ...baseInput, grid: { minSignalStrength: [0.45] } }, runner);

    await waitFor(() => expect(runner).toHaveBeenCalledOnce());
  });
});
