// ============================================================
// ENSEMBLE PREDICTOR - Multi-model ensemble decision making
// Combines predictions from multiple models for better accuracy
// ============================================================

import type { EnsemblePredictionRow, MlModelRow } from "@shared/schema";
import type { MlFeatureVector } from "../ml/feature-engineering";
import { predictSignalProbability, predictSignalProbabilityFromModel } from "../ml/predictor";
import { storage } from "../storage";

export interface EnsemblePrediction {
  symbol: string;
  strategy: string;
  direction: "bullish" | "bearish" | "neutral";
  timestamp: string;
  heuristicProbability: number;
  logisticProbability: number | null;
  ensembleProbability: number;
  ensembleDecision: "allow" | "block";
  modelWeights: Record<string, number>;
  confidence: number;
  rationale: string;
}

export interface ModelContribution {
  model: string;
  probability: number;
  decision: "allow" | "block";
  weight: number;
  weightedProbability: number;
}

export interface EnsembleConfig {
  heuristicWeight: number;
  logisticWeight: number;
  threshold: number;
  votingMethod: "weighted" | "majority" | "consensus";
  minAgreement: number;
}

const DEFAULT_ENSEMBLE_CONFIG: EnsembleConfig = {
  heuristicWeight: 0.6,
  logisticWeight: 0.4,
  threshold: 0.65,
  votingMethod: "weighted",
  minAgreement: 0.5,
};

// Dedupe window: don't create duplicate predictions within this time window
const ENSEMBLE_PREDICTION_DEDUPE_MINUTES = 5;

function round(value: number, digits = 4): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Check if an ensemble prediction already exists within the dedupe window
 */
async function getExistingEnsemblePrediction(
  userId: number,
  symbol: string,
  strategy: string,
  direction: "bullish" | "bearish" | "neutral",
): Promise<EnsemblePredictionRow | null> {
  const cutoffTime = new Date(Date.now() - ENSEMBLE_PREDICTION_DEDUPE_MINUTES * 60_000).toISOString();
  const predictions = await storage.getEnsemblePredictions(userId, {
    symbol,
    strategy,
    direction,
    limit: 1,
  });

  for (const prediction of predictions) {
    if (prediction.timestamp >= cutoffTime && !prediction.outcome) {
      return prediction;
    }
  }
  return null;
}

/**
 * Calculate ensemble probability using weighted voting
 */
function calculateWeightedEnsemble(
  contributions: ModelContribution[],
  config: EnsembleConfig,
): { probability: number; decision: "allow" | "block" } {
  const totalWeight = contributions.reduce((sum, c) => sum + c.weight, 0);
  const weightedProbability = contributions.reduce(
    (sum, c) => sum + c.weightedProbability,
    0,
  ) / Math.max(0.01, totalWeight);

  const decision = weightedProbability >= config.threshold ? "allow" : "block";

  return {
    probability: round(weightedProbability, 4),
    decision,
  };
}

/**
 * Calculate ensemble probability using majority voting
 */
function calculateMajorityEnsemble(
  contributions: ModelContribution[],
  config: EnsembleConfig,
): { probability: number; decision: "allow" | "block" } {
  const allowVotes = contributions
    .filter((c) => c.decision === "allow")
    .reduce((sum, c) => sum + c.weight, 0);
  const totalVotes = contributions.reduce((sum, c) => sum + c.weight, 0);

  const agreement = allowVotes / Math.max(0.01, totalVotes);
  const decision = agreement >= config.minAgreement ? "allow" : "block";

  // Use average probability for the decision
  const avgProbability = contributions.reduce((sum, c) => sum + c.probability, 0) / contributions.length;

  return {
    probability: round(avgProbability, 4),
    decision,
  };
}

/**
 * Calculate ensemble probability using consensus
 */
function calculateConsensusEnsemble(
  contributions: ModelContribution[],
  config: EnsembleConfig,
): { probability: number; decision: "allow" | "block" } {
  const allowCount = contributions.filter((c) => c.decision === "allow").length;
  const totalCount = contributions.length;

  // Only allow if all models agree
  const decision = allowCount === totalCount ? "allow" : "block";

  const avgProbability = contributions.reduce((sum, c) => sum + c.probability, 0) / contributions.length;

  return {
    probability: round(avgProbability, 4),
    decision,
  };
}

/**
 * Generate ensemble prediction
 */
export async function generateEnsemblePrediction(
  userId: number,
  symbol: string,
  strategy: string,
  direction: "bullish" | "bearish" | "neutral",
  features: MlFeatureVector,
  config: Partial<EnsembleConfig> = {},
): Promise<EnsemblePrediction> {
  const timestamp = new Date().toISOString();
  const ensembleConfig = { ...DEFAULT_ENSEMBLE_CONFIG, ...config };

  // Check for existing prediction within dedupe window
  const existing = await getExistingEnsemblePrediction(userId, symbol, strategy, direction);
  if (existing) {
    // Update the existing prediction with latest probabilities
    const heuristicPrediction = predictSignalProbability(features);
    const latestModel = await storage.getLatestMlModel(userId);
    let logisticPrediction = null;
    if (latestModel) {
      logisticPrediction = predictSignalProbabilityFromModel(features, latestModel);
    }

    // Recalculate ensemble with latest data
    const contributions: ModelContribution[] = [
      {
        model: "heuristic-v1",
        probability: heuristicPrediction.probability,
        decision: heuristicPrediction.decision,
        weight: ensembleConfig.heuristicWeight,
        weightedProbability: heuristicPrediction.probability * ensembleConfig.heuristicWeight,
      },
    ];

    if (logisticPrediction) {
      contributions.push({
        model: "logistic-v2",
        probability: logisticPrediction.probability,
        decision: logisticPrediction.decision,
        weight: ensembleConfig.logisticWeight,
        weightedProbability: logisticPrediction.probability * ensembleConfig.logisticWeight,
      });
    }

    let ensembleResult;
    switch (ensembleConfig.votingMethod) {
      case "majority":
        ensembleResult = calculateMajorityEnsemble(contributions, ensembleConfig);
        break;
      case "consensus":
        ensembleResult = calculateConsensusEnsemble(contributions, ensembleConfig);
        break;
      case "weighted":
      default:
        ensembleResult = calculateWeightedEnsemble(contributions, ensembleConfig);
        break;
    }

    const allowCount = contributions.filter((c) => c.decision === "allow").length;
    const agreement = allowCount / contributions.length;
    const confidence = round(
      ensembleResult.decision === "allow" ? agreement : 1 - agreement,
      4,
    );

    const modelWeights: Record<string, number> = {};
    for (const c of contributions) {
      modelWeights[c.model] = c.weight;
    }

    // Update existing prediction
    await storage.updateEnsemblePrediction(existing.id, {
      heuristicProbability: heuristicPrediction.probability,
      logisticProbability: logisticPrediction?.probability ?? null,
      ensembleProbability: ensembleResult.probability,
      ensembleDecision: ensembleResult.decision,
      modelWeightsJson: JSON.stringify(modelWeights),
      confidence,
    }, userId);

    console.log(
      `[ENSEMBLE] Updated existing prediction for ${symbol}/${strategy}/${direction} (id=${existing.id})`,
    );

    return {
      symbol,
      strategy,
      direction,
      timestamp,
      heuristicProbability: heuristicPrediction.probability,
      logisticProbability: logisticPrediction?.probability ?? null,
      ensembleProbability: ensembleResult.probability,
      ensembleDecision: ensembleResult.decision,
      modelWeights,
      confidence,
      rationale: generateEnsembleRationale(
        contributions,
        ensembleResult,
        ensembleConfig.votingMethod,
      ),
    };
  }

  // No existing prediction, create a new one
  const heuristicPrediction = predictSignalProbability(features);

  // Get logistic prediction if available
  const latestModel = await storage.getLatestMlModel(userId);
  let logisticPrediction = null;
  if (latestModel) {
    logisticPrediction = predictSignalProbabilityFromModel(features, latestModel);
  }

  // Build model contributions
  const contributions: ModelContribution[] = [
    {
      model: "heuristic-v1",
      probability: heuristicPrediction.probability,
      decision: heuristicPrediction.decision,
      weight: ensembleConfig.heuristicWeight,
      weightedProbability: heuristicPrediction.probability * ensembleConfig.heuristicWeight,
    },
  ];

  if (logisticPrediction) {
    contributions.push({
      model: "logistic-v2",
      probability: logisticPrediction.probability,
      decision: logisticPrediction.decision,
      weight: ensembleConfig.logisticWeight,
      weightedProbability: logisticPrediction.probability * ensembleConfig.logisticWeight,
    });
  }

  // Calculate ensemble based on voting method
  let ensembleResult;
  switch (ensembleConfig.votingMethod) {
    case "majority":
      ensembleResult = calculateMajorityEnsemble(contributions, ensembleConfig);
      break;
    case "consensus":
      ensembleResult = calculateConsensusEnsemble(contributions, ensembleConfig);
      break;
    case "weighted":
    default:
      ensembleResult = calculateWeightedEnsemble(contributions, ensembleConfig);
      break;
  }

  // Calculate confidence based on model agreement
  const allowCount = contributions.filter((c) => c.decision === "allow").length;
  const agreement = allowCount / contributions.length;
  const confidence = round(
    ensembleResult.decision === "allow" ? agreement : 1 - agreement,
    4,
  );

  // Build model weights for storage
  const modelWeights: Record<string, number> = {};
  for (const c of contributions) {
    modelWeights[c.model] = c.weight;
  }

  // Generate rationale
  const rationale = generateEnsembleRationale(
    contributions,
    ensembleResult,
    ensembleConfig.votingMethod,
  );

  // Save ensemble prediction
  await storage.saveEnsemblePrediction(userId, {
    symbol,
    strategy,
    direction,
    timestamp,
    heuristicProbability: heuristicPrediction.probability,
    logisticProbability: logisticPrediction?.probability ?? null,
    ensembleProbability: ensembleResult.probability,
    ensembleDecision: ensembleResult.decision,
    modelWeightsJson: JSON.stringify(modelWeights),
    confidence,
  });

  console.log(
    `[ENSEMBLE] Created new prediction for ${symbol}/${strategy}/${direction}`,
  );

  return {
    symbol,
    strategy,
    direction,
    timestamp,
    heuristicProbability: heuristicPrediction.probability,
    logisticProbability: logisticPrediction?.probability ?? null,
    ensembleProbability: ensembleResult.probability,
    ensembleDecision: ensembleResult.decision,
    modelWeights,
    confidence,
    rationale,
  };
}

/**
 * Generate ensemble rationale
 */
function generateEnsembleRationale(
  contributions: ModelContribution[],
  result: { probability: number; decision: "allow" | "block" },
  votingMethod: string,
): string {
  const parts: string[] = [];

  parts.push(`Ensemble (${votingMethod}): ${result.decision === "allow" ? "ALLOW" : "BLOCK"} (${round(result.probability * 100, 1)}%)`);

  const modelDetails = contributions
    .map((c) => `${c.model}: ${round(c.probability * 100, 1)}% (${c.decision})`)
    .join(", ");
  parts.push(`Models: ${modelDetails}`);

  const allowCount = contributions.filter((c) => c.decision === "allow").length;
  const agreement = allowCount / contributions.length;
  parts.push(`Agreement: ${round(agreement * 100, 1)}%`);

  return parts.join(". ");
}

/**
 * Get ensemble prediction for a signal
 */
export async function getEnsemblePredictionForSignal(
  userId: number,
  symbol: string,
  strategy: string,
  features: MlFeatureVector,
  config?: Partial<EnsembleConfig>,
): Promise<EnsemblePrediction> {
  return generateEnsemblePrediction(
    userId,
    symbol,
    strategy,
    features.direction,
    features,
    config,
  );
}

/**
 * Resolve ensemble prediction with trade outcome
 */
export async function resolveEnsemblePrediction(
  userId: number,
  symbol: string,
  strategy: string,
  outcome: "win" | "loss",
  pnl: number,
  resolvedAt: string,
): Promise<void> {
  const predictions = await storage.getEnsemblePredictions(userId, {
    symbol,
    strategy,
    limit: 10,
  });

  // Find the most recent unresolved prediction
  for (const prediction of predictions) {
    if (!prediction.outcome) {
      await storage.resolveEnsemblePrediction(prediction.id, {
        outcome,
        pnl,
        resolvedAt,
      }, userId);
      break;
    }
  }
}

/**
 * Get ensemble performance metrics
 */
export async function getEnsemblePerformanceMetrics(
  userId: number,
  days: number = 30,
): Promise<{
  totalPredictions: number;
  resolvedPredictions: number;
  winRate: number;
  avgProbability: number;
  avgWinProbability: number;
  avgLossProbability: number;
  calibration: number;
}> {
  const predictions = await storage.getEnsemblePredictions(userId, { limit: 1000 });

  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() - days);
  const cutoffIso = cutoffDate.toISOString();

  const recentPredictions = predictions.filter((p) => p.timestamp >= cutoffIso);
  const resolvedPredictions = recentPredictions.filter((p) => p.outcome);

  const totalPredictions = recentPredictions.length;
  const wins = resolvedPredictions.filter((p) => p.outcome === "win").length;
  const winRate = resolvedPredictions.length > 0 ? wins / resolvedPredictions.length : 0;

  const avgProbability =
    recentPredictions.length > 0
      ? recentPredictions.reduce((sum, p) => sum + p.ensembleProbability, 0) / recentPredictions.length
      : 0;

  const winPredictions = resolvedPredictions.filter((p) => p.outcome === "win");
  const avgWinProbability =
    winPredictions.length > 0
      ? winPredictions.reduce((sum, p) => sum + p.ensembleProbability, 0) / winPredictions.length
      : 0;

  const lossPredictions = resolvedPredictions.filter((p) => p.outcome === "loss");
  const avgLossProbability =
    lossPredictions.length > 0
      ? lossPredictions.reduce((sum, p) => sum + p.ensembleProbability, 0) / lossPredictions.length
      : 0;

  // Calibration: how close is predicted probability to actual win rate
  const calibration = Math.abs(avgProbability - winRate);

  return {
    totalPredictions,
    resolvedPredictions: resolvedPredictions.length,
    winRate: round(winRate, 4),
    avgProbability: round(avgProbability, 4),
    avgWinProbability: round(avgWinProbability, 4),
    avgLossProbability: round(avgLossProbability, 4),
    calibration: round(calibration, 4),
  };
}

/**
 * Get ensemble configuration
 */
export function getEnsembleConfig(): EnsembleConfig {
  return { ...DEFAULT_ENSEMBLE_CONFIG };
}

/**
 * Update ensemble configuration
 */
export function updateEnsembleConfig(updates: Partial<EnsembleConfig>): EnsembleConfig {
  return { ...DEFAULT_ENSEMBLE_CONFIG, ...updates };
}
