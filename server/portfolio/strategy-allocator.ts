// ============================================================
// STRATEGY ALLOCATOR - Regime-aware strategy weighting
// Dynamically adjusts strategy weights based on market regime
// ============================================================

import type { Trade } from "@shared/schema";
import { storage } from "../storage";
import type { MarketRegimeSnapshot } from "../regime/market-regime";

export interface StrategyAllocation {
  strategy: string;
  weight: number;
  minWeight: number;
  maxWeight: number;
  enabled: boolean;
  rationale: string;
}

export interface AllocationResult {
  allocations: Record<string, StrategyAllocation>;
  regime: string;
  volatility: string;
  trend: string;
  confidence: number;
  sampleSize: number;
  timestamp: string;
  rationale: string;
}

export interface StrategyPerformanceMetrics {
  strategy: string;
  regime: string;
  winRate: number;
  profitFactor: number;
  expectancy: number;
  sampleSize: number;
  sharpeRatio: number;
  maxDrawdown: number;
}

const DEFAULT_STRATEGIES = [
  "momentum",
  "mean_reversion",
  "sentiment",
  "options",
  "rayner_rsi_pullback",
] as const;

const MIN_TRADES_FOR_ALLOCATION = 20;
const LOOKBACK_DAYS = 90;

function round(value: number, digits = 4): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Calculate regime-based strategy weights
 */
function calculateRegimeWeights(
  regime: string,
  volatility: string,
  trend: string,
): Record<string, number> {
  const weights: Record<string, number> = {
    momentum: 0.20,
    mean_reversion: 0.20,
    sentiment: 0.20,
    options: 0.20,
    rayner_rsi_pullback: 0.20,
  };

  // Adjust based on regime
  switch (regime) {
    case "trending":
      weights.momentum = 0.35;
      weights.mean_reversion = 0.10;
      weights.sentiment = 0.20;
      weights.options = 0.15;
      weights.rayner_rsi_pullback = 0.20;
      break;
    case "ranging":
      weights.momentum = 0.10;
      weights.mean_reversion = 0.35;
      weights.sentiment = 0.20;
      weights.options = 0.15;
      weights.rayner_rsi_pullback = 0.20;
      break;
    case "uncertain":
      weights.momentum = 0.15;
      weights.mean_reversion = 0.15;
      weights.sentiment = 0.30;
      weights.options = 0.20;
      weights.rayner_rsi_pullback = 0.20;
      break;
  }

  // Adjust based on volatility
  if (volatility === "high") {
    weights.momentum *= 0.8;
    weights.mean_reversion *= 0.7;
    weights.sentiment *= 1.1;
    weights.options *= 1.2;
    weights.rayner_rsi_pullback *= 0.9;
  } else if (volatility === "low") {
    weights.momentum *= 1.1;
    weights.mean_reversion *= 1.1;
    weights.sentiment *= 0.9;
    weights.options *= 0.9;
    weights.rayner_rsi_pullback *= 1.0;
  }

  // Adjust based on trend
  if (trend === "bullish") {
    weights.momentum *= 1.2;
    weights.mean_reversion *= 0.8;
    weights.rayner_rsi_pullback *= 1.1;
  } else if (trend === "bearish") {
    weights.momentum *= 0.8;
    weights.mean_reversion *= 1.2;
    weights.rayner_rsi_pullback *= 0.9;
  }

  // Normalize weights
  const total = Object.values(weights).reduce((sum, w) => sum + w, 0);
  if (total > 0) {
    for (const key of Object.keys(weights)) {
      weights[key] = round(weights[key]! / total, 4);
    }
  }

  return weights;
}

/**
 * Calculate performance-based adjustments
 */
function calculatePerformanceAdjustments(
  metrics: StrategyPerformanceMetrics[],
): Record<string, number> {
  const adjustments: Record<string, number> = {};

  // Track which strategies have performance data
  const strategiesWithData = new Set(metrics.map((m) => m.strategy));

  for (const metric of metrics) {
    if (metric.sampleSize < MIN_TRADES_FOR_ALLOCATION) {
      adjustments[metric.strategy] = 1.0;
      continue;
    }

    // Calculate performance score
    const winRateScore = clamp(metric.winRate / 0.6, 0.5, 1.5);
    const profitFactorScore = clamp(metric.profitFactor / 1.5, 0.5, 1.5);
    const expectancyScore = clamp((metric.expectancy + 0.01) / 0.02, 0.5, 1.5);
    const sharpeScore = clamp((metric.sharpeRatio + 0.5) / 1.5, 0.5, 1.5);
    const drawdownPenalty = clamp(1 - metric.maxDrawdown * 10, 0.5, 1.0);

    const performanceScore =
      (winRateScore * 0.25 +
        profitFactorScore * 0.25 +
        expectancyScore * 0.2 +
        sharpeScore * 0.15 +
        drawdownPenalty * 0.15);

    adjustments[metric.strategy] = round(performanceScore, 4);
  }

  // Penalize strategies without data by reducing their adjustment
  for (const strategy of DEFAULT_STRATEGIES) {
    if (!strategiesWithData.has(strategy)) {
      // Strategies with no data get a penalty to reduce allocation
      adjustments[strategy] = 0.5; // 50% of normal weight
    }
  }

  return adjustments;
}

/**
 * Get strategy performance metrics for a regime
 */
async function getStrategyPerformanceMetrics(
  userId: number,
  regime: string,
  days: number = LOOKBACK_DAYS,
): Promise<StrategyPerformanceMetrics[]> {
  const trades = await storage.getTradesByUser(userId, days);

  const metricsMap = new Map<string, {
    wins: number;
    losses: number;
    totalPnl: number;
    totalAbsPnl: number;
    totalWinPnl: number;
    totalLossPnl: number;
    dailyReturns: number[];
    maxDrawdown: number;
    peakEquity: number;
    sampleSize: number;
  }>();

  for (const trade of trades) {
    if (trade.status !== "closed" || !trade.pnl) continue;

    const strategy = trade.strategy;
    const pnl = Number(trade.pnl);
    const absPnl = Math.abs(pnl);

    if (!metricsMap.has(strategy)) {
      metricsMap.set(strategy, {
        wins: 0,
        losses: 0,
        totalPnl: 0,
        totalAbsPnl: 0,
        totalWinPnl: 0,
        totalLossPnl: 0,
        dailyReturns: [],
        maxDrawdown: 0,
        peakEquity: 0,
        sampleSize: 0,
      });
    }

    const metrics = metricsMap.get(strategy)!;
    metrics.sampleSize++;
    metrics.totalPnl += pnl;
    metrics.totalAbsPnl += absPnl;

    if (pnl > 0) {
      metrics.wins++;
      metrics.totalWinPnl += pnl;
    } else {
      metrics.losses++;
      metrics.totalLossPnl += pnl; // pnl is negative for losses
    }

    // Track daily returns for Sharpe ratio
    const tradeDate = trade.timestamp.slice(0, 10);
    metrics.dailyReturns.push(pnl);

    // Track drawdown
    const currentEquity = metrics.totalPnl;
    if (currentEquity > metrics.peakEquity) {
      metrics.peakEquity = currentEquity;
    }
    const drawdown = (metrics.peakEquity - currentEquity) / Math.max(1, metrics.peakEquity);
    if (drawdown > metrics.maxDrawdown) {
      metrics.maxDrawdown = drawdown;
    }
  }

  const metrics: StrategyPerformanceMetrics[] = [];

  const metricsEntries = Array.from(metricsMap.entries());
  for (let i = 0; i < metricsEntries.length; i++) {
    const [strategy, data] = metricsEntries[i]!;
    if (data.sampleSize === 0) continue;

    const winRate = data.wins / data.sampleSize;
    const avgWin = data.wins > 0 ? data.totalWinPnl / data.wins : 0;
    const avgLoss = data.losses > 0 ? Math.abs(data.totalLossPnl) / data.losses : 0;
    const profitFactor = avgLoss > 0 ? avgWin / avgLoss : 0;
    const expectancy = data.totalPnl / data.sampleSize;

    // Calculate Sharpe ratio (simplified)
    const meanReturn = data.totalPnl / data.sampleSize;
    const variance = data.dailyReturns.reduce((sum: number, r: number) => {
      const diff = r - meanReturn;
      return sum + diff * diff;
    }, 0) / Math.max(1, data.sampleSize - 1);
    const stdDev = Math.sqrt(Math.max(0, variance));
    const sharpeRatio = stdDev > 0 ? meanReturn / stdDev : 0;

    metrics.push({
      strategy,
      regime,
      winRate: round(winRate, 4),
      profitFactor: round(profitFactor, 4),
      expectancy: round(expectancy, 4),
      sampleSize: data.sampleSize,
      sharpeRatio: round(sharpeRatio, 4),
      maxDrawdown: round(data.maxDrawdown, 4),
    });
  }

  return metrics;
}

/**
 * Generate allocation rationale
 */
function generateRationale(
  regime: string,
  volatility: string,
  trend: string,
  performanceAdjustments: Record<string, number>,
): string {
  const parts: string[] = [];

  parts.push(`Regime: ${regime}, Volatility: ${volatility}, Trend: ${trend}`);

  const adjustedStrategies = Object.entries(performanceAdjustments)
    .filter(([_, adj]) => adj !== 1.0)
    .sort((a, b) => b[1] - a[1]);

  if (adjustedStrategies.length > 0) {
    const topPerformers = adjustedStrategies
      .filter(([_, adj]) => adj > 1.0)
      .map(([s, adj]) => `${s} (${round((adj - 1) * 100, 1)}% boost)`)
      .join(", ");

    const underperformers = adjustedStrategies
      .filter(([_, adj]) => adj < 1.0)
      .map(([s, adj]) => `${s} (${round((1 - adj) * 100, 1)}% reduction)`)
      .join(", ");

    if (topPerformers) {
      parts.push(`Top performers: ${topPerformers}`);
    }
    if (underperformers) {
      parts.push(`Underperformers: ${underperformers}`);
    }
  }

  return parts.join(". ");
}

/**
 * Calculate strategy allocations
 */
export async function calculateStrategyAllocations(
  userId: number,
  marketRegime: MarketRegimeSnapshot | null,
): Promise<AllocationResult> {
  const timestamp = new Date().toISOString();
  const regime = marketRegime?.regime ?? "uncertain";
  const volatility = marketRegime?.volatility ?? "normal";
  const trend = marketRegime?.trend ?? "sideways";

  // Get base regime weights
  const regimeWeights = calculateRegimeWeights(regime, volatility, trend);

  // Get performance metrics
  const performanceMetrics = await getStrategyPerformanceMetrics(userId, regime);
  const performanceAdjustments = calculatePerformanceAdjustments(performanceMetrics);

  // Calculate final allocations
  const allocations: Record<string, StrategyAllocation> = {};
  let totalWeight = 0;

  for (const strategy of DEFAULT_STRATEGIES) {
    const baseWeight = regimeWeights[strategy] ?? 0.25;
    const performanceAdj = performanceAdjustments[strategy] ?? 1.0;
    const adjustedWeight = round(baseWeight * performanceAdj, 4);

    allocations[strategy] = {
      strategy,
      weight: adjustedWeight,
      minWeight: 0.05,
      maxWeight: 0.60,
      enabled: true,
      rationale: performanceAdj > 1.0
        ? `Strong performance in ${regime} regime`
        : performanceAdj < 1.0
          ? `Weak performance in ${regime} regime`
          : `Neutral performance in ${regime} regime`,
    };

    totalWeight += adjustedWeight;
  }

  // Normalize weights
  if (totalWeight > 0) {
    for (const strategy of Object.keys(allocations)) {
      allocations[strategy]!.weight = round(allocations[strategy]!.weight / totalWeight, 4);
    }
  }

  // Calculate confidence based on sample size
  const totalSampleSize = performanceMetrics.reduce((sum, m) => sum + m.sampleSize, 0);
  const confidence = clamp(totalSampleSize / MIN_TRADES_FOR_ALLOCATION, 0.3, 1.0);

  const rationale = generateRationale(regime, volatility, trend, performanceAdjustments);

  // Save allocation history
  await storage.saveStrategyAllocationHistory(userId, {
    timestamp,
    regime,
    volatility,
    trend,
    allocationJson: JSON.stringify(allocations),
    rationale,
    confidence,
    sampleSize: totalSampleSize,
  });

  return {
    allocations,
    regime,
    volatility,
    trend,
    confidence: round(confidence, 4),
    sampleSize: totalSampleSize,
    timestamp,
    rationale,
  };
}

/**
 * Get current strategy allocation
 */
export async function getCurrentStrategyAllocation(
  userId: number,
): Promise<AllocationResult | null> {
  const history = await storage.getLatestStrategyAllocationHistory(userId);
  if (!history) return null;

  const allocations: Record<string, StrategyAllocation> = JSON.parse(history.allocationJson);

  return {
    allocations,
    regime: history.regime,
    volatility: history.volatility,
    trend: history.trend,
    confidence: history.confidence,
    sampleSize: history.sampleSize,
    timestamp: history.timestamp,
    rationale: history.rationale ?? "",
  };
}

/**
 * Get strategy weight for a specific strategy
 */
export async function getStrategyWeight(
  userId: number,
  strategy: string,
): Promise<number> {
  const allocation = await getCurrentStrategyAllocation(userId);
  if (!allocation) return 0.25;

  return allocation.allocations[strategy]?.weight ?? 0.25;
}

/**
 * Check if a strategy is enabled
 */
export async function isStrategyEnabled(
  userId: number,
  strategy: string,
): Promise<boolean> {
  const allocation = await getCurrentStrategyAllocation(userId);
  if (!allocation) return true;

  return allocation.allocations[strategy]?.enabled ?? true;
}
