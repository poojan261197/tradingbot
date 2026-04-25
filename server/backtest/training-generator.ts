import { storage } from "../storage";
import type { BacktestRunRow, InsertBacktestTrainingExample } from "@shared/schema";
import type {
  BacktestResult,
  BacktestTrade,
  BacktestTrainingQuality,
  GenerateTrainingDataOptions,
} from "./types";

function qualityRank(value: BacktestTrainingQuality): number {
  switch (value) {
    case "high":
      return 3;
    case "medium":
      return 2;
    default:
      return 1;
  }
}

function classifyTradeQuality(trade: BacktestTrade): BacktestTrainingQuality {
  if (trade.holdBars >= 12 && trade.regime !== "insufficient_data") return "high";
  if (trade.holdBars >= 5 && trade.regime !== "insufficient_data") return "medium";
  return "low";
}

function parseBacktestRun(run: BacktestRunRow | undefined): BacktestResult {
  if (!run?.resultJson) {
    throw new Error("Backtest result not found.");
  }
  const parsed = JSON.parse(run.resultJson) as BacktestResult;
  if (!parsed || parsed.kind !== "backtest" || !Array.isArray(parsed.trades)) {
    throw new Error("Stored backtest result is unreadable.");
  }
  return parsed;
}

export async function generateTrainingDataFromRun(
  runId: number,
  userId: number,
  opts: GenerateTrainingDataOptions,
): Promise<{ inserted: number; skipped: number; reasons: Record<string, number> }> {
  const run = await storage.getBacktestRun(runId, userId);
  const backtestResult = parseBacktestRun(run);
  return generateTrainingData(backtestResult, userId, runId, opts);
}

export async function generateTrainingData(
  backtestResult: BacktestResult,
  userId: number,
  runId: number,
  opts: GenerateTrainingDataOptions,
): Promise<{ inserted: number; skipped: number; reasons: Record<string, number> }> {
  const reasons: Record<string, number> = {};
  const rows: InsertBacktestTrainingExample[] = [];

  for (const trade of backtestResult.trades) {
    const quality = classifyTradeQuality(trade);
    if (trade.holdBars < Math.max(1, opts.minHoldBars)) {
      reasons.minHoldBars = (reasons.minHoldBars ?? 0) + 1;
      continue;
    }
    if (qualityRank(quality) < qualityRank(opts.qualityThreshold)) {
      reasons.quality = (reasons.quality ?? 0) + 1;
      continue;
    }
    if (!trade.mlFeatures || Object.keys(trade.mlFeatures).length === 0) {
      reasons.missingFeatures = (reasons.missingFeatures ?? 0) + 1;
      continue;
    }
    if (trade.regime === "insufficient_data") {
      reasons.insufficientRegime = (reasons.insufficientRegime ?? 0) + 1;
      continue;
    }

    rows.push({
      userId,
      runId,
      source: opts.source,
      quality,
      symbol: trade.symbol,
      strategy: trade.strategy,
      side: trade.side,
      outcome: trade.outcome,
      entryTime: trade.entryDate,
      exitTime: trade.exitDate,
      entryPrice: trade.entryPrice,
      exitPrice: trade.exitPrice,
      pnl: trade.netPnL,
      holdBars: trade.holdBars,
      regime: trade.regime,
      mlProbability: trade.mlProbability,
      mlFeaturesJson: JSON.stringify({
        ...trade.mlFeatures,
        strategy: trade.strategy,
      }),
      createdAt: new Date().toISOString(),
    });
  }

  const inserted = await storage.createBacktestTrainingExamples(rows, userId);
  const backtestRun = await storage.getBacktestRun(runId, userId);
  if (backtestRun) {
    await storage.updateBacktestRun(
      runId,
      {
        trainingGeneratedAt: new Date().toISOString(),
      },
      userId,
    );
  }

  return {
    inserted,
    skipped: backtestResult.trades.length - inserted,
    reasons,
  };
}
