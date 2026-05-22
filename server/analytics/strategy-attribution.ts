import type { Trade } from "@shared/schema";
import * as alpaca from "../alpaca-client";
import { classifyMarketRegime, type RegimeBar } from "../regime/market-regime";

export interface StrategyRegimeBucket {
  strategy: string;
  regime: "trending" | "ranging" | "volatile" | "unknown";
  tradeCount: number;
  winRate: number;
  avgProfitLoss: number;
  avgHoldMinutes: number;
  totalProfitLoss: number;
  expectancy: number;
}

export interface AttributionInsight {
  type: "strong_edge" | "weak_edge" | "regime_mismatch" | "insufficient_data";
  strategy: string;
  regime: string;
  message: string;
}

export interface AttributionReport {
  generatedAt: string;
  totalTrades: number;
  buckets: StrategyRegimeBucket[];
  insights: AttributionInsight[];
}

type AttributionRegime = StrategyRegimeBucket["regime"];

interface ClassifiedTrade {
  trade: Trade;
  regime: AttributionRegime;
}

interface BucketAccumulator {
  strategy: string;
  regime: AttributionRegime;
  trades: number;
  wins: number;
  totalProfitLoss: number;
  totalHoldMinutes: number;
  winTotal: number;
  lossTotalAbs: number;
  lossCount: number;
}

const DAILY_LOOKBACK_BUFFER_DAYS = 45;
const MIN_REGIME_BARS = 20;
const STRATEGY_ORDER = ["momentum", "mean_reversion", "mean_reversion_long", "sentiment", "options", "rayner_rsi_pullback"];
const REGIME_ORDER: AttributionRegime[] = ["trending", "ranging", "volatile", "unknown"];

export async function buildAttributionReport(
  trades: Trade[],
): Promise<AttributionReport> {
  const generatedAt = new Date().toISOString();
  if (trades.length === 0) {
    return {
      generatedAt,
      totalTrades: 0,
      buckets: [],
      insights: [],
    };
  }

  const classifiedTrades = await classifyTradesByRegime(trades);
  const buckets = aggregateBuckets(classifiedTrades);
  const insights = buildInsights(buckets);

  return {
    generatedAt,
    totalTrades: trades.length,
    buckets,
    insights,
  };
}

function aggregateBuckets(classifiedTrades: ClassifiedTrade[]): StrategyRegimeBucket[] {
  const bucketMap = new Map<string, BucketAccumulator>();

  for (const item of classifiedTrades) {
    const key = `${item.trade.strategy}:${item.regime}`;
    const pnl = Number.isFinite(item.trade.pnl ?? NaN) ? (item.trade.pnl as number) : 0;
    const holdMinutes = resolveHoldMinutes(item.trade);
    const current = bucketMap.get(key) ?? {
      strategy: item.trade.strategy,
      regime: item.regime,
      trades: 0,
      wins: 0,
      totalProfitLoss: 0,
      totalHoldMinutes: 0,
      winTotal: 0,
      lossTotalAbs: 0,
      lossCount: 0,
    };

    current.trades += 1;
    current.totalProfitLoss += pnl;
    current.totalHoldMinutes += holdMinutes;
    if (pnl > 0) {
      current.wins += 1;
      current.winTotal += pnl;
    } else if (pnl < 0) {
      current.lossCount += 1;
      current.lossTotalAbs += Math.abs(pnl);
    }

    bucketMap.set(key, current);
  }

  return Array.from(bucketMap.values())
    .map((bucket) => {
      const winRate = bucket.trades > 0 ? bucket.wins / bucket.trades : 0;
      const avgProfitLoss = bucket.trades > 0 ? bucket.totalProfitLoss / bucket.trades : 0;
      const avgHoldMinutes = bucket.trades > 0 ? bucket.totalHoldMinutes / bucket.trades : 0;
      const avgWin = bucket.wins > 0 ? bucket.winTotal / bucket.wins : 0;
      const lossRate = bucket.trades > 0 ? bucket.lossCount / bucket.trades : 0;
      const avgLoss = bucket.lossCount > 0 ? bucket.lossTotalAbs / bucket.lossCount : 0;
      const expectancy = winRate * avgWin - lossRate * avgLoss;

      return {
        strategy: bucket.strategy,
        regime: bucket.regime,
        tradeCount: bucket.trades,
        winRate: round(winRate, 4),
        avgProfitLoss: round(avgProfitLoss, 2),
        avgHoldMinutes: round(avgHoldMinutes, 1),
        totalProfitLoss: round(bucket.totalProfitLoss, 2),
        expectancy: round(expectancy, 2),
      } satisfies StrategyRegimeBucket;
    })
    .sort((a, b) => compareStrategy(a.strategy, b.strategy) || compareRegime(a.regime, b.regime));
}

async function classifyTradesByRegime(trades: Trade[]): Promise<ClassifiedTrade[]> {
  const grouped = new Map<string, Array<{ trade: Trade; entryTime: string; symbol: string; assetType: "stock" | "crypto" }>>();
  const resolved: ClassifiedTrade[] = [];

  for (const trade of trades) {
    const stored = extractStoredRegime(trade);
    if (stored) {
      resolved.push({ trade, regime: stored });
      continue;
    }

    const entryTime = trade.timestamp?.trim();
    if (!entryTime) {
      resolved.push({ trade, regime: "unknown" });
      continue;
    }

    const assetType = resolveUnderlyingAssetType(trade);
    const symbol = resolveUnderlyingSymbol(trade);
    if (!symbol) {
      resolved.push({ trade, regime: "unknown" });
      continue;
    }

    const groupKey = `${assetType}:${symbol}`;
    const group = grouped.get(groupKey) ?? [];
    group.push({ trade, entryTime, symbol, assetType });
    grouped.set(groupKey, group);
  }

  for (const group of Array.from(grouped.values())) {
    const tradeTimes = group
      .map((item) => new Date(item.entryTime).getTime())
      .filter((value): value is number => Number.isFinite(value));
    if (tradeTimes.length === 0) {
      for (const item of group) resolved.push({ trade: item.trade, regime: "unknown" });
      continue;
    }

    const oldestTime = Math.min(...tradeTimes);
    const newestTime = Math.max(...tradeTimes);
    const start = new Date(oldestTime - DAILY_LOOKBACK_BUFFER_DAYS * 24 * 60 * 60 * 1000).toISOString();
    const end = new Date(newestTime + 60_000).toISOString();
    const first = group[0];
    if (!first) {
      continue;
    }
    const { symbol, assetType } = first;

    try {
      const barsMap =
        assetType === "crypto"
          ? await alpaca.getCryptoBarsRange([symbol], "1Day", start, end)
          : await alpaca.getStockBarsRange([symbol], "1Day", start, end);
      const bars = (barsMap.get(symbol) ?? []).map((bar) => ({
        high: bar.h,
        low: bar.l,
        close: bar.c,
        timestamp: bar.t,
      })) as RegimeBar[];

      for (const item of group) {
        const entryMs = new Date(item.entryTime).getTime();
        const usableBars = bars.filter((bar) => {
          const barMs = bar.timestamp ? new Date(bar.timestamp).getTime() : Number.NaN;
          return Number.isFinite(barMs) && barMs <= entryMs;
        });
        if (usableBars.length < MIN_REGIME_BARS) {
          resolved.push({ trade: item.trade, regime: "unknown" });
          continue;
        }
        const snapshot = classifyMarketRegime(symbol, usableBars, item.entryTime);
        resolved.push({
          trade: item.trade,
          regime: normalizeAttributionRegime(snapshot.regime, snapshot.volatility),
        });
      }
    } catch (error) {
      console.warn("[analytics/attribution] regime reconstruction failed", symbol, error);
      for (const item of group) {
        resolved.push({ trade: item.trade, regime: "unknown" });
      }
    }
  }

  return resolved;
}

function extractStoredRegime(trade: Trade): AttributionRegime | null {
  if (!trade.mlFeaturesJson) return null;
  try {
    const parsed = JSON.parse(trade.mlFeaturesJson) as Record<string, unknown>;
    const regimeState = typeof parsed.regimeState === "string" ? parsed.regimeState : null;
    const regimeVolatility = typeof parsed.regimeVolatility === "string" ? parsed.regimeVolatility : null;
    if (regimeVolatility === "high") return "volatile";
    if (regimeState === "trending" || regimeState === "ranging") return regimeState;
  } catch {
    return null;
  }
  return null;
}

function resolveUnderlyingAssetType(trade: Trade): "stock" | "crypto" {
  if (trade.type === "crypto" || trade.symbol.includes("/")) return "crypto";
  return "stock";
}

function resolveUnderlyingSymbol(trade: Trade): string | null {
  if (trade.type === "option") {
    const parsed = parseOCCSymbol(trade.symbol);
    return parsed?.underlying ?? null;
  }
  return trade.symbol?.trim() || null;
}

function normalizeAttributionRegime(
  regime: "trending" | "ranging" | "uncertain",
  volatility: "high" | "normal" | "low",
): AttributionRegime {
  if (volatility === "high") return "volatile";
  if (regime === "trending" || regime === "ranging") return regime;
  return "unknown";
}

function resolveHoldMinutes(trade: Trade): number {
  const openedAt = new Date(trade.timestamp).getTime();
  const closedAt = new Date(trade.closedAt ?? trade.timestamp).getTime();
  if (!Number.isFinite(openedAt) || !Number.isFinite(closedAt) || closedAt < openedAt) return 0;
  return (closedAt - openedAt) / 60_000;
}

function buildInsights(buckets: StrategyRegimeBucket[]): AttributionInsight[] {
  const insights: AttributionInsight[] = [];
  const byStrategy = new Map<string, StrategyRegimeBucket[]>();

  for (const bucket of buckets) {
    const list = byStrategy.get(bucket.strategy) ?? [];
    list.push(bucket);
    byStrategy.set(bucket.strategy, list);

    if (bucket.tradeCount < 5) {
      insights.push({
        type: "insufficient_data",
        strategy: bucket.strategy,
        regime: bucket.regime,
        message: `${toStrategyLabel(bucket.strategy)} in ${bucket.regime}: only ${bucket.tradeCount} trade${bucket.tradeCount === 1 ? "" : "s"} so far`,
      });
      continue;
    }

    if (bucket.regime !== "unknown" && bucket.tradeCount >= 10 && bucket.winRate > 0.6) {
      insights.push({
        type: "strong_edge",
        strategy: bucket.strategy,
        regime: bucket.regime,
        message: `${toStrategyLabel(bucket.strategy)} performs well in ${bucket.regime} regimes: ${(bucket.winRate * 100).toFixed(0)}% win rate (n=${bucket.tradeCount})`,
      });
    } else if (bucket.regime !== "unknown" && bucket.tradeCount >= 10 && bucket.winRate < 0.4) {
      insights.push({
        type: "weak_edge",
        strategy: bucket.strategy,
        regime: bucket.regime,
        message: `${toStrategyLabel(bucket.strategy)} is underperforming in ${bucket.regime} regimes: ${(bucket.winRate * 100).toFixed(0)}% win rate (n=${bucket.tradeCount})`,
      });
    }
  }

  for (const [strategy, strategyBuckets] of Array.from(byStrategy.entries())) {
    const comparable = strategyBuckets
      .filter((bucket) => bucket.regime !== "unknown" && bucket.tradeCount >= 5)
      .sort((a, b) => b.winRate - a.winRate);
    if (comparable.length < 2) continue;

    const best = comparable[0];
    const worst = comparable[comparable.length - 1];
    if (best.tradeCount >= 10 && best.winRate - worst.winRate >= 0.15) {
      insights.push({
        type: "regime_mismatch",
        strategy,
        regime: best.regime,
        message: `${toStrategyLabel(strategy)} is much stronger in ${best.regime} than ${worst.regime}: ${(best.winRate * 100).toFixed(0)}% vs ${(worst.winRate * 100).toFixed(0)}%`,
      });
    }
  }

  const priority: Record<AttributionInsight["type"], number> = {
    strong_edge: 0,
    weak_edge: 1,
    regime_mismatch: 2,
    insufficient_data: 3,
  };

  return insights
    .sort((a, b) => {
      const priorityDiff = priority[a.type] - priority[b.type];
      if (priorityDiff !== 0) return priorityDiff;
      return compareStrategy(a.strategy, b.strategy) || compareRegime(a.regime as AttributionRegime, b.regime as AttributionRegime);
    })
    .slice(0, 12);
}

function compareStrategy(a: string, b: string): number {
  const aIndex = STRATEGY_ORDER.indexOf(a);
  const bIndex = STRATEGY_ORDER.indexOf(b);
  if (aIndex !== -1 || bIndex !== -1) {
    return (aIndex === -1 ? Number.MAX_SAFE_INTEGER : aIndex) - (bIndex === -1 ? Number.MAX_SAFE_INTEGER : bIndex);
  }
  return a.localeCompare(b);
}

function compareRegime(a: AttributionRegime, b: AttributionRegime): number {
  return REGIME_ORDER.indexOf(a) - REGIME_ORDER.indexOf(b);
}

function toStrategyLabel(strategy: string): string {
  if (strategy === "mean_reversion") return "Mean reversion";
  if (strategy === "mean_reversion_long") return "Mean reversion long";
  if (strategy === "momentum") return "Momentum";
  if (strategy === "sentiment") return "Sentiment";
  if (strategy === "options") return "Options";
  return strategy;
}

function parseOCCSymbol(occ: string): {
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

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
