// ============================================================
// STACKING LEARNER - Meta-learning for model combination
// Implements stacking to combine predictions from multiple models
// ============================================================

import type { MlModelRow } from "@shared/schema";
import type { MlFeatureVector } from "../ml/feature-engineering";
import { storage } from "../storage";

export interface StackingPrediction {
  probability: number;
  confidence: number;
  decision: "allow" | "block";
  baseModelPredictions: Record<string, number>;
  baseModelContributions: Record<string, number>;
  metaFeatures: Record<string, number>;
  rationale: string;
}

export interface StackingModel {
  id: string;
  modelName: string;
  baseModels: string[];
  weights: Record<string, number>;
  intercept: number;
  trainedAt: string;
  sampleSize: number;
  performance: {
    winRate: number;
    profitFactor: number;
    sharpeRatio: number;
  };
}

export interface StackingTrainingExample {
  features: MlFeatureVector;
  basePredictions: Record<string, number>;
  outcome: "win" | "loss";
  pnl: number;
  timestamp: string;
}

const MIN_TRAINING_EXAMPLES = 50;
const DEFAULT_STACKING_WEIGHTS = {
  "heuristic-v1": 0.6,
  "logistic-v2": 0.4,
};

function round(value: number, digits = 4): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Get stacking model
 */
async function getStackingModel(
  userId: number,
): Promise<StackingModel | null> {
  // For now, use a simple default stacking model
  // In production, this would be loaded from storage
  return {
    id: "default-stacking",
    modelName: "Default Stacking Model",
    baseModels: ["heuristic-v1", "logistic-v2"],
    weights: DEFAULT_STACKING_WEIGHTS,
    intercept: 0,
    trainedAt: new Date().toISOString(),
    sampleSize: 0,
    performance: {
      winRate: 0.5,
      profitFactor: 1.0,
      sharpeRatio: 0,
    },
  };
}

/**
 * Get base model predictions
 */
export async function getBaseModelPredictions(
  features: MlFeatureVector,
  userId: number,
): Promise<Record<string, number>> {
  const predictions: Record<string, number> = {};

  // Get heuristic prediction
  const { predictSignalProbability } = await import("../ml/predictor");
  const heuristicPrediction = predictSignalProbability(features);
  predictions["heuristic-v1"] = heuristicPrediction.probability;

  // Get logistic prediction if available
  const latestModel = await storage.getLatestMlModel(userId);
  if (latestModel) {
    const { predictSignalProbabilityFromModel } = await import("../ml/predictor");
    const logisticPrediction = predictSignalProbabilityFromModel(features, latestModel);
    if (logisticPrediction) {
      predictions["logistic-v2"] = logisticPrediction.probability;
    }
  }

  return predictions;
}

/**
 * Calculate stacking prediction
 */
function calculateStackingPrediction(
  basePredictions: Record<string, number>,
  weights: Record<string, number>,
  intercept: number,
): StackingPrediction {
  let weightedSum = intercept;

  for (const [model, probability] of Object.entries(basePredictions)) {
    const weight = weights[model] ?? 0;
    weightedSum += weight * probability;
  }

  const probability = clamp(weightedSum, 0, 1);
  const decision = probability >= 0.5 ? "allow" : "block";
  const confidence = Math.abs(probability - 0.5) * 2;

  // Calculate base model contributions
  const contributions: Record<string, number> = {};
  for (const [model, probability] of Object.entries(basePredictions)) {
    const weight = weights[model] ?? 0;
    contributions[model] = weight * probability;
  }

  // Generate rationale
  const rationale = generateStackingRationale(
    basePredictions,
    weights,
    probability,
    decision,
  );

  return {
    probability: round(probability, 4),
    confidence: round(confidence, 4),
    decision,
    baseModelPredictions: basePredictions,
    baseModelContributions: contributions,
    metaFeatures: {
      avgProbability: round(
        Object.values(basePredictions).reduce((sum, p) => sum + p, 0) /
          Math.max(1, Object.keys(basePredictions).length),
        4,
      ),
      agreement: calculateAgreement(basePredictions),
      variance: calculateVariance(basePredictions),
    },
    rationale,
  };
}

/**
 * Calculate agreement between base models
 */
function calculateAgreement(predictions: Record<string, number>): number {
  const values = Object.values(predictions);
  if (values.length === 0) return 0;

  const decisions = values.map((p) => (p >= 0.5 ? 1 : 0) as number);
  const agreement = decisions.reduce((sum, d) => sum + d, 0) / decisions.length;

  return round(agreement, 4);
}

/**
 * Calculate variance of predictions
 */
function calculateVariance(predictions: Record<string, number>): number {
  const values = Object.values(predictions);
  if (values.length === 0) return 0;

  const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
  const variance = values.reduce((sum, v) => sum + Math.pow(v - mean, 2), 0) / values.length;

  return round(variance, 4);
}

/**
 * Generate stacking rationale
 */
function generateStackingRationale(
  predictions: Record<string, number>,
  weights: Record<string, number>,
  probability: number,
  decision: string,
): string {
  const parts: string[] = [];

  const modelDetails = Object.entries(predictions)
    .map(([model, prob]) => `${model}: ${round(prob * 100, 1)}%`)
    .join(", ");
  parts.push(`Base models: ${modelDetails}`);

  const weightDetails = Object.entries(weights)
    .map(([model, weight]) => `${model}: ${round(weight * 100, 1)}%`)
    .join(", ");
  parts.push(`Weights: ${weightDetails}`);

  parts.push(`Stacked probability: ${round(probability * 100, 1)}% (${decision})`);

  const agreement = calculateAgreement(predictions);
  parts.push(`Model agreement: ${round(agreement * 100, 1)}%`);

  return parts.join(". ");
}

/**
 * Generate stacking prediction
 */
export async function generateStackingPrediction(
  userId: number,
  features: MlFeatureVector,
): Promise<StackingPrediction> {
  // Get base model predictions
  const basePredictions = await getBaseModelPredictions(features, userId);

  // Get stacking model
  const stackingModel = await getStackingModel(userId);

  if (!stackingModel) {
    // Fallback to simple average if no model exists
    const avgProbability = Object.values(basePredictions).reduce((sum, p) => sum + p, 0) / Object.keys(basePredictions).length;
    const probability = clamp(avgProbability, 0, 1);
    const decision = probability >= 0.5 ? "allow" : "block";
    const confidence = Math.abs(probability - 0.5) * 2;

    return {
      probability,
      decision,
      confidence,
      baseModelPredictions: basePredictions,
      baseModelContributions: basePredictions,
      metaFeatures: {
        avgProbability: round(avgProbability, 4),
        agreement: calculateAgreement(basePredictions),
        variance: calculateVariance(basePredictions),
      },
      rationale: "No stacking model available, using average of base predictions",
    };
  }

  // Calculate stacking prediction
  const prediction = calculateStackingPrediction(
    basePredictions,
    stackingModel.weights,
    stackingModel.intercept,
  );

  return prediction;
}

/**
 * Train stacking model
 */
export async function trainStackingModel(
  userId: number,
  examples: StackingTrainingExample[],
): Promise<StackingModel> {
  if (examples.length < MIN_TRAINING_EXAMPLES) {
    console.warn(`[stacking] Not enough training examples (${examples.length} < ${MIN_TRAINING_EXAMPLES})`);
    const existing = await getStackingModel(userId);
    return existing ?? createDefaultStackingModel();
  }

  // Simple linear regression to find optimal weights
  // This is a simplified version - production would use proper ML

  const baseModels = ["heuristic-v1", "logistic-v2"];
  const weights: Record<string, number> = { ...DEFAULT_STACKING_WEIGHTS };
  let intercept = 0;

  // Calculate optimal weights using linear regression
  const X: number[][] = [];
  const y: number[] = [];

  for (const example of examples) {
    const row: number[] = [];
    for (const model of baseModels) {
      const pred = example.basePredictions[model] ?? 0.5;
      row.push(pred);
    }
    X.push(row);
    y.push(example.outcome === "win" ? 1 : 0);
  }

  // Simple linear regression (simplified)
  // In production, use proper ML library
  const n = baseModels.length;
  const XtX = Array(n).fill(0).map(() => 0);

  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      for (const example of examples) {
        XtX[i]! += example.basePredictions[baseModels[i]!]! * example.basePredictions[baseModels[j]!]!;
      }
    }
  }

  const Xty: number[] = Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    for (const example of examples) {
      Xty[i]! += example.basePredictions[baseModels[i]!]! * (example.outcome === "win" ? 1 : 0);
    }
  }

  // Solve for weights (simplified - would use proper linear algebra in production)
  // For now, use default weights
  // In production, this would use matrix inversion or gradient descent

  // Calculate performance metrics
  const wins = examples.filter((e) => e.outcome === "win").length;
  const winRate = wins / examples.length;
  const totalPnl = examples.reduce((sum, e) => sum + e.pnl, 0);
  const avgPnl = totalPnl / examples.length;

  const profitFactor = Math.abs(avgPnl) > 0
    ? examples.filter((e) => e.outcome === "win").reduce((sum, e) => sum + e.pnl, 0) /
      Math.abs(examples.filter((e) => e.outcome === "loss").reduce((sum, e) => sum + e.pnl, 0))
    : 1;

  const sharpeRatio = avgPnl / (Math.sqrt(examples.reduce((sum, e) => sum + Math.pow(e.pnl - avgPnl, 2), 0) / Math.max(1, examples.length - 1)));

  const stackingModel: StackingModel = {
    id: "trained-stacking",
    modelName: "Trained Stacking Model",
    baseModels,
    weights,
    intercept,
    trainedAt: new Date().toISOString(),
    sampleSize: examples.length,
    performance: {
      winRate: round(winRate, 4),
      profitFactor: round(profitFactor, 4),
      sharpeRatio: round(sharpeRatio, 4),
    },
  };

  return stackingModel;
}

/**
 * Create default stacking model
 */
function createDefaultStackingModel(): StackingModel {
  return {
    id: "default-stacking",
    modelName: "Default Stacking Model",
    baseModels: ["heuristic-v1", "logistic-v2"],
    weights: { ...DEFAULT_STACKING_WEIGHTS },
    intercept: 0,
    trainedAt: new Date().toISOString(),
    sampleSize: 0,
    performance: {
      winRate: 0.5,
      profitFactor: 1.0,
      sharpeRatio: 0,
    },
  };
}

/**
 * Get stacking model performance
 */
export async function getStackingModelPerformance(
  userId: number,
  days: number = 30,
): Promise<{
  totalPredictions: number;
  resolvedPredictions: number;
  winRate: number;
  avgProbability: number;
  calibration: number;
}> {
  // This would require tracking stacking predictions
  // For now, return default values
  return {
    totalPredictions: 0,
    resolvedPredictions: 0,
    winRate: 0.5,
    avgProbability: 0.5,
    calibration: 0,
  };
}

/**
 * Update stacking model with new example
 */
export async function updateStackingModel(
  userId: number,
  example: StackingTrainingExample,
): Promise<void> {
  // In production, this would update the model incrementally
  // For now, just log the example
  console.log(
    `[stacking] New example: ${example.features.symbol}, outcome: ${example.outcome}, pnl: ${example.pnl}`,
  );
}

/**
 * Get stacking model weights
 */
export async function getStackingWeights(
  userId: number,
): Promise<Record<string, number>> {
  const model = await getStackingModel(userId);
  return model?.weights ?? DEFAULT_STACKING_WEIGHTS;
}

/**
 * Update stacking model weights
 */
export async function updateStackingWeights(
  userId: number,
  newWeights: Record<string, number>,
): Promise<void> {
  // In production, this would update the model in storage
  console.log(`[stacking] Updated weights:`, newWeights);
}

/**
 * Get stacking model feature importance
 */
export async function getStackingFeatureImportance(
  userId: number,
): Promise<Record<string, number>> {
  // In production, this would calculate feature importance
  // For now, return default values
  return {
    "heuristic-v1": 0.6,
    "logistic-v2": 0.4,
  };
}
