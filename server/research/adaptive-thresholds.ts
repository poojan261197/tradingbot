import type { InsertStrategyEvaluation, Trade } from "@shared/schema";

export interface AdaptiveThresholdOptions {
  strategy: string;
  trades: Trade[];
  windowStartMs: number;
  evaluatedAt: string;
  windowDays: number;
  minTrades: number;
  minBucketTrades: number;
  profitFactor: (pnls: number[]) => number;
  sharpeRatio: (pnls: number[]) => number;
  round: (value: number, digits?: number) => number;
  closedPnl: (trade: Trade) => number;
}

function confidenceBucket(confidence: number): { label: string; floor: number; ceiling: number } {
  if (confidence >= 0.8) return { label: "0.80-1.00", floor: 0.8, ceiling: 1.01 };
  if (confidence >= 0.7) return { label: "0.70-0.80", floor: 0.7, ceiling: 0.8 };
  if (confidence >= 0.6) return { label: "0.60-0.70", floor: 0.6, ceiling: 0.7 };
  return { label: "0.00-0.60", floor: 0, ceiling: 0.6 };
}

export function evaluateAdaptiveThresholdAdjustment(params: AdaptiveThresholdOptions): InsertStrategyEvaluation | null {
  const strategyTrades = params.trades.filter((trade) => trade.strategy === params.strategy);
  const windowTrades = strategyTrades.filter((trade) => {
    const closedMs = new Date(trade.closedAt ?? trade.timestamp).getTime();
    return closedMs >= params.windowStartMs && Number.isFinite(trade.confidence);
  });
  if (windowTrades.length < params.minTrades) return null;

  const buckets = new Map<string, { label: string; floor: number; ceiling: number; pnls: number[] }>();
  for (const trade of windowTrades) {
    const bucket = confidenceBucket(Math.max(0, Math.min(1, trade.confidence)));
    const current = buckets.get(bucket.label) ?? { ...bucket, pnls: [] };
    current.pnls.push(params.closedPnl(trade));
    buckets.set(bucket.label, current);
  }

  const summaries = Array.from(buckets.values())
    .sort((left, right) => left.floor - right.floor)
    .map((bucket) => {
      const totalPnl = params.round(bucket.pnls.reduce((sum, value) => sum + value, 0), 2);
      return {
        label: bucket.label,
        floor: bucket.floor,
        tradeCount: bucket.pnls.length,
        winRate: bucket.pnls.length
          ? params.round(bucket.pnls.filter((value) => value > 0).length / bucket.pnls.length, 4)
          : 0,
        totalPnl,
        avgPnl: bucket.pnls.length ? params.round(totalPnl / bucket.pnls.length, 4) : 0,
        profitFactor: params.profitFactor(bucket.pnls),
      };
    });

  const viable = summaries.find(
    (bucket) =>
      bucket.tradeCount >= params.minBucketTrades &&
      bucket.totalPnl >= 0 &&
      bucket.profitFactor >= 1 &&
      bucket.winRate >= 0.5,
  );
  const losingLowerBuckets = summaries.filter(
    (bucket) =>
      bucket.floor < (viable?.floor ?? 1) &&
      bucket.tradeCount >= params.minBucketTrades &&
      bucket.totalPnl < 0,
  );
  const allPnls = windowTrades.map(params.closedPnl);
  const totalPnl = params.round(allPnls.reduce((sum, value) => sum + value, 0), 2);

  if (!viable || losingLowerBuckets.length === 0 || viable.floor <= 0.6) {
    return {
      type: "threshold_adjustment",
      strategy: params.strategy,
      evaluatedAt: params.evaluatedAt,
      windowDays: params.windowDays,
      tradeCount: windowTrades.length,
      winRate: params.round(windowTrades.filter((trade) => params.closedPnl(trade) > 0).length / windowTrades.length, 4),
      avgPnl: params.round(totalPnl / windowTrades.length, 4),
      totalPnl,
      profitFactor: params.profitFactor(allPnls),
      sharpeRatio: params.sharpeRatio(allPnls),
      recommendation: "keep_threshold",
      recommendationReason: `No higher confidence bucket has enough positive evidence to raise the gate. Bucket evidence: ${JSON.stringify(summaries)}.`,
    };
  }

  const threshold = viable.floor;
  const filteredTrades = windowTrades.filter((trade) => trade.confidence >= threshold);
  const filteredPnls = filteredTrades.map(params.closedPnl);
  const filteredTotalPnl = params.round(filteredPnls.reduce((sum, value) => sum + value, 0), 2);
  return {
    type: "threshold_adjustment",
    strategy: params.strategy,
    evaluatedAt: params.evaluatedAt,
    windowDays: params.windowDays,
    tradeCount: filteredTrades.length,
    winRate: filteredTrades.length
      ? params.round(filteredTrades.filter((trade) => params.closedPnl(trade) > 0).length / filteredTrades.length, 4)
      : 0,
    avgPnl: filteredTrades.length ? params.round(filteredTotalPnl / filteredTrades.length, 4) : 0,
    totalPnl: filteredTotalPnl,
    profitFactor: params.profitFactor(filteredPnls),
    sharpeRatio: params.sharpeRatio(filteredPnls),
    recommendation: "raise_confidence_threshold",
    recommendationReason:
      `Raise minimum confidence threshold to ${threshold.toFixed(2)}; lower populated buckets are losing while ${viable.label} is non-negative. ` +
      `Bucket evidence: ${JSON.stringify(summaries)}.`,
  };
}
