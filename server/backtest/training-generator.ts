import { storage } from "../storage";
import type { BacktestRunRow, InsertBacktestTrainingExample } from "@shared/schema";
import { generateNimFeatures, type NimFeatures } from "../nim/nim-feature-generator";
import type {
  BacktestResult,
  BacktestTrade,
  BacktestTrainingQuality,
  GenerateTrainingDataOptions,
  WalkForwardReport,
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

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function numericFeature(features: Record<string, number>, key: string, fallback: number): number {
  const value = Number(features[key]);
  return Number.isFinite(value) ? value : fallback;
}

function buildTrainingNimCacheKey(trade: BacktestTrade): string {
  return JSON.stringify({
    symbol: trade.symbol,
    strategy: trade.strategy,
    entryDate: trade.entryDate,
    regime: trade.regime,
    momentumBias: trade.mlFeatures.momentumBias,
    volumeBias: trade.mlFeatures.volumeBias,
    trendBias: trade.mlFeatures.trendBias,
    nimSentiment: trade.mlFeatures.nim_sentiment_score,
    nimMacro: trade.mlFeatures.nim_macro_stance,
    nimQuality: trade.mlFeatures.nim_signal_quality,
  });
}

async function resolveTrainingNimFeatures(
  trade: BacktestTrade,
  cache: Map<string, Promise<NimFeatures>>,
): Promise<NimFeatures> {
  const cacheKey = buildTrainingNimCacheKey(trade);
  const cached = cache.get(cacheKey);
  if (cached) return cached;

  const promise = resolveTrainingNimFeaturesUncached(trade).catch((error) => {
    cache.delete(cacheKey);
    throw error;
  });
  cache.set(cacheKey, promise);
  return promise;
}

async function resolveTrainingNimFeaturesUncached(trade: BacktestTrade): Promise<NimFeatures> {
  if (
    "nim_sentiment_score" in trade.mlFeatures &&
    "nim_macro_stance" in trade.mlFeatures &&
    "nim_signal_quality" in trade.mlFeatures
  ) {
    return {
      nim_sentiment_score: numericFeature(trade.mlFeatures, "nim_sentiment_score", 0),
      nim_macro_stance: numericFeature(trade.mlFeatures, "nim_macro_stance", 0),
      nim_signal_quality: numericFeature(trade.mlFeatures, "nim_signal_quality", 0.5),
      nim_available: numericFeature(trade.mlFeatures, "nim_available", 0) === 1,
    };
  }

  const momentumBias = numericFeature(trade.mlFeatures, "momentumBias", 0);
  const volumeBias = numericFeature(trade.mlFeatures, "volumeBias", 0);
  const trendBias = numericFeature(trade.mlFeatures, "trendBias", 0);
  const trendBiasPctProxy = trendBias * 100;
  return generateNimFeatures(trade.symbol, {
    strategy: trade.strategy,
    rsi: clamp(50 + momentumBias * 25, 0, 100),
    macd: momentumBias,
    volumeRatio: clamp(volumeBias + 1, 0, 3),
    dayChange: clamp(trendBiasPctProxy, -10, 10),
    regime: trade.regime,
    asOfDate: trade.entryDate,
    spyChange5dPct: clamp(trendBiasPctProxy, -12, 12),
    vixLevel: null,
    fedStance: "historical backtest context; exact Fed stance unavailable",
  });
}

function parseTrainingSourceRun(run: BacktestRunRow | undefined): BacktestResult | WalkForwardReport {
  if (!run?.resultJson) {
    throw new Error("Backtest result not found.");
  }
  const parsed = JSON.parse(run.resultJson) as BacktestResult | WalkForwardReport;
  if (
    !parsed ||
    (
      (parsed.kind !== "backtest" || !Array.isArray(parsed.trades)) &&
      (parsed.kind !== "walk_forward" || !Array.isArray(parsed.folds))
    )
  ) {
    throw new Error("Stored backtest result is unreadable.");
  }
  return parsed;
}

function extractTrainingTrades(result: BacktestResult | WalkForwardReport): BacktestTrade[] {
  if (result.kind === "backtest") return result.trades;
  return result.folds.flatMap((fold) => [
    ...fold.trainTrades,
    ...fold.testTrades,
  ]);
}

export async function generateTrainingDataFromRun(
  runId: number,
  userId: number,
  opts: GenerateTrainingDataOptions,
): Promise<{ inserted: number; skipped: number; reasons: Record<string, number> }> {
  const run = await storage.getBacktestRun(runId, userId);
  const backtestResult = parseTrainingSourceRun(run);
  return generateTrainingData(backtestResult, userId, runId, opts);
}

export async function generateTrainingData(
  backtestResult: BacktestResult | WalkForwardReport,
  userId: number,
  runId: number,
  opts: GenerateTrainingDataOptions,
): Promise<{ inserted: number; skipped: number; reasons: Record<string, number> }> {
  const reasons: Record<string, number> = {};
  const rows: InsertBacktestTrainingExample[] = [];
  const nimFeatureCache = new Map<string, Promise<NimFeatures>>();

  const sourceTrades = extractTrainingTrades(backtestResult);
  for (const trade of sourceTrades) {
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

    const nimFeatures = await resolveTrainingNimFeatures(trade, nimFeatureCache);
    const enrichedFeatures = {
      ...trade.mlFeatures,
      nim_sentiment_score: nimFeatures.nim_sentiment_score,
      nim_macro_stance: nimFeatures.nim_macro_stance,
      nim_signal_quality: nimFeatures.nim_signal_quality,
      nim_available: nimFeatures.nim_available ? 1 : 0,
    };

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
      nimSentimentScore: nimFeatures.nim_sentiment_score,
      nimMacroStance: nimFeatures.nim_macro_stance,
      nimSignalQuality: nimFeatures.nim_signal_quality,
      nimAvailable: nimFeatures.nim_available ? 1 : 0,
      mlFeaturesJson: JSON.stringify({
        ...enrichedFeatures,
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
    skipped: sourceTrades.length - inserted,
    reasons,
  };
}
