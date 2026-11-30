import type { ResearchMarketBarRow } from "@shared/schema";

export interface PairDefinition {
  left: string;
  right: string;
}

export interface PairCorrelationSnapshot {
  pair: PairDefinition;
  observations: number;
  correlation: number | null;
  beta: number | null;
  spread: number | null;
  spreadMean: number | null;
  spreadStdDev: number | null;
  zScore: number | null;
  eligible: boolean;
  reason: string;
}

function round(value: number, digits = 6): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function mean(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function stdDev(values: number[]): number {
  if (values.length < 2) return 0;
  const avg = mean(values);
  const variance = values.reduce((sum, value) => sum + (value - avg) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

function pearson(left: number[], right: number[]): number | null {
  if (left.length !== right.length || left.length < 2) return null;
  const leftMean = mean(left);
  const rightMean = mean(right);
  let covariance = 0;
  let leftVar = 0;
  let rightVar = 0;
  for (let index = 0; index < left.length; index += 1) {
    const dx = left[index]! - leftMean;
    const dy = right[index]! - rightMean;
    covariance += dx * dy;
    leftVar += dx * dx;
    rightVar += dy * dy;
  }
  const denominator = Math.sqrt(leftVar * rightVar);
  return denominator > 0 ? round(covariance / denominator) : null;
}

function regressionBeta(y: number[], x: number[]): number | null {
  if (x.length !== y.length || x.length < 2) return null;
  const xMean = mean(x);
  const yMean = mean(y);
  let covariance = 0;
  let variance = 0;
  for (let index = 0; index < x.length; index += 1) {
    const dx = x[index]! - xMean;
    covariance += dx * (y[index]! - yMean);
    variance += dx * dx;
  }
  return variance > 0 ? round(covariance / variance) : null;
}

function alignCloseSeries(
  leftBars: Array<Pick<ResearchMarketBarRow, "timestamp" | "close">>,
  rightBars: Array<Pick<ResearchMarketBarRow, "timestamp" | "close">>,
  lookback: number,
): { left: number[]; right: number[] } {
  const rightByDay = new Map(rightBars.map((bar) => [bar.timestamp.slice(0, 10), bar.close]));
  const aligned = leftBars
    .map((bar) => {
      const rightClose = rightByDay.get(bar.timestamp.slice(0, 10));
      return rightClose == null ? null : { left: bar.close, right: rightClose };
    })
    .filter((row): row is { left: number; right: number } => row != null && row.left > 0 && row.right > 0)
    .slice(-lookback);
  return {
    left: aligned.map((row) => row.left),
    right: aligned.map((row) => row.right),
  };
}

export function computePairCorrelationSnapshot(params: {
  pair: PairDefinition;
  leftBars: Array<Pick<ResearchMarketBarRow, "timestamp" | "close">>;
  rightBars: Array<Pick<ResearchMarketBarRow, "timestamp" | "close">>;
  lookbackDays?: number;
  minCorrelation?: number;
}): PairCorrelationSnapshot {
  const lookback = Math.max(2, Math.floor(params.lookbackDays ?? 60));
  const minCorrelation = params.minCorrelation ?? 0.7;
  const aligned = alignCloseSeries(params.leftBars, params.rightBars, lookback);
  if (aligned.left.length < lookback) {
    return {
      pair: params.pair,
      observations: aligned.left.length,
      correlation: null,
      beta: null,
      spread: null,
      spreadMean: null,
      spreadStdDev: null,
      zScore: null,
      eligible: false,
      reason: `Need ${lookback} aligned observations; found ${aligned.left.length}.`,
    };
  }

  const leftReturns = aligned.left.slice(1).map((close, index) => Math.log(close / aligned.left[index]!));
  const rightReturns = aligned.right.slice(1).map((close, index) => Math.log(close / aligned.right[index]!));
  const correlation = pearson(leftReturns, rightReturns);
  const leftLogs = aligned.left.map(Math.log);
  const rightLogs = aligned.right.map(Math.log);
  const beta = regressionBeta(leftLogs, rightLogs);
  if (correlation == null || beta == null) {
    return {
      pair: params.pair,
      observations: aligned.left.length,
      correlation,
      beta,
      spread: null,
      spreadMean: null,
      spreadStdDev: null,
      zScore: null,
      eligible: false,
      reason: "Unable to compute stable correlation or beta.",
    };
  }

  const spreads = leftLogs.map((left, index) => left - beta * rightLogs[index]!);
  const spreadMean = mean(spreads);
  const spreadStdDev = stdDev(spreads);
  const spread = spreads[spreads.length - 1]!;
  const zScore = spreadStdDev > 0 ? (spread - spreadMean) / spreadStdDev : null;
  const eligible = correlation > minCorrelation && zScore != null;
  return {
    pair: params.pair,
    observations: aligned.left.length,
    correlation,
    beta,
    spread: round(spread),
    spreadMean: round(spreadMean),
    spreadStdDev: round(spreadStdDev),
    zScore: zScore == null ? null : round(zScore),
    eligible,
    reason: eligible
      ? "Pair is correlation-eligible for spread research."
      : `Correlation ${correlation} <= required ${minCorrelation}.`,
  };
}
