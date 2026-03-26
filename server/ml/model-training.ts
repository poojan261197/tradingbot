import type { Trade } from "@shared/schema";
import { storage } from "../storage";
import * as alpaca from "../alpaca-client";
import {
  buildPriceDataFromHistoricalBars,
  buildStrategySignalForPriceData,
  type StrategySignal,
} from "../trading-engine";
import { classifyMarketRegime, type RegimeBar } from "../regime/market-regime";
import { buildFeatureVector, type MlFeatureVector } from "./feature-engineering";
import { predictSignalProbability } from "./predictor";

export interface MlCalibrationBucket {
  label: string;
  minProbability: number;
  maxProbability: number;
  tradeCount: number;
  winRate: number | null;
  avgPnl: number | null;
  avgProbability: number | null;
}

export interface MlStrategyBreakdown {
  strategy: string;
  tradeCount: number;
  winRate: number | null;
  avgPnl: number | null;
  avgProbability: number | null;
}

export interface MlFeatureInsight {
  feature: string;
  label: string;
  winnerAverage: number | null;
  loserAverage: number | null;
  delta: number | null;
}

export interface MlReadinessSummary {
  targetTrades: number;
  collectedTrades: number;
  remainingTrades: number;
  progressRatio: number;
  status: "not_ready" | "ready_to_train";
  featureTradeWinRate: number | null;
  recentTradeRatePerDay: number | null;
  estimatedDaysToTarget: number | null;
}

export interface MlFeatureQualitySummary {
  completeFeatureTrades: number;
  missingFeatureTrades: number;
  nullFeatureCounts: Array<{
    feature: string;
    label: string;
    count: number;
  }>;
  lowVarianceFeatures: Array<{
    feature: string;
    label: string;
    stdDev: number;
  }>;
  highCorrelationPairs: Array<{
    pair: string;
    correlation: number;
  }>;
}

export interface MlTrainingSummary {
  model: string;
  generatedAt: string;
  sampleSize: number;
  tradesWithMl: number;
  tradesWithFeatures: number;
  enoughData: boolean;
  averageProbability: number | null;
  averageConfidence: number | null;
  averageThreshold: number | null;
  realizedWinRate: number | null;
  brierScore: number | null;
  calibration: MlCalibrationBucket[];
  strategyBreakdown: MlStrategyBreakdown[];
  featureInsights: MlFeatureInsight[];
  readiness: MlReadinessSummary;
  featureQuality: MlFeatureQualitySummary;
}

export interface BackfillReport {
  totalEligible: number;
  results: BackfillResult[];
  summary: {
    reconstructable: number;
    notReconstructable: number;
    qualityBreakdown: { high: number; medium: number; low: number };
    failureReasons: Record<string, number>;
  };
}

export interface BackfillResult {
  tradeId: number;
  symbol: string;
  assetType: "stock" | "crypto" | "option";
  strategy: string;
  entryTime: string;
  reconstructable: boolean;
  failureReason?: string;
  expectedQuality?: "high" | "medium" | "low";
  featurePreview?: Record<string, number>;
}

const CALIBRATION_BUCKETS = [
  { label: "<55%", min: 0, max: 0.55 },
  { label: "55-65%", min: 0.55, max: 0.65 },
  { label: "65-75%", min: 0.65, max: 0.75 },
  { label: "75%+", min: 0.75, max: 1.000001 },
] as const;

type MlNumericFeatureKey =
  | "signalStrength"
  | "trendBias"
  | "momentumBias"
  | "meanReversionBias"
  | "volatilityPct"
  | "volumeBias"
  | "regimeConfidence"
  | "regimeBias";

type MlFeatureRecord = Record<MlNumericFeatureKey, number | null>;
type SupportedStrategy = "momentum" | "mean_reversion" | "sentiment" | "options";

interface ParsedFeatureTrade {
  trade: Trade;
  features: MlFeatureRecord;
  missingKeys: MlNumericFeatureKey[];
}

interface ReconstructedTradeFeatures {
  features: MlFeatureVector;
  signal: StrategySignal;
  quality: "high" | "medium" | "low";
}

const FEATURE_LABELS: Record<MlNumericFeatureKey, string> = {
  signalStrength: "Signal strength",
  trendBias: "Trend bias",
  momentumBias: "Momentum bias",
  meanReversionBias: "Mean reversion bias",
  volatilityPct: "Volatility",
  volumeBias: "Volume bias",
  regimeConfidence: "Regime confidence",
  regimeBias: "Regime bias",
};

const FEATURE_KEYS = Object.keys(FEATURE_LABELS) as MlNumericFeatureKey[];
const ML_READY_TRADE_TARGET = clampInt(process.env.ML_TRAINING_TARGET_TRADES, 100, 25, 5000);
const RECENT_RATE_LOOKBACK_DAYS = 14;
const LOW_VARIANCE_STDDEV_THRESHOLD = 0.03;
const HIGH_CORRELATION_THRESHOLD = 0.9;
const BACKFILL_DELAY_MS = 200;
const DAILY_HISTORY_BUFFER_DAYS = 70;
const INTRADAY_HISTORY_BUFFER_DAYS = 2;

export function summarizeHistoricalMlPerformance(
  trades: Trade[],
  generatedAt = new Date().toISOString(),
): MlTrainingSummary {
  const closedTrades = trades.filter((trade) => trade.status === "closed");
  const telemetryTrades = closedTrades.filter(
    (trade) =>
      trade.pnl != null &&
      trade.mlProbability != null &&
      trade.mlModel != null,
  );
  const featureTrades = telemetryTrades
    .map(parseFeatureTrade)
    .filter((entry): entry is ParsedFeatureTrade => entry != null);

  const model = mostCommonModel(telemetryTrades) ?? "heuristic-v1";
  const enoughData = featureTrades.length >= ML_READY_TRADE_TARGET;

  return {
    model,
    generatedAt,
    sampleSize: trades.length,
    tradesWithMl: telemetryTrades.length,
    tradesWithFeatures: featureTrades.length,
    enoughData,
    averageProbability: averageOf(telemetryTrades.map((trade) => trade.mlProbability)),
    averageConfidence: averageOf(telemetryTrades.map((trade) => trade.mlConfidence)),
    averageThreshold: averageOf(telemetryTrades.map((trade) => trade.mlThreshold)),
    realizedWinRate: averageOf(telemetryTrades.map((trade) => (isWinningTrade(trade) ? 1 : 0))),
    brierScore: averageOf(
      telemetryTrades.map((trade) => {
        const outcome = isWinningTrade(trade) ? 1 : 0;
        return Math.pow((trade.mlProbability ?? 0) - outcome, 2);
      }),
    ),
    calibration: CALIBRATION_BUCKETS.map((bucket) => {
      const bucketTrades = telemetryTrades.filter(
        (trade) =>
          (trade.mlProbability ?? 0) >= bucket.min &&
          (trade.mlProbability ?? 0) < bucket.max,
      );
      return {
        label: bucket.label,
        minProbability: bucket.min,
        maxProbability: Math.min(bucket.max, 1),
        tradeCount: bucketTrades.length,
        winRate: averageOf(bucketTrades.map((trade) => (isWinningTrade(trade) ? 1 : 0))),
        avgPnl: averageOf(bucketTrades.map((trade) => trade.pnl)),
        avgProbability: averageOf(bucketTrades.map((trade) => trade.mlProbability)),
      };
    }),
    strategyBreakdown: summarizeByStrategy(telemetryTrades),
    featureInsights: summarizeFeatureInsights(featureTrades),
    readiness: summarizeReadiness(closedTrades, featureTrades, generatedAt),
    featureQuality: summarizeFeatureQuality(featureTrades),
  };
}

export async function backfillTradeFeatures(opts: {
  dryRun: boolean;
  limit?: number;
  strategyFilter?: string;
}): Promise<BackfillReport> {
  await alpaca.refreshAlpacaCredentials();
  const closedTrades = await storage.getClosedTrades();
  const strategyFilter = opts.strategyFilter?.trim();
  let eligible = closedTrades.filter(
    (trade) => trade.status === "closed" && (!trade.mlFeaturesJson || trade.mlFeaturesJson.trim() === ""),
  );
  if (strategyFilter) {
    eligible = eligible.filter((trade) => trade.strategy === strategyFilter);
  }
  if (opts.limit != null && opts.limit > 0) {
    eligible = eligible.slice(0, opts.limit);
  }

  const results: BackfillResult[] = [];
  const qualityBreakdown = { high: 0, medium: 0, low: 0 };
  const failureReasons: Record<string, number> = {};

  for (let index = 0; index < eligible.length; index++) {
    const trade = eligible[index]!;
    const result = await reconstructTradeForBackfill(trade);
    results.push(result.report);

    if (result.report.reconstructable && result.report.expectedQuality) {
      qualityBreakdown[result.report.expectedQuality] += 1;
      if (!opts.dryRun && result.reconstructed) {
        const prediction = predictSignalProbability(result.reconstructed.features);
        await storage.updateTrade(trade.id, {
          mlFeaturesJson: JSON.stringify(result.reconstructed.features),
          mlProbability: prediction.probability,
          mlConfidence: prediction.confidence,
          mlDecision: prediction.decision,
          mlThreshold: prediction.threshold,
          mlModel: prediction.model,
        });
      }
    } else if (result.report.failureReason) {
      failureReasons[result.report.failureReason] = (failureReasons[result.report.failureReason] ?? 0) + 1;
    }

    if (index < eligible.length - 1) {
      await sleep(BACKFILL_DELAY_MS);
    }
  }

  const report: BackfillReport = {
    totalEligible: eligible.length,
    results,
    summary: {
      reconstructable: results.filter((result) => result.reconstructable).length,
      notReconstructable: results.filter((result) => !result.reconstructable).length,
      qualityBreakdown,
      failureReasons,
    },
  };

  logBackfillReport(report, opts);
  return report;
}

function summarizeByStrategy(trades: Trade[]): MlStrategyBreakdown[] {
  const byStrategy = new Map<string, Trade[]>();
  for (const trade of trades) {
    const bucket = byStrategy.get(trade.strategy) ?? [];
    bucket.push(trade);
    byStrategy.set(trade.strategy, bucket);
  }

  return Array.from(byStrategy.entries())
    .map(([strategy, strategyTrades]) => ({
      strategy,
      tradeCount: strategyTrades.length,
      winRate: averageOf(strategyTrades.map((trade) => (isWinningTrade(trade) ? 1 : 0))),
      avgPnl: averageOf(strategyTrades.map((trade) => trade.pnl)),
      avgProbability: averageOf(strategyTrades.map((trade) => trade.mlProbability)),
    }))
    .sort((a, b) => b.tradeCount - a.tradeCount);
}

function summarizeFeatureInsights(featureTrades: ParsedFeatureTrade[]): MlFeatureInsight[] {
  const winners = featureTrades.filter((entry) => isWinningTrade(entry.trade));
  const losers = featureTrades.filter((entry) => !isWinningTrade(entry.trade));
  if (winners.length === 0 || losers.length === 0) return [];

  return FEATURE_KEYS
    .map((key) => {
      const winnerAverage = averageOf(winners.map((entry) => entry.features[key]));
      const loserAverage = averageOf(losers.map((entry) => entry.features[key]));
      const delta =
        winnerAverage == null || loserAverage == null ? null : round(winnerAverage - loserAverage, 4);
      return {
        feature: key,
        label: FEATURE_LABELS[key],
        winnerAverage,
        loserAverage,
        delta,
      };
    })
    .filter((insight) => insight.delta != null)
    .sort((a, b) => Math.abs(b.delta ?? 0) - Math.abs(a.delta ?? 0))
    .slice(0, 5);
}

function summarizeReadiness(
  closedTrades: Trade[],
  featureTrades: ParsedFeatureTrade[],
  generatedAt: string,
): MlReadinessSummary {
  const collectedTrades = featureTrades.length;
  const remainingTrades = Math.max(0, ML_READY_TRADE_TARGET - collectedTrades);
  const recentTradeRatePerDay = computeRecentTradeRate(closedTrades, generatedAt);
  return {
    targetTrades: ML_READY_TRADE_TARGET,
    collectedTrades,
    remainingTrades,
    progressRatio: ML_READY_TRADE_TARGET > 0 ? collectedTrades / ML_READY_TRADE_TARGET : 0,
    status: collectedTrades >= ML_READY_TRADE_TARGET ? "ready_to_train" : "not_ready",
    featureTradeWinRate: averageOf(
      featureTrades.map((entry) => (isWinningTrade(entry.trade) ? 1 : 0)),
    ),
    recentTradeRatePerDay,
    estimatedDaysToTarget:
      remainingTrades === 0
        ? 0
        : recentTradeRatePerDay && recentTradeRatePerDay > 0
          ? round(remainingTrades / recentTradeRatePerDay, 1)
          : null,
  };
}

function summarizeFeatureQuality(featureTrades: ParsedFeatureTrade[]): MlFeatureQualitySummary {
  const nullFeatureCounts = FEATURE_KEYS
    .map((key) => ({
      feature: key,
      label: FEATURE_LABELS[key],
      count: featureTrades.reduce(
        (sum, entry) => sum + (entry.features[key] == null ? 1 : 0),
        0,
      ),
    }))
    .filter((item) => item.count > 0)
    .sort((a, b) => b.count - a.count);

  const lowVarianceFeatures = FEATURE_KEYS
    .map((key) => {
      const values = featureTrades
        .map((entry) => entry.features[key])
        .filter((value): value is number => Number.isFinite(value));
      if (values.length < 2) return null;
      const stdDev = standardDeviation(values);
      if (stdDev >= LOW_VARIANCE_STDDEV_THRESHOLD) return null;
      return {
        feature: key,
        label: FEATURE_LABELS[key],
        stdDev: round(stdDev, 4),
      };
    })
    .filter((item): item is NonNullable<typeof item> => item != null)
    .sort((a, b) => a.stdDev - b.stdDev);

  const highCorrelationPairs: Array<{ pair: string; correlation: number }> = [];
  for (let i = 0; i < FEATURE_KEYS.length; i++) {
    const left = FEATURE_KEYS[i]!;
    for (let j = i + 1; j < FEATURE_KEYS.length; j++) {
      const right = FEATURE_KEYS[j]!;
      const pairValues = featureTrades
        .map((entry) => [entry.features[left], entry.features[right]] as const)
        .filter(
          (pair): pair is readonly [number, number] =>
            Number.isFinite(pair[0]) && Number.isFinite(pair[1]),
        );
      if (pairValues.length < 3) continue;
      const correlation = pearsonCorrelation(
        pairValues.map((pair) => pair[0]),
        pairValues.map((pair) => pair[1]),
      );
      if (correlation == null || Math.abs(correlation) < HIGH_CORRELATION_THRESHOLD) continue;
      highCorrelationPairs.push({
        pair: `${FEATURE_LABELS[left]} vs ${FEATURE_LABELS[right]}`,
        correlation: round(correlation, 3),
      });
    }
  }
  highCorrelationPairs.sort((a, b) => Math.abs(b.correlation) - Math.abs(a.correlation));

  const completeFeatureTrades = featureTrades.filter((entry) => entry.missingKeys.length === 0).length;

  return {
    completeFeatureTrades,
    missingFeatureTrades: featureTrades.length - completeFeatureTrades,
    nullFeatureCounts: nullFeatureCounts.slice(0, 5),
    lowVarianceFeatures: lowVarianceFeatures.slice(0, 5),
    highCorrelationPairs: highCorrelationPairs.slice(0, 5),
  };
}

async function reconstructTradeForBackfill(
  trade: Trade,
): Promise<{ report: BackfillResult; reconstructed?: ReconstructedTradeFeatures }> {
  const assetType = resolveAssetType(trade);
  const entryTime = trade.timestamp?.trim();
  const baseResult: BackfillResult = {
    tradeId: trade.id,
    symbol: trade.symbol,
    assetType,
    strategy: trade.strategy,
    entryTime,
    reconstructable: false,
  };

  if (!entryTime) {
    return { report: { ...baseResult, failureReason: "ENTRY_TIMESTAMP_MISSING" } };
  }

  const strategy = normalizeStrategy(trade.strategy);
  if (!strategy) {
    return { report: { ...baseResult, failureReason: "STRATEGY_NOT_IDENTIFIED" } };
  }

  let underlyingSymbol = trade.symbol;
  let occMetadata: ReturnType<typeof parseOCCSymbol> | null = null;
  if (assetType === "option") {
    occMetadata = parseOCCSymbol(trade.symbol);
    if (!occMetadata) {
      return { report: { ...baseResult, failureReason: "OCC_PARSE_FAILED" } };
    }
    underlyingSymbol = occMetadata.underlying;
  }

  try {
    const entryDate = new Date(entryTime);
    const dailyStart = new Date(entryDate.getTime() - DAILY_HISTORY_BUFFER_DAYS * 24 * 60 * 60 * 1000).toISOString();
    const intradayStart = new Date(entryDate.getTime() - INTRADAY_HISTORY_BUFFER_DAYS * 24 * 60 * 60 * 1000).toISOString();
    const [dailyBars, intradayBars] =
      assetType === "crypto"
        ? await Promise.all([
            alpaca.getCryptoBarsRange([underlyingSymbol], "1Day", dailyStart, entryTime),
            alpaca.getCryptoBarsRange([underlyingSymbol], "5Min", intradayStart, entryTime),
          ])
        : await Promise.all([
            alpaca.getStockBarsRange([underlyingSymbol], "1Day", dailyStart, entryTime),
            alpaca.getStockBarsRange([underlyingSymbol], "5Min", intradayStart, entryTime),
          ]);

    const dailySeries = dailyBars.get(underlyingSymbol) ?? [];
    const intradaySeries = intradayBars.get(underlyingSymbol) ?? [];

    if (dailySeries.length === 0 && intradaySeries.length === 0) {
      return { report: { ...baseResult, failureReason: "SYMBOL_NOT_IN_ALPACA" } };
    }
    if (dailySeries.length < 20 || intradaySeries.length < 20) {
      return { report: { ...baseResult, failureReason: "INSUFFICIENT_BAR_HISTORY" } };
    }

    const sameSessionIntraday = intradaySeries.filter(
      (bar) => bar.t.slice(0, 10) === entryTime.slice(0, 10),
    );
    if (sameSessionIntraday.length < 1) {
      return { report: { ...baseResult, failureReason: "INSUFFICIENT_BAR_HISTORY" } };
    }

    const priceData = buildPriceDataFromHistoricalBars(
      underlyingSymbol,
      dailySeries,
      sameSessionIntraday,
    );
    if (!priceData) {
      return { report: { ...baseResult, failureReason: "INSUFFICIENT_BAR_HISTORY" } };
    }

    const signal = buildStrategySignalForPriceData(strategy, priceData);
    if (!signal) {
      return { report: { ...baseResult, failureReason: "STRATEGY_NOT_IDENTIFIED" } };
    }

    const adjustedSignal = adjustSignalForTradeContext(signal, trade, occMetadata);
    const regimeBars: RegimeBar[] = dailySeries.map((bar) => ({
      high: bar.h,
      low: bar.l,
      close: bar.c,
      timestamp: bar.t,
    }));
    const marketRegime = classifyMarketRegime(underlyingSymbol, regimeBars, entryTime);
    const features = buildFeatureVector({
      signal: adjustedSignal,
      price: priceData,
      marketRegime,
    });
    const quality = classifyReconstructionQuality(assetType, strategy);

    return {
      reconstructed: {
        features,
        signal: adjustedSignal,
        quality,
      },
      report: {
        ...baseResult,
        reconstructable: true,
        expectedQuality: quality,
        featurePreview: Object.fromEntries(
          FEATURE_KEYS.map((key) => [key, round(features[key], 4)]),
        ),
      },
    };
  } catch (error) {
    console.error("[ml backfill] reconstruction failed", trade.id, trade.symbol, error);
    return { report: { ...baseResult, failureReason: "BAR_FETCH_ERROR" } };
  }
}

function adjustSignalForTradeContext(
  signal: StrategySignal,
  trade: Trade,
  occMetadata: ReturnType<typeof parseOCCSymbol> | null,
): StrategySignal {
  const expectedDirection =
    occMetadata != null
      ? occMetadata.type === "C"
        ? "bullish"
        : "bearish"
      : trade.side === "buy"
        ? "bullish"
        : "bearish";

  return {
    ...signal,
    direction: signal.direction === "neutral" ? expectedDirection : signal.direction,
  };
}

function classifyReconstructionQuality(
  assetType: "stock" | "crypto" | "option",
  strategy: SupportedStrategy,
): "high" | "medium" | "low" {
  if (strategy === "sentiment") return "low";
  if (assetType === "option") return "medium";
  return "high";
}

function resolveAssetType(trade: Trade): "stock" | "crypto" | "option" {
  if (trade.type === "option") return "option";
  if (trade.type === "crypto" || trade.symbol.includes("/")) return "crypto";
  return "stock";
}

function normalizeStrategy(strategy: string | null | undefined): SupportedStrategy | null {
  if (
    strategy === "momentum" ||
    strategy === "mean_reversion" ||
    strategy === "sentiment" ||
    strategy === "options"
  ) {
    return strategy;
  }
  return null;
}

export function parseOCCSymbol(occ: string): {
  underlying: string;
  expiry: string;
  type: "C" | "P";
  strike: number;
} | null {
  const match = occ.match(/^([A-Z.]+)(\d{6})([CP])(\d{8})$/);
  if (!match) return null;
  const [, underlying, expiryRaw, type, strikeRaw] = match;
  const strike = Number(strikeRaw) / 1000;
  if (!Number.isFinite(strike)) return null;
  const expiry = `20${expiryRaw.slice(0, 2)}-${expiryRaw.slice(2, 4)}-${expiryRaw.slice(4, 6)}`;
  return {
    underlying,
    expiry,
    type: type as "C" | "P",
    strike,
  };
}

function parseFeatureTrade(trade: Trade): ParsedFeatureTrade | null {
  if (!trade.mlFeaturesJson) return null;
  try {
    const parsed = JSON.parse(trade.mlFeaturesJson) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;
    const features = {} as MlFeatureRecord;
    const missingKeys: MlNumericFeatureKey[] = [];
    for (const key of FEATURE_KEYS) {
      const value = parsed[key];
      features[key] =
        typeof value === "number" && Number.isFinite(value) ? value : null;
      if (features[key] == null) missingKeys.push(key);
    }
    return { trade, features, missingKeys };
  } catch {
    return null;
  }
}

function mostCommonModel(trades: Trade[]): string | null {
  const counts = new Map<string, number>();
  for (const trade of trades) {
    if (!trade.mlModel) continue;
    counts.set(trade.mlModel, (counts.get(trade.mlModel) ?? 0) + 1);
  }

  let best: string | null = null;
  let bestCount = 0;
  counts.forEach((count, model) => {
    if (count > bestCount) {
      best = model;
      bestCount = count;
    }
  });
  return best;
}

function computeRecentTradeRate(closedTrades: Trade[], generatedAt: string): number | null {
  if (closedTrades.length === 0) return null;
  const nowMs = new Date(generatedAt).getTime();
  const cutoffMs = nowMs - RECENT_RATE_LOOKBACK_DAYS * 24 * 60 * 60 * 1000;
  const recentTrades = closedTrades.filter((trade) => {
    const tradeTime = resolveTradeTime(trade);
    return tradeTime != null && tradeTime >= cutoffMs;
  });
  if (recentTrades.length === 0) return null;

  const oldestRecentTrade = Math.min(
    ...recentTrades
      .map(resolveTradeTime)
      .filter((value): value is number => value != null),
  );
  const activeDays = Math.max(
    1,
    Math.min(
      RECENT_RATE_LOOKBACK_DAYS,
      (nowMs - oldestRecentTrade) / (24 * 60 * 60 * 1000) + 1,
    ),
  );
  return round(recentTrades.length / activeDays, 2);
}

function resolveTradeTime(trade: Trade): number | null {
  const raw = trade.closedAt ?? trade.timestamp;
  const time = new Date(raw).getTime();
  return Number.isFinite(time) ? time : null;
}

function averageOf(values: Array<number | null | undefined>): number | null {
  const filtered = values.filter((value): value is number => Number.isFinite(value));
  if (filtered.length === 0) return null;
  const total = filtered.reduce((sum, value) => sum + value, 0);
  return round(total / filtered.length, 4);
}

function standardDeviation(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance =
    values.reduce((sum, value) => sum + Math.pow(value - mean, 2), 0) / values.length;
  return Math.sqrt(variance);
}

function pearsonCorrelation(left: number[], right: number[]): number | null {
  if (left.length !== right.length || left.length < 2) return null;
  const leftMean = left.reduce((sum, value) => sum + value, 0) / left.length;
  const rightMean = right.reduce((sum, value) => sum + value, 0) / right.length;
  let numerator = 0;
  let leftDenominator = 0;
  let rightDenominator = 0;
  for (let i = 0; i < left.length; i++) {
    const leftDiff = left[i]! - leftMean;
    const rightDiff = right[i]! - rightMean;
    numerator += leftDiff * rightDiff;
    leftDenominator += leftDiff * leftDiff;
    rightDenominator += rightDiff * rightDiff;
  }
  const denominator = Math.sqrt(leftDenominator * rightDenominator);
  if (denominator === 0) return null;
  return numerator / denominator;
}

function isWinningTrade(trade: Trade): boolean {
  return (trade.pnl ?? 0) > 0;
}

function round(value: number, digits: number): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

function clampInt(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = parseInt(raw ?? "", 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function logBackfillReport(
  report: BackfillReport,
  opts: { dryRun: boolean; limit?: number; strategyFilter?: string },
): void {
  console.log("=== BACKFILL DRY RUN ===");
  console.log(`Eligible trades (no ML features): ${report.totalEligible}`);
  console.log(`Limit applied: ${opts.limit != null ? opts.limit : "none"}`);
  if (opts.strategyFilter) {
    console.log(`Strategy filter: ${opts.strategyFilter}`);
  }
  console.log("");
  console.log(`Reconstructable: ${report.summary.reconstructable}`);
  console.log(`Not reconstructable: ${report.summary.notReconstructable}`);
  console.log("");
  console.log("Quality breakdown:");
  console.log(`  high:   ${report.summary.qualityBreakdown.high}`);
  console.log(`  medium: ${report.summary.qualityBreakdown.medium}`);
  console.log(`  low:    ${report.summary.qualityBreakdown.low}`);
  console.log("");
  console.log("Failure reasons:");
  const failureEntries = Object.entries(report.summary.failureReasons);
  if (failureEntries.length === 0) {
    console.log("  none");
  } else {
    for (const [reason, count] of failureEntries) {
      console.log(`  ${reason}: ${count}`);
    }
  }
  console.log("");
  if (opts.dryRun) {
    console.log("Nothing written to DB. Run with dryRun: false to persist.");
  } else {
    console.log("Backfill persisted to DB.");
  }
  console.log("========================");
}
