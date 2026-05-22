// ============================================================
// MODEL SELECTOR - Regime-based model selection
// Selects the best model based on current market regime
// ============================================================

import type { MlModelRow } from "@shared/schema";
import { storage } from "../storage";
import type { MarketRegimeSnapshot } from "../regime/market-regime";

export interface ModelSelection {
  modelId: string;
  modelName: string;
  modelType: string;
  winRate: number;
  profitFactor: number;
  sharpeRatio: number;
  sampleSize: number;
  confidence: number;
  regime: string;
  volatility: string;
  trend: string;
  selectedAt: string;
  rationale: string;
}

export interface ModelPerformanceByRegime {
  modelId: string;
  modelName: string;
  regime: string;
  volatility: string;
  trend: string;
  winRate: number;
  profitFactor: number;
  sharpeRatio: number;
  sampleSize: number;
  lastUpdated: string;
}

const MIN_TRADES_FOR_SELECTION = 10;
const LOOKBACK_DAYS = 90;

function round(value: number, digits = 4): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Get model performance by regime
 */
async function getModelPerformanceByRegime(
  userId: number,
  days: number = LOOKBACK_DAYS,
): Promise<ModelPerformanceByRegime[]> {
  const history = await storage.getModelPerformanceHistory(userId, { limit: 200 });

  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() - days);
  const cutoffIso = cutoffDate.toISOString();

  const recentHistory = history.filter((h) => h.timestamp >= cutoffIso);

  // Group by model and regime
  const performanceMap = new Map<string, ModelPerformanceByRegime>();

  for (const h of recentHistory) {
    const key = `${h.modelId}:${h.regime}:${h.volatility}:${h.trend}`;

    if (!performanceMap.has(key)) {
      performanceMap.set(key, {
        modelId: h.modelId,
        modelName: h.modelName,
        regime: h.regime,
        volatility: h.volatility,
        trend: h.trend,
        winRate: h.winRate,
        profitFactor: h.profitFactor,
        sharpeRatio: h.sharpeRatio ?? 0,
        sampleSize: h.sampleSize,
        lastUpdated: h.timestamp,
      });
    } else {
      const existing = performanceMap.get(key)!;
      // Average the metrics
      existing.winRate = (existing.winRate + h.winRate) / 2;
      existing.profitFactor = (existing.profitFactor + h.profitFactor) / 2;
      existing.sharpeRatio = (existing.sharpeRatio + (h.sharpeRatio ?? 0)) / 2;
      existing.sampleSize += h.sampleSize;
      existing.lastUpdated = h.timestamp;
    }
  }

  return Array.from(performanceMap.values());
}

/**
 * Calculate model score for selection
 */
function calculateModelScore(
  performance: ModelPerformanceByRegime,
  currentRegime: string,
  currentVolatility: string,
  currentTrend: string,
): number {
  let score = 0;

  // Regime match bonus
  if (performance.regime === currentRegime) {
    score += 0.3;
  }

  // Volatility match bonus
  if (performance.volatility === currentVolatility) {
    score += 0.15;
  }

  // Trend match bonus
  if (performance.trend === currentTrend) {
    score += 0.15;
  }

  // Performance metrics
  score += performance.winRate * 0.2;
  score += clamp(performance.profitFactor / 2, 0, 0.2) * 0.15;
  score += clamp(performance.sharpeRatio, 0, 2) * 0.1;

  // Sample size bonus (more data = more confidence)
  const sampleSizeBonus = clamp(performance.sampleSize / MIN_TRADES_FOR_SELECTION, 0, 1) * 0.1;
  score += sampleSizeBonus;

  return round(score, 4);
}

/**
 * Select best model for current regime
 */
export async function selectBestModel(
  userId: number,
  marketRegime: MarketRegimeSnapshot | null,
  days: number = LOOKBACK_DAYS,
): Promise<ModelSelection | null> {
  const regime = marketRegime?.regime ?? "uncertain";
  const volatility = marketRegime?.volatility ?? "normal";
  const trend = marketRegime?.trend ?? "sideways";

  // Get model performance by regime
  const performanceByRegime = await getModelPerformanceByRegime(userId, days);

  if (performanceByRegime.length === 0) {
    // No performance data available, return null
    return null;
  }

  // Calculate scores for each model
  const scoredModels = performanceByRegime.map((p) => ({
    ...p,
    score: calculateModelScore(p, regime, volatility, trend),
  }));

  // Sort by score descending
  scoredModels.sort((a, b) => b.score - a.score);

  const bestModel = scoredModels[0];

  if (!bestModel) {
    return null;
  }

  // Get the actual model
  const model = await storage.getMlModel(bestModel.modelId, userId);
  if (!model) {
    return null;
  }

  const confidence = clamp(bestModel.sampleSize / MIN_TRADES_FOR_SELECTION, 0.3, 1.0);

  // Generate rationale
  const rationale = generateModelSelectionRationale(
    bestModel,
    scoredModels,
    regime,
    volatility,
    trend,
    confidence,
  );

  const selection: ModelSelection = {
    modelId: bestModel.modelId,
    modelName: bestModel.modelName,
    modelType: model.modelType,
    winRate: bestModel.winRate,
    profitFactor: bestModel.profitFactor,
    sharpeRatio: bestModel.sharpeRatio,
    sampleSize: bestModel.sampleSize,
    confidence,
    regime,
    volatility,
    trend,
    selectedAt: new Date().toISOString(),
    rationale,
  };

  return selection;
}

/**
 * Generate model selection rationale
 */
function generateModelSelectionRationale(
  bestModel: ModelPerformanceByRegime,
  allModels: Array<ModelPerformanceByRegime & { score: number }>,
  regime: string,
  volatility: string,
  trend: string,
  confidence: number,
): string {
  const parts: string[] = [];

  parts.push(`Selected ${bestModel.modelName} (${bestModel.modelId}) for ${regime}/${volatility}/${trend} regime`);

  parts.push(`Performance: Win rate ${round(bestModel.winRate * 100, 1)}%, Profit factor ${round(bestModel.profitFactor, 2)}, Sharpe ${round(bestModel.sharpeRatio, 4)}`);

  parts.push(`Based on ${bestModel.sampleSize} trades with confidence ${round(confidence * 100, 1)}%`);

  // Show top alternatives
  const alternatives = allModels.slice(1, 3);
  if (alternatives.length > 0) {
    const altNames = alternatives.map((m) => `${m.modelName} (${round(m.score * 100, 1)}%)`).join(", ");
    parts.push(`Alternatives: ${altNames}`);
  }

  return parts.join(". ");
}

/**
 * Get model selection for a specific strategy
 */
export async function selectModelForStrategy(
  userId: number,
  strategy: string,
  marketRegime: MarketRegimeSnapshot | null,
  days: number = LOOKBACK_DAYS,
): Promise<ModelSelection | null> {
  // For now, use the same selection logic
  // In the future, we could have strategy-specific models
  return selectBestModel(userId, marketRegime, days);
}

/**
 * Get model selection history
 */
export async function getModelSelectionHistory(
  userId: number,
  limit: number = 30,
): Promise<ModelSelection[]> {
  // This would require storing selection history
  // For now, return empty array
  return [];
}

/**
 * Get model selection recommendations
 */
export async function getModelSelectionRecommendations(
  userId: number,
  marketRegime: MarketRegimeSnapshot | null,
): Promise<{
  recommended: ModelSelection | null;
  alternatives: ModelPerformanceByRegime[];
  rationale: string;
}> {
  const recommended = await selectBestModel(userId, marketRegime);
  const alternatives = await getModelPerformanceByRegime(userId);

  const rationale = recommended
    ? `Recommended ${recommended.modelName} based on ${recommended.regime}/${recommended.volatility}/${recommended.trend} regime performance`
    : "No performance data available for model selection";

  return {
    recommended,
    alternatives,
    rationale,
  };
}

/**
 * Update model performance after trade resolution
 */
export async function updateModelPerformance(
  userId: number,
  modelId: string,
  modelName: string,
  outcome: "win" | "loss",
  pnl: number,
  marketRegime: MarketRegimeSnapshot | null,
): Promise<void> {
  const regime = marketRegime?.regime ?? "unknown";
  const volatility = marketRegime?.volatility ?? "unknown";
  const trend = marketRegime?.trend ?? "unknown";

  // Get existing performance for this model/regime combination
  const history = await storage.getModelPerformanceHistory(userId, {
    modelId,
    regime,
    limit: 1,
  });

  let winRate = 0.5;
  let profitFactor = 1.0;
  let sharpeRatio = 0;
  let sampleSize = 0;

  if (history.length > 0) {
    const existing = history[0];
    winRate = existing.winRate;
    profitFactor = existing.profitFactor;
    sharpeRatio = existing.sharpeRatio ?? 0;
    sampleSize = existing.sampleSize;
  }

  // Update metrics with new trade outcome
  const newSampleSize = sampleSize + 1;
  const newWinRate = (winRate * sampleSize + (outcome === "win" ? 1 : 0)) / newSampleSize;

  // Update profit factor
  const avgWin = profitFactor > 0 ? 1 : 0;
  const avgLoss = 1;
  const newProfitFactor = (profitFactor * sampleSize + (outcome === "win" ? avgWin : -avgLoss)) / newSampleSize;

  // Update Sharpe ratio (simplified)
  const newSharpeRatio = (sharpeRatio * sampleSize + (outcome === "win" ? 0.1 : -0.1)) / newSampleSize;

  // Save updated performance
  await storage.saveModelPerformanceHistory(userId, {
    modelId,
    modelName,
    timestamp: new Date().toISOString(),
    regime,
    winRate: round(newWinRate, 4),
    profitFactor: round(newProfitFactor, 4),
    expectancy: 0, // Will be calculated from full trade history
    sampleSize: newSampleSize,
    sharpeRatio: round(newSharpeRatio, 4),
    maxDrawdown: 0, // Will be calculated from full trade history
  });
}

/**
 * Get model selection confidence
 */
export function getModelSelectionConfidence(
  selection: ModelSelection | null,
): number {
  if (!selection) {
    return 0;
  }

  return selection.confidence;
}

/**
 * Check if model should be switched
 */
export function shouldSwitchModel(
  currentModelId: string,
  newSelection: ModelSelection | null,
  minImprovement: number = 0.05,
): boolean {
  if (!newSelection) {
    return false;
  }

  if (currentModelId === newSelection.modelId) {
    return false;
  }

  // Check if new model has significantly better performance
  const improvement = newSelection.winRate - 0.5; // Baseline

  return improvement >= minImprovement && newSelection.confidence > 0.5;
}
