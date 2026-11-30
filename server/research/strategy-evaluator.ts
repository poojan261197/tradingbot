import type { InsertStrategyEvaluation, Trade } from "@shared/schema";
import { storage as defaultStorage } from "../storage";
import type { IStorage } from "../storage-types";
import { evaluateAdaptiveThresholdAdjustment } from "./adaptive-thresholds";

export type StrategyEvaluationRecommendation = "disable" | "increase_allocation" | "hold" | "insufficient_sample";

export interface StrategyEvaluationOptions {
  windowDays?: number;
  minTrades?: number;
  minBucketTrades?: number;
  nowIso?: string;
}

export interface StrategyEvaluationResult {
  evaluatedAt: string;
  windowDays: number;
  evaluations: InsertStrategyEvaluation[];
}

export function round(value: number, digits = 4): number {
  if (!Number.isFinite(value)) return value;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function closedPnl(trade: Trade): number {
  return Number.isFinite(trade.pnl) ? Number(trade.pnl) : 0;
}

export function sharpeRatio(pnls: number[]): number {
  if (pnls.length < 2) return 0;
  const mean = pnls.reduce((sum, value) => sum + value, 0) / pnls.length;
  const variance = pnls.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (pnls.length - 1);
  const stdDev = Math.sqrt(variance);
  return stdDev > 0 ? round((mean / stdDev) * Math.sqrt(pnls.length), 4) : 0;
}

export function profitFactor(pnls: number[]): number {
  const grossWins = pnls.filter((value) => value > 0).reduce((sum, value) => sum + value, 0);
  const grossLosses = Math.abs(pnls.filter((value) => value < 0).reduce((sum, value) => sum + value, 0));
  if (grossLosses > 0) return round(grossWins / grossLosses, 4);
  return grossWins > 0 ? 999 : 0;
}

function buildRecommendation(params: {
  tradeCount: number;
  minTrades: number;
  winRate: number;
  totalPnl: number;
  profitFactor: number;
  baselineProfitFactor: number | null;
}): { recommendation: StrategyEvaluationRecommendation; reason: string } {
  if (params.tradeCount < params.minTrades) {
    return {
      recommendation: "insufficient_sample",
      reason: `Only ${params.tradeCount} trades in the evaluation window; require at least ${params.minTrades}.`,
    };
  }

  const baselineText = params.baselineProfitFactor == null
    ? "no baseline available"
    : `historical baseline PF ${params.baselineProfitFactor.toFixed(2)}`;

  if (params.profitFactor < 0.8 || params.totalPnl < 0) {
    return {
      recommendation: "disable",
      reason: `Profit factor ${params.profitFactor.toFixed(2)} and P&L ${params.totalPnl.toFixed(2)} over the window; ${baselineText}.`,
    };
  }

  if (params.profitFactor > 1.3 && params.totalPnl > 0 && params.winRate > 0.5) {
    return {
      recommendation: "increase_allocation",
      reason: `Profit factor ${params.profitFactor.toFixed(2)}, win rate ${(params.winRate * 100).toFixed(1)}%, and positive P&L over the window; ${baselineText}.`,
    };
  }

  return {
    recommendation: "hold",
    reason: `Metrics are mixed or close to neutral: PF ${params.profitFactor.toFixed(2)}, win rate ${(params.winRate * 100).toFixed(1)}%, P&L ${params.totalPnl.toFixed(2)}; ${baselineText}.`,
  };
}

function evaluateStrategy(params: {
  strategy: string;
  trades: Trade[];
  windowStartMs: number;
  evaluatedAt: string;
  windowDays: number;
  minTrades: number;
}): InsertStrategyEvaluation | null {
  const strategyTrades = params.trades.filter((trade) => trade.strategy === params.strategy);
  const windowTrades = strategyTrades.filter((trade) => new Date(trade.closedAt ?? trade.timestamp).getTime() >= params.windowStartMs);
  if (strategyTrades.length === 0 && windowTrades.length === 0) return null;

  const pnls = windowTrades.map(closedPnl);
  const historicalPnls = strategyTrades
    .filter((trade) => new Date(trade.closedAt ?? trade.timestamp).getTime() < params.windowStartMs)
    .map(closedPnl);
  const tradeCount = pnls.length;
  const wins = pnls.filter((value) => value > 0).length;
  const totalPnl = round(pnls.reduce((sum, value) => sum + value, 0), 2);
  const winRate = tradeCount > 0 ? round(wins / tradeCount, 4) : 0;
  const pf = profitFactor(pnls);
  const baselinePf = historicalPnls.length >= params.minTrades ? profitFactor(historicalPnls) : null;
  const recommendation = buildRecommendation({
    tradeCount,
    minTrades: params.minTrades,
    winRate,
    totalPnl,
    profitFactor: pf,
    baselineProfitFactor: baselinePf,
  });

  return {
    type: "performance",
    strategy: params.strategy,
    evaluatedAt: params.evaluatedAt,
    windowDays: params.windowDays,
    tradeCount,
    winRate,
    avgPnl: tradeCount > 0 ? round(totalPnl / tradeCount, 4) : 0,
    totalPnl,
    profitFactor: pf,
    sharpeRatio: sharpeRatio(pnls),
    recommendation: recommendation.recommendation,
    recommendationReason: recommendation.reason,
  };
}

export function buildStrategyEvaluations(
  trades: Trade[],
  options: StrategyEvaluationOptions = {},
): StrategyEvaluationResult {
  const evaluatedAt = options.nowIso ?? new Date().toISOString();
  const windowDays = Math.max(1, Math.floor(options.windowDays ?? 30));
  const minTrades = Math.max(1, Math.floor(options.minTrades ?? 10));
  const minBucketTrades = Math.max(1, Math.floor(options.minBucketTrades ?? Math.max(5, Math.floor(minTrades / 3))));
  const windowStartMs = new Date(evaluatedAt).getTime() - windowDays * 24 * 60 * 60 * 1000;
  const closedTrades = trades.filter((trade) => trade.status === "closed");
  const strategies = Array.from(new Set(closedTrades.map((trade) => trade.strategy))).sort();
  const evaluations = strategies.flatMap((strategy) => [
    evaluateStrategy({
      strategy,
      trades: closedTrades,
      windowStartMs,
      evaluatedAt,
      windowDays,
      minTrades,
    }),
    evaluateAdaptiveThresholdAdjustment({
      strategy,
      trades: closedTrades,
      windowStartMs,
      evaluatedAt,
      windowDays,
      minTrades,
      minBucketTrades,
      profitFactor,
      sharpeRatio,
      round,
      closedPnl,
    }),
  ])
    .filter((row): row is InsertStrategyEvaluation => row != null);

  return { evaluatedAt, windowDays, evaluations };
}

export async function evaluateStrategyPerformance(
  userId = 1,
  options: StrategyEvaluationOptions = {},
  store: Pick<IStorage, "getClosedTrades" | "saveStrategyEvaluation"> = defaultStorage,
): Promise<StrategyEvaluationResult> {
  const trades = await store.getClosedTrades(userId);
  const result = buildStrategyEvaluations(trades, options);
  for (const evaluation of result.evaluations) {
    await store.saveStrategyEvaluation(userId, evaluation);
  }
  return result;
}
