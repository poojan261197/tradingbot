import type { MlModelRow } from "@shared/schema";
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
  model: "heuristic-v1" | "logistic-v1" | "logistic-v2";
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

export function predictSignalProbabilityFromModel(
  features: MlFeatureVector,
  model: MlModelRow,
): MlPrediction | null {
  if (model.version !== "logistic-v1" && model.version !== "logistic-v2") return null;
  try {
    const featureNames = JSON.parse(model.featureNamesJson) as Array<keyof MlFeatureVector>;
    const coefficients = JSON.parse(model.coefficientsJson) as number[];
    const normalization = JSON.parse(model.normalizationJson) as Record<
      string,
      { mean: number; stdDev: number }
    >;
    if (!Array.isArray(featureNames) || !Array.isArray(coefficients) || featureNames.length !== coefficients.length) {
      return null;
    }

    let score = Number(model.intercept ?? 0);
    for (let index = 0; index < featureNames.length; index++) {
      const featureName = featureNames[index]!;
      const coefficient = Number(coefficients[index] ?? 0);
      const rawValue = Number(features[featureName] ?? 0);
      const stats = normalization[featureName] ?? { mean: 0, stdDev: 1 };
      const normalized = stats.stdDev > 0 ? (rawValue - stats.mean) / stats.stdDev : rawValue - stats.mean;
      score += normalized * coefficient;
    }

    const probability = sigmoid(score);
    const threshold = resolveModelDecisionThreshold(model);
    const confidence = clamp(0.5 + Math.abs(probability - 0.5) * 1.5, 0, 1);
    const decision: "allow" | "block" = probability >= threshold ? "allow" : "block";
    return {
      probability: round(probability, 4),
      confidence: round(confidence, 4),
      threshold: round(threshold, 4),
      decision,
      score: round(score, 4),
      summary:
        decision === "allow"
          ? `Logistic model supports trade (${round(probability * 100, 1)}%)`
          : `Logistic model would skip (${round(probability * 100, 1)}%)`,
      model: model.version as "logistic-v1" | "logistic-v2",
    };
  } catch {
    return null;
  }
}

function resolveModelDecisionThreshold(model: MlModelRow): number {
  try {
    const metadata = model.metadataJson ? JSON.parse(model.metadataJson) as { decisionThreshold?: unknown } : null;
    const threshold = Number(metadata?.decisionThreshold);
    if (Number.isFinite(threshold) && threshold > 0 && threshold < 1) {
      return clamp(threshold, 0.05, 0.99);
    }
  } catch {
    // Ignore metadata parse failures and fall back to the default threshold.
  }
  return ML_PREDICTION_THRESHOLD;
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
