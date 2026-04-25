import { storage } from "./storage";
import {
  buildCalibrationReport,
  buildSignalLabelQualitySummary,
  summarizeHistoricalMlPerformance,
} from "./ml/model-training";
import { summarizeShadowEvaluations } from "./ml/shadow-evaluation";
import { resolveEffectiveUserTuningSettings } from "./tuning-config";

async function buildShadowSummaryPayload(userId = 1) {
  const [resolvedTradeEvaluations, signalEvaluations, runtimeConfig] = await Promise.all([
    storage.getResolvedShadowEvaluations(150, userId),
    storage.getRecentShadowEvaluations(250, userId),
    storage.getMlRuntimeConfig(userId),
  ]);
  return summarizeShadowEvaluations({
    resolvedTradeEvaluations,
    signalEvaluations,
    runtimeConfig,
  });
}

export async function buildDashboardMlPayload(userId: number) {
  const [recentClosedTrades, latestMlModel, shadowSummary, mlReadinessStats, signalLearningStats, userTuningRow] =
    await Promise.all([
      storage.getRecentClosedTrades(2000, userId),
      storage.getLatestMlModel(userId),
      buildShadowSummaryPayload(userId),
      storage.getMLReadinessStats(userId),
      storage.getSignalLearningStats(userId),
      storage.getUserTuningConfig(userId),
    ]);

  const mlTrainingTrades = recentClosedTrades.slice(0, 500);
  const effectiveTuning = resolveEffectiveUserTuningSettings(userTuningRow?.settingsJson);
  const signalLabelQuality = buildSignalLabelQualitySummary({
    totalResolved: signalLearningStats.resolvedSignals,
    correctSignals: signalLearningStats.correctSignals,
    incorrectSignals: signalLearningStats.incorrectSignals,
    neutralSignals: signalLearningStats.neutralSignals,
    neutralBand: effectiveTuning.signalNeutralBand,
    labelHorizon: effectiveTuning.signalLabelHorizonMinutes,
  });

  return {
    mlSummary: summarizeHistoricalMlPerformance(mlTrainingTrades, undefined, {
      readinessStats: mlReadinessStats,
      signalLabelQuality,
    }),
    mlTrainingReport: buildCalibrationReport(mlTrainingTrades, latestMlModel),
    shadowSummary,
  };
}
