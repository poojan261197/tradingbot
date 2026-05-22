// ============================================================
// KELLY SIZER - Regime-adjusted position sizing
// Implements Kelly Criterion with regime-specific adjustments
// ============================================================

import type { Trade } from "@shared/schema";
import { storage } from "../storage";
import type { MarketRegimeSnapshot } from "../regime/market-regime";

export interface KellySizingResult {
  recommendedFraction: number;
  recommendedMaxPositionPct: number;
  multiplier: number;
  winRate: number;
  avgWin: number;
  avgLoss: number;
  regimeAdjustment: number;
  confidence: number;
  rationale: string;
}

export interface RegimeKellyAdjustment {
  regime: string;
  volatility: string;
  trend: string;
  adjustment: number;
  maxFraction: number;
  rationale: string;
}

const MIN_TRADES_FOR_KELLY = 20;
const DEFAULT_KELLY_FRACTION = 0.25;
const MAX_KELLY_FRACTION = 0.50;
const MIN_KELLY_FRACTION = 0.05;

function round(value: number, digits = 4): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Get regime-specific Kelly adjustment
 */
function getRegimeKellyAdjustment(
  regime: string,
  volatility: string,
  trend: string,
): RegimeKellyAdjustment {
  const adjustments: Record<string, RegimeKellyAdjustment> = {
    "trending-normal-bullish": {
      regime: "trending",
      volatility: "normal",
      trend: "bullish",
      adjustment: 1.2,
      maxFraction: 0.50,
      rationale: "Strong trending bull market - increase position size",
    },
    "trending-normal-bearish": {
      regime: "trending",
      volatility: "normal",
      trend: "bearish",
      adjustment: 0.8,
      maxFraction: 0.40,
      rationale: "Trending bear market - reduce position size",
    },
    "trending-normal-sideways": {
      regime: "trending",
      volatility: "normal",
      trend: "sideways",
      adjustment: 1.0,
      maxFraction: 0.45,
      rationale: "Sideways trend - normal position size",
    },
    "trending-high-bullish": {
      regime: "trending",
      volatility: "high",
      trend: "bullish",
      adjustment: 0.9,
      maxFraction: 0.40,
      rationale: "High volatility bull trend - moderate position size",
    },
    "trending-high-bearish": {
      regime: "trending",
      volatility: "high",
      trend: "bearish",
      adjustment: 0.6,
      maxFraction: 0.30,
      rationale: "High volatility bear trend - reduce position size",
    },
    "trending-high-sideways": {
      regime: "trending",
      volatility: "high",
      trend: "sideways",
      adjustment: 0.8,
      maxFraction: 0.35,
      rationale: "High volatility sideways - reduce position size",
    },
    "trending-low-bullish": {
      regime: "trending",
      volatility: "low",
      trend: "bullish",
      adjustment: 1.3,
      maxFraction: 0.50,
      rationale: "Low volatility bull trend - increase position size",
    },
    "trending-low-bearish": {
      regime: "trending",
      volatility: "low",
      trend: "bearish",
      adjustment: 0.9,
      maxFraction: 0.45,
      rationale: "Low volatility bear trend - moderate position size",
    },
    "trending-low-sideways": {
      regime: "trending",
      volatility: "low",
      trend: "sideways",
      adjustment: 1.1,
      maxFraction: 0.50,
      rationale: "Low volatility sideways - slightly increase position size",
    },
    "ranging-normal-bullish": {
      regime: "ranging",
      volatility: "normal",
      trend: "bullish",
      adjustment: 1.0,
      maxFraction: 0.45,
      rationale: "Ranging market with bullish bias - normal position size",
    },
    "ranging-normal-bearish": {
      regime: "ranging",
      volatility: "normal",
      trend: "bearish",
      adjustment: 1.0,
      maxFraction: 0.45,
      rationale: "Ranging market with bearish bias - normal position size",
    },
    "ranging-normal-sideways": {
      regime: "ranging",
      volatility: "normal",
      trend: "sideways",
      adjustment: 1.1,
      maxFraction: 0.50,
      rationale: "Ranging sideways - good for mean reversion - increase position size",
    },
    "ranging-high-bullish": {
      regime: "ranging",
      volatility: "high",
      trend: "bullish",
      adjustment: 0.8,
      maxFraction: 0.35,
      rationale: "High volatility ranging - reduce position size",
    },
    "ranging-high-bearish": {
      regime: "ranging",
      volatility: "high",
      trend: "bearish",
      adjustment: 0.8,
      maxFraction: 0.35,
      rationale: "High volatility ranging - reduce position size",
    },
    "ranging-high-sideways": {
      regime: "ranging",
      volatility: "high",
      trend: "sideways",
      adjustment: 0.9,
      maxFraction: 0.40,
      rationale: "High volatility ranging - reduce position size",
    },
    "ranging-low-bullish": {
      regime: "ranging",
      volatility: "low",
      trend: "bullish",
      adjustment: 1.2,
      maxFraction: 0.50,
      rationale: "Low volatility ranging - increase position size",
    },
    "ranging-low-bearish": {
      regime: "ranging",
      volatility: "low",
      trend: "bearish",
      adjustment: 1.2,
      maxFraction: 0.50,
      rationale: "Low volatility ranging - increase position size",
    },
    "ranging-low-sideways": {
      regime: "ranging",
      volatility: "low",
      trend: "sideways",
      adjustment: 1.3,
      maxFraction: 0.50,
      rationale: "Low volatility ranging - ideal for mean reversion - increase position size",
    },
    "uncertain-normal-bullish": {
      regime: "uncertain",
      volatility: "normal",
      trend: "bullish",
      adjustment: 0.7,
      maxFraction: 0.35,
      rationale: "Uncertain regime - reduce position size",
    },
    "uncertain-normal-bearish": {
      regime: "uncertain",
      volatility: "normal",
      trend: "bearish",
      adjustment: 0.7,
      maxFraction: 0.35,
      rationale: "Uncertain regime - reduce position size",
    },
    "uncertain-normal-sideways": {
      regime: "uncertain",
      volatility: "normal",
      trend: "sideways",
      adjustment: 0.8,
      maxFraction: 0.40,
      rationale: "Uncertain regime - reduce position size",
    },
    "uncertain-high-bullish": {
      regime: "uncertain",
      volatility: "high",
      trend: "bullish",
      adjustment: 0.5,
      maxFraction: 0.25,
      rationale: "Uncertain high volatility - significantly reduce position size",
    },
    "uncertain-high-bearish": {
      regime: "uncertain",
      volatility: "high",
      trend: "bearish",
      adjustment: 0.5,
      maxFraction: 0.25,
      rationale: "Uncertain high volatility - significantly reduce position size",
    },
    "uncertain-high-sideways": {
      regime: "uncertain",
      volatility: "high",
      trend: "sideways",
      adjustment: 0.6,
      maxFraction: 0.30,
      rationale: "Uncertain high volatility - significantly reduce position size",
    },
    "uncertain-low-bullish": {
      regime: "uncertain",
      volatility: "low",
      trend: "bullish",
      adjustment: 0.8,
      maxFraction: 0.40,
      rationale: "Uncertain low volatility - moderate position size",
    },
    "uncertain-low-bearish": {
      regime: "uncertain",
      volatility: "low",
      trend: "bearish",
      adjustment: 0.8,
      maxFraction: 0.40,
      rationale: "Uncertain low volatility - moderate position size",
    },
    "uncertain-low-sideways": {
      regime: "uncertain",
      volatility: "low",
      trend: "sideways",
      adjustment: 0.9,
      maxFraction: 0.45,
      rationale: "Uncertain low volatility - moderate position size",
    },
  };

  const key = `${regime}-${volatility}-${trend}`;
  return adjustments[key] || {
    regime,
    volatility,
    trend,
    adjustment: 1.0,
    maxFraction: DEFAULT_KELLY_FRACTION,
    rationale: "Default adjustment - normal position size",
  };
}

/**
 * Calculate Kelly Criterion fraction
 */
function calculateKellyFraction(
  winRate: number,
  avgWin: number,
  avgLoss: number,
): number {
  if (avgLoss <= 0) return 0;

  // Kelly formula: f = (bp - q) / b
  // where b = avgWin / avgLoss (odds)
  // p = winRate, q = 1 - winRate
  const b = avgWin / avgLoss;
  const p = winRate;
  const q = 1 - winRate;

  const kelly = (b * p - q) / b;

  // Kelly can be negative if edge is negative
  return Math.max(0, kelly);
}

/**
 * Get trade statistics for Kelly calculation
 */
async function getTradeStatistics(
  userId: number,
  days: number = 90,
): Promise<{
  winRate: number;
  avgWin: number;
  avgLoss: number;
  sampleSize: number;
}> {
  const trades = await storage.getTradesByUser(userId, days);

  const closedTrades = trades.filter((t) => t.status === "closed" && t.pnl !== null);

  if (closedTrades.length === 0) {
    return {
      winRate: 0.5,
      avgWin: 0,
      avgLoss: 0,
      sampleSize: 0,
    };
  }

  const wins = closedTrades.filter((t) => t.pnl! > 0);
  const losses = closedTrades.filter((t) => t.pnl! < 0);

  const winRate = wins.length / closedTrades.length;
  const avgWin = wins.length > 0
    ? wins.reduce((sum, t) => sum + t.pnl!, 0) / wins.length
    : 0;
  const avgLoss = losses.length > 0
    ? Math.abs(losses.reduce((sum, t) => sum + t.pnl!, 0) / losses.length)
    : 0;

  return {
    winRate: round(winRate, 4),
    avgWin: round(avgWin, 2),
    avgLoss: round(avgLoss, 2),
    sampleSize: closedTrades.length,
  };
}

/**
 * Calculate Kelly sizing with regime adjustment
 */
export async function calculateKellySizing(
  userId: number,
  marketRegime: MarketRegimeSnapshot | null,
  days: number = 90,
): Promise<KellySizingResult> {
  const regime = marketRegime?.regime ?? "uncertain";
  const volatility = marketRegime?.volatility ?? "normal";
  const trend = marketRegime?.trend ?? "sideways";

  // Get trade statistics
  const stats = await getTradeStatistics(userId, days);

  // Calculate base Kelly fraction
  let kellyFraction = DEFAULT_KELLY_FRACTION;

  if (stats.sampleSize >= MIN_TRADES_FOR_KELLY && stats.avgLoss > 0) {
    kellyFraction = calculateKellyFraction(stats.winRate, stats.avgWin, stats.avgLoss);
  }

  // Get regime adjustment
  const regimeAdjustment = getRegimeKellyAdjustment(regime, volatility, trend);

  // Apply regime adjustment
  const adjustedFraction = clamp(
    kellyFraction * regimeAdjustment.adjustment,
    MIN_KELLY_FRACTION,
    regimeAdjustment.maxFraction,
  );

  // Calculate confidence based on sample size
  const confidence = clamp(stats.sampleSize / MIN_TRADES_FOR_KELLY, 0.3, 1.0);

  // Calculate multiplier relative to default
  const multiplier = round(adjustedFraction / DEFAULT_KELLY_FRACTION, 4);

  // Generate rationale
  const rationale = generateKellyRationale(
    stats,
    kellyFraction,
    regimeAdjustment,
    adjustedFraction,
    confidence,
  );

  return {
    recommendedFraction: round(adjustedFraction, 4),
    recommendedMaxPositionPct: round(adjustedFraction * 100, 2),
    multiplier,
    winRate: stats.winRate,
    avgWin: stats.avgWin,
    avgLoss: stats.avgLoss,
    regimeAdjustment: regimeAdjustment.adjustment,
    confidence: round(confidence, 4),
    rationale,
  };
}

/**
 * Generate Kelly sizing rationale
 */
function generateKellyRationale(
  stats: { winRate: number; avgWin: number; avgLoss: number; sampleSize: number },
  kellyFraction: number,
  regimeAdjustment: RegimeKellyAdjustment,
  adjustedFraction: number,
  confidence: number,
): string {
  const parts: string[] = [];

  parts.push(`Kelly fraction: ${round(kellyFraction * 100, 1)}%`);

  if (stats.sampleSize >= MIN_TRADES_FOR_KELLY) {
    parts.push(`Win rate: ${round(stats.winRate * 100, 1)}%, Avg win: $${stats.avgWin.toFixed(2)}, Avg loss: $${stats.avgLoss.toFixed(2)}`);
  } else {
    parts.push(`Insufficient data (${stats.sampleSize} trades) - using default Kelly fraction`);
  }

  parts.push(`Regime adjustment: ${regimeAdjustment.regime}/${regimeAdjustment.volatility}/${regimeAdjustment.trend} (${round(regimeAdjustment.adjustment * 100, 1)}%): ${regimeAdjustment.rationale}`);

  parts.push(`Recommended: ${round(adjustedFraction * 100, 1)}% of portfolio per position`);

  if (confidence < 0.5) {
    parts.push(`Low confidence (${round(confidence * 100, 1)}%) - consider smaller positions`);
  }

  return parts.join(". ");
}

/**
 * Get position size based on Kelly criterion
 */
export async function getPositionSize(
  userId: number,
  portfolioValue: number,
  marketRegime: MarketRegimeSnapshot | null,
  days: number = 90,
): Promise<{
  positionValue: number;
  positionPct: number;
  kellyResult: KellySizingResult;
}> {
  const kellyResult = await calculateKellySizing(userId, marketRegime, days);

  const positionValue = portfolioValue * kellyResult.recommendedFraction;
  const positionPct = kellyResult.recommendedMaxPositionPct;

  return {
    positionValue: round(positionValue, 2),
    positionPct,
    kellyResult,
  };
}

/**
 * Get Kelly sizing for a specific strategy
 */
export async function getStrategyKellySizing(
  userId: number,
  strategy: string,
  marketRegime: MarketRegimeSnapshot | null,
  days: number = 90,
): Promise<KellySizingResult> {
  const trades = await storage.getTradesByUser(userId, days);

  const strategyTrades = trades.filter(
    (t) => t.strategy === strategy && t.status === "closed" && t.pnl !== null,
  );

  if (strategyTrades.length < MIN_TRADES_FOR_KELLY) {
    // Fall back to overall Kelly sizing
    return calculateKellySizing(userId, marketRegime, days);
  }

  const wins = strategyTrades.filter((t) => t.pnl! > 0);
  const losses = strategyTrades.filter((t) => t.pnl! < 0);

  const winRate = wins.length / strategyTrades.length;
  const avgWin = wins.length > 0
    ? wins.reduce((sum, t) => sum + t.pnl!, 0) / wins.length
    : 0;
  const avgLoss = losses.length > 0
    ? Math.abs(losses.reduce((sum, t) => sum + t.pnl!, 0) / losses.length)
    : 0;

  const regime = marketRegime?.regime ?? "uncertain";
  const volatility = marketRegime?.volatility ?? "normal";
  const trend = marketRegime?.trend ?? "sideways";

  const kellyFraction = calculateKellyFraction(winRate, avgWin, avgLoss);
  const regimeAdjustment = getRegimeKellyAdjustment(regime, volatility, trend);

  const adjustedFraction = clamp(
    kellyFraction * regimeAdjustment.adjustment,
    MIN_KELLY_FRACTION,
    regimeAdjustment.maxFraction,
  );

  const confidence = clamp(strategyTrades.length / MIN_TRADES_FOR_KELLY, 0.3, 1.0);
  const multiplier = round(adjustedFraction / DEFAULT_KELLY_FRACTION, 4);

  const rationale = generateKellyRationale(
    {
      winRate,
      avgWin,
      avgLoss,
      sampleSize: strategyTrades.length,
    },
    kellyFraction,
    regimeAdjustment,
    adjustedFraction,
    confidence,
  );

  return {
    recommendedFraction: round(adjustedFraction, 4),
    recommendedMaxPositionPct: round(adjustedFraction * 100, 2),
    multiplier,
    winRate: round(winRate, 4),
    avgWin: round(avgWin, 2),
    avgLoss: round(avgLoss, 2),
    regimeAdjustment: regimeAdjustment.adjustment,
    confidence: round(confidence, 4),
    rationale,
  };
}
