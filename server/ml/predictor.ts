import type { MlFeatureVector } from "./feature-engineering";

const ML_PREDICTION_THRESHOLD = clamp(
  Number(process.env.ML_PREDICTION_THRESHOLD ?? "0.65"),
  0.5,
  0.95,
);

export interface MlPrediction {
  probability: number;
  confidence: number;
  threshold: number;
  decision: "allow" | "block";
  score: number;
  summary: string;
  model: "heuristic-v1";
}

export function predictSignalProbability(features: MlFeatureVector): MlPrediction {
  const strategyBias =
    features.strategy === "momentum"
      ? 0.08
      : features.strategy === "mean_reversion"
        ? 0.04
        : features.strategy === "sentiment"
          ? 0.06
          : 0.03;

  const score =
    -0.25 +
    features.signalStrength * 1.3 +
    features.trendBias * 0.65 +
    features.momentumBias * 0.55 +
    features.meanReversionBias * 0.35 +
    features.regimeBias * 0.5 +
    features.regimeConfidence * 0.35 +
    features.volumeBias * 0.15 -
    features.volatilityPct * 0.8 +
    strategyBias;

  const probability = sigmoid(score);
  const confidence = clamp(
    0.45 +
      features.signalStrength * 0.25 +
      Math.abs(features.trendBias) * 0.15 +
      features.regimeConfidence * 0.15,
    0,
    1,
  );
  const decision: "allow" | "block" = probability >= ML_PREDICTION_THRESHOLD ? "allow" : "block";

  return {
    probability: round(probability),
    confidence: round(confidence),
    threshold: ML_PREDICTION_THRESHOLD,
    decision,
    score: round(score),
    summary:
      decision === "allow"
        ? `ML supports trade (${round(probability * 100, 1)}%)`
        : `ML confidence too low (${round(probability * 100, 1)}%)`,
    model: "heuristic-v1",
  };
}

function sigmoid(value: number): number {
  return 1 / (1 + Math.exp(-value));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round(value: number, digits = 2): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}
