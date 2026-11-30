import { describe, expect, it } from "vitest";
import {
  validateStrategyValidationChain,
  type StrategyValidationChain,
} from "./strategy-validation-chain";

const passingChain: StrategyValidationChain = {
  backtest: {
    totalTrades: 150,
    winRate: 0.52,
    profitFactor: 1.35,
    maxDrawdown: 0.18,
    avgTradeRR: 1.05,
  },
  walkForward: {
    totalFolds: 10,
    profitableFolds: 6,
    aggregateProfitFactor: 1.28,
    consistency: 0.32,
    degradationRatio: 0.78,
  },
  tournament: {
    rankVsBaseline: "beats buy-and-hold SPY on risk-adjusted basis",
    rankVsRandom: "outperforms random entry with same exits",
    sharpeRatio: 0.72,
  },
  paper: {
    paperProfitFactor: 1.08,
    slippageVsExpected: 0.04,
    drawdownVsExpected: 1.4,
  },
};

describe("strategy validation chain", () => {
  it("passes a complete evidence chain that clears all gates", () => {
    expect(validateStrategyValidationChain(passingChain)).toEqual({
      passed: true,
      failureReasons: [],
    });
  });

  it("fails strict boundary values", () => {
    const decision = validateStrategyValidationChain({
      ...passingChain,
      backtest: {
        totalTrades: 99,
        winRate: 0.45,
        profitFactor: 1.2,
        maxDrawdown: 0.25,
        avgTradeRR: 0.8,
      },
      walkForward: {
        totalFolds: 7,
        profitableFolds: 4,
        aggregateProfitFactor: 1.2,
        consistency: -1,
        degradationRatio: 0.7,
      },
      tournament: {
        rankVsBaseline: "underperformed SPY",
        rankVsRandom: "lost to random",
        sharpeRatio: 0.5,
      },
      paper: {
        paperProfitFactor: 1.0,
        slippageVsExpected: Number.NaN,
        drawdownVsExpected: 2.1,
      },
    });

    expect(decision.passed).toBe(false);
    expect(decision.failureReasons).toEqual(
      expect.arrayContaining([
        expect.stringContaining("backtest totalTrades"),
        expect.stringContaining("backtest winRate"),
        expect.stringContaining("walkForward totalFolds"),
        expect.stringContaining("rankVsBaseline"),
        expect.stringContaining("paper drawdownVsExpected"),
      ]),
    );
  });
});
