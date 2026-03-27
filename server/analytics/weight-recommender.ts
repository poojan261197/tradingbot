import type { AttributionReport, StrategyRegimeBucket } from "./strategy-attribution";

export interface WeightRecommendation {
  strategy: string;
  currentWeight: number;
  recommendedWeight: number;
  delta: number;
  reason: string;
  winRateInRegime: number;
  sampleSize: number;
  confidence: "high" | "medium" | "low";
  regime: string;
  autoApplyEligible: boolean;
  recommendationId: string;
}

export interface RecommendationSet {
  generatedAt: string;
  currentRegime: string;
  recommendations: WeightRecommendation[];
  hasAutoApplyEligible: boolean;
  projectedWeights: Record<string, number>;
}

export const WEIGHT_RULES = {
  reduceThreshold: clampNumber(process.env.WEIGHT_REDUCE_THRESHOLD, 0.45, 0.05, 0.95),
  boostThreshold: clampNumber(process.env.WEIGHT_BOOST_THRESHOLD, 0.65, 0.05, 0.95),
  minSampleForSuggestion: clampInt(process.env.WEIGHT_MIN_SAMPLE, 5, 1, 1000),
  minSampleForAuto: clampInt(process.env.WEIGHT_AUTO_SAMPLE, 15, 1, 1000),
  adjustmentStep: clampNumber(process.env.WEIGHT_ADJUSTMENT_STEP, 0.05, 0.01, 0.25),
  minWeight: 0.05,
  maxWeight: 0.5,
} as const;

export function generateWeightRecommendations(params: {
  report: AttributionReport;
  currentWeights: Record<string, number>;
  currentRegime: string;
  suppressed?: Array<{ strategy: string; regime: string }>;
}): RecommendationSet {
  const { report, currentWeights, currentRegime } = params;
  if (currentRegime === "unknown") {
    return {
      generatedAt: report.generatedAt,
      currentRegime,
      recommendations: [],
      hasAutoApplyEligible: false,
      projectedWeights: { ...currentWeights },
    };
  }
  const suppressedKeys = new Set(
    (params.suppressed ?? []).map((item) => `${item.strategy}:${item.regime}`),
  );

  const recommendations = report.buckets
    .filter((bucket) => bucket.regime === currentRegime)
    .map((bucket) => computeRecommendation(bucket, currentWeights[bucket.strategy] ?? 0.25, report.generatedAt))
    .filter((recommendation): recommendation is WeightRecommendation => recommendation != null)
    .filter((recommendation) => !suppressedKeys.has(`${recommendation.strategy}:${recommendation.regime}`));

  let projectedWeights = { ...currentWeights };
  for (const recommendation of recommendations) {
    projectedWeights = normalizeWeights(projectedWeights, recommendation.strategy, recommendation.recommendedWeight);
  }

  return {
    generatedAt: report.generatedAt,
    currentRegime,
    recommendations,
    hasAutoApplyEligible: recommendations.some((recommendation) => recommendation.autoApplyEligible),
    projectedWeights,
  };
}

export function computeRecommendation(
  bucket: StrategyRegimeBucket,
  currentWeight: number,
  generatedAt: string,
): WeightRecommendation | null {
  if (bucket.tradeCount < WEIGHT_RULES.minSampleForSuggestion) return null;

  let recommendedWeight = currentWeight;
  if (bucket.winRate < WEIGHT_RULES.reduceThreshold) {
    recommendedWeight = Math.max(WEIGHT_RULES.minWeight, currentWeight - WEIGHT_RULES.adjustmentStep);
  } else if (bucket.winRate > WEIGHT_RULES.boostThreshold) {
    recommendedWeight = Math.min(WEIGHT_RULES.maxWeight, currentWeight + WEIGHT_RULES.adjustmentStep);
  } else {
    return null;
  }

  const confidence: WeightRecommendation["confidence"] =
    bucket.tradeCount >= WEIGHT_RULES.minSampleForAuto
      ? "high"
      : bucket.tradeCount >= WEIGHT_RULES.minSampleForSuggestion
        ? "medium"
        : "low";

  const direction = bucket.winRate < WEIGHT_RULES.reduceThreshold ? "reduce" : "increase";
  const delta = round(recommendedWeight - currentWeight, 4);

  return {
    strategy: bucket.strategy,
    currentWeight: round(currentWeight, 4),
    recommendedWeight: round(recommendedWeight, 4),
    delta,
    reason:
      direction === "reduce"
        ? `${(bucket.winRate * 100).toFixed(1)}% win rate in ${bucket.regime} regime (n=${bucket.tradeCount}) suggests reducing exposure`
        : `${(bucket.winRate * 100).toFixed(1)}% win rate in ${bucket.regime} regime (n=${bucket.tradeCount}) supports increasing exposure`,
    winRateInRegime: bucket.winRate,
    sampleSize: bucket.tradeCount,
    confidence,
    regime: bucket.regime,
    autoApplyEligible: confidence === "high",
    recommendationId: `${generatedAt}:${bucket.strategy}:${bucket.regime}:${round(recommendedWeight, 4)}`,
  };
}

export function normalizeWeights(
  weights: Record<string, number>,
  changed: string,
  newValue: number,
): Record<string, number> {
  const current = { ...weights };
  if (!(changed in current)) {
    current[changed] = 0.25;
  }

  const clampedNewValue = clamp(newValue, WEIGHT_RULES.minWeight, WEIGHT_RULES.maxWeight);
  const others = Object.keys(current).filter((key) => key !== changed);
  const totalOthers = others.reduce((sum, key) => sum + current[key], 0);
  const normalized: Record<string, number> = {
    ...current,
    [changed]: clampedNewValue,
  };

  const remaining = 1 - clampedNewValue;
  if (others.length === 0) {
    return { [changed]: 1 };
  }

  if (totalOthers <= 0) {
    const evenWeight = remaining / others.length;
    for (const key of others) {
      normalized[key] = round(clamp(evenWeight, WEIGHT_RULES.minWeight, WEIGHT_RULES.maxWeight), 4);
    }
  } else {
    for (const key of others) {
      const scaled = remaining * (current[key] / totalOthers);
      normalized[key] = round(clamp(scaled, WEIGHT_RULES.minWeight, WEIGHT_RULES.maxWeight), 4);
    }
  }

  const total = sumWeights(normalized);
  const remainder = round(1 - total, 4);
  if (Math.abs(remainder) > 0 && others.length > 0) {
    const adjustKey = others
      .slice()
      .sort((a, b) => normalized[b] - normalized[a])[0];
    normalized[adjustKey] = round(
      clamp(normalized[adjustKey] + remainder, WEIGHT_RULES.minWeight, WEIGHT_RULES.maxWeight),
      4,
    );
  }

  return normalized;
}

export function sumWeights(weights: Record<string, number>): number {
  return round(Object.values(weights).reduce((sum, value) => sum + value, 0), 4);
}

export function normalizeCurrentRegime(
  regime: { regime: "trending" | "ranging" | "uncertain"; volatility: "high" | "normal" | "low" } | null | undefined,
): string {
  if (!regime) return "unknown";
  if (regime.volatility === "high") return "volatile";
  if (regime.regime === "trending" || regime.regime === "ranging") return regime.regime;
  return "unknown";
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function clampNumber(raw: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return clamp(parsed, min, max);
}

function clampInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = parseInt(raw ?? "", 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}
