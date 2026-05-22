// ============================================================
// STRATEGY HEALTH MONITORING - Real-time strategy health tracking
// Monitors strategy performance and detects degradation
// ============================================================

import type { Trade } from "@shared/schema";
import { storage } from "../storage";
import type { MarketRegimeSnapshot } from "../regime/market-regime";

export interface StrategyHealthMetrics {
  strategy: string;
  healthScore: number;
  winRate: number;
  profitFactor: number;
  recentTrades: number;
  recentWinRate: number;
  volatility: number;
  drawdown: number;
  status: "healthy" | "degraded" | "critical";
  degradationReason: string | null;
  timestamp: string;
  regime: string;
}

export interface StrategyHealthSnapshot {
  strategy: string;
  metrics: StrategyHealthMetrics;
  trend: "improving" | "declining" | "stable";
  recommendations: string[];
}

export interface HealthThresholds {
  minWinRate: number;
  minProfitFactor: number;
  maxVolatility: number;
  maxDrawdown: number;
  minRecentTrades: number;
  degradationThreshold: number;
}

const DEFAULT_THRESHOLDS: HealthThresholds = {
  minWinRate: 0.45,
  minProfitFactor: 1.0,
  maxVolatility: 0.15,
  maxDrawdown: 0.10,
  minRecentTrades: 10,
  degradationThreshold: 0.7,
};

const LOOKBACK_DAYS = 30;
const RECENT_LOOKBACK_DAYS = 7;

function round(value: number, digits = 4): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Calculate strategy health metrics
 */
async function calculateStrategyHealthMetrics(
  userId: number,
  strategy: string,
  marketRegime: MarketRegimeSnapshot | null,
  days: number = LOOKBACK_DAYS,
): Promise<StrategyHealthMetrics> {
  const trades = await storage.getTradesByUser(userId, days);

  const strategyTrades = trades.filter(
    (t) => t.strategy === strategy && t.status === "closed" && t.pnl !== null,
  );

  const recentTrades = trades.filter(
    (t) =>
      t.strategy === strategy &&
      t.status === "closed" &&
      t.pnl !== null &&
      new Date(t.timestamp) > new Date(Date.now() - RECENT_LOOKBACK_DAYS * 24 * 60 * 60 * 1000),
  );

  // Calculate metrics
  const totalTrades = strategyTrades.length;
  const wins = strategyTrades.filter((t) => t.pnl! > 0).length;
  const winRate = totalTrades > 0 ? wins / totalTrades : 0;

  // Calculate separate win and loss averages for correct profit factor
  const totalWinPnl = strategyTrades.filter((t) => t.pnl! > 0).reduce((sum, t) => sum + t.pnl!, 0);
  const totalLossPnl = strategyTrades.filter((t) => t.pnl! < 0).reduce((sum, t) => sum + t.pnl!, 0);
  const avgWin = wins > 0 ? totalWinPnl / wins : 0;
  const losses = totalTrades - wins;
  const avgLoss = losses > 0 ? Math.abs(totalLossPnl) / losses : 0;

  const profitFactor = avgLoss > 0 ? avgWin / avgLoss : 0;

  // Calculate volatility (standard deviation of normalized returns)
  // Use position-value-normalized returns instead of raw dollar PnL
  const returns: number[] = [];
  for (const trade of strategyTrades) {
    const positionValue = Math.abs(trade.quantity * trade.entryPrice);
    if (positionValue > 0) {
      const returnPct = (trade.pnl ?? 0) / positionValue; // Keep as decimal (0-1 range)
      // Cap extreme returns to prevent outliers from distorting volatility
      const cappedReturn = Math.max(-1, Math.min(1, returnPct));
      returns.push(cappedReturn);
    }
  }

  const totalPnl = totalWinPnl + totalLossPnl;
  const avgReturn = returns.length > 0 ? returns.reduce((sum, r) => sum + r, 0) / returns.length : 0;
  const variance = returns.reduce((sum, r) => {
    const diff = r - avgReturn;
    return sum + diff * diff;
  }, 0) / Math.max(1, returns.length - 1);
  const volatility = Math.sqrt(Math.max(0, variance));

  // Cap volatility at reasonable range (0-1) to prevent extreme values
  const cappedVolatility = Math.min(1, volatility);

  // Calculate max drawdown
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

  // Calculate recent win rate
  const recentWins = recentTrades.filter((t) => t.pnl! > 0).length;
  const recentWinRate = recentTrades.length > 0 ? recentWins / recentTrades.length : 0;

  // Calculate health score
  const healthScore = calculateHealthScore(
    winRate,
    profitFactor,
    cappedVolatility,
    maxDrawdown,
    recentWinRate,
    totalTrades,
  );

  // Determine status
  const status = determineStatus(
    healthScore,
    winRate,
    profitFactor,
    cappedVolatility,
    maxDrawdown,
    recentWinRate,
    totalTrades,
  );

  // Determine degradation reason
  const degradationReason = determineDegradationReason(
    healthScore,
    winRate,
    profitFactor,
    cappedVolatility,
    maxDrawdown,
    recentWinRate,
    totalTrades,
  );

  return {
    strategy,
    healthScore: round(healthScore, 4),
    winRate: round(winRate, 4),
    profitFactor: round(profitFactor, 4),
    recentTrades: recentTrades.length,
    recentWinRate: round(recentWinRate, 4),
    volatility: round(cappedVolatility, 4),
    drawdown: round(maxDrawdown, 4),
    status,
    degradationReason,
    timestamp: new Date().toISOString(),
    regime: marketRegime?.regime ?? "unknown",
  };
}

/**
 * Calculate health score
 */
function calculateHealthScore(
  winRate: number,
  profitFactor: number,
  volatility: number,
  maxDrawdown: number,
  recentWinRate: number,
  totalTrades: number,
): number {
  let score = 0;

  // Win rate contribution (0-0.3)
  score += clamp(winRate, 0, 1) * 0.3;

  // Profit factor contribution (0-0.25)
  score += clamp(profitFactor / 2, 0, 0.5) * 0.25;

  // Volatility penalty (0-0.2)
  score += (1 - clamp(volatility / 0.2, 0, 1)) * 0.2;

  // Drawdown penalty (0-0.15)
  score += (1 - clamp(maxDrawdown / 0.1, 0, 1)) * 0.15;

  // Recent performance contribution (0-0.1)
  score += clamp(recentWinRate, 0, 1) * 0.1;

  // Sample size bonus (0-0.1)
  score += clamp(totalTrades / 100, 0, 1) * 0.1;

  return round(score, 4);
}

/**
 * Determine strategy status
 */
function determineStatus(
  healthScore: number,
  winRate: number,
  profitFactor: number,
  volatility: number,
  maxDrawdown: number,
  recentWinRate: number,
  totalTrades: number,
): "healthy" | "degraded" | "critical" {
  if (healthScore < 0.3) {
    return "critical";
  }

  if (healthScore < 0.5) {
    return "degraded";
  }

  // Check for critical conditions
  if (winRate < 0.3 && totalTrades >= 20) {
    return "critical";
  }

  if (profitFactor < 0.8 && totalTrades >= 20) {
    return "degraded";
  }

  if (maxDrawdown > 0.15 && totalTrades >= 20) {
    return "degraded";
  }

  return "healthy";
}

/**
 * Determine degradation reason
 */
function determineDegradationReason(
  healthScore: number,
  winRate: number,
  profitFactor: number,
  volatility: number,
  maxDrawdown: number,
  recentWinRate: number,
  totalTrades: number,
): string | null {
  const reasons: string[] = [];

  if (winRate < DEFAULT_THRESHOLDS.minWinRate && totalTrades >= 20) {
    reasons.push(`Low win rate (${round(winRate * 100, 1)}%)`);
  }

  if (profitFactor < DEFAULT_THRESHOLDS.minProfitFactor && totalTrades >= 20) {
    reasons.push(`Poor profit factor (${round(profitFactor, 2)})`);
  }

  if (volatility > DEFAULT_THRESHOLDS.maxVolatility) {
    reasons.push(`High volatility (${round(volatility * 100, 1)}%)`);
  }

  if (maxDrawdown > DEFAULT_THRESHOLDS.maxDrawdown) {
    reasons.push(`Large drawdown (${round(maxDrawdown * 100, 1)}%)`);
  }

  if (recentWinRate < winRate - 0.1 && totalTrades >= 20) {
    reasons.push(`Recent performance declining (${round(recentWinRate * 100, 1)}% vs ${round(winRate * 100, 1)}%)`);
  }

  if (totalTrades < DEFAULT_THRESHOLDS.minRecentTrades) {
    reasons.push(`Insufficient recent data (${totalTrades} trades)`);
  }

  return reasons.length > 0 ? reasons.join("; ") : null;
}

/**
 * Get strategy health snapshot
 */
export async function getStrategyHealthSnapshot(
  userId: number,
  strategy: string,
  marketRegime: MarketRegimeSnapshot | null,
  days: number = LOOKBACK_DAYS,
): Promise<StrategyHealthSnapshot> {
  const metrics = await calculateStrategyHealthMetrics(userId, strategy, marketRegime, days);

  // Get historical health to determine trend
  const history = await storage.getStrategyHealthMetrics(userId, {
    strategy,
    limit: 10,
  });

  // Determine trend
  let trend: "improving" | "declining" | "stable" = "stable";
  if (history.length >= 2) {
    const recent = history[0]!.healthScore;
    const previous = history[1]!.healthScore;

    if (recent > previous + 0.05) {
      trend = "improving";
    } else if (recent < previous - 0.05) {
      trend = "declining";
    }
  }

  // Generate recommendations
  const recommendations = generateHealthRecommendations(metrics, trend);

  return {
    strategy,
    metrics,
    trend,
    recommendations,
  };
}

/**
 * Generate health recommendations
 */
function generateHealthRecommendations(
  metrics: StrategyHealthMetrics,
  trend: "improving" | "declining" | "stable",
): string[] {
  const recommendations: string[] = [];

  if (metrics.status === "critical") {
    recommendations.push(`CRITICAL: ${metrics.strategy} strategy is degraded - consider disabling`);
  }

  if (metrics.status === "degraded") {
    recommendations.push(`DEGRADED: ${metrics.strategy} strategy needs attention - reduce position size or disable`);
  }

  if (metrics.recentWinRate < metrics.winRate - 0.1) {
    recommendations.push(`Recent performance declining for ${metrics.strategy} - monitor closely`);
  }

  if (metrics.volatility > DEFAULT_THRESHOLDS.maxVolatility) {
    recommendations.push(`High volatility for ${metrics.strategy} - consider reducing position size`);
  }

  if (metrics.drawdown > DEFAULT_THRESHOLDS.maxDrawdown) {
    recommendations.push(`Large drawdown for ${metrics.strategy} - consider tightening stops`);
  }

  if (trend === "improving") {
    recommendations.push(`${metrics.strategy} strategy is improving - consider increasing allocation`);
  } else if (trend === "declining") {
    recommendations.push(`${metrics.strategy} strategy is declining - consider reducing allocation`);
  }

  return recommendations;
}

/**
 * Get all strategy health snapshots
 */
export async function getAllStrategyHealthSnapshots(
  userId: number,
  marketRegime: MarketRegimeSnapshot | null,
  days: number = LOOKBACK_DAYS,
): Promise<StrategyHealthSnapshot[]> {
  const strategies = ["momentum", "mean_reversion", "mean_reversion_long", "sentiment", "options", "rayner_rsi_pullback"];

  const snapshots: StrategyHealthSnapshot[] = [];

  for (const strategy of strategies) {
    try {
      const snapshot = await getStrategyHealthSnapshot(userId, strategy, marketRegime, days);
      snapshots.push(snapshot);
    } catch (err) {
      console.error(`[health] Failed to get health for ${strategy}:`, err);
    }
  }

  return snapshots;
}

/**
 * Get overall portfolio health
 */
export async function getPortfolioHealth(
  userId: number,
  marketRegime: MarketRegimeSnapshot | null,
  days: number = LOOKBACK_DAYS,
): Promise<{
  overallHealthScore: number;
  healthyStrategies: string[];
  degradedStrategies: string[];
  criticalStrategies: string[];
  recommendations: string[];
}> {
  const snapshots = await getAllStrategyHealthSnapshots(userId, marketRegime, days);

  const healthyStrategies: string[] = [];
  const degradedStrategies: string[] = [];
  const criticalStrategies: string[] = [];

  let totalHealthScore = 0;

  for (const snapshot of snapshots) {
    totalHealthScore += snapshot.metrics.healthScore;

    if (snapshot.metrics.status === "healthy") {
      healthyStrategies.push(snapshot.strategy);
    } else if (snapshot.metrics.status === "degraded") {
      degradedStrategies.push(snapshot.strategy);
    } else {
      criticalStrategies.push(snapshot.strategy);
    }
  }

  const overallHealthScore = snapshots.length > 0 ? totalHealthScore / snapshots.length : 0;

  const recommendations: string[] = [];

  if (criticalStrategies.length > 0) {
    recommendations.push(`CRITICAL: ${criticalStrategies.join(", ")} strategies need immediate attention`);
  }

  if (degradedStrategies.length > 0) {
    recommendations.push(`WARNING: ${degradedStrategies.join(", ")} strategies need attention`);
  }

  if (healthyStrategies.length > 0) {
    recommendations.push(`GOOD: ${healthyStrategies.join(", ")} strategies performing well`);
  }

  return {
    overallHealthScore: round(overallHealthScore, 4),
    healthyStrategies,
    degradedStrategies,
    criticalStrategies,
    recommendations,
  };
}

/**
 * Update strategy health metrics
 */
export async function updateStrategyHealthMetrics(
  userId: number,
  marketRegime: MarketRegimeSnapshot | null,
  days: number = LOOKBACK_DAYS,
): Promise<void> {
  const strategies = ["momentum", "mean_reversion", "mean_reversion_long", "sentiment", "options", "rayner_rsi_pullback"];

  for (const strategy of strategies) {
    try {
      const metrics = await calculateStrategyHealthMetrics(userId, strategy, marketRegime, days);

      await storage.saveStrategyHealthMetrics(userId, {
        strategy,
        timestamp: metrics.timestamp,
        regime: metrics.regime,
        healthScore: metrics.healthScore,
        winRate: metrics.winRate,
        profitFactor: metrics.profitFactor,
        recentTrades: metrics.recentTrades,
        recentWinRate: metrics.recentWinRate,
        volatility: metrics.volatility,
        drawdown: metrics.drawdown,
        status: metrics.status,
        degradationReason: metrics.degradationReason,
      });
    } catch (err) {
      console.error(`[health] Failed to update health for ${strategy}:`, err);
    }
  }
}

/**
 * Get strategy health by regime
 */
export async function getStrategyHealthByRegime(
  userId: number,
  regime: string,
  days: number = LOOKBACK_DAYS,
): Promise<Record<string, StrategyHealthMetrics>> {
  const history = await storage.getStrategyHealthMetrics(userId, { limit: 100 });

  const regimeHistory = history.filter((h) => h.regime === regime);

  const metricsByStrategy = new Map<string, StrategyHealthMetrics>();

  for (const h of regimeHistory) {
    if (!metricsByStrategy.has(h.strategy)) {
      metricsByStrategy.set(h.strategy, {
        ...h,
        status: h.status as "healthy" | "degraded" | "critical",
      });
    }
  }

  return Object.fromEntries(metricsByStrategy.entries());
}

/**
 * Get strategy health trend
 */
export async function getStrategyHealthTrend(
  userId: number,
  strategy: string,
  days: number = 30,
): Promise<{
    trend: "improving" | "declining" | "stable";
  currentHealth: number;
  previousHealth: number;
  change: number;
}> {
  const history = await storage.getStrategyHealthMetrics(userId, {
    strategy,
    limit: 10,
  });

  if (history.length < 2) {
    return {
      trend: "stable",
      currentHealth: 0.5,
      previousHealth: 0.5,
      change: 0,
    };
  }

  const currentHealth = history[0]!.healthScore;
  const previousHealth = history[1]!.healthScore;
  const change = currentHealth - previousHealth;

  let trend: "improving" | "declining" | "stable" = "stable";
  if (change > 0.05) {
    trend = "improving";
  } else if (change < -0.05) {
    trend = "declining";
  }

  return {
    trend,
    currentHealth: round(currentHealth, 4),
    previousHealth: round(previousHealth, 4),
    change: round(change, 4),
  };
}

/**
 * Get health thresholds
 */
export function getHealthThresholds(): HealthThresholds {
  return { ...DEFAULT_THRESHOLDS };
}

/**
 * Update health thresholds
 */
export function updateHealthThresholds(
  updates: Partial<HealthThresholds>,
): HealthThresholds {
  return { ...DEFAULT_THRESHOLDS, ...updates };
}

/**
 * Check if strategy should be disabled
 */
export function shouldDisableStrategy(
  metrics: StrategyHealthMetrics,
  thresholds: HealthThresholds = DEFAULT_THRESHOLDS,
): boolean {
  if (metrics.status === "critical") {
    return true;
  }

  if (metrics.winRate < thresholds.minWinRate && metrics.recentTrades >= thresholds.minRecentTrades) {
    return true;
  }

  if (metrics.profitFactor < thresholds.minProfitFactor && metrics.recentTrades >= thresholds.minRecentTrades) {
    return true;
  }

  return false;
}

/**
 * Get strategy health summary
 */
export async function getStrategyHealthSummary(
  userId: number,
  marketRegime: MarketRegimeSnapshot | null,
): Promise<{
  strategies: Record<string, {
    healthScore: number;
    winRate: number;
    profitFactor: number;
    status: string;
    trend: "improving" | "declining" | "stable";
  }>;
  overallHealth: number;
  recommendations: string[];
}> {
  const snapshots = await getAllStrategyHealthSnapshots(userId, marketRegime);

  const strategies: Record<string, {
    healthScore: number;
    winRate: number;
    profitFactor: number;
    status: string;
    trend: "improving" | "declining" | "stable";
  }> = {};

  let totalHealthScore = 0;

  for (const snapshot of snapshots) {
    strategies[snapshot.strategy] = {
      healthScore: snapshot.metrics.healthScore,
      winRate: snapshot.metrics.winRate,
      profitFactor: snapshot.metrics.profitFactor,
      status: snapshot.metrics.status,
      trend: snapshot.trend,
    };
    totalHealthScore += snapshot.metrics.healthScore;
  }

  const overallHealth = snapshots.length > 0 ? totalHealthScore / snapshots.length : 0;

  const portfolioHealth = await getPortfolioHealth(userId, marketRegime);

  return {
    strategies,
    overallHealth: round(overallHealth, 4),
    recommendations: portfolioHealth.recommendations,
  };
}
