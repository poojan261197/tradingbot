// ============================================================
// RISK PARITY - Risk parity allocation across strategies
// Allocates capital based on risk contribution rather than equal weights
// ============================================================

import type { Trade } from "@shared/schema";
import { storage } from "../storage";
import type { MarketRegimeSnapshot } from "../regime/market-regime";

export interface RiskParityAllocation {
  strategy: string;
  weight: number;
  riskContribution: number;
  targetRisk: number;
  volatility: number;
  sharpeRatio: number;
  adjustedWeight: number;
}

export interface RiskParityResult {
  allocations: RiskParityAllocation[];
  totalRisk: number;
  targetRiskPerStrategy: number;
  regime: string;
  volatility: string;
  trend: string;
  timestamp: string;
  rationale: string;
}

export interface StrategyRiskMetrics {
  strategy: string;
  volatility: number;
  sharpeRatio: number;
  maxDrawdown: number;
  avgReturn: number;
  sampleSize: number;
}

const DEFAULT_STRATEGIES = [
  "momentum",
  "mean_reversion",
  "sentiment",
  "options",
  "rayner_rsi_pullback",
] as const;

const MIN_TRADES_FOR_RISK_PARITY = 20;
const LOOKBACK_DAYS = 90;

function round(value: number, digits = 4): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Calculate risk metrics for a strategy
 */
function calculateRiskMetrics(trades: Trade[]): StrategyRiskMetrics {
  if (trades.length === 0) {
    return {
      strategy: trades[0]?.strategy ?? "unknown",
      volatility: 0,
      sharpeRatio: 0,
      maxDrawdown: 0,
      avgReturn: 0,
      sampleSize: 0,
    };
  }

  const strategy = trades[0]!.strategy;

  // Calculate normalized returns as fractions of position value
  // This makes volatility a decimal (0-1 range) rather than a percentage
  const returns: number[] = [];
  for (const trade of trades) {
    const positionValue = Math.abs(trade.quantity * trade.entryPrice);
    if (positionValue > 0) {
      const returnPct = (trade.pnl ?? 0) / positionValue; // Keep as decimal (0-1 range)
      // Cap extreme returns to prevent outliers from distorting volatility
      const cappedReturn = Math.max(-1, Math.min(1, returnPct));
      returns.push(cappedReturn);
    }
  }

  if (returns.length === 0) {
    return {
      strategy,
      volatility: 0,
      sharpeRatio: 0,
      maxDrawdown: 0,
      avgReturn: 0,
      sampleSize: trades.length,
    };
  }

  const avgReturn = returns.reduce((sum, r) => sum + r, 0) / returns.length;

  // Calculate volatility (standard deviation of returns as decimals)
  const variance = returns.reduce((sum, r) => {
    const diff = r - avgReturn;
    return sum + diff * diff;
  }, 0) / Math.max(1, returns.length - 1);
  const volatility = Math.sqrt(Math.max(0, variance));

  // Cap volatility at reasonable range (0-1) to prevent extreme values
  const cappedVolatility = Math.min(1, volatility);

  // Calculate Sharpe ratio (simplified, assuming risk-free rate = 0)
  const sharpeRatio = volatility > 0 ? avgReturn / volatility : 0;

  // Calculate max drawdown (as decimal)
  let cumulative = 0;
  let peak = 0;
  let maxDrawdown = 0;

  for (const r of returns) {
    cumulative += r;
    if (cumulative > peak) {
      peak = cumulative;
    }
    const drawdown = peak > 0 ? (peak - cumulative) / peak : 0;
    if (drawdown > maxDrawdown) {
      maxDrawdown = drawdown;
    }
  }

  return {
    strategy,
    volatility: round(cappedVolatility, 4),
    sharpeRatio: round(sharpeRatio, 4),
    maxDrawdown: round(maxDrawdown, 4),
    avgReturn: round(avgReturn, 4),
    sampleSize: trades.length,
  };
}

/**
 * Get risk metrics for all strategies
 */
async function getStrategyRiskMetrics(
  userId: number,
  days: number = LOOKBACK_DAYS,
): Promise<Map<string, StrategyRiskMetrics>> {
  const trades = await storage.getTradesByUser(userId, days);

  const tradesByStrategy = new Map<string, Trade[]>();
  for (const trade of trades) {
    if (trade.status !== "closed" || trade.pnl === null) continue;

    if (!tradesByStrategy.has(trade.strategy)) {
      tradesByStrategy.set(trade.strategy, []);
    }
    tradesByStrategy.get(trade.strategy)!.push(trade);
  }

  const metricsMap = new Map<string, StrategyRiskMetrics>();

  // First, calculate metrics for strategies with data
  const strategiesWithData: string[] = [];
  for (const strategy of DEFAULT_STRATEGIES) {
    const strategyTrades = tradesByStrategy.get(strategy) ?? [];

    if (strategyTrades.length >= MIN_TRADES_FOR_RISK_PARITY) {
      const metrics = calculateRiskMetrics(strategyTrades);
      metricsMap.set(strategy, metrics);
      strategiesWithData.push(strategy);
    }
  }

  // If no strategies have enough data, use equal weights with reasonable default volatility
  if (strategiesWithData.length === 0) {
    const equalWeight = 1 / DEFAULT_STRATEGIES.length;
    const defaultVolatility = 0.1; // 10% volatility is reasonable for no-data strategies
    for (const strategy of DEFAULT_STRATEGIES) {
      metricsMap.set(strategy, {
        strategy,
        volatility: defaultVolatility,
        sharpeRatio: 0,
        maxDrawdown: 0.05,
        avgReturn: 0,
        sampleSize: 0,
      });
    }
    return metricsMap;
  }

  // For strategies without enough data, use average metrics from strategies with data
  // but penalize them by increasing volatility to reduce allocation
  const avgVolatility = Array.from(metricsMap.values()).reduce((sum, m) => sum + m.volatility, 0) / strategiesWithData.length;
  const avgSharpe = Array.from(metricsMap.values()).reduce((sum, m) => sum + m.sharpeRatio, 0) / strategiesWithData.length;
  const avgMaxDrawdown = Array.from(metricsMap.values()).reduce((sum, m) => sum + m.maxDrawdown, 0) / strategiesWithData.length;

  for (const strategy of DEFAULT_STRATEGIES) {
    if (!metricsMap.has(strategy)) {
      // Use higher volatility to penalize strategies with no data
      // This reduces their allocation in risk parity
      const penalizedVolatility = Math.max(avgVolatility * 1.5, 0.5); // At least 50% volatility
      metricsMap.set(strategy, {
        strategy,
        volatility: penalizedVolatility,
        sharpeRatio: avgSharpe,
        maxDrawdown: avgMaxDrawdown,
        avgReturn: 0,
        sampleSize: 0,
      });
    }
  }

  return metricsMap;
}

/**
 * Calculate risk parity weights
 */
function calculateRiskParityWeights(
  metricsMap: Map<string, StrategyRiskMetrics>,
  targetRisk: number = 0.15,
): Map<string, number> {
  const weights = new Map<string, number>();

  // Calculate inverse volatility weights
  const totalInverseVol = Array.from(metricsMap.values()).reduce(
    (sum, m) => sum + (m.volatility > 0 ? 1 / m.volatility : 0),
    0,
  );

  for (const [strategy, metrics] of Array.from(metricsMap.entries())) {
    const invVol = metrics.volatility > 0 ? 1 / metrics.volatility : 0;
    const weight = totalInverseVol > 0 ? invVol / totalInverseVol : 0.25;
    weights.set(strategy, round(weight, 4));
  }

  // Adjust for Sharpe ratio - give more weight to higher Sharpe strategies
  const totalSharpeWeighted = Array.from(weights.entries()).reduce(
    (sum, [strategy, weight]) => {
      const metrics = metricsMap.get(strategy)!;
      const sharpeAdjustment = 1 + Math.max(0, metrics.sharpeRatio) * 0.5;
      return sum + weight * sharpeAdjustment;
    },
    0,
  );

  for (const [strategy, weight] of Array.from(weights.entries())) {
    const metrics = metricsMap.get(strategy)!;
    const sharpeAdjustment = 1 + Math.max(0, metrics.sharpeRatio) * 0.5;
    const adjustedWeight = (weight * sharpeAdjustment) / Math.max(0.01, totalSharpeWeighted);
    weights.set(strategy, round(adjustedWeight, 4));
  }

  // Normalize weights
  const totalWeight = Array.from(weights.values()).reduce((sum, w) => sum + w, 0);
  if (totalWeight > 0) {
    for (const [strategy, weight] of Array.from(weights.entries())) {
      weights.set(strategy, round(weight / totalWeight, 4));
    }
  }

  return weights;
}

/**
 * Calculate risk parity allocation
 */
export async function calculateRiskParityAllocation(
  userId: number,
  marketRegime: MarketRegimeSnapshot | null,
  days: number = LOOKBACK_DAYS,
): Promise<RiskParityResult> {
  const timestamp = new Date().toISOString();
  const regime = marketRegime?.regime ?? "uncertain";
  const volatility = marketRegime?.volatility ?? "normal";
  const trend = marketRegime?.trend ?? "sideways";

  // Get risk metrics for all strategies
  const metricsMap = await getStrategyRiskMetrics(userId, days);

  // Calculate risk parity weights
  const weights = calculateRiskParityWeights(metricsMap);

  // Calculate target risk per strategy
  const totalVolatility = Array.from(metricsMap.values()).reduce(
    (sum, m) => sum + m.volatility,
    0,
  );
  const targetRiskPerStrategy = totalVolatility > 0 ? totalVolatility / DEFAULT_STRATEGIES.length : 0.02;

  // Build allocations
  const allocations: RiskParityAllocation[] = [];

  for (const strategy of DEFAULT_STRATEGIES) {
    const metrics = metricsMap.get(strategy)!;
    const weight = weights.get(strategy) ?? 0.25;

    const riskContribution = weight * metrics.volatility;
    const adjustedWeight = weight;

    allocations.push({
      strategy,
      weight,
      riskContribution: round(riskContribution, 4),
      targetRisk: round(targetRiskPerStrategy, 4),
      volatility: metrics.volatility,
      sharpeRatio: metrics.sharpeRatio,
      adjustedWeight: round(adjustedWeight, 4),
    });
  }

  // Calculate total risk
  const totalRisk = allocations.reduce((sum, a) => sum + a.riskContribution, 0);

  // Generate rationale
  const rationale = generateRiskParityRationale(
    allocations,
    totalRisk,
    targetRiskPerStrategy,
    regime,
    volatility,
    trend,
  );

  return {
    allocations,
    totalRisk: round(totalRisk, 4),
    targetRiskPerStrategy: round(targetRiskPerStrategy, 4),
    regime,
    volatility,
    trend,
    timestamp,
    rationale,
  };
}

/**
 * Save risk parity allocation to portfolio optimization history
 */
export async function saveRiskParityAllocation(
  userId: number,
  result: Awaited<ReturnType<typeof calculateRiskParityAllocation>>,
  portfolioValue: number,
  cash: number,
): Promise<void> {
  const { allocations, totalRisk, targetRiskPerStrategy, regime, volatility, trend, timestamp, rationale } = result;

  // Get strategy metrics for expected return calculation
  const trades = await storage.getTrades(userId);
  const metricsMap = new Map<string, StrategyRiskMetrics>();

  for (const strategy of DEFAULT_STRATEGIES) {
    const strategyTrades = trades.filter((t) => t.strategy === strategy && t.status === "closed" && t.pnl !== null);
    if (strategyTrades.length >= MIN_TRADES_FOR_RISK_PARITY) {
      const metrics = calculateRiskMetrics(strategyTrades);
      metricsMap.set(strategy, metrics);
    }
  }

  // Calculate expected return from allocations
  const expectedReturn = allocations.reduce((sum, a) => {
    const metrics = metricsMap.get(a.strategy);
    return sum + a.adjustedWeight * (metrics?.avgReturn ?? 0);
  }, 0);

  await storage.savePortfolioOptimizationHistory(userId, {
    timestamp,
    method: "risk_parity",
    regime,
    portfolioValue,
    cash,
    allocationJson: JSON.stringify(allocations),
    riskMetricsJson: JSON.stringify({
      totalRisk,
      targetRiskPerStrategy,
      volatility,
      sharpeRatio: allocations.reduce((sum, a) => sum + a.sharpeRatio * a.weight, 0),
    }),
    expectedReturn,
    expectedRisk: totalRisk,
    sharpeRatio: allocations.reduce((sum, a) => sum + a.sharpeRatio * a.weight, 0),
    rationale,
  });
}

/**
 * Generate risk parity rationale
 */
function generateRiskParityRationale(
  allocations: RiskParityAllocation[],
  totalRisk: number,
  targetRiskPerStrategy: number,
  regime: string,
  volatility: string,
  trend: string,
): string {
  const parts: string[] = [];

  parts.push(`Risk parity allocation for ${regime}/${volatility}/${trend} regime`);

  const highRiskStrategies = allocations.filter((a) => a.riskContribution > targetRiskPerStrategy * 1.2);
  const lowRiskStrategies = allocations.filter((a) => a.riskContribution < targetRiskPerStrategy * 0.8);

  if (highRiskStrategies.length > 0) {
    const names = highRiskStrategies.map((a) => a.strategy).join(", ");
    parts.push(`High risk strategies: ${names}`);
  }

  if (lowRiskStrategies.length > 0) {
    const names = lowRiskStrategies.map((a) => a.strategy).join(", ");
    parts.push(`Low risk strategies: ${names}`);
  }

  parts.push(`Total portfolio risk: ${round(totalRisk * 100, 2)}%`);

  const avgSharpe = allocations.reduce((sum, a) => sum + a.sharpeRatio * a.weight, 0);
  parts.push(`Weighted Sharpe ratio: ${round(avgSharpe, 4)}`);

  return parts.join(". ");
}

/**
 * Get risk parity allocation for a specific strategy
 */
export async function getStrategyRiskParityWeight(
  userId: number,
  strategy: string,
  marketRegime: MarketRegimeSnapshot | null,
  days: number = LOOKBACK_DAYS,
): Promise<number> {
  const result = await calculateRiskParityAllocation(userId, marketRegime, days);

  const allocation = result.allocations.find((a) => a.strategy === strategy);
  return allocation?.weight ?? 0.25;
}

/**
 * Get risk-adjusted position size
 */
export async function getRiskParityPositionSize(
  userId: number,
  strategy: string,
  portfolioValue: number,
  marketRegime: MarketRegimeSnapshot | null,
  days: number = LOOKBACK_DAYS,
): Promise<{
  positionValue: number;
  positionPct: number;
  riskParityWeight: number;
  riskContribution: number;
}> {
  const result = await calculateRiskParityAllocation(userId, marketRegime, days);

  const allocation = result.allocations.find((a) => a.strategy === strategy);
  const weight = allocation?.weight ?? 0.25;
  const riskContribution = allocation?.riskContribution ?? 0;

  const positionValue = portfolioValue * weight;
  const positionPct = round(weight * 100, 2);

  return {
    positionValue: round(positionValue, 2),
    positionPct,
    riskParityWeight: weight,
    riskContribution: round(riskContribution, 4),
  };
}
