// ============================================================
// ONLINE LEARNING - Incremental model updates
// Updates models with new trade outcomes in real-time
// ============================================================

import type { Trade } from "@shared/schema";
import { storage } from "../storage";
import type { MarketRegimeSnapshot } from "../regime/market-regime";
import { updateModelPerformance } from "../ml/model-selector";

export interface OnlineLearningConfig {
  enabled: boolean;
  minTradesForUpdate: number;
  updateFrequency: number; // in trades
  learningRate: number;
  minConfidence: number;
  maxHistoryDays: number;
}

export interface OnlineLearningState {
  lastUpdateAt: string | null;
  totalUpdates: number;
  lastModelUpdate: string | null;
  modelPerformanceHistory: number;
}

const DEFAULT_CONFIG: OnlineLearningConfig = {
  enabled: true,
  minTradesForUpdate: 10,
  updateFrequency: 5,
  learningRate: 0.1,
  minConfidence: 0.3,
  maxHistoryDays: 90,
};

function round(value: number, digits = 4): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Get online learning config
 */
export function getOnlineLearningConfig(): OnlineLearningConfig {
  return { ...DEFAULT_CONFIG };
}

/**
 * Update online learning config
 */
export function updateOnlineLearningConfig(updates: Partial<OnlineLearningConfig>): OnlineLearningConfig {
  return { ...DEFAULT_CONFIG, ...updates };
}

/**
 * Get online learning state
 */
export async function getOnlineLearningState(
  userId: number,
): Promise<OnlineLearningState> {
  const history = await storage.getModelPerformanceHistory(userId, { limit: 1 });

  return {
    lastUpdateAt: history.length > 0 ? history[0].timestamp : null,
    totalUpdates: history.length,
    lastModelUpdate: history.length > 0 ? history[0].timestamp : null,
    modelPerformanceHistory: history.length,
  };
}

/**
 * Process trade outcome for online learning
 */
export async function processTradeOutcome(
  userId: number,
  trade: Trade,
  marketRegime: MarketRegimeSnapshot | null,
  config: OnlineLearningConfig = DEFAULT_CONFIG,
): Promise<void> {
  if (!config.enabled) {
    return;
  }

  if (trade.status !== "closed" || trade.pnl === null) {
    return;
  }

  const outcome = trade.pnl > 0 ? "win" : "loss";

  // Update model performance
  const modelId = trade.mlModel ?? "heuristic-v1";
  const modelName = modelId === "heuristic-v1" ? "Heuristic v1" : "Logistic v2";

  await updateModelPerformance(
    userId,
    modelId,
    modelName,
    outcome,
    trade.pnl,
    marketRegime,
  );

  // Update ensemble prediction if available
  const { resolveEnsemblePrediction } = await import("../portfolio/ensemble-predictor");
  await resolveEnsemblePrediction(
    userId,
    trade.symbol,
    trade.strategy,
    outcome,
    trade.pnl,
    new Date().toISOString(),
  );

  // Update stacking model
  const { updateStackingModel, getBaseModelPredictions } = await import("../ml/stacking-learner");

  // Reconstruct features from trade
  const features = trade.mlFeaturesJson
    ? JSON.parse(trade.mlFeaturesJson)
    : {};

  const basePredictions = await getBaseModelPredictions(features, userId);

  await updateStackingModel(userId, {
    features,
    basePredictions,
    outcome,
    pnl: trade.pnl,
    timestamp: trade.timestamp,
  });
}

/**
 * Batch process trade outcomes
 */
export async function batchProcessTradeOutcomes(
  userId: number,
  trades: Trade[],
  marketRegime: MarketRegimeSnapshot | null,
  config: OnlineLearningConfig = DEFAULT_CONFIG,
): Promise<{
  processed: number;
  skipped: number;
  errors: number;
}> {
  let processed = 0;
  let skipped = 0;
  let errors = 0;

  for (const trade of trades) {
    try {
      await processTradeOutcome(userId, trade, marketRegime, config);
      processed++;
    } catch (err) {
      console.error(`[online-learning] Failed to process trade ${trade.id}:`, err);
      errors++;
    }
  }

  return {
    processed,
    skipped,
    errors,
  };
}

/**
 * Get learning rate schedule
 */
export function getLearningRate(
  epoch: number,
  config: OnlineLearningConfig = DEFAULT_CONFIG,
): number {
  // Exponential decay learning rate
  const decayRate = 0.95;
  return config.learningRate * Math.pow(decayRate, epoch);
}

/**
 * Get model update frequency
 */
export function getModelUpdateFrequency(
  config: OnlineLearningConfig = DEFAULT_CONFIG,
): number {
  return config.updateFrequency;
}

/**
 * Check if model should be updated
 */
export function shouldUpdateModel(
  state: OnlineLearningState,
  config: OnlineLearningConfig = DEFAULT_CONFIG,
): boolean {
  if (!config.enabled) {
    return false;
  }

  if (state.totalUpdates < config.minTradesForUpdate) {
    return false;
  }

  // Check if we've reached the update frequency
  const tradesSinceLastUpdate = state.totalUpdates % config.updateFrequency;
  return tradesSinceLastUpdate === 0;
}

/**
 * Get model performance trend
 */
export async function getModelPerformanceTrend(
  userId: number,
  modelId: string,
  days: number = 30,
): Promise<{
  trend: "improving" | "declining" | "stable";
  recentWinRate: number;
  overallWinRate: number;
  change: number;
}> {
  const history = await storage.getModelPerformanceHistory(userId, {
    modelId,
    limit: 50,
  });

  if (history.length < 2) {
    return {
      trend: "stable",
      recentWinRate: 0.5,
      overallWinRate: 0.5,
      change: 0,
    };
  }

  const recent = history.slice(0, Math.min(10, history.length));
  const recentWinRate = recent.reduce((sum, h) => sum + h.winRate, 0) / recent.length;
  const overallWinRate = history.reduce((sum, h) => sum + h.winRate, 0) / history.length;

  const change = recentWinRate - overallWinRate;

  let trend: "improving" | "declining" | "stable";
  if (change > 0.05) {
    trend = "improving";
  } else if (change < -0.05) {
    trend = "declining";
  } else {
    trend = "stable";
  }

  return {
    trend,
    recentWinRate: round(recentWinRate, 4),
    overallWinRate: round(overallWinRate, 4),
    change: round(change, 4),
  };
}

/**
 * Get model confidence score
 */
export function getModelConfidence(
  state: OnlineLearningState,
  config: OnlineLearningConfig = DEFAULT_CONFIG,
): number {
  if (state.totalUpdates < config.minTradesForUpdate) {
    return 0;
  }

  // Confidence increases with more updates, but caps at 0.9
  const baseConfidence = clamp(state.totalUpdates / 100, 0, 0.9);

  // Adjust based on performance trend
  // In production, this would check actual trend
  return round(baseConfidence, 4);
}

/**
 * Reset online learning state
 */
export async function resetOnlineLearningState(
  userId: number,
): Promise<void> {
  // In production, this would reset the learning state
  console.log(`[online-learning] Reset learning state for user ${userId}`);
}

/**
 * Get learning statistics
 */
export async function getLearningStatistics(
  userId: number,
  days: number = 30,
): Promise<{
  totalTrades: number;
  processedTrades: number;
  modelUpdates: number;
  lastUpdate: string | null;
  learningRate: number;
  confidence: number;
}> {
  const trades = await storage.getTradesByUser(userId, days);
  const closedTrades = trades.filter((t) => t.status === "closed" && t.pnl !== null);

  const state = await getOnlineLearningState(userId);
  const config = getOnlineLearningConfig();

  return {
    totalTrades: closedTrades.length,
    processedTrades: state.totalUpdates,
    modelUpdates: state.modelPerformanceHistory,
    lastUpdate: state.lastUpdateAt,
    learningRate: config.learningRate,
    confidence: getModelConfidence(state, config),
  };
}

/**
 * Get model drift detection
 */
export async function detectModelDrift(
  userId: number,
  modelId: string,
  threshold: number = 0.1,
): Promise<{
  detected: boolean;
  driftScore: number;
  recentWinRate: number;
  historicalWinRate: number;
  rationale: string;
}> {
  const history = await storage.getModelPerformanceHistory(userId, {
    modelId,
    limit: 50,
  });

  if (history.length < 10) {
    return {
      detected: false,
      driftScore: 0,
      recentWinRate: 0.5,
      historicalWinRate: 0.5,
      rationale: "Insufficient data for drift detection",
    };
  }

  const recent = history.slice(0, 5);
  const historical = history.slice(5);

  const recentWinRate = recent.reduce((sum, h) => sum + h.winRate, 0) / recent.length;
  const historicalWinRate = historical.reduce((sum, h) => sum + h.winRate, 0) / historical.length;

  const driftScore = Math.abs(recentWinRate - historicalWinRate);
  const detected = driftScore > threshold;

  const rationale = detected
    ? `Model drift detected: recent win rate (${round(recentWinRate * 100, 1)}%) differs from historical (${round(historicalWinRate * 100, 1)}%) by ${round(driftScore * 100, 1)}%`
    : "No model drift detected";

  return {
    detected,
    driftScore: round(driftScore, 4),
    recentWinRate: round(recentWinRate, 4),
    historicalWinRate: round(historicalWinRate, 4),
    rationale,
  };
}

/**
 * Get model adaptation recommendations
 */
export async function getModelAdaptationRecommendations(
  userId: number,
  modelId: string,
): Promise<{
  shouldRetrain: boolean;
  shouldSwitchModel: boolean;
  shouldAdjustWeights: boolean;
  recommendations: string[];
}> {
  const drift = await detectModelDrift(userId, modelId);

  const recommendations: string[] = [];

  if (drift.detected) {
    recommendations.push(`Model drift detected (${drift.rationale})`);
  }

  const trend = await getModelPerformanceTrend(userId, modelId);

  if (trend.trend === "declining") {
    recommendations.push(`Model performance is declining (${trend.recentWinRate * 100}% vs ${trend.overallWinRate * 100}%)`);
  }

  const shouldRetrain = drift.detected || trend.trend === "declining";
  const shouldSwitchModel = drift.detected && trend.trend === "declining";
  const shouldAdjustWeights = drift.detected;

  return {
    shouldRetrain,
    shouldSwitchModel,
    shouldAdjustWeights,
    recommendations,
  };
}
