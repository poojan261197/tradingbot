import { describe, expect, it, vi } from "vitest";
import { MemStorage } from "../storage";
import {
  buildSweepVariants,
  expandParameterGrid,
  runStrategySweep,
  type SweepValidationRunner,
} from "./sweep-runner";

const baseInput = {
  userId: 1,
  strategy: "momentum" as const,
  symbols: ["AAPL", "MSFT"],
  start: "2022-01-01",
  end: "2026-05-17",
  grid: {
    minSignalStrength: [0.45, 0.55],
    takeProfitPct: [0.03, 0.05],
  },
  maxVariants: 10,
};

function fakeRunner(
  status: "paper_candidate" | "rejected" = "paper_candidate",
  failureReasons = ["event risk level high is not allowed"],
): SweepValidationRunner {
  return vi.fn(async (_storage, _userId, variant) => ({
    status: "completed",
    backtestRunId: 100 + variant.variantIndex,
    tournamentRunId: 200 + variant.variantIndex,
    entry: {
      strategy: "momentum",
      promotionStatus: status,
      rankScore: status === "paper_candidate" ? 2 : -1,
      totalTrades: 50,
      winRate: 0.58,
      profitFactor: 1.4,
      expectancy: 12,
      maxDrawdown: 100,
      maxDrawdownPct: 0.04,
      sharpeLikeScore: 1.1,
      averageHoldBars: 4,
      exposureTimePct: 0.2,
      slippageAdjustedPnL: 600,
      positiveWalkForwardFolds: 3,
      totalWalkForwardFolds: 4,
      paperVsBacktestDriftPct: null,
      bySymbol: {},
      byRegime: {},
      byMacroRegime: {
        risk_on: { tradeCount: 20, totalNetPnL: 300, winRate: 0.6, profitFactor: 1.5, expectancy: 15, profitContributionPct: 0.5 },
        neutral: { tradeCount: 20, totalNetPnL: 300, winRate: 0.6, profitFactor: 1.5, expectancy: 15, profitContributionPct: 0.5 },
        risk_off: { tradeCount: 10, totalNetPnL: 0, winRate: 0.5, profitFactor: 1, expectancy: 0, profitContributionPct: 0 },
        unknown: { tradeCount: 0, totalNetPnL: 0, winRate: 0, profitFactor: 0, expectancy: 0, profitContributionPct: 0 },
      },
      allowedMacroRegimes: ["risk_on", "neutral"],
      byEventContext: {
        earnings_window: { tradeCount: 0, totalNetPnL: 0, winRate: 0, profitFactor: 0, expectancy: 0, profitContributionPct: 0 },
        non_earnings_window: { tradeCount: 50, totalNetPnL: 600, winRate: 0.58, profitFactor: 1.4, expectancy: 12, profitContributionPct: 1 },
        pre_earnings: { tradeCount: 0, totalNetPnL: 0, winRate: 0, profitFactor: 0, expectancy: 0, profitContributionPct: 0 },
        post_earnings: { tradeCount: 0, totalNetPnL: 0, winRate: 0, profitFactor: 0, expectancy: 0, profitContributionPct: 0 },
        none: { tradeCount: 50, totalNetPnL: 600, winRate: 0.58, profitFactor: 1.4, expectancy: 12, profitContributionPct: 1 },
        macro_event_day: { tradeCount: 0, totalNetPnL: 0, winRate: 0, profitFactor: 0, expectancy: 0, profitContributionPct: 0 },
        normal_day: { tradeCount: 50, totalNetPnL: 600, winRate: 0.58, profitFactor: 1.4, expectancy: 12, profitContributionPct: 1 },
        risk_low: { tradeCount: 0, totalNetPnL: 0, winRate: 0, profitFactor: 0, expectancy: 0, profitContributionPct: 0 },
        risk_medium: { tradeCount: 0, totalNetPnL: 0, winRate: 0, profitFactor: 0, expectancy: 0, profitContributionPct: 0 },
        risk_high: { tradeCount: status === "paper_candidate" ? 0 : 50, totalNetPnL: status === "paper_candidate" ? 0 : 600, winRate: 0.58, profitFactor: 1.4, expectancy: 12, profitContributionPct: status === "paper_candidate" ? 0 : 1 },
        risk_none: { tradeCount: status === "paper_candidate" ? 50 : 0, totalNetPnL: status === "paper_candidate" ? 600 : 0, winRate: 0.58, profitFactor: 1.4, expectancy: 12, profitContributionPct: status === "paper_candidate" ? 1 : 0 },
      },
      byHour: {},
      failureReasons: status === "paper_candidate" ? [] : failureReasons,
      decision: status === "paper_candidate" ? "Eligible for paper candidate because all gates passed." : `Do not promote because ${failureReasons.join("; ")}.`,
    },
  }));
}

describe("strategy sweep runner", () => {
  it("expands grids and enforces max variant caps", () => {
    expect(expandParameterGrid(baseInput.grid, 10)).toHaveLength(4);
    expect(() => expandParameterGrid(baseInput.grid, 3)).toThrow("above cap");
  });

  it("rejects invalid parameters", () => {
    expect(() => expandParameterGrid({ madeUp: [1] }, 10)).toThrow("Unsupported sweep parameter");
    expect(() => expandParameterGrid({ stopLossPct: [0] }, 10)).toThrow("outside allowed range");
  });

  it("builds bounded variant configs", () => {
    const variants = buildSweepVariants(baseInput);
    expect(variants).toHaveLength(4);
    expect(variants[0]!.backtestConfig.strategies).toEqual(["momentum"]);
    expect(variants[0]!.backtestConfig.symbols).toEqual(["AAPL", "MSFT"]);
  });

  it("supports guarded mean-reversion sweep parameters", () => {
    const variants = buildSweepVariants({
      ...baseInput,
      strategy: "mean_reversion",
      grid: undefined,
      preset: "mean_reversion_guarded",
      maxVariants: 4,
    });

    expect(variants).toHaveLength(4);
    expect(variants[0]!.backtestConfig.meanReversionOnlyRanging).toBe(true);
    expect(variants[0]!.backtestConfig.excludeBearishRegimes).toBe(true);
  });

  it("supports guarded long-only mean-reversion sweep parameters", () => {
    const variants = buildSweepVariants({
      ...baseInput,
      strategy: "mean_reversion_long",
      grid: undefined,
      preset: "mean_reversion_long_guarded",
      maxVariants: 4,
    });

    expect(variants).toHaveLength(4);
    expect(variants[0]!.backtestConfig.strategies).toEqual(["mean_reversion_long"]);
    expect(variants[0]!.backtestConfig.meanReversionOnlyRanging).toBe(true);
    expect(variants[0]!.backtestConfig.excludeBearishRegimes).toBe(true);
  });

  it("supports Rayner RSI pullback sweep parameters", () => {
    const variants = buildSweepVariants({
      ...baseInput,
      strategy: "rayner_rsi_pullback",
      grid: undefined,
      preset: "rayner_rsi_pullback",
      maxVariants: 4,
    });

    expect(variants).toHaveLength(4);
    expect(variants[0]!.backtestConfig.raynerEntryRsi).toBe(25);
    expect(variants[0]!.backtestConfig.raynerExitRsi).toBe(40);
    expect(variants[0]!.backtestConfig.raynerMaxHoldDays).toBe(10);
  });

  it("persists sweep runs and variants with tournament decisions and macro metrics", async () => {
    const storage = new MemStorage();
    const result = await runStrategySweep(storage, baseInput, fakeRunner());

    expect(result.sweepRun.status).toBe("completed");
    expect(result.variants).toHaveLength(4);
    expect(result.variants[0]!.promotionDecision).toBe("paper_candidate");
    expect(JSON.parse(result.variants[0]!.macroRegimeMetricsJson ?? "{}").risk_on.tradeCount).toBe(20);
    expect(await storage.listStrategySweepRuns(1)).toHaveLength(1);
  });

  it("preserves event-aware gate failures from tournament integration", async () => {
    const storage = new MemStorage();
    const result = await runStrategySweep(storage, baseInput, fakeRunner("rejected"));

    expect(result.variants.every((variant) => variant.promotionDecision === "rejected")).toBe(true);
    expect(JSON.parse(result.variants[0]!.failureReasonsJson ?? "[]").join(" ")).toContain("event risk level high");
  });

  it("preserves paper-calibrated cost gate failures from tournament integration", async () => {
    const storage = new MemStorage();
    const result = await runStrategySweep(
      storage,
      baseInput,
      fakeRunner("rejected", ["paper-calibrated slippage 150 bps > 75 bps"]),
    );

    expect(result.variants.every((variant) => variant.promotionDecision === "rejected")).toBe(true);
    expect(JSON.parse(result.variants[0]!.failureReasonsJson ?? "[]").join(" ")).toContain("paper-calibrated slippage");
  });

  it("failed validation cannot promote", async () => {
    const storage = new MemStorage();
    const runner: SweepValidationRunner = vi.fn(async () => {
      throw new Error("validation incomplete");
    });

    const result = await runStrategySweep(storage, { ...baseInput, grid: { minSignalStrength: [0.45] } }, runner);

    expect(result.sweepRun.status).toBe("failed");
    expect(result.variants[0]!.status).toBe("failed");
    expect(result.variants[0]!.promotionDecision).toBe("rejected");
  });

  it("does not call live trading or order paths", async () => {
    const storage = new MemStorage();
    const runner = fakeRunner();
    await runStrategySweep(storage, { ...baseInput, grid: { minSignalStrength: [0.45] } }, runner);
    expect(runner).toHaveBeenCalledOnce();
  });
});
