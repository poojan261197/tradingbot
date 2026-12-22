import type { Express, Request } from "express";
import { type Server } from "http";
import { z } from "zod";
import { spawn } from "child_process";
import { join } from "path";
import { CHART_PAGE_SYMBOLS } from "@shared/chart-symbols";
import { DEFAULT_STOCK_WATCHLIST } from "./default-watchlists";
import { isValidCalendarDayParam, torontoDayUtcRange, torontoTodayYmd } from "@shared/toronto-time";
import { storage } from "./storage";
import { attachChartWebSocket } from "./chart-ws";
import {
  getWatchlistConfig,
} from "./trading-engine";
import {
  getUserEngine,
  getUserEngineSnapshot,
  requestUserEngineSnapshot,
  restartUserEngine,
  resetUserEngineCircuitBreaker,
  startUserEngine,
  stopUserEngine,
  tripUserEngineCircuitBreaker,
} from "./engine-manager";
import {
  backfillTradeFeatures,
  buildSignalLabelQualitySummary,
  trainLogisticModel,
} from "./ml/model-training";
import {
  buildSignalLearningSummary,
  buildSignalReplayDetail,
  buildSignalReplayPage,
  labelPendingSignalOutcomes,
  trainSignalOpportunityModel,
} from "./ml/signal-learning";
import {
  getKronosHealth,
  readKronosConfigFromEnv,
  requestKronosCheck,
} from "./ml/kronos-client";
import { buildSignalShadowReport } from "./ml/signal-shadow-report";
import { buildSignalGateRecommendationReport } from "./ml/signal-gate-recommendations";
import { getSignalShadowScheduler } from "./ml/signal-shadow-scheduler";
import { runShadowEvaluationMaintenance } from "./ml/shadow-evaluation-maintenance";
import { getPublicContextScheduler } from "./research/public-context-scheduler";
import { getRaynerForwardObserverScheduler } from "./research/rayner-forward-observer-scheduler";
import { getLatestPaperSandbox } from "./research/rayner-paper-sandbox";
import { getPaperBenchmarkState } from "./research/alpaca-paper-benchmark";
import { summarizeShadowEvaluations } from "./ml/shadow-evaluation";
import { buildDashboardMlPayload } from "./dashboard-ml-summary";
import { buildAttributionReport } from "./analytics/strategy-attribution";
import {
  buildDailyReport,
  buildDailyPnLSeries,
  buildPerformanceSummary,
  buildRollingWinRateSeries,
  buildStrategyBreakdown,
  buildTradeLogPage,
  collectTradeDateKeys,
} from "./analytics/performance";
import {
  generateWeightRecommendations,
  normalizeCurrentRegime,
  normalizeWeights,
  sumWeights,
} from "./analytics/weight-recommender";
import { getRSRankings } from "./market/relative-strength";
import {
  describeTripReason,
  validateManualResetAllowed,
  type CircuitBreakerConfig,
} from "./risk/circuit-breaker";
import {
  computeKellySizing,
  resolveSectorForSymbol,
  summarizePortfolioCorrelation,
  summarizeSectorExposure,
} from "./risk/portfolio-risk";
import * as alpaca from "./alpaca-client";
import { getMarketDataStreamHealth } from "./alpaca-market-stream";
import {
  getBatchSentiment,
  getSymbolSentiment,
  isSentimentAligned,
  type SentimentResult,
} from "./sentiment/sentiment-scorer";
import { getMarketIntelligenceSnapshot } from "./data/market-intelligence";
import {
  getCanadaPaperSummary,
  runCanadaPaperCycle,
} from "./canada/canada-paper-trading";
import {
  getNewsApiKeyHint,
  getSentimentBatchDelayMs,
  getSentimentBatchSize,
  isNewsApiConfigured,
  sleep,
} from "./sentiment/news-aggregator";
import {
  clearSessionCookie,
  createSessionExpiry,
  generateSessionToken,
  requireAuth,
  setSessionCookie,
  verifyPassword,
} from "./auth/auth";
import {
  getDefaultUserTuningSettings,
  parseStoredUserTuningSettings,
  resolveEffectiveUserTuningSettings,
  serializeUserTuningSettings,
  userTuningSettingsSchema,
} from "./tuning-config";
import { evaluateLiveReadiness } from "./backtest/readiness-evaluator";
import { startBacktestRun, startWalkForwardRun, getBacktestJobStatus } from "./backtest/run-manager";
import { generateTrainingDataFromRun } from "./backtest/training-generator";
import { getBacktestAutomationStatus, queueBacktestAutomation, stopBacktestAutomation } from "./backtest/auto-runner";
import type { BacktestConfig, BacktestRunKind } from "./backtest/types";
import { runTournamentFromBacktestRun } from "./research/tournament-runner";
import {
  activatePaperStrategy,
  PaperActivationError,
  transitionPaperActivation,
} from "./research/paper-activation";
import {
  backfillAlpacaResearchBars,
  ResearchBackfillError,
  RESEARCH_BAR_TIMEFRAMES,
} from "./research/bar-backfill";
import {
  backfillFredMacroSnapshots,
  MacroBackfillError,
} from "./research/macro-backfill";
import {
  backfillResearchEvents,
  EventBackfillError,
} from "./research/event-backfill";
import {
  backfillPublicContext,
  PUBLIC_CONTEXT_SOURCES,
  PublicContextBackfillError,
} from "./research/public-context-backfill";
import {
  getActivePaperValidationSnapshot,
  getPaperValidationHistory,
  runPaperOutcomeValidation,
} from "./research/paper-outcome-drift";
import {
  executionCostReportForUi,
  readExecutionCostModelConfigFromEnv,
  rebuildPaperExecutionCostProfiles,
} from "./research/execution-cost-model";
import {
  latestOrderTelemetrySnapshot,
  rebuildOrderTelemetryFromBroker,
} from "./research/order-telemetry";
import {
  getLatestPaperPortfolioAllocationReport,
  runPaperPortfolioAllocation,
} from "./research/portfolio-allocation";
import {
  getLatestLiveReadinessReport,
  runLiveReadinessReport,
} from "./research/live-readiness";
import {
  getLatestDailyResearchReport,
  runDailyResearchReport,
} from "./research/daily-report";
import {
  getLatestDataQualityReport,
  runDataQualityReport,
} from "./research/data-quality";
import {
  evaluateStrategyPerformance,
} from "./research/strategy-evaluator";
import {
  buildCurrentResearchMarketRegime,
} from "./research/regime-detector";
import { DEFAULT_RESEARCH_STOCK_UNIVERSE } from "./research/research-universe";
import {
  buildResearchPipelineStatus,
} from "./research/pipeline-status";
import {
  assertCandidateStrategy,
  buildStrategyPipeline,
  missingDataForStrategy,
  type CandidateStrategyName,
  type StrategyPipelineStatus,
} from "./research/strategy-pipeline";
import {
  buildEvidenceExportBundle,
  renderEvidenceBundleMarkdown,
} from "./research/evidence-export";
import {
  buildCandidateLeaderboard,
  buildEvidenceDiffReport,
} from "./research/evidence-diff";
import {
  runResearchCleanup,
} from "./research/cleanup";
import {
  buildPreRestartCheckReport,
} from "./ops/pre-restart-check";
import {
  getScheduledEngineMaintenanceState,
  runScheduledEngineMaintenanceNow,
} from "./ops/scheduled-engine-maintenance";
import {
  serializeSweepRun,
  SweepError,
} from "./research/sweep-runner";
import {
  buildSweepResponse,
  normalizeSweepStartError,
  sweepJobManager,
  SweepJobError,
} from "./research/sweep-job-manager";
import { NIM_MODELS, nimClient } from "./nim/nim-client";
import { generateNimFeatures, getNimFeatureCacheStats } from "./nim/nim-feature-generator";
import {
  runStrategyResearchCouncil,
  strategyResearchCouncilInputSchema,
} from "./nim/strategy-research-council";
import {
  CouncilReviewError,
  getLatestStrategyCouncilReview,
  getStrategyCouncilProviderStatus,
  listStrategyCouncilReviews,
  runOrGetStrategyCouncilReview,
  strategyCouncilReviewRequestSchema,
} from "./nim/strategy-research-council-review";

const loginBodySchema = z.object({
  username: z.string().trim().min(1),
  password: z.string().min(8),
});

const alpacaCredsBodySchema = z.object({
  apiKeyId: z.string().trim().min(8, "API key ID is too short"),
  apiSecretKey: z.string().trim().min(8, "API secret is too short"),
});

const mlBackfillBodySchema = z.object({
  dryRun: z.boolean(),
  limit: z.number().int().positive().max(1000).optional(),
  strategyFilter: z.string().trim().optional(),
});

const mlTrainBodySchema = z.object({
  persist: z.boolean().optional(),
  backtestRunId: z.number().int().positive().optional(),
});

const kronosBarSchema = z.object({
  t: z.string().trim().min(1),
  o: z.number().finite().positive(),
  h: z.number().finite().positive(),
  l: z.number().finite().positive(),
  c: z.number().finite().positive(),
  v: z.number().finite().nonnegative().optional().default(0),
});

const kronosCheckBodySchema = z.object({
  symbol: z.string().trim().min(1),
  assetType: z.enum(["stock", "crypto"]),
  timeframe: z.enum(["5Min", "1Day"]),
  signalDirection: z.enum(["bullish", "bearish"]),
  referencePrice: z.number().finite().positive(),
  bars: z.array(kronosBarSchema).min(2).max(2048),
  predLen: z.number().int().positive().max(500),
  sampleCount: z.number().int().positive().max(20),
});

const signalOutcomeBackfillBodySchema = z.object({
  limit: z.number().int().positive().max(5000).optional(),
  actionableOnly: z.boolean().optional(),
  statuses: z.array(z.string().trim().min(1).max(64)).max(20).optional(),
  strategies: z.array(z.string().trim().min(1).max(64)).max(20).optional(),
});

const signalShadowReportBodySchema = z.object({
  limit: z.number().int().positive().max(50_000).optional(),
  backfillLimit: z.number().int().min(0).max(5000).optional(),
  actionableOnly: z.boolean().optional(),
  statuses: z.array(z.string().trim().min(1).max(64)).max(20).optional(),
  strategies: z.array(z.string().trim().min(1).max(64)).max(20).optional(),
});

const shadowEvaluationMaintenanceBodySchema = z.object({
  apply: z.boolean().optional(),
  confirmationText: z.string().trim().optional(),
  generatedAt: z.string().datetime().optional(),
  retentionDays: z.number().int().min(7).max(3650).optional(),
  batchLimit: z.number().int().min(1).max(500).optional(),
});

const signalGateRecommendationQuerySchema = z.object({
  limit: z.coerce.number().int().positive().max(50_000).optional(),
  minClearSamples: z.coerce.number().int().positive().max(500).optional(),
});

const signalGateRecommendationActionBodySchema = z.object({
  limit: z.number().int().positive().max(50_000).optional(),
  minClearSamples: z.number().int().positive().max(500).optional(),
  symbols: z.union([
    z.string().trim().min(1),
    z.array(z.string().trim().min(1)).min(1),
  ]).optional(),
  start: z.string().trim().min(1).optional(),
  end: z.string().trim().min(1).optional(),
});

const signalModelTrainBodySchema = z.object({
  persist: z.boolean().optional(),
});

const canadaRunBodySchema = z.object({
  forceRefresh: z.boolean().optional(),
});

const nimTestBodySchema = z.object({
  symbol: z.string().trim().min(1).max(16),
});

const mlPromoteBodySchema = z.object({
  modelId: z.string().trim().optional(),
  modelVersion: z.string().trim().optional(),
  walkForwardRunId: z.number().int().positive().optional(),
  winRate: z.number().min(0).max(1).optional(),
  profitFactor: z.number().min(0).optional(),
  maxDrawdown: z.number().min(0).optional(),
});

async function resolvePromotionMetrics(params: {
  userId: number;
  walkForwardRunId?: number;
  winRate?: number;
  profitFactor?: number;
  maxDrawdown?: number;
}): Promise<{
  walkForwardRunId: number | null;
  winRate: number | null;
  profitFactor: number | null;
  maxDrawdown: number | null;
}> {
  const provided = {
    walkForwardRunId: params.walkForwardRunId ?? null,
    winRate: params.winRate ?? null,
    profitFactor: params.profitFactor ?? null,
    maxDrawdown: params.maxDrawdown ?? null,
  };
  if (
    params.walkForwardRunId == null ||
    (provided.winRate != null && provided.profitFactor != null && provided.maxDrawdown != null)
  ) {
    return provided;
  }

  const run = await storage.getBacktestRun(params.walkForwardRunId, params.userId);
  const result = parseJsonColumn(run?.resultJson) as any;
  const summary = result?.aggregateTestResult?.summary ?? result?.summary ?? parseJsonColumn(run?.summaryJson);
  return {
    walkForwardRunId: params.walkForwardRunId,
    winRate: provided.winRate ?? nullableNumber(summary?.winRate),
    profitFactor: provided.profitFactor ?? nullableNumber(summary?.profitFactor),
    maxDrawdown:
      provided.maxDrawdown ??
      nullableNumber(summary?.maxDrawdownPct) ??
      nullableNumber(summary?.maxDrawdown),
  };
}

function nullableNumber(value: unknown): number | null {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? numberValue : null;
}

const circuitBreakerManualBodySchema = z.object({
  reason: z.string().trim().optional(),
});

const weightApplyBodySchema = z.object({
  strategy: z.string().trim().min(1),
  recommendedWeight: z.number().min(0.01).max(1),
  recommendationId: z.string().trim().min(1),
  days: z.number().int().positive().max(365).optional(),
});

const weightDismissBodySchema = z.object({
  strategy: z.string().trim().min(1),
  recommendationId: z.string().trim().min(1),
  days: z.number().int().positive().max(365).optional(),
});

const backtestConfigSchema = z.object({
  symbols: z.array(z.string().trim().min(1)).min(1).max(100),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  strategies: z.array(z.enum(["momentum", "mean_reversion", "mean_reversion_long", "sentiment", "options", "rayner_rsi_pullback", "relative_strength_rotation", "opening_range_breakout", "vix_mean_reversion", "trend_following_pullback", "qqe_ssl_hybrid", "ibs_mean_reversion", "rsi2_mean_reversion", "cumulative_rsi2_mean_reversion", "connors_3day_low", "month_turn_spy"])).min(1),
  useLatestModel: z.boolean().optional(),
  mlThreshold: z.number().min(0).max(1).optional(),
  strategyMlThresholds: z.object({
    momentum: z.number().min(0).max(1).optional(),
    mean_reversion: z.number().min(0).max(1).optional(),
    sentiment: z.number().min(0).max(1).optional(),
    options: z.number().min(0).max(1).optional(),
    rayner_rsi_pullback: z.number().min(0).max(1).optional(),
    relative_strength_rotation: z.number().min(0).max(1).optional(),
    opening_range_breakout: z.number().min(0).max(1).optional(),
    vix_mean_reversion: z.number().min(0).max(1).optional(),
    trend_following_pullback: z.number().min(0).max(1).optional(),
    qqe_ssl_hybrid: z.number().min(0).max(1).optional(),
  }).optional(),
  minSignalStrength: z.number().min(0).max(1).optional(),
  slippagePct: z.number().min(0).max(0.1),
  commissionPerTrade: z.number().min(0).max(1000),
  initialCapital: z.number().min(1000).max(10_000_000),
  maxOpenTrades: z.number().int().min(1).max(100),
  stopLossPct: z.number().min(0.001).max(0.5),
  takeProfitPct: z.number().min(0.001).max(1),
  marketHoursOnly: z.boolean().optional(),
  avoidOpenCloseMinutes: z.number().int().min(0).max(120).optional(),
  stockEntryCutoffHourEt: z.number().int().min(0).max(23).optional(),
  stockEntryCutoffMinuteEt: z.number().int().min(0).max(59).optional(),
  minBarDollarVolume: z.number().min(0).max(1_000_000_000).optional(),
  minAverageDailyDollarVolume: z.number().min(0).max(100_000_000_000).optional(),
  maxParticipationPct: z.number().min(0.0001).max(1).optional(),
  volumeSlippageFactor: z.number().min(0).max(0.1).optional(),
  excludeHighVolatilityRegimes: z.boolean().optional(),
  excludeBearishRegimes: z.boolean().optional(),
  allowedRegimeTypes: z.array(z.enum(["trending", "ranging", "uncertain"])).optional(),
  allowedRegimeTrends: z.array(z.enum(["bullish", "bearish", "sideways"])).optional(),
  allowedRegimeVolatilities: z.array(z.enum(["high", "normal", "low"])).optional(),
  raynerEntryRsi: z.number().min(1).max(99).optional(),
  raynerExitRsi: z.number().min(1).max(99).optional(),
  raynerMaxHoldDays: z.number().int().min(1).max(60).optional(),
  relativeStrengthLookbackDays: z.number().int().min(10).max(120).optional(),
  relativeStrengthRankPercentile: z.number().min(0.01).max(0.5).optional(),
  relativeStrengthMaxFiveDayRunupPct: z.number().min(0.01).max(0.5).optional(),
  relativeStrengthMarketFilter: z.enum(["spy_above_20ma", "spy_above_50ma"]).optional(),
  relativeStrengthMaxHoldDays: z.number().int().min(1).max(60).optional(),
  openingRangeVolumeMultiplier: z.number().min(1).max(10).optional(),
  openingRangeMaxWidthPct: z.number().min(0.001).max(0.1).optional(),
  openingRangeTargetMultiple: z.number().min(0.5).max(10).optional(),
  openingRangeRiskPerTradePct: z.number().min(0.0001).max(0.02).optional(),
  vixRise3dPctMin: z.number().min(0.05).max(1).optional(),
  vixLevelMin: z.number().min(10).max(100).optional(),
  vixStopRisePct: z.number().min(0.01).max(0.5).optional(),
  vixMaxHoldDays: z.number().int().min(1).max(30).optional(),
  vixMaxAccountPct: z.number().min(0.001).max(0.02).optional(),
  trendAdxMin: z.number().min(10).max(100).optional(),
  trendPullbackLookbackDays: z.number().int().min(3).max(30).optional(),
  trendMaxHoldDays: z.number().int().min(5).max(90).optional(),
  trendRiskPerTradePct: z.number().min(0.001).max(0.02).optional(),
  trendRewardRisk: z.number().min(1).max(5).optional(),
  hybridAtrStopMultiple: z.number().min(0.5).max(5).optional(),
  hybridMaxHoldDays: z.number().int().min(1).max(60).optional(),
  hybridRiskPerTradePct: z.number().min(0.001).max(0.02).optional(),
  hybridTimeframe: z.enum(["1Day", "5Min", "1Min"]).optional(),
  hybridEntryOnSignalEdge: z.boolean().optional(),
  ibsEntryThreshold: z.number().min(0.01).max(0.49).optional(),
  ibsExitThreshold: z.number().min(0.51).max(0.99).optional(),
  trendExitOnIbs: z.boolean().optional(),
});

const candidateBacktestBodySchema = z.object({
  strategy: z.string().trim().min(1).optional(),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  symbols: z.array(z.string().trim().min(1)).min(1).max(200).optional(),
  config: z.record(z.string(), z.unknown()).optional(),
});

const relativeStrengthBacktestBodySchema = z.object({
  strategy: z.literal("relative_strength_rotation"),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  symbols: z.array(z.string().trim().min(1)).min(1).max(200),
  config: z.record(z.string(), z.unknown()).optional(),
});

const openingRangeBreakoutBacktestBodySchema = z.object({
  strategy: z.literal("opening_range_breakout"),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  symbols: z.array(z.string().trim().min(1)).min(1).max(200),
  config: z.record(z.string(), z.unknown()).optional(),
});

const vixMeanReversionBacktestBodySchema = z.object({
  strategy: z.literal("vix_mean_reversion"),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  config: z.record(z.string(), z.unknown()).optional(),
});

const walkForwardConfigSchema = z.object({
  totalStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  totalEndDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  trainWindowDays: z.number().int().min(10).max(1000),
  testWindowDays: z.number().int().min(5).max(365),
  stepDays: z.number().int().min(1).max(365),
});

const walkForwardBodySchema = z.object({
  backtestConfig: backtestConfigSchema,
  walkForwardConfig: walkForwardConfigSchema,
});

const promotionGatesBodySchema = z.object({
  minTrades: z.number().int().nonnegative().optional(),
  minWinRate: z.number().min(0).max(1).optional(),
  minProfitFactor: z.number().nonnegative().optional(),
  minExpectancy: z.number().optional(),
  maxDrawdownPct: z.number().min(0).max(1).optional(),
  minPositiveFoldRatio: z.number().min(0).max(1).optional(),
  minPositiveFolds: z.number().int().nonnegative().optional(),
  maxPaperBacktestDriftPct: z.number().min(0).optional(),
  rejectNegativeRiskOff: z.boolean().optional(),
  maxMacroProfitConcentrationPct: z.number().min(0).max(1).optional(),
  minMacroRegimeExpectancy: z.number().optional(),
  minMacroRegimeProfitFactor: z.number().nonnegative().optional(),
  requireAllowedMacroRegime: z.boolean().optional(),
  minEarningsWindowExpectancy: z.number().optional(),
  maxMajorEventDayLoss: z.number().nonnegative().optional(),
  avoidEarningsWindow: z.boolean().optional(),
  allowedEventRiskLevels: z.array(z.enum(["none", "low", "medium", "high"])).optional(),
  maxCalibratedSlippageBps: z.number().nonnegative().optional(),
  rejectStaticCostFallback: z.boolean().optional(),
  requirePositiveExpectancyAfterCosts: z.boolean().optional(),
});

const tournamentRunBodySchema = z.object({
  runId: z.number().int().positive(),
  name: z.string().trim().min(1).max(160).optional(),
  gates: promotionGatesBodySchema.optional(),
  persistExperiments: z.boolean().optional(),
});

const researchBackfillBarsBodySchema = z.object({
  symbols: z.union([
    z.string().trim().min(1),
    z.array(z.string().trim().min(1)).min(1),
  ]),
  timeframe: z.enum(RESEARCH_BAR_TIMEFRAMES),
  start: z.string().trim().min(1),
  end: z.string().trim().min(1),
  source: z.literal("alpaca").optional(),
  failFast: z.boolean().optional(),
});

const researchBackfillMacroBodySchema = z.object({
  start: z.string().trim().min(1),
  end: z.string().trim().min(1),
  source: z.literal("fred").optional(),
});

const researchBackfillEventsBodySchema = z.object({
  symbols: z.union([
    z.string().trim().min(1),
    z.array(z.string().trim().min(1)).min(1),
  ]).optional(),
  start: z.string().trim().min(1),
  end: z.string().trim().min(1),
  sources: z.array(z.enum(["finnhub", "fmp", "manual"])).optional(),
});

const researchPublicContextBodySchema = z.object({
  start: z.string().trim().min(1),
  end: z.string().trim().min(1),
  sources: z.array(z.enum(PUBLIC_CONTEXT_SOURCES)).optional(),
  symbols: z.union([z.string(), z.array(z.string())]).optional(),
  gdeltQuery: z.string().trim().max(500).optional(),
  alfredSeries: z.array(z.string().trim().min(1)).max(50).optional(),
  cftcMarkets: z.array(z.string().trim().min(1)).max(100).optional(),
});

const executionCostsRebuildBodySchema = z.object({
  generatedAt: z.string().trim().min(1).optional(),
});

const orderTelemetryRebuildBodySchema = z.object({
  limit: z.number().int().positive().max(500).optional(),
  generatedAt: z.string().trim().min(1).optional(),
});

const paperValidationRunBodySchema = z.object({
  activationId: z.number().int().positive().optional(),
  gates: z.object({
    minPaperTrades: z.number().int().nonnegative().optional(),
    maxExpectancyDriftPct: z.number().nonnegative().optional(),
    maxPaperDrawdownPct: z.number().min(0).max(1).optional(),
    minPaperProfitFactor: z.number().nonnegative().optional(),
    rejectWorseRiskOff: z.boolean().optional(),
    rejectWorseMajorEventDay: z.boolean().optional(),
    quarantine: z.boolean().optional(),
  }).optional(),
});

const portfolioAllocationRunBodySchema = z.object({
  mode: z.enum(["equal_weight", "expectancy_weighted", "inverse_drawdown_weighted", "capped_kelly"]).optional(),
  generatedAt: z.string().trim().min(1).optional(),
  caps: z.object({
    maxWeightPerStrategy: z.number().min(0.01).max(1).optional(),
    maxSymbolExposure: z.number().min(0.01).max(1).optional(),
    maxTotalDrawdownPct: z.number().min(0).max(1).optional(),
    maxCorrelatedAllocation: z.number().min(0.01).max(1).optional(),
    maxMacroConcentration: z.number().min(0.01).max(1).optional(),
    maxEventConcentration: z.number().min(0.01).max(1).optional(),
    correlationThreshold: z.number().min(0).max(1).optional(),
  }).optional(),
});

const liveReadinessRunBodySchema = z.object({
  activationId: z.number().int().positive().optional(),
  generatedAt: z.string().trim().min(1).optional(),
  gates: z.object({
    minPaperTrades: z.number().int().nonnegative().optional(),
    minExecutionCostSamples: z.number().int().nonnegative().optional(),
    minTelemetrySamples: z.number().int().nonnegative().optional(),
    requireTelemetry: z.boolean().optional(),
    requirePortfolioApproval: z.boolean().optional(),
  }).optional(),
});

const dailyResearchReportRunBodySchema = z.object({
  generatedAt: z.string().trim().min(1).optional(),
  orderFetchLimit: z.number().int().positive().max(500).optional(),
  rebuildOrderTelemetry: z.boolean().optional(),
  signalOutcomeBackfillLimit: z.number().int().min(0).max(5000).optional(),
});

const dataQualityRunBodySchema = z.object({
  symbols: z.union([
    z.string().trim().min(1),
    z.array(z.string().trim().min(1)).min(1),
  ]).optional(),
  timeframe: z.string().trim().min(1).optional(),
  source: z.string().trim().min(1).optional(),
  startIso: z.string().trim().min(1).optional(),
  endIso: z.string().trim().min(1).optional(),
  asOfIso: z.string().trim().min(1).optional(),
  maxBarStalenessMinutes: z.number().positive().optional(),
  maxMacroStalenessDays: z.number().positive().optional(),
  maxExecutionCostProfileAgeDays: z.number().positive().optional(),
  maxOrderTelemetryAgeDays: z.number().positive().optional(),
  maxPriceJumpPct: z.number().positive().max(10).optional(),
});

const researchCleanupBodySchema = z.object({
  dryRun: z.boolean().optional(),
  apply: z.boolean().optional(),
  archive: z.boolean().optional(),
  generatedAt: z.string().trim().min(1).optional(),
  confirmationText: z.string().trim().optional(),
  policy: z.object({
    dailyReportsDays: z.number().int().nonnegative().optional(),
    dataQualityReportsDays: z.number().int().nonnegative().optional(),
    liveReadinessReportsDays: z.number().int().nonnegative().optional(),
    paperValidationReportsDays: z.number().int().nonnegative().optional(),
    executionCostProfilesDays: z.number().int().nonnegative().optional(),
    orderTelemetryDays: z.number().int().nonnegative().optional(),
    sweepRunsDays: z.number().int().nonnegative().optional(),
    tournamentRunsDays: z.number().int().nonnegative().optional(),
    evidenceExportFilesDays: z.number().int().nonnegative().optional(),
    keepMinimumPerType: z.number().int().nonnegative().optional(),
    archiveBeforeDelete: z.boolean().optional(),
    archiveDir: z.string().trim().min(1).optional(),
    exportDir: z.string().trim().min(1).optional(),
  }).optional(),
});

const researchSweepBodySchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  strategy: z.enum(["momentum", "mean_reversion", "mean_reversion_long", "sentiment", "options", "rayner_rsi_pullback"]),
  symbols: z.union([
    z.string().trim().min(1),
    z.array(z.string().trim().min(1)).min(1),
  ]),
  start: z.string().trim().min(1),
  end: z.string().trim().min(1),
  grid: z.record(z.array(z.union([z.number(), z.boolean()])).min(1)).optional(),
  preset: z.enum(["small", "momentum_basic", "mean_reversion_guarded", "mean_reversion_long_guarded", "rayner_rsi_pullback"]).optional(),
  maxVariants: z.number().int().positive().max(50).optional(),
  gates: promotionGatesBodySchema.optional(),
});

const generateTrainingDataBodySchema = z.object({
  runId: z.number().int().positive(),
  opts: z.object({
    source: z.literal("backtest"),
    markAsBackfill: z.boolean(),
    minHoldBars: z.number().int().min(1).max(500),
    qualityThreshold: z.enum(["high", "medium", "low"]),
  }),
});

const LOGIN_RATE_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_RATE_LIMIT = 5;
const loginAttemptsByIp = new Map<string, number[]>();
const DASHBOARD_CACHE_TTL_MS = 60_000;
const DASHBOARD_BROKER_TIMEOUT_MS = 2_000;
const SIGNAL_HEALTH_CACHE_STALE_MS = 30_000;
const SENTIMENT_ROUTE_CACHE_TTL_MS = 60_000;
const SENTIMENT_ROUTE_STALE_MS = 15 * 60 * 1000;

type TimedRouteCache<T> = {
  expiresAt: number;
  value?: T;
  promise?: Promise<T>;
};

const dashboardRouteCache = new Map<string, TimedRouteCache<any>>();
const sentimentRouteCache = new Map<string, TimedRouteCache<Record<string, SentimentResult>>>();
const sentimentRefreshInFlight = new Map<string, Promise<void>>();

function userRouteCacheKey(userId: number, suffix = ""): string {
  return suffix ? `${userId}:${suffix}` : String(userId);
}

function clearUserRouteCaches(userId: number): void {
  const prefix = `${userId}:`;
  for (const key of Array.from(dashboardRouteCache.keys())) {
    if (key.startsWith(prefix)) {
      dashboardRouteCache.delete(key);
    }
  }
  for (const key of Array.from(sentimentRouteCache.keys())) {
    if (key.startsWith(prefix)) {
      sentimentRouteCache.delete(key);
    }
  }
}

function refreshMlDashboardCache(userId: number, source: string): void {
  void buildDashboardMlPayload(userId)
    .then((payload) => storage.setMlSummaryCache(userId, JSON.stringify(payload)))
    .catch((error) => {
      console.warn(`[ML CACHE] Refresh after ${source} failed for userId=${userId}: ${error instanceof Error ? error.message : String(error)}`);
    });
}

async function getDashboardMlPayloadFromCache(userId: number): Promise<{ payload: any; cached: boolean; cachedAt: string }> {
  const cached = await storage.getMlSummaryCache(userId);
  if (cached) {
    try {
      return {
        payload: JSON.parse(cached.payload),
        cached: true,
        cachedAt: cached.computedAt,
      };
    } catch (error) {
      console.warn(`[dashboard/ml] Ignoring unreadable cache for userId=${userId}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  const payload = await buildDashboardMlPayload(userId);
  const cachedAt = new Date().toISOString();
  await storage.setMlSummaryCache(userId, JSON.stringify(payload));
  return { payload, cached: false, cachedAt };
}

async function getCachedRouteValue<T>(
  cache: Map<string, TimedRouteCache<T>>,
  key: string,
  ttlMs: number,
  loader: () => Promise<T>,
): Promise<T> {
  const now = Date.now();
  const current = cache.get(key);
  if (current?.value !== undefined && current.expiresAt > now) {
    return current.value;
  }
  if (current?.promise) {
    return current.promise;
  }

  const promise = loader()
    .then((value) => {
      cache.set(key, {
        value,
        expiresAt: Date.now() + ttlMs,
      });
      return value;
    })
    .catch((error) => {
      cache.delete(key);
      throw error;
    });

  cache.set(key, {
    expiresAt: now + ttlMs,
    promise,
  });
  return promise;
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, fallback: T): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function parseSentimentCatalysts(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string").slice(0, 6)
      : [];
  } catch {
    return [];
  }
}

function mapStoredSentimentToResult(row: Awaited<ReturnType<typeof storage.getLatestSentiment>>): SentimentResult | null {
  if (!row) return null;
  return {
    symbol: row.symbol,
    score: row.score,
    confidence: row.confidence,
    articleCount: row.articleCount,
    scoredAt: row.timestamp,
    lastUpdated: row.timestamp,
    direction:
      row.direction === "bullish" || row.direction === "bearish" || row.direction === "neutral"
        ? row.direction
        : "neutral",
    reasoning: row.reasoning ?? "Cached sentiment result",
    catalysts: parseSentimentCatalysts(row.catalysts),
    timeHorizon:
      row.timeHorizon === "intraday" || row.timeHorizon === "swing" || row.timeHorizon === "unclear"
        ? row.timeHorizon
        : "unclear",
    modelUsed:
      row.modelUsed === "claude" ||
      row.modelUsed === "finbert" ||
      row.modelUsed === "ensemble" ||
      row.modelUsed === "nim"
        ? row.modelUsed
        : "keyword",
  };
}

function buildPendingSentiment(symbol: string): SentimentResult {
  const now = new Date().toISOString();
  return {
    symbol,
    score: 0,
    confidence: 0,
    articleCount: 0,
    scoredAt: now,
    lastUpdated: now,
    direction: "neutral",
    reasoning: "Sentiment refresh pending",
    catalysts: [],
    timeHorizon: "unclear",
    modelUsed: "keyword",
    fallbackReason: "pending_refresh",
  };
}

async function refreshSentimentBatch(symbols: string[], userId: number): Promise<void> {
  const batchSize = getSentimentBatchSize();
  const delayMs = getSentimentBatchDelayMs();
  for (let index = 0; index < symbols.length; index += batchSize) {
    const batch = symbols.slice(index, index + batchSize);
    await Promise.all(
      batch.map((symbol) => {
        const cacheKey = `${userId}:${symbol}`;
        const promise = getSymbolSentiment(symbol, userId, { forceRefresh: true })
          .catch((error) => {
            console.warn(`[sentiment/refresh] ${symbol}: ${error instanceof Error ? error.message : String(error)}`);
          })
          .finally(() => {
            sentimentRefreshInFlight.delete(cacheKey);
          });
        sentimentRefreshInFlight.set(cacheKey, promise.then(() => void 0));
        return promise;
      }),
    );
    if (index + batchSize < symbols.length && delayMs > 0) {
      await sleep(delayMs);
    }
  }
}

function queueSentimentRefresh(symbols: string[], userId: number): void {
  const normalized = Array.from(new Set(symbols.map((symbol) => symbol.trim().toUpperCase()).filter(Boolean)));
  const refreshTargets = normalized.filter((symbol) => !sentimentRefreshInFlight.has(`${userId}:${symbol}`));
  if (refreshTargets.length === 0) return;
  void refreshSentimentBatch(refreshTargets, userId);
}

async function getFastBatchSentiment(symbols: string[], userId: number): Promise<Record<string, SentimentResult>> {
  const normalized = Array.from(new Set(symbols.map((symbol) => symbol.trim().toUpperCase()).filter(Boolean)));
  const storedRows = await Promise.all(normalized.map((symbol) => storage.getLatestSentiment(symbol, userId)));
  const recentCandidateSymbols = new Set(await storage.getRecentCandidateSymbols(userId, 30));
  const now = Date.now();
  const staleSymbols: string[] = [];
  const missingSymbols: string[] = [];
  const results: Record<string, SentimentResult> = {};

  normalized.forEach((symbol, index) => {
    const mapped = mapStoredSentimentToResult(storedRows[index]);
    if (!mapped) {
      results[symbol] = buildPendingSentiment(symbol);
      missingSymbols.push(symbol);
      return;
    }

    results[symbol] = mapped;
    const ageMs = Math.max(0, now - new Date(mapped.scoredAt).getTime());
    if (!Number.isFinite(ageMs) || ageMs > SENTIMENT_ROUTE_STALE_MS) {
      staleSymbols.push(symbol);
    }
  });

  const refreshTargets = Array.from(
    new Set(
      normalized.filter(
        (symbol) =>
          missingSymbols.includes(symbol) ||
          (staleSymbols.includes(symbol) && recentCandidateSymbols.has(symbol)),
      ),
    ),
  );
  if (refreshTargets.length > 0) {
    queueSentimentRefresh(refreshTargets, userId);
  }

  return results;
}

function resolveQueryCalendarDay(queryDay: unknown): string {
  if (typeof queryDay === "string" && isValidCalendarDayParam(queryDay)) {
    return queryDay;
  }
  return torontoTodayYmd();
}

function maskKeyIdPreview(keyId: string): string {
  const k = keyId.trim();
  if (k.length <= 4) return "****";
  return `…${k.slice(-4)}`;
}

function normalizeMlDecision(value: string | null | undefined): "allow" | "block" | "unknown" {
  return value === "allow" || value === "block" ? value : "unknown";
}

function normalizeSignalStatus(
  value: string | null | undefined,
  reason?: string | null,
): "candidate" | "filtered" | "executed" | "execution_blocked" {
  if (value === "filtered" || value === "executed" || value === "execution_blocked") return value;
  if (reason?.startsWith("EXECUTED:")) return "executed";
  if (reason?.startsWith("EXECUTION BLOCKED:")) return "execution_blocked";
  if (reason?.startsWith("FILTERED:")) return "filtered";
  return "candidate";
}

function parsePositiveIntQuery(value: unknown, fallback?: number): number | undefined {
  if (value == null || value === "") return fallback;
  const parsed = parseInt(String(value), 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return parsed;
}

function describeSignalLabelQualityRecommendation(
  recommendation: "label_rate_too_low" | "healthy" | "overtrained",
): string {
  if (recommendation === "label_rate_too_low") {
    return "Label rate too low - tighten the neutral band or shorten the label horizon.";
  }
  if (recommendation === "overtrained") {
    return "Clear label rate is unusually high - verify the neutral band is not too aggressive.";
  }
  return "Signal label rate looks healthy for ongoing training.";
}

function parseDaysQuery(value: unknown): number | "all" {
  if (typeof value === "string" && value.trim().toLowerCase() === "all") return "all";
  const parsed = parsePositiveIntQuery(value);
  if (parsed === 30 || parsed === 90 || parsed === 365) return parsed;
  return "all";
}

function parseSortDirection(value: unknown): "asc" | "desc" {
  return value === "asc" ? "asc" : "desc";
}

function parseTradeSortBy(value: unknown): "entryTime" | "profitLoss" | "holdMinutes" {
  return value === "profitLoss" || value === "holdMinutes" ? value : "entryTime";
}

function parseStrategyWeights(raw: string | null | undefined): Record<string, number> {
  const fallback = {
    momentum: 0.25,
    sentiment: 0.25,
    mean_reversion: 0.25,
    options: 0.25,
  };
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return {
      momentum: Number(parsed.momentum ?? fallback.momentum),
      sentiment: Number(parsed.sentiment ?? fallback.sentiment),
      mean_reversion: Number(parsed.mean_reversion ?? fallback.mean_reversion),
      options: Number(parsed.options ?? fallback.options),
    };
  } catch {
    return fallback;
  }
}

function sumNumeric(values: Array<number | null | undefined>): number {
  const total = values.reduce<number>(
    (acc, value) => acc + (Number.isFinite(Number(value)) ? Number(value) : 0),
    0,
  );
  return Math.round(total * 100) / 100;
}

function safeRatioNumber(numerator: number, denominator: number): number {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0) return 0;
  return numerator / denominator;
}

function buildPnLSummary(trades: Awaited<ReturnType<typeof storage.getTradesForTorontoDay>>) {
  const closed = trades.filter((trade) => trade.status === "closed" && trade.pnl != null);
  const wins = closed.filter((trade) => Number(trade.pnl) > 0);
  const losses = closed.filter((trade) => Number(trade.pnl) < 0);
  const grossProfit = sumNumeric(wins.map((trade) => trade.pnl));
  const grossLossAbs = Math.abs(sumNumeric(losses.map((trade) => trade.pnl)));
  const sortedClosed = [...closed].sort((a, b) => new Date(a.closedAt ?? a.timestamp).getTime() - new Date(b.closedAt ?? b.timestamp).getTime());
  let running = 0;
  let peak = 0;
  let maxDrawdownDollars = 0;
  for (const trade of sortedClosed) {
    running += Number(trade.pnl ?? 0);
    peak = Math.max(peak, running);
    maxDrawdownDollars = Math.max(maxDrawdownDollars, peak - running);
  }

  return {
    totalTrades: trades.length,
    openTrades: trades.filter((trade) => trade.status === "open").length,
    closedTrades: closed.length,
    wins: wins.length,
    losses: losses.length,
    winRate: closed.length > 0 ? Math.round((wins.length / closed.length) * 10_000) / 10_000 : null,
    realizedPnl: sumNumeric(closed.map((trade) => trade.pnl)),
    grossProfit,
    grossLoss: -grossLossAbs,
    profitFactor: grossLossAbs > 0 ? Math.round((grossProfit / grossLossAbs) * 10_000) / 10_000 : null,
    maxDrawdownDollars: Math.round(maxDrawdownDollars * 100) / 100,
  };
}

function buildSignalStatusSummary(signals: Awaited<ReturnType<typeof storage.getSignalsForTorontoDay>>) {
  const emptyStatus = () => ({ total: 0, candidate: 0, executed: 0, filtered: 0, execution_blocked: 0 });
  const summary = {
    total: signals.length,
    stock: emptyStatus(),
    crypto: emptyStatus(),
    byStrategy: {} as Record<string, ReturnType<typeof emptyStatus>>,
    latestSignalAt: signals[0]?.timestamp ?? null,
  };

  for (const signal of signals) {
    const kind = signal.symbol.includes("/") || signal.symbol.endsWith("USD") ? "crypto" : "stock";
    const status = normalizeSignalStatus(signal.status, signal.reason);
    summary[kind].total += 1;
    summary[kind][status] += 1;
    const strategySummary = summary.byStrategy[signal.strategy] ?? emptyStatus();
    strategySummary.total += 1;
    strategySummary[status] += 1;
    summary.byStrategy[signal.strategy] = strategySummary;
  }

  return summary;
}

function buildShadowValidationSummary(
  rows: Awaited<ReturnType<typeof storage.getRecentShadowEvaluations>>,
  startIso: string,
  endIso: string,
) {
  const dayRows = rows.filter((row) => row.entryTime >= startIso && row.entryTime < endIso);
  const resolvedRows = dayRows.filter((row) => row.outcome != null);
  const disagreements = dayRows.filter((row) => !row.agreedOnDecision);
  const logisticTradeRows = dayRows.filter((row) => row.logisticDecision === "trade" || row.logisticDecision === "allow");
  const logisticSkipRows = dayRows.filter((row) => row.logisticDecision === "skip" || row.logisticDecision === "block");
  const logisticWinRows = resolvedRows.filter(
    (row) => (row.logisticDecision === "trade" || row.logisticDecision === "allow") && row.outcome === "win",
  );
  const logisticResolvedTradeRows = resolvedRows.filter(
    (row) => row.logisticDecision === "trade" || row.logisticDecision === "allow",
  );

  return {
    total: dayRows.length,
    resolved: resolvedRows.length,
    agreementRate: dayRows.length > 0 ? Math.round(((dayRows.length - disagreements.length) / dayRows.length) * 10_000) / 10_000 : null,
    disagreements: disagreements.length,
    logisticTradeVotes: logisticTradeRows.length,
    logisticSkipVotes: logisticSkipRows.length,
    logisticAvgProbability:
      dayRows.length > 0
        ? Math.round(
            safeRatioNumber(
              dayRows.reduce((acc, row) => acc + Number(row.logisticProbability ?? 0), 0),
              dayRows.filter((row) => row.logisticProbability != null).length,
            ) * 10_000,
          ) / 10_000
        : null,
    logisticResolvedTradeWinRate:
      logisticResolvedTradeRows.length > 0
        ? Math.round((logisticWinRows.length / logisticResolvedTradeRows.length) * 10_000) / 10_000
        : null,
    pendingRows: dayRows.length - resolvedRows.length,
  };
}

function buildLiveValidationVerdict(params: {
  engineStatus: "running" | "stopped" | "warming_up" | "error";
  reconciliationStatus: "clean" | "diverged" | "error" | null;
  signalSummary: ReturnType<typeof buildSignalStatusSummary>;
  pnlSummary: ReturnType<typeof buildPnLSummary>;
}) {
  const issues: string[] = [];
  if (params.engineStatus !== "running") issues.push(`engine_status_${params.engineStatus}`);
  if (params.reconciliationStatus && params.reconciliationStatus !== "clean") {
    issues.push(`reconciliation_${params.reconciliationStatus}`);
  }
  if (params.signalSummary.stock.total === 0) issues.push("no_stock_signals");
  if (params.signalSummary.total === 0) issues.push("no_signals");
  if (params.pnlSummary.maxDrawdownDollars > 750) issues.push("drawdown_watch");

  return {
    status: issues.length === 0 ? "healthy" : "watch",
    issues,
    nextAction:
      issues.length === 0
        ? "Continue paper trading and review after close."
        : "Investigate listed issues before changing model or risk settings.",
  };
}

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

async function buildCircuitBreakerPayload(_userId = 1) {
  const tuning = resolveEffectiveUserTuningSettings(
    (await storage.getUserTuningConfig(_userId))?.settingsJson,
  );
  const config: CircuitBreakerConfig = {
    dailyLossPct: tuning.circuitBreakerDailyLossPct,
    dailyLossAmount: tuning.circuitBreakerDailyLossAmount,
    consecutiveLossMinDailyLoss: tuning.circuitBreakerConsecutiveLossMinDailyLoss,
    consecutiveLosses: tuning.circuitBreakerConsecutiveLosses,
    maxManualResetsPerDay: tuning.circuitBreakerMaxManualResetsPerDay,
    cooldownMinutes: tuning.circuitBreakerCooldownMinutes,
    resetCooldownMinutes: tuning.breakerResetCooldownMinutes,
    enabled: tuning.circuitBreakerEnabled,
  };
  const engine = getUserEngine(_userId);
  const runtimeSnapshot = getUserEngineSnapshot(_userId);
  if (!engine.running || !runtimeSnapshot?.circuitBreaker) {
    return {
      status: "inactive",
      tripReason: null,
      tripTime: null,
      resumeTime: null,
      lastResetTime: null,
      dailyStartEquity: null,
      currentEquity: null,
      dailyLossPct: 0,
      consecutiveLosses: 0,
      tradesBlockedToday: 0,
      manualResetsToday: 0,
      updatedAt: new Date().toISOString(),
      displayReason: "Trading engine is not active for this user.",
      config,
      warmup: {
        active: false,
        remainingSeconds: 0,
        startupSync: null,
      },
      resetCooldown: {
        active: false,
        remainingSeconds: 0,
        resumeTime: null,
      },
    };
  }
  const status = runtimeSnapshot.circuitBreaker;
  const entryGuard = runtimeSnapshot.entryGuard;
  const startupWarmupActive = status.status === "active" && entryGuard.status === "warming_up";
  const resetCooldownActive = status.status === "active" && entryGuard.status === "cooldown";
  const mergedStatus = startupWarmupActive
    ? "warming_up"
    : resetCooldownActive
      ? "cooldown"
      : status.status;

  return {
    ...status,
    status: mergedStatus,
    resumeTime:
      startupWarmupActive || resetCooldownActive
        ? entryGuard.resumeTime
        : status.resumeTime,
    displayReason: startupWarmupActive
      ? "Startup safe mode active."
      : resetCooldownActive
        ? entryGuard.reason
        : describeTripReason(status.tripReason, config),
    config,
    warmup: {
      active: startupWarmupActive,
      remainingSeconds: startupWarmupActive ? entryGuard.remainingSeconds : 0,
      startupSync: entryGuard.startupSync,
    },
    resetCooldown: {
      active: resetCooldownActive,
      remainingSeconds: resetCooldownActive ? entryGuard.remainingSeconds : 0,
      resumeTime: resetCooldownActive ? entryGuard.resumeTime : null,
    },
  };
}

async function assertCircuitBreakerResetAllowedForUser(userId: number): Promise<void> {
  const [savedTuning, state] = await Promise.all([
    storage.getUserTuningConfig(userId),
    storage.getCircuitBreakerState(torontoTodayYmd(), userId),
  ]);
  if (!state) return;
  const tuning = resolveEffectiveUserTuningSettings(savedTuning?.settingsJson);
  validateManualResetAllowed(state, {
    dailyLossPct: tuning.circuitBreakerDailyLossPct,
    dailyLossAmount: tuning.circuitBreakerDailyLossAmount,
    maxManualResetsPerDay: tuning.circuitBreakerMaxManualResetsPerDay,
  });
}

function mapDashboardAccountData(alpacaAccount: Awaited<ReturnType<typeof alpaca.getAccount>> | null) {
  return alpacaAccount ? {
    cash: parseFloat(alpacaAccount.cash),
    equity: parseFloat(alpacaAccount.equity),
    lastEquity: parseFloat(alpacaAccount.last_equity),
    buyingPower: parseFloat(alpacaAccount.buying_power),
    portfolioValue: parseFloat(alpacaAccount.portfolio_value),
    longMarketValue: parseFloat(alpacaAccount.long_market_value),
    optionsBuyingPower: parseFloat(alpacaAccount.options_buying_power),
    patternDayTrader: alpacaAccount.pattern_day_trader,
    tradingBlocked: alpacaAccount.trading_blocked,
  } : null;
}

const dashboardCryptoDustMaxMarketValueUsd = Number(process.env.CRYPTO_DUST_MAX_MARKET_VALUE_USD ?? "0.01");
const dashboardCryptoDustCloseNotionalUsd = Number(process.env.CRYPTO_DUST_CLOSE_NOTIONAL_USD ?? "10");
const DASHBOARD_CRYPTO_DUST_MAX_MARKET_VALUE_USD = Math.max(
  Number.isFinite(dashboardCryptoDustMaxMarketValueUsd) ? dashboardCryptoDustMaxMarketValueUsd : 0.01,
  Number.isFinite(dashboardCryptoDustCloseNotionalUsd) ? dashboardCryptoDustCloseNotionalUsd : 10,
);

function isDashboardCryptoDustPosition(position: alpaca.AlpacaPosition): boolean {
  if (position.asset_class !== "crypto") return false;
  const qty = Math.abs(Number.parseFloat(position.qty));
  if (!(qty > 0)) return true;

  const threshold = Number.isFinite(DASHBOARD_CRYPTO_DUST_MAX_MARKET_VALUE_USD)
    ? Math.max(0, DASHBOARD_CRYPTO_DUST_MAX_MARKET_VALUE_USD)
    : 10;
  const marketValue = Math.abs(Number.parseFloat(position.market_value));
  if (Number.isFinite(marketValue) && marketValue > 0) {
    return marketValue <= threshold;
  }

  const costBasis = Math.abs(Number.parseFloat(position.cost_basis));
  if (Number.isFinite(costBasis) && costBasis > 0) {
    return costBasis <= threshold;
  }

  const currentPrice = Math.abs(Number.parseFloat(position.current_price));
  return Number.isFinite(currentPrice) && currentPrice > 0 && qty * currentPrice <= threshold;
}

function applyDashboardAccountToPortfolio(
  portfolio: Awaited<ReturnType<typeof storage.getPortfolio>>,
  accountData: ReturnType<typeof mapDashboardAccountData>,
) {
  return {
    ...portfolio,
    cash: accountData?.cash ?? portfolio.cash,
    totalValue: accountData?.portfolioValue ?? portfolio.totalValue,
    dailyPnl:
      accountData != null
        ? Math.round((accountData.equity - accountData.lastEquity) * 100) / 100
        : portfolio.dailyPnl,
    totalPnl:
      accountData != null
        ? Math.round((accountData.equity - accountData.lastEquity) * 100) / 100
        : portfolio.totalPnl,
  };
}

async function buildDashboardCorePayload(userId: number, calendarDay: string) {
  const [portfolio, agentReward, circuitBreakerStatus, alpacaAccount, clock] = await Promise.all([
    storage.getPortfolio(userId),
    storage.getAgentReward(userId),
    buildCircuitBreakerPayload(userId),
    withTimeout(alpaca.getAccount(userId).catch(() => null), DASHBOARD_BROKER_TIMEOUT_MS, null),
    withTimeout(alpaca.getMarketClock(userId).catch(() => null), DASHBOARD_BROKER_TIMEOUT_MS, null),
  ]);
  const runtimeSnapshot = getRuntimeSnapshotForUser(userId);
  const accountData = mapDashboardAccountData(alpacaAccount);

  return {
    resolvedCalendarDay: calendarDay,
    portfolio: applyDashboardAccountToPortfolio(portfolio, accountData),
    accountData,
    agentReward,
    circuitBreaker: circuitBreakerStatus,
    marketRegime: runtimeSnapshot?.primaryMarketRegime ?? null,
    marketIntelligence:
      runtimeSnapshot?.marketIntelligence ??
      (await withTimeout(getMarketIntelligenceSnapshot(userId).catch(() => null), 1_000, null)),
    watchlistConfig: runtimeSnapshot?.watchlistConfig ?? getWatchlistConfig(),
    isMarketOpen: clock?.is_open ?? false,
    nextOpen: clock?.next_open ?? null,
    nextClose: clock?.next_close ?? null,
  };
}

async function buildDashboardPositionsPayload(userId: number) {
  const [
    agentReward,
    botOpenTrades,
    recentClosedTrades,
    alpacaPositions,
    alpacaAccount,
    portfolio,
    savedTuning,
  ] = await Promise.all([
    storage.getAgentReward(userId),
    storage.getOpenTrades(userId),
    storage.getRecentClosedTrades(2000, userId),
    withTimeout(alpaca.getPositions(userId).catch(() => []), DASHBOARD_BROKER_TIMEOUT_MS, []),
    withTimeout(alpaca.getAccount(userId).catch(() => null), DASHBOARD_BROKER_TIMEOUT_MS, null),
    storage.getPortfolio(userId),
    storage.getUserTuningConfig(userId),
  ]);

  const visibleAlpacaPositions = alpacaPositions.filter(
    (position) => !isDashboardCryptoDustPosition(position),
  );
  const runtimeSnapshot = getRuntimeSnapshotForUser(userId);
  const marketData = runtimeSnapshot?.marketData ?? { stocks: [], crypto: [] };
  const priceBySymbol = new Map(
    [...marketData.stocks, ...marketData.crypto].map((row) => [row.symbol, row] as const),
  );
  const dynamicExitBySymbol = runtimeSnapshot?.dynamicExitSnapshots ?? {};
  const historicalPriceSeries = runtimeSnapshot?.historicalPriceSeries ?? {};
  const openBotBySymbol = new Map(
    botOpenTrades.map((t) => [t.symbol, t] as const),
  );
  const recentBotHistoryBySymbol = new Map<string, (typeof recentClosedTrades)[number]>();
  for (const trade of recentClosedTrades) {
    if (!recentBotHistoryBySymbol.has(trade.symbol)) {
      recentBotHistoryBySymbol.set(trade.symbol, trade);
    }
  }
  const alpacaSymbols = new Set(visibleAlpacaPositions.map((p) => p.symbol));

  const positions = visibleAlpacaPositions.map((pos) => {
    const bot = openBotBySymbol.get(pos.symbol);
    const priorBot = recentBotHistoryBySymbol.get(pos.symbol);
    const isBotLeg = bot != null;
    const source = isBotLeg
      ? (bot.signal.startsWith("Recovered broker position") ? "recovered" : "bot")
      : priorBot
        ? "recovered"
        : "external";
    const sector = resolveSectorForSymbol(pos.symbol);
    return {
      id: isBotLeg ? bot.id : 0,
      symbol: pos.symbol,
      sector,
      source,
      side: pos.side,
      type: pos.asset_class === "us_option" ? "option" : pos.asset_class === "crypto" ? "crypto" : "stock",
      strategy: isBotLeg ? bot.strategy : priorBot?.strategy ?? "existing",
      quantity: parseFloat(pos.qty),
      entryPrice: parseFloat(pos.avg_entry_price),
      currentPrice: parseFloat(pos.current_price),
      unrealizedPnl: parseFloat(pos.unrealized_pl),
      unrealizedPnlPct: parseFloat(pos.unrealized_plpc) * 100,
      confidence: isBotLeg ? bot.confidence : priorBot?.confidence ?? 0,
      mlProbability: isBotLeg ? bot.mlProbability : priorBot?.mlProbability ?? null,
      mlConfidence: isBotLeg ? bot.mlConfidence : priorBot?.mlConfidence ?? null,
      mlDecision: isBotLeg ? normalizeMlDecision(bot.mlDecision) : priorBot ? normalizeMlDecision(priorBot.mlDecision) : "unknown",
      mlModel: isBotLeg ? bot.mlModel : priorBot?.mlModel ?? null,
      timestamp: isBotLeg ? bot.timestamp : priorBot?.timestamp ?? "",
      signal: isBotLeg
        ? bot.signal
        : priorBot
          ? `Recovered broker position. Prior bot trade history exists for ${pos.symbol}.`
          : "Opened outside this bot (Alpaca position)",
      marketValue: parseFloat(pos.market_value),
      costBasis: parseFloat(pos.cost_basis),
      dynamicStopLossPct: dynamicExitBySymbol[pos.symbol]?.stopLossPct ?? null,
      dynamicTakeProfitPct: dynamicExitBySymbol[pos.symbol]?.takeProfitPct ?? null,
      atrPct: dynamicExitBySymbol[pos.symbol]?.atrPct ?? null,
    };
  });

  for (const trade of botOpenTrades) {
    if (alpacaSymbols.has(trade.symbol)) continue;
    const priceData = priceBySymbol.get(trade.symbol);
    if (!priceData) continue;
    const unrealizedPnl = trade.side === "buy"
      ? (priceData.price - trade.entryPrice) * trade.quantity
      : (trade.entryPrice - priceData.price) * trade.quantity;
    const sector = resolveSectorForSymbol(trade.symbol);
    positions.push({
      id: trade.id,
      symbol: trade.symbol,
      sector,
      source: "bot",
      side: trade.side,
      type: trade.type,
      strategy: trade.strategy,
      quantity: trade.quantity,
      entryPrice: trade.entryPrice,
      currentPrice: priceData.price,
      unrealizedPnl: Math.round(unrealizedPnl * 100) / 100,
      unrealizedPnlPct: trade.entryPrice > 0
        ? Math.round((unrealizedPnl / (trade.entryPrice * trade.quantity)) * 10000) / 100
        : 0,
      confidence: trade.confidence,
      mlProbability: trade.mlProbability,
      mlConfidence: trade.mlConfidence,
      mlDecision: normalizeMlDecision(trade.mlDecision),
      mlModel: trade.mlModel,
      timestamp: trade.timestamp,
      signal: trade.signal,
      marketValue: trade.quantity * priceData.price,
      costBasis: trade.quantity * trade.entryPrice,
      dynamicStopLossPct: dynamicExitBySymbol[trade.symbol]?.stopLossPct ?? null,
      dynamicTakeProfitPct: dynamicExitBySymbol[trade.symbol]?.takeProfitPct ?? null,
      atrPct: dynamicExitBySymbol[trade.symbol]?.atrPct ?? null,
    });
  }

  const accountData = mapDashboardAccountData(alpacaAccount);

  const portfolioValue = accountData?.portfolioValue ?? portfolio.totalValue;
  const grossExposure = positions.reduce((sum, pos) => sum + Math.abs(pos.marketValue), 0);
  const largestPositionValue = positions.reduce(
    (max, pos) => Math.max(max, Math.abs(pos.marketValue)),
    0,
  );
  const botRiskSymbols = botOpenTrades
    .map((trade) => trade.symbol)
    .filter((symbol) => (historicalPriceSeries[symbol] ?? []).length >= 21);
  const correlationSnapshot = summarizePortfolioCorrelation({
    symbols: botRiskSymbols,
    priceHistory: Object.fromEntries(
      botRiskSymbols.map((symbol) => [symbol, historicalPriceSeries[symbol] ?? []]),
    ),
    lookback: 20,
    highCorrelationThreshold: 0.6,
  });
  const sectorExposure = summarizeSectorExposure({
    positions: positions.map((pos) => ({
      symbol: pos.symbol,
      marketValue: pos.marketValue,
    })),
    portfolioValue,
  });
  const kellySnapshot = computeKellySizing({
    winRate: agentReward?.winRate ?? 0,
    totalTrades: agentReward?.totalTrades ?? 0,
    rewardRiskRatio: Number(process.env.TRADE_TAKE_PROFIT_RR ?? "2") || 2,
    kellyFraction: Number(process.env.KELLY_FRACTION ?? "0.3") || 0.3,
    baseMaxPositionPct: Number(process.env.TRADE_MAX_POSITION_FRACTION ?? "0.05") || 0.05,
  });
  const disabledStrategies = new Set(
    resolveEffectiveUserTuningSettings(savedTuning?.settingsJson).disabledStrategies
      .map((strategy) => strategy.trim().toLowerCase())
      .filter(Boolean),
  );
  const legacyPositions = positions.filter((pos) => disabledStrategies.has(pos.strategy.trim().toLowerCase()));
  const legacyPositionsUnrealizedPnl = legacyPositions.reduce((sum, pos) => sum + pos.unrealizedPnl, 0);
  const avgDynamicStopLossPct =
    positions.length > 0
      ? positions.reduce((sum, pos) => sum + (pos.dynamicStopLossPct ?? 0), 0) / positions.length
      : 0;
  const avgDynamicTakeProfitPct =
    positions.length > 0
      ? positions.reduce((sum, pos) => sum + (pos.dynamicTakeProfitPct ?? 0), 0) / positions.length
      : 0;
  const estimatedPortfolioRiskPct =
    portfolioValue > 0
      ? positions.reduce((sum, pos) => {
          const stopPct = pos.dynamicStopLossPct ?? 0;
          return sum + Math.abs(pos.costBasis) * stopPct;
        }, 0) / portfolioValue
      : 0;
  return {
    positions,
    riskSummary: {
      openPositionCount: positions.length,
      grossExposure,
      grossExposurePct: portfolioValue > 0 ? grossExposure / portfolioValue : 0,
      largestPositionValue,
      largestPositionPct: portfolioValue > 0 ? largestPositionValue / portfolioValue : 0,
      estimatedPortfolioRiskPct,
      avgDynamicStopLossPct,
      avgDynamicTakeProfitPct,
      maxPairCorrelation: correlationSnapshot.maxCorrelation,
      averagePairCorrelation: correlationSnapshot.averageCorrelation,
      highCorrelationPairs: correlationSnapshot.highCorrelationPairs,
      sectorExposure: sectorExposure.slice(0, 5),
      topSector: sectorExposure[0] ?? null,
      kellyMultiplier: kellySnapshot.multiplier,
      kellyRecommendedMaxPositionPct: kellySnapshot.recommendedMaxPositionPct,
      kellyEnoughHistory: kellySnapshot.enoughHistory,
      legacyPositionsWindingDown: {
        active: legacyPositions.length > 0,
        count: legacyPositions.length,
        unrealizedPnl: Math.round(legacyPositionsUnrealizedPnl * 100) / 100,
        disabledStrategies: Array.from(disabledStrategies),
        strategies: Array.from(new Set(legacyPositions.map((pos) => pos.strategy))).sort(),
      },
    },
    marketData,
  };
}

function ymdFromDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function addUtcDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function defaultResearchSweepDates(): { start: string; end: string } {
  const end = addUtcDays(new Date(), -1);
  const start = addUtcDays(end, -730);
  return { start: ymdFromDate(start), end: ymdFromDate(end) };
}

async function buildDashboardSignalsPayload(userId: number, calendarDay: string) {
  const [signals, runtimeSnapshot] = await Promise.all([
    storage.getSignalsForTorontoDay(calendarDay, 500, userId),
    Promise.resolve(getRuntimeSnapshotForUser(userId)),
  ]);
  const watchlistConfig = runtimeSnapshot?.watchlistConfig ?? getWatchlistConfig();
  const rsRankings = await withTimeout(
    getRSRankings(watchlistConfig.stocks, userId).catch(() => new Map()),
    DASHBOARD_BROKER_TIMEOUT_MS,
    new Map(),
  );

  return {
    signals: signals.map((signal) => ({
      ...signal,
      rawDirection: signal.rawDirection ?? signal.direction,
      rawStrength: signal.rawStrength ?? signal.strength,
      status: normalizeSignalStatus(signal.status, signal.reason),
      mlProbability: signal.mlProbability ?? null,
      mlConfidence: signal.mlConfidence ?? null,
      mlDecision: normalizeMlDecision(signal.mlDecision),
      mlThreshold: signal.mlThreshold ?? null,
      mlModel: signal.mlModel ?? null,
      kronos: extractKronosSnapshot(signal.shadowSnapshotJson),
      relativeStrengthTier: rsRankings.get(signal.symbol)?.tier ?? "neutral",
      relativeStrengthDelta: rsRankings.get(signal.symbol)?.vsSpyDelta ?? null,
    })),
  };
}

function extractKronosSnapshot(raw: string | null | undefined): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw ?? "null") as { kronos?: Record<string, unknown> | null } | null;
    return parsed?.kronos && typeof parsed.kronos === "object" ? parsed.kronos : null;
  } catch {
    return null;
  }
}

async function buildDashboardAnalyticsPayload(userId: number) {
  const equityCurve = await storage.getEquityCurve(userId);
  return {
    equityCurve: equityCurve.slice(-100),
  };
}

async function buildDashboardPayload(userId: number, calendarDay: string) {
  const [core, positions, signals, ml, analytics] = await Promise.all([
    buildDashboardCorePayload(userId, calendarDay),
    buildDashboardPositionsPayload(userId),
    buildDashboardSignalsPayload(userId, calendarDay),
    getDashboardMlPayloadFromCache(userId).then((result) => result.payload),
    buildDashboardAnalyticsPayload(userId),
  ]);

  return {
    ...core,
    ...positions,
    ...signals,
    ...ml,
    ...analytics,
  };
}

function pruneLoginAttempts(ip: string, nowMs: number): number[] {
  const kept = (loginAttemptsByIp.get(ip) ?? []).filter((ts) => nowMs - ts < LOGIN_RATE_WINDOW_MS);
  loginAttemptsByIp.set(ip, kept);
  return kept;
}

function getRequestUserId(req: Request): number {
  return req.userId ?? 1;
}

function getRuntimeSnapshotForUser(userId: number) {
  requestUserEngineSnapshot(userId);
  return getUserEngineSnapshot(userId);
}

function parseJsonColumn<T>(value: string | null | undefined): T | null {
  if (!value) return null;
  try {
    return JSON.parse(value) as T;
  } catch {
    return null;
  }
}

const candidateBacktestRunnerBlockers: Record<CandidateStrategyName, string | null> = {
  relative_strength_rotation: null,
  opening_range_breakout: null,
  earnings_drift: "Backtest runner not implemented for earnings_drift",
  vix_mean_reversion: null,
  trend_following_pullback: null,
  qqe_ssl_hybrid: null,
  ibs_mean_reversion: null,
  rsi2_mean_reversion: null,
  cumulative_rsi2_mean_reversion: null,
  connors_3day_low: null,
  month_turn_spy: null,
  statistical_pairs_trading: "Backtest runner not implemented for statistical_pairs_trading",
};

function toFiniteNumber(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function defaultCandidateDates(): { startDate: string; endDate: string } {
  const end = new Date();
  const start = new Date(end);
  start.setUTCMonth(start.getUTCMonth() - 18);
  return {
    startDate: start.toISOString().slice(0, 10),
    endDate: end.toISOString().slice(0, 10),
  };
}

function buildRelativeStrengthBacktestConfig(params: {
  startDate?: string;
  endDate?: string;
  symbols?: string[];
  config?: Record<string, unknown>;
}): BacktestConfig {
  const dates = defaultCandidateDates();
  const input = params.config ?? {};
  const marketFilter = input.marketFilter === "spy_above_50ma" ? "spy_above_50ma" : "spy_above_20ma";
  return {
    symbols: params.symbols?.length ? params.symbols : ["AAPL", "MSFT", "NVDA", "GOOGL", "META", "AMZN", "TSLA", "JPM", "V", "UNH"],
    startDate: params.startDate ?? dates.startDate,
    endDate: params.endDate ?? dates.endDate,
    strategies: ["relative_strength_rotation"],
    slippagePct: toFiniteNumber(input.slippagePct, 0.001),
    commissionPerTrade: toFiniteNumber(input.commissionPerTrade, 0),
    initialCapital: toFiniteNumber(input.initialCapital, 100_000),
    maxOpenTrades: Math.max(1, Math.floor(toFiniteNumber(input.maxPositions, 5))),
    stopLossPct: toFiniteNumber(input.stopLoss, 0.04),
    takeProfitPct: toFiniteNumber(input.profitTarget, 0.08),
    relativeStrengthLookbackDays: Math.max(10, Math.floor(toFiniteNumber(input.lookbackDays, 20))),
    relativeStrengthRankPercentile: 0.1,
    relativeStrengthMaxFiveDayRunupPct: 0.08,
    relativeStrengthMarketFilter: marketFilter,
    relativeStrengthMaxHoldDays: Math.max(1, Math.floor(toFiniteNumber(input.maxHoldDays, 15))),
  };
}

function buildOpeningRangeBreakoutBacktestConfig(params: {
  startDate?: string;
  endDate?: string;
  symbols?: string[];
  config?: Record<string, unknown>;
}): BacktestConfig {
  const dates = defaultCandidateDates();
  const input = params.config ?? {};
  return {
    symbols: params.symbols?.length ? params.symbols : ["SPY", "QQQ", "AAPL", "MSFT", "NVDA", "AMZN", "META", "GOOGL", "TSLA", "JPM"],
    startDate: params.startDate ?? dates.startDate,
    endDate: params.endDate ?? dates.endDate,
    strategies: ["opening_range_breakout"],
    slippagePct: toFiniteNumber(input.slippagePct, 0.001),
    commissionPerTrade: toFiniteNumber(input.commissionPerTrade, 0),
    initialCapital: toFiniteNumber(input.initialCapital, 100_000),
    maxOpenTrades: Math.min(3, Math.max(1, Math.floor(toFiniteNumber(input.maxPositions, 3)))),
    stopLossPct: 0.04,
    takeProfitPct: 0.08,
    openingRangeVolumeMultiplier: Math.max(1, toFiniteNumber(input.volumeMultiplier, 1.5)),
    openingRangeMaxWidthPct: Math.min(0.1, Math.max(0.001, toFiniteNumber(input.maxOpeningRangeWidthPct, 0.02))),
    openingRangeTargetMultiple: Math.max(0.5, toFiniteNumber(input.targetMultiple, 2)),
    openingRangeRiskPerTradePct: Math.min(0.02, Math.max(0.0001, toFiniteNumber(input.riskPerTradePct, 0.005))),
  };
}

function buildVixMeanReversionBacktestConfig(params: {
  startDate?: string;
  endDate?: string;
  config?: Record<string, unknown>;
}): BacktestConfig {
  const dates = defaultCandidateDates();
  const input = params.config ?? {};
  return {
    symbols: ["SPY"],
    startDate: params.startDate ?? dates.startDate,
    endDate: params.endDate ?? dates.endDate,
    strategies: ["vix_mean_reversion"],
    slippagePct: toFiniteNumber(input.slippagePct, 0.001),
    commissionPerTrade: toFiniteNumber(input.commissionPerTrade, 0),
    initialCapital: toFiniteNumber(input.initialCapital, 100_000),
    maxOpenTrades: 1,
    stopLossPct: 0.04,
    takeProfitPct: 0.08,
    vixRise3dPctMin: Math.max(0.05, toFiniteNumber(input.vixRise3dPctMin, 0.2)),
    vixLevelMin: Math.max(10, toFiniteNumber(input.vixLevelMin, 25)),
    vixStopRisePct: Math.min(0.5, Math.max(0.01, toFiniteNumber(input.vixStopRisePct, 0.15))),
    vixMaxHoldDays: Math.min(30, Math.max(1, Math.floor(toFiniteNumber(input.vixMaxHoldDays, 10)))),
    vixMaxAccountPct: Math.min(0.02, Math.max(0.001, toFiniteNumber(input.vixMaxAccountPct, 0.02))),
  };
}

function buildTrendFollowingPullbackBacktestConfig(params: {
  startDate?: string;
  endDate?: string;
  symbols?: string[];
  config?: Record<string, unknown>;
}): BacktestConfig {
  const dates = defaultCandidateDates();
  const input = params.config ?? {};
  return {
    symbols: params.symbols?.length ? params.symbols : DEFAULT_RESEARCH_STOCK_UNIVERSE,
    startDate: params.startDate ?? dates.startDate,
    endDate: params.endDate ?? dates.endDate,
    strategies: ["trend_following_pullback"],
    slippagePct: toFiniteNumber(input.slippagePct, 0.001),
    commissionPerTrade: toFiniteNumber(input.commissionPerTrade, 0),
    initialCapital: toFiniteNumber(input.initialCapital, 100_000),
    maxOpenTrades: Math.max(1, Math.min(10, Math.floor(toFiniteNumber(input.maxPositions, 5)))),
    stopLossPct: 0.04,
    takeProfitPct: 0.08,
    trendAdxMin: Math.max(10, toFiniteNumber(input.adxMin, 25)),
    trendPullbackLookbackDays: Math.max(3, Math.min(30, Math.floor(toFiniteNumber(input.pullbackLookbackDays, 10)))),
    trendMaxHoldDays: Math.max(5, Math.min(90, Math.floor(toFiniteNumber(input.maxHoldDays, 30)))),
    trendRiskPerTradePct: Math.max(0.001, Math.min(0.02, toFiniteNumber(input.riskPerTradePct, 0.01))),
    trendRewardRisk: Math.max(1, Math.min(5, toFiniteNumber(input.rewardRisk, 2))),
    trendExitOnIbs: input.exitOnIbs === true,
  };
}

function buildQqeSslHybridBacktestConfig(params: {
  startDate?: string;
  endDate?: string;
  symbols?: string[];
  config?: Record<string, unknown>;
}): BacktestConfig {
  const dates = defaultCandidateDates();
  const input = params.config ?? {};
  return {
    symbols: params.symbols?.length ? params.symbols : DEFAULT_RESEARCH_STOCK_UNIVERSE,
    startDate: params.startDate ?? dates.startDate,
    endDate: params.endDate ?? dates.endDate,
    strategies: ["qqe_ssl_hybrid"],
    slippagePct: toFiniteNumber(input.slippagePct, 0.001),
    commissionPerTrade: toFiniteNumber(input.commissionPerTrade, 0),
    initialCapital: toFiniteNumber(input.initialCapital, 100_000),
    maxOpenTrades: Math.max(1, Math.min(10, Math.floor(toFiniteNumber(input.maxPositions, 5)))),
    stopLossPct: 0.04,
    takeProfitPct: 0.08,
    hybridAtrStopMultiple: Math.max(0.5, Math.min(5, toFiniteNumber(input.atrStopMultiple, 2))),
    hybridMaxHoldDays: Math.max(1, Math.min(60, Math.floor(toFiniteNumber(input.maxHoldDays, 30)))),
    hybridRiskPerTradePct: Math.max(0.001, Math.min(0.02, toFiniteNumber(input.riskPerTradePct, 0.01))),
    hybridTimeframe: input.timeframe === "1Min" || input.timeframe === "5Min" ? input.timeframe : "1Day",
    hybridEntryOnSignalEdge: input.entryOnSignalEdge === true,
  };
}

function buildDailyEtfMeanReversionBacktestConfig(params: {
  strategy: "ibs_mean_reversion" | "rsi2_mean_reversion" | "cumulative_rsi2_mean_reversion" | "connors_3day_low" | "month_turn_spy";
  startDate?: string;
  endDate?: string;
  symbols?: string[];
  config?: Record<string, unknown>;
}): BacktestConfig {
  const dates = defaultCandidateDates();
  const input = params.config ?? {};
  const isMonthTurn = params.strategy === "month_turn_spy";
  return {
    symbols: isMonthTurn ? ["SPY"] : (params.symbols?.length ? params.symbols : ["SPY", "QQQ", "IWM"]),
    startDate: params.startDate ?? dates.startDate,
    endDate: params.endDate ?? dates.endDate,
    strategies: [params.strategy],
    slippagePct: Math.max(0, Math.min(0.01, toFiniteNumber(input.slippagePct, 0.001))),
    commissionPerTrade: Math.max(0, toFiniteNumber(input.commissionPerTrade, 0)),
    initialCapital: Math.max(1_000, toFiniteNumber(input.initialCapital, 100_000)),
    maxOpenTrades: isMonthTurn ? 1 : Math.max(1, Math.min(3, Math.floor(toFiniteNumber(input.maxPositions, 3)))),
    stopLossPct: 0.04,
    takeProfitPct: 0.08,
    meanReversionEmergencyStopPct: Math.max(0.1, Math.min(0.2, toFiniteNumber(input.emergencyStopPct, 0.15))),
    meanReversionMaxHoldDays: Math.max(5, Math.min(40, Math.floor(toFiniteNumber(input.maxHoldDays, 20)))),
    meanReversionRiskPerTradePct: Math.max(0.001, Math.min(0.02, toFiniteNumber(input.riskPerTradePct, 0.01))),
    ibsEntryThreshold: Math.max(0.01, Math.min(0.49, toFiniteNumber(input.ibsEntryThreshold, 0.2))),
    ibsExitThreshold: Math.max(0.51, Math.min(0.99, toFiniteNumber(input.ibsExitThreshold, 0.8))),
  };
}

function isDailyEtfMeanReversionStrategy(
  strategyName: CandidateStrategyName,
): strategyName is "ibs_mean_reversion" | "rsi2_mean_reversion" | "cumulative_rsi2_mean_reversion" | "connors_3day_low" | "month_turn_spy" {
  return ["ibs_mean_reversion", "rsi2_mean_reversion", "cumulative_rsi2_mean_reversion", "connors_3day_low", "month_turn_spy"].includes(strategyName);
}

function scheduleCandidateBacktestStatusUpdate(userId: number, strategyName: CandidateStrategyName, runId: number): void {
  const check = async () => {
    const run = await storage.getBacktestRun(runId, userId);
    if (!run || run.status === "queued" || run.status === "running") {
      const timer = setTimeout(() => void check(), 5_000);
      timer.unref?.();
      return;
    }
    const summary = parseJsonColumn<{ totalTrades?: number; winRate?: number; profitFactor?: number; maxDrawdownPct?: number }>(run.summaryJson);
    const passed =
      run.status === "completed" &&
      (summary?.totalTrades ?? 0) >= 100 &&
      (summary?.winRate ?? 0) > 0.45 &&
      (summary?.profitFactor ?? 0) > 1.2 &&
      (summary?.maxDrawdownPct ?? 1) < 0.25;
    await savePipelineStatus({
      userId,
      strategyName,
      status: passed ? "backtest_ok" : "backtest_fail",
      blockingReason: passed
        ? null
        : run.status === "completed"
          ? "Backtest did not meet minimum trade count, win rate, profit factor, or drawdown criteria."
          : run.errorMessage ?? "Backtest failed before completion.",
      missingData: [],
      lastBacktestId: runId,
    });
  };
  const timer = setTimeout(() => void check(), 1_000);
  timer.unref?.();
}

function backtestRunMatchesCandidate(run: { configJson: string }, strategyName: CandidateStrategyName): boolean {
  const config = parseJsonColumn<any>(run.configJson);
  if (!config) return false;
  if (config.researchCandidateStrategy === strategyName) return true;
  if (config.strategy === strategyName) return true;
  if (Array.isArray(config.strategies) && config.strategies.includes(strategyName)) return true;
  return false;
}

async function savePipelineStatus(params: {
  userId: number;
  strategyName: CandidateStrategyName;
  status: StrategyPipelineStatus;
  blockingReason?: string | null;
  missingData?: string[];
  lastBacktestId?: number | null;
  lastWalkforwardId?: number | null;
  lastTournamentId?: number | null;
  paperActivationId?: number | null;
}) {
  const current = await storage.getStrategyResearchStatus(params.userId, params.strategyName);
  return storage.upsertStrategyResearchStatus(params.userId, {
    strategyName: params.strategyName,
    status: params.status,
    lastBacktestId: params.lastBacktestId ?? current?.lastBacktestId ?? null,
    lastWalkforwardId: params.lastWalkforwardId ?? current?.lastWalkforwardId ?? null,
    lastTournamentId: params.lastTournamentId ?? current?.lastTournamentId ?? null,
    paperActivationId: params.paperActivationId ?? current?.paperActivationId ?? null,
    blockingReason: params.blockingReason ?? null,
    dataRequirements: JSON.stringify(params.missingData ?? []),
    updatedAt: new Date().toISOString(),
  });
}

type ResearchBackfillJobStatus = "running" | "completed" | "failed";
type ResearchBackfillJobType = "30min" | "vix" | "earnings";

interface ResearchBackfillJob {
  id: string;
  type: ResearchBackfillJobType;
  status: ResearchBackfillJobStatus;
  startedAt: string;
  completedAt: string | null;
  command: string;
  args: string[];
  exitCode: number | null;
  lastMessage: string | null;
  logs: string[];
}

const researchBackfillJobs = new Map<string, ResearchBackfillJob>();

function appendBackfillJobLog(job: ResearchBackfillJob, chunk: Buffer | string): void {
  const lines = String(chunk)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  for (const line of lines) {
    job.lastMessage = line;
    job.logs.push(line);
  }
  if (job.logs.length > 80) job.logs.splice(0, job.logs.length - 80);
}

function latestBackfillJob(type: ResearchBackfillJobType): ResearchBackfillJob | null {
  return Array.from(researchBackfillJobs.values())
    .filter((job) => job.type === type)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0] ?? null;
}

function startResearchBackfillJob(type: ResearchBackfillJobType): ResearchBackfillJob {
  const running = latestBackfillJob(type);
  if (running?.status === "running") return running;

  const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";
  const scriptArgsByType: Record<ResearchBackfillJobType, string[]> = {
    "30min": ["run", "research:backfill-bars", "--", "--interval=30min", "--lookback=365"],
    vix: ["run", "research:backfill-vix", "--", "--lookback=365"],
    earnings: ["run", "research:backfill-earnings", "--", "--lookback=365"],
  };
  const now = new Date().toISOString();
  const job: ResearchBackfillJob = {
    id: `${type}-${Date.now()}`,
    type,
    status: "running",
    startedAt: now,
    completedAt: null,
    command: npmCommand,
    args: scriptArgsByType[type],
    exitCode: null,
    lastMessage: "Queued",
    logs: [],
  };
  researchBackfillJobs.set(job.id, job);
  const child = spawn(npmCommand, job.args, {
    cwd: process.cwd(),
    env: process.env,
    windowsHide: true,
  });
  child.stdout?.on("data", (chunk) => appendBackfillJobLog(job, chunk));
  child.stderr?.on("data", (chunk) => appendBackfillJobLog(job, chunk));
  child.on("error", (error) => {
    job.status = "failed";
    job.completedAt = new Date().toISOString();
    job.lastMessage = error.message;
    job.logs.push(error.message);
  });
  child.on("close", (code) => {
    job.exitCode = code;
    job.status = code === 0 ? "completed" : "failed";
    job.completedAt = new Date().toISOString();
    job.lastMessage ??= job.status;
  });
  return job;
}

function serializeBackfillJob(job: ResearchBackfillJob | null): ResearchBackfillJob | null {
  if (!job) return null;
  return {
    ...job,
    logs: job.logs.slice(-20),
  };
}

async function logStrategyKillSwitchChanges(
  userId: number,
  previous: string[],
  next: string[],
): Promise<void> {
  const previousSet = new Set(previous.map((strategy) => strategy.trim().toLowerCase()).filter(Boolean));
  const nextSet = new Set(next.map((strategy) => strategy.trim().toLowerCase()).filter(Boolean));
  const disabled = Array.from(nextSet).filter((strategy) => !previousSet.has(strategy)).sort();
  const reenabled = Array.from(previousSet).filter((strategy) => !nextSet.has(strategy)).sort();
  const now = new Date().toISOString();
  for (const strategy of disabled) {
    await storage.createSignal({
      symbol: "__SYSTEM__",
      baseSymbol: "__SYSTEM__",
      assetType: "stock",
      strategy: "strategy_kill_switch",
      direction: "neutral",
      strength: 0,
      rawDirection: "neutral",
      rawStrength: 0,
      status: "filtered",
      reason: `AUDIT: Strategy ${strategy} disabled by tuning config.`,
      timestamp: now,
    }, userId);
  }
  for (const strategy of reenabled) {
    await storage.createSignal({
      symbol: "__SYSTEM__",
      baseSymbol: "__SYSTEM__",
      assetType: "stock",
      strategy: "strategy_kill_switch",
      direction: "neutral",
      strength: 0,
      rawDirection: "neutral",
      rawStrength: 0,
      status: "candidate",
      reason: `AUDIT: Strategy ${strategy} re-enabled by tuning config.`,
      timestamp: now,
    }, userId);
  }
}

async function buildBacktestStatusPayload(userId: number, kind?: BacktestRunKind) {
  const active = getBacktestJobStatus(userId, kind);
  if (active) {
    return active;
  }
  const targetKind = kind ?? "backtest";
  const latest = await storage.getLatestBacktestRun(targetKind, userId);
  if (!latest) return null;
  return {
    runId: latest.id,
    userId,
    kind: latest.kind as BacktestRunKind,
    status: latest.status,
    progress: parseJsonColumn(latest.progressJson),
    startedAt: latest.startedAt ?? latest.createdAt,
    completedAt: latest.completedAt ?? null,
    errorMessage: latest.errorMessage ?? null,
  };
}

function getPrimaryRuntimeRegime(userId: number) {
  return getRuntimeSnapshotForUser(userId)?.primaryMarketRegime ?? null;
}

function parseReconciliationDetails(raw: string | null | undefined) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function mapReconciliationEntry(row: Awaited<ReturnType<typeof storage.getLatestReconciliation>>) {
  if (!row) return null;
  const checkedAtMs = new Date(row.checkedAt).getTime();
  const minutesAgo = Number.isFinite(checkedAtMs)
    ? Math.max(0, Math.round(((Date.now() - checkedAtMs) / 60_000) * 100) / 100)
    : 0;
  return {
    checkedAt: row.checkedAt,
    status: row.status as "clean" | "diverged" | "error",
    brokerPositions: row.brokerPositionCount,
    dbPositions: row.dbPositionCount,
    divergenceCount: row.divergenceCount,
    divergenceDetails: parseReconciliationDetails(row.divergenceDetails),
    resolvedCount: row.resolvedCount ?? 0,
    errorMessage: row.errorMessage ?? undefined,
    minutesAgo,
  };
}

export async function registerRoutes(httpServer: Server, app: Express): Promise<void> {
  attachChartWebSocket(httpServer);

  const chartTimeframeSchema = z.enum(["1Min", "5Min", "15Min", "30Min", "1Hour"]);

  app.post("/api/auth/login", async (req, res) => {
    const parsed = loginBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid credentials" });
    }

    const ip = req.ip || req.socket.remoteAddress || "unknown";
    const nowMs = Date.now();
    const attempts = pruneLoginAttempts(ip, nowMs);
    if (attempts.length >= LOGIN_RATE_LIMIT) {
      return res.status(429).json({ error: "Too many login attempts" });
    }

    const user = await storage.getUserByUsername(parsed.data.username);
    const valid =
      !!user &&
      user.isActive &&
      (await verifyPassword(parsed.data.password, user.passwordHash));
    if (!valid) {
      attempts.push(nowMs);
      loginAttemptsByIp.set(ip, attempts);
      return res.status(401).json({ error: "Invalid credentials" });
    }

    const token = generateSessionToken();
    const nowIso = new Date().toISOString();
    const expiresAt = createSessionExpiry();
    await storage.createSession({
      id: token,
      userId: user.id,
      createdAt: nowIso,
      expiresAt,
      ipAddress: ip,
    });
    await storage.touchUserLastLogin(user.id, nowIso);
    setSessionCookie(res, token, expiresAt);
    loginAttemptsByIp.delete(ip);
    return res.json({
      user: {
        id: user.id,
        username: user.username,
      },
    });
  });

  app.post("/api/auth/logout", requireAuth, async (req, res) => {
    const cookieHeader = req.headers.cookie ?? "";
    const token = cookieHeader
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith("tradebot_session="))
      ?.slice("tradebot_session=".length);
    if (token) {
      await storage.deleteSession(decodeURIComponent(token));
    }
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  app.get("/api/auth/me", requireAuth, async (req, res) => {
    res.json({
      user: {
        id: req.user!.id,
        username: req.user!.username,
      },
    });
  });

  app.use("/api", (req, res, next) => {
    if (req.path.startsWith("/auth/")) {
      return next();
    }
    return requireAuth(req, res, next);
  });

  app.get("/api/health", async (req, res) => {
    try {
      const userId = getRequestUserId(req);
      const [user, latestReconciliation, circuitBreakerStatus, openTrades, todayTrades, marketClock] = await Promise.all([
        storage.getUserById(userId),
        storage.getLatestReconciliation(userId),
        buildCircuitBreakerPayload(userId),
        storage.getOpenTrades(userId),
        storage.getTradesForTorontoDay(torontoTodayYmd(), userId),
        withTimeout(alpaca.getMarketClock(userId).catch(() => null), 1_500, null),
      ]);
      const engine = getUserEngine(userId);
      const runtimeSnapshot = getRuntimeSnapshotForUser(userId);
      const mappedReconciliation = mapReconciliationEntry(latestReconciliation);
      const memory = process.memoryUsage();

      const engineStatus: "running" | "stopped" | "warming_up" | "error" =
        !engine.running
          ? "stopped"
          : mappedReconciliation?.status === "error"
            ? "error"
            : runtimeSnapshot?.entryGuard.status === "warming_up"
              ? "warming_up"
              : "running";

      res.json({
        userId,
        username: user?.username ?? req.user?.username ?? "unknown",
        serverUptime: Math.floor(process.uptime()),
        processUptime: Math.floor(process.uptime()),
        processRestarts: parseInt(process.env.restart_time ?? process.env.pm_uptime ?? "0", 10) || 0,
        memoryMb: {
          heapUsed: Math.round(memory.heapUsed / 1024 / 1024),
          heapTotal: Math.round(memory.heapTotal / 1024 / 1024),
          rss: Math.round(memory.rss / 1024 / 1024),
        },
        engine,
        engineStatus,
        lastReconciliation: mappedReconciliation,
        circuitBreakerStatus: circuitBreakerStatus.status,
        openTradeCount: openTrades.length,
        todayTradeCount: todayTrades.length,
        wsStatus: runtimeSnapshot?.wsStatus ?? getMarketDataStreamHealth(),
        marketStatus: marketClock ? (marketClock.is_open ? "open" : "closed") : "unknown",
        isMarketOpen: marketClock?.is_open ?? null,
        nextOpen: marketClock?.next_open ?? null,
        nextClose: marketClock?.next_close ?? null,
      });
    } catch (err) {
      console.error("[health]", err);
      res.status(500).json({
        error: "Failed to build health payload",
        message: (err as Error).message,
      });
    }
  });

  app.get("/api/reconciliation/history", async (req, res) => {
    try {
      const userId = getRequestUserId(req);
      const limit = parsePositiveIntQuery(req.query.limit, 20) ?? 20;
      const rows = await storage.getReconciliationHistory(userId, limit);
      res.json(rows.map((row) => mapReconciliationEntry(row)));
    } catch (err) {
      console.error("[reconciliation/history]", err);
      res.status(500).json({
        error: "Failed to fetch reconciliation history",
        message: (err as Error).message,
      });
    }
  });

  app.get("/api/signals/health", async (req, res) => {
    try {
      const userId = getRequestUserId(req);
      const cached = await storage.getSignalHealthCache(userId);
      if (cached) {
        const cachedAtMs = new Date(cached.computedAt).getTime();
        if (Number.isFinite(cachedAtMs) && Date.now() - cachedAtMs <= SIGNAL_HEALTH_CACHE_STALE_MS) {
          try {
            return res.json({
              ...JSON.parse(cached.payload),
              cached: true,
              cachedAt: cached.computedAt,
            });
          } catch (error) {
            console.warn(`[signals/health] Ignoring unreadable cache for userId=${userId}: ${error instanceof Error ? error.message : String(error)}`);
          }
        }
      }

      const health = await storage.getSignalHealth(userId);
      await storage.setSignalHealthCache(userId, JSON.stringify(health));
      res.json({
        ...health,
        cached: false,
        cachedAt: new Date().toISOString(),
      });
    } catch (err) {
      console.error("[signals/health]", err);
      res.status(500).json({
        error: "Failed to build signal health payload",
        message: (err as Error).message,
      });
    }
  });

  app.get("/api/market-intelligence", async (req, res) => {
    try {
      const userId = getRequestUserId(req);
      const forceRefresh = req.query.refresh === "true" || req.query.force === "true";
      const runtimeSnapshot = getRuntimeSnapshotForUser(userId);
      if (!forceRefresh && runtimeSnapshot?.marketIntelligence) {
        return res.json({
          ...runtimeSnapshot.marketIntelligence,
          source: "engine_cache",
        });
      }
      const snapshot = await getMarketIntelligenceSnapshot(userId, { forceRefresh });
      return res.json({
        ...snapshot,
        source: forceRefresh ? "provider_refresh" : "external_cache",
      });
    } catch (err) {
      console.error("[market-intelligence]", err);
      res.status(500).json({
        error: "Failed to load market intelligence",
        message: (err as Error).message,
      });
    }
  });

  app.get("/api/canada/summary", async (req, res) => {
    try {
      const userId = getRequestUserId(req);
      const refresh = req.query.refresh === "true" || req.query.force === "true";
      if (refresh) {
        return res.json(await runCanadaPaperCycle(userId, { forceRefresh: true, source: "api-refresh" }));
      }
      return res.json(await getCanadaPaperSummary(userId));
    } catch (err) {
      console.error("[canada/summary]", err);
      res.status(500).json({
        error: "Failed to load Canada paper-trading summary",
        message: (err as Error).message,
      });
    }
  });

  app.post("/api/canada/run", async (req, res) => {
    const parsed = canadaRunBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid Canada run request",
        issues: parsed.error.flatten(),
      });
    }
    try {
      const userId = getRequestUserId(req);
      const result = await runCanadaPaperCycle(userId, {
        forceRefresh: parsed.data.forceRefresh ?? true,
        source: "api-manual",
      });
      return res.json(result);
    } catch (err) {
      console.error("[canada/run]", err);
      return res.status(500).json({
        error: "Failed to run Canada paper-trading cycle",
        message: (err as Error).message,
      });
    }
  });

  app.get("/api/ml/signal-label-stats", async (req, res) => {
    try {
      const userId = getRequestUserId(req);
      const [stats, tuningRow] = await Promise.all([
        storage.getSignalLearningStats(userId),
        storage.getUserTuningConfig(userId),
      ]);
      const tuning = resolveEffectiveUserTuningSettings(tuningRow?.settingsJson);
      const totalResolved = stats.resolvedSignals;
      const entries = [
        { label: "correct", count: stats.correctSignals },
        { label: "incorrect", count: stats.incorrectSignals },
        { label: "mixed", count: stats.mixedSignals },
        { label: "neutral", count: stats.neutralSignals },
      ];
      const clearSignals = stats.correctSignals + stats.incorrectSignals;
      const effectiveLabelRate = totalResolved > 0 ? clearSignals / totalResolved : 0;
      const recommendationKey = buildSignalLabelQualitySummary({
        totalResolved,
        correctSignals: stats.correctSignals,
        incorrectSignals: stats.incorrectSignals,
        neutralSignals: stats.neutralSignals,
        neutralBand: tuning.signalNeutralBand,
        labelHorizon: tuning.signalLabelHorizonMinutes,
      }).recommendation;

      res.json({
        totalResolved,
        byLabel: entries.map((entry) => ({
          label: entry.label,
          count: entry.count,
          pct: totalResolved > 0 ? entry.count / totalResolved : 0,
        })),
        neutralBandCurrent: tuning.signalNeutralBand,
        effectiveLabelRate,
        recommendation: describeSignalLabelQualityRecommendation(recommendationKey),
      });
    } catch (err) {
      console.error("[ml/signal-label-stats]", err);
      res.status(500).json({
        error: "Failed to build signal label stats",
        message: (err as Error).message,
      });
    }
  });

  app.get("/api/charts/bars", async (req, res) => {
    try {
      const tfRaw = typeof req.query.timeframe === "string" ? req.query.timeframe : "15Min";
      const tfParsed = chartTimeframeSchema.safeParse(tfRaw);
      const timeframe = tfParsed.success ? tfParsed.data : "15Min";
      const limit = Math.min(500, Math.max(30, parseInt(String(req.query.limit ?? "200"), 10) || 200));
      const bars = await alpaca.getStockBars(
        [...CHART_PAGE_SYMBOLS],
        timeframe,
        limit,
        getRequestUserId(req),
      );
      res.json({ timeframe, symbols: [...CHART_PAGE_SYMBOLS], bars });
    } catch (err) {
      console.error("[charts/bars]", err);
      res.status(500).json({ error: "Failed to fetch bars", message: (err as Error).message });
    }
  });

  app.get("/api/admin/alpaca-credentials", async (_req, res) => {
    const user = await storage.getUserById(getRequestUserId(_req));
    const dbKey = user?.alpacaKeyId?.trim();
    const dbSecret = user?.alpacaSecretKey?.trim();
    if (user && dbKey && dbSecret) {
      return res.json({
        configured: true,
        source: "user" as const,
        keyIdPreview: maskKeyIdPreview(dbKey),
        updatedAt: user.lastLoginAt,
      });
    }
    res.json({
      configured: false,
      source: "none" as const,
      keyIdPreview: null,
      updatedAt: null,
    });
  });

  app.put("/api/admin/alpaca-credentials", async (req, res) => {
    const parsed = alpacaCredsBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }
    const userId = getRequestUserId(req);
    await storage.updateUser(userId, {
      alpacaKeyId: parsed.data.apiKeyId.trim(),
      alpacaSecretKey: parsed.data.apiSecretKey.trim(),
    });
    await alpaca.refreshAlpacaCredentials(userId);
    if (getUserEngine(userId).running) {
      await restartUserEngine(userId);
    }
    clearUserRouteCaches(userId);
    res.json({ ok: true });
  });

  app.delete("/api/admin/alpaca-credentials", async (req, res) => {
    const userId = getRequestUserId(req);
    await storage.updateUser(userId, {
      alpacaKeyId: "",
      alpacaSecretKey: "",
    });
    await alpaca.refreshAlpacaCredentials(userId);
    if (getUserEngine(userId).running) {
      await stopUserEngine(userId);
    }
    clearUserRouteCaches(userId);
    res.json({ ok: true });
  });

  app.get("/api/admin/nim/status", async (_req, res) => {
    const status = nimClient.getStatus();
    res.json({
      ...status,
      cache_entries: getNimFeatureCacheStats(),
      models: {
        sentiment: NIM_MODELS.SENTIMENT,
        reasoning: NIM_MODELS.REASONING,
        general: NIM_MODELS.GENERAL,
      },
    });
  });

  app.post("/api/admin/nim/test", async (req, res) => {
    const parsed = nimTestBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }

    try {
      const userId = getRequestUserId(req);
      const symbol = parsed.data.symbol.trim().toUpperCase();
      const runtimeSnapshot = getRuntimeSnapshotForUser(userId);
      const marketRow = [...(runtimeSnapshot?.marketData.stocks ?? []), ...(runtimeSnapshot?.marketData.crypto ?? [])]
        .find((row) => row.symbol.toUpperCase() === symbol);
      const macroRegime =
        runtimeSnapshot?.marketIntelligence?.macro ??
        (await withTimeout(getMarketIntelligenceSnapshot(userId).catch(() => null), 1_000, null))?.macro ??
        null;
      const spySeries = runtimeSnapshot?.historicalPriceSeries?.SPY ?? [];
      const spyStart = spySeries.length >= 6 ? spySeries[spySeries.length - 6] : spySeries[0];
      const spyEnd = spySeries[spySeries.length - 1];
      const spyChange5dPct =
        Number.isFinite(spyStart) && Number.isFinite(spyEnd) && spyStart && spyStart > 0
          ? ((Number(spyEnd) - Number(spyStart)) / Number(spyStart)) * 100
          : null;
      const features = await generateNimFeatures(symbol, {
        strategy: "admin_test",
        rsi: Number(marketRow?.rsi ?? 50),
        macd: Number((marketRow?.macd ?? 0) - (marketRow?.macdSignal ?? 0)),
        volumeRatio: Number(marketRow?.volume ?? 0) / 50_000_000,
        dayChange: Number(marketRow?.changePct ?? 0),
        regime: runtimeSnapshot?.primaryMarketRegime ?? "admin_test",
        macroRegime,
        asOfDate: new Date().toISOString(),
        spyChange5dPct,
        vixLevel: null,
        fedStance: macroRegime?.summary ?? null,
      });

      return res.json({
        symbol,
        features,
        status: {
          ...nimClient.getStatus(),
          cache_entries: getNimFeatureCacheStats(),
        },
      });
    } catch (err) {
      console.error("[admin/nim/test]", err);
      return res.status(500).json({
        error: "NIM test failed",
        message: (err as Error).message,
      });
    }
  });

  app.post("/api/research/nim-council", async (req, res) => {
    const parsed = strategyResearchCouncilInputSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid research council input",
        details: parsed.error.flatten(),
      });
    }

    try {
      const result = await runStrategyResearchCouncil(parsed.data);
      return res.json(result);
    } catch (err) {
      console.error("[research/nim-council]", err);
      return res.status(500).json({
        error: "NIM research council failed",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.post("/api/research/nim-council/reviews", async (req, res) => {
    const parsed = strategyCouncilReviewRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid research council review input",
        details: parsed.error.flatten(),
      });
    }

    try {
      const userId = getRequestUserId(req);
      const response = await runOrGetStrategyCouncilReview(parsed.data, userId, storage);
      return res.json(response);
    } catch (err) {
      const status = err instanceof CouncilReviewError ? err.statusCode : 500;
      console.error("[research/nim-council/reviews]", err);
      return res.status(status).json({
        error: "NIM research council review failed",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.get("/api/research/nim-council/reviews", async (req, res) => {
    const userId = getRequestUserId(req);
    const strategyName = typeof req.query.strategyName === "string" && req.query.strategyName.trim()
      ? req.query.strategyName.trim()
      : undefined;
    const parsedLimit = typeof req.query.limit === "string" ? Number.parseInt(req.query.limit, 10) : undefined;
    const reviews = await listStrategyCouncilReviews(userId, storage, {
      strategyName,
      limit: Number.isFinite(parsedLimit) ? parsedLimit : undefined,
    });
    return res.json({ reviews });
  });

  app.get("/api/research/nim-council/reviews/latest", async (req, res) => {
    const userId = getRequestUserId(req);
    const strategyName = typeof req.query.strategyName === "string" && req.query.strategyName.trim()
      ? req.query.strategyName.trim()
      : undefined;
    const review = await getLatestStrategyCouncilReview(userId, storage, strategyName);
    if (!review) return res.status(404).json({ error: "No persisted council review found" });
    return res.json({ review });
  });

  app.get("/api/research/nim-council/status", async (req, res) => {
    const userId = getRequestUserId(req);
    const strategyName = typeof req.query.strategyName === "string" && req.query.strategyName.trim()
      ? req.query.strategyName.trim()
      : undefined;
    const latestReview = await getLatestStrategyCouncilReview(userId, storage, strategyName);
    return res.json({
      ...getStrategyCouncilProviderStatus(),
      latestReview,
    });
  });

  app.get("/api/admin/tuning-config", async (req, res) => {
    const userId = getRequestUserId(req);
    const defaults = getDefaultUserTuningSettings();
    const saved = await storage.getUserTuningConfig(userId);
    const parsedSaved = parseStoredUserTuningSettings(saved?.settingsJson);
    const settings = resolveEffectiveUserTuningSettings(saved?.settingsJson);
    res.json({
      settings,
      defaults,
      updatedAt: saved?.updatedAt ?? null,
      source: parsedSaved ? "user" : "environment",
      engine: getUserEngine(userId),
    });
  });

  app.put("/api/admin/tuning-config", async (req, res) => {
    const parsed = userTuningSettingsSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid tuning config",
        details: parsed.error.flatten(),
      });
    }

    const userId = getRequestUserId(req);
    const engine = getUserEngine(userId);
    const previousSettings = resolveEffectiveUserTuningSettings(
      (await storage.getUserTuningConfig(userId))?.settingsJson,
    );
    const normalizedSettings = {
      ...parsed.data,
      breakerResetCooldownMinutes: 0,
    };
    const row = await storage.saveUserTuningConfig(serializeUserTuningSettings(normalizedSettings), userId);
    await logStrategyKillSwitchChanges(
      userId,
      previousSettings.disabledStrategies,
      normalizedSettings.disabledStrategies,
    );
    if (engine.running) {
      await restartUserEngine(userId);
    }
    clearUserRouteCaches(userId);

    res.json({
      ok: true,
      restarted: engine.running,
      updatedAt: row.updatedAt,
      settings: normalizedSettings,
      defaults: getDefaultUserTuningSettings(),
      source: "user" as const,
      engine: getUserEngine(userId),
    });
  });

  app.delete("/api/admin/tuning-config", async (req, res) => {
    const userId = getRequestUserId(req);
    const engine = getUserEngine(userId);
    const previousSettings = resolveEffectiveUserTuningSettings(
      (await storage.getUserTuningConfig(userId))?.settingsJson,
    );
    await storage.clearUserTuningConfig(userId);
    const defaults = getDefaultUserTuningSettings();
    await logStrategyKillSwitchChanges(
      userId,
      previousSettings.disabledStrategies,
      defaults.disabledStrategies,
    );
    if (engine.running) {
      await restartUserEngine(userId);
    }
    clearUserRouteCaches(userId);
    res.json({
      ok: true,
      restarted: engine.running,
      settings: defaults,
      defaults,
      source: "environment" as const,
      engine: getUserEngine(userId),
    });
  });

  app.post("/api/admin/ml/backfill", async (req, res) => {
    const parsed = mlBackfillBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }

    try {
      const report = await backfillTradeFeatures(getRequestUserId(req), parsed.data);
      res.json(report);
    } catch (err) {
      console.error("[admin/ml/backfill]", err);
      res.status(500).json({
        error: "Backfill failed",
        message: (err as Error).message,
      });
    }
  });

  app.post("/api/admin/ml/train", async (req, res) => {
    const parsed = mlTrainBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }

    try {
      const userId = getRequestUserId(req);
      const report = await trainLogisticModel(userId, {
        persist: parsed.data.persist !== false,
        backtestRunId: parsed.data.backtestRunId,
      });
      clearUserRouteCaches(userId);
      refreshMlDashboardCache(userId, "admin/ml/train");
      res.json(report);
    } catch (err) {
      console.error("[admin/ml/train]", err);
      res.status(500).json({
        error: "Training failed",
        message: (err as Error).message,
      });
    }
  });

  app.post("/api/admin/ml/backfill-signal-outcomes", async (req, res) => {
    const parsed = signalOutcomeBackfillBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }

    try {
      const userId = getRequestUserId(req);
      const report = await labelPendingSignalOutcomes(userId, {
        limit: parsed.data.limit,
        actionableOnly: parsed.data.actionableOnly,
        statuses: parsed.data.statuses,
        strategies: parsed.data.strategies,
      });
      clearUserRouteCaches(userId);
      refreshMlDashboardCache(userId, "admin/ml/backfill-signal-outcomes");
      res.json(report);
    } catch (err) {
      console.error("[admin/ml/backfill-signal-outcomes]", err);
      res.status(500).json({
        error: "Signal outcome labeling failed",
        message: (err as Error).message,
      });
    }
  });

  app.post("/api/research/signal-shadow/run", async (req, res) => {
    const parsed = signalShadowReportBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }

    try {
      const userId = getRequestUserId(req);
      const statuses = parsed.data.statuses ?? ["execution_blocked", "candidate", "executed"];
      const actionableOnly = parsed.data.actionableOnly ?? true;
      let backfill: { scanned: number; resolved: number } | null = null;
      if ((parsed.data.backfillLimit ?? 0) > 0) {
        backfill = await labelPendingSignalOutcomes(userId, {
          limit: parsed.data.backfillLimit,
          actionableOnly,
          statuses,
          strategies: parsed.data.strategies,
        });
      }
      const report = await buildSignalShadowReport(storage, userId, {
        limit: parsed.data.limit,
        actionableOnly,
        statuses,
        strategies: parsed.data.strategies,
      });
      res.json({ backfill, report });
    } catch (err) {
      console.error("[research/signal-shadow/run]", err);
      res.status(500).json({
        error: "Failed to build signal shadow report",
        message: (err as Error).message,
      });
    }
  });

  app.get("/api/research/signal-shadow/latest", async (req, res) => {
    try {
      const limit = parsePositiveIntQuery(req.query.limit, 2500) ?? 2500;
      const statuses =
        typeof req.query.statuses === "string" && req.query.statuses.trim().length > 0
          ? req.query.statuses.split(",").map((value) => value.trim()).filter(Boolean)
          : ["execution_blocked", "candidate", "executed", "filtered"];
      const strategies =
        typeof req.query.strategies === "string" && req.query.strategies.trim().length > 0
          ? req.query.strategies.split(",").map((value) => value.trim()).filter(Boolean)
          : undefined;
      const actionableOnly = req.query.actionableOnly !== "false";
      res.json(
        await buildSignalShadowReport(storage, getRequestUserId(req), {
          limit,
          statuses,
          strategies,
          actionableOnly,
        }),
      );
    } catch (err) {
      console.error("[research/signal-shadow/latest]", err);
      res.status(500).json({
        error: "Failed to build signal shadow report",
        message: (err as Error).message,
      });
    }
  });

  app.get("/api/research/signal-gate-recommendations/latest", async (req, res) => {
    const parsed = signalGateRecommendationQuerySchema.safeParse(req.query ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid query",
        details: parsed.error.flatten(),
      });
    }
    try {
      res.json(
        await buildSignalGateRecommendationReport(storage, getRequestUserId(req), {
          limit: parsed.data.limit,
          minClearSamples: parsed.data.minClearSamples,
        }),
      );
    } catch (err) {
      console.error("[research/signal-gate-recommendations/latest]", err);
      res.status(500).json({
        error: "Failed to build signal gate recommendations",
        message: (err as Error).message,
      });
    }
  });

  app.get("/api/research/current-regime", async (req, res) => {
    try {
      res.json(await buildCurrentResearchMarketRegime(storage, getRequestUserId(req)));
    } catch (err) {
      console.error("[research/current-regime]", err);
      res.status(500).json({
        error: "Failed to compute current research regime",
        message: (err as Error).message,
      });
    }
  });

  app.get("/api/research/pipeline-status", async (req, res) => {
    try {
      res.json(await buildResearchPipelineStatus(storage, getRequestUserId(req)));
    } catch (err) {
      console.error("[research/pipeline-status]", err);
      res.status(500).json({
        error: "Failed to load research pipeline status",
        message: (err as Error).message,
      });
    }
  });

  app.get("/api/research/backfill/status", async (_req, res) => {
    res.json({
      ok: true,
      jobs: {
        "30min": serializeBackfillJob(latestBackfillJob("30min")),
        vix: serializeBackfillJob(latestBackfillJob("vix")),
        earnings: serializeBackfillJob(latestBackfillJob("earnings")),
      },
    });
  });

  app.post("/api/research/backfill/30min", async (_req, res) => {
    const job = startResearchBackfillJob("30min");
    res.json({ ok: true, job: serializeBackfillJob(job) });
  });

  app.post("/api/research/backfill/vix", async (_req, res) => {
    const job = startResearchBackfillJob("vix");
    res.json({ ok: true, job: serializeBackfillJob(job) });
  });

  app.post("/api/research/backfill/earnings", async (_req, res) => {
    const job = startResearchBackfillJob("earnings");
    res.json({ ok: true, job: serializeBackfillJob(job) });
  });

  app.get("/api/research/strategy-pipeline", async (req, res) => {
    try {
      res.json(await buildStrategyPipeline(storage, getRequestUserId(req)));
    } catch (err) {
      console.error("[research/strategy-pipeline]", err);
      res.status(500).json({
        error: "Failed to load strategy research pipeline",
        message: (err as Error).message,
      });
    }
  });

  app.post("/api/research/strategy-pipeline/:strategyName/run-backtest", async (req, res) => {
    let strategyName: CandidateStrategyName;
    try {
      strategyName = assertCandidateStrategy(req.params.strategyName);
    } catch (err) {
      return res.status(404).json({
        ok: false,
        error: "Unknown strategy",
        message: (err as Error).message,
      });
    }

    const parsed = candidateBacktestBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        ok: false,
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }

    if (parsed.data.strategy && parsed.data.strategy !== strategyName) {
      return res.status(400).json({
        ok: false,
        error: "Strategy mismatch",
        message: `Route strategy ${strategyName} does not match body strategy ${parsed.data.strategy}.`,
      });
    }

    try {
      const userId = getRequestUserId(req);
      const missingData = await missingDataForStrategy(storage, userId, strategyName, {
        startDate: parsed.data.startDate,
        endDate: parsed.data.endDate,
        symbols: parsed.data.symbols,
      });
      if (missingData.length > 0) {
        await savePipelineStatus({
          userId,
          strategyName,
          status: "waiting",
          blockingReason: `Missing required data: ${missingData.join(", ")}`,
          missingData,
        });
        return res.status(400).json({
          ok: false,
          error: "Missing required data",
          strategyName,
          missingData,
          message: "Backtest was not queued because required research data is missing.",
        });
      }

      const runnerBlocker = candidateBacktestRunnerBlockers[strategyName];
      if (runnerBlocker) {
        await savePipelineStatus({
          userId,
          strategyName,
          status: "blocked",
          blockingReason: runnerBlocker,
          missingData: [],
        });
        return res.status(501).json({
          ok: false,
          error: "Backtest runner not implemented",
          strategyName,
          blockingReason: runnerBlocker,
          message: "Implement and validate the strategy-specific backtest runner before paper activation.",
        });
      }

      if (strategyName === "relative_strength_rotation") {
        const config = buildRelativeStrengthBacktestConfig({
          startDate: parsed.data.startDate,
          endDate: parsed.data.endDate,
          symbols: parsed.data.symbols,
          config: parsed.data.config,
        });
        const result = await startBacktestRun(userId, config);
        await savePipelineStatus({
          userId,
          strategyName,
          status: "queued",
          blockingReason: null,
          missingData: [],
          lastBacktestId: result.runId,
        });
        scheduleCandidateBacktestStatusUpdate(userId, strategyName, result.runId);
        return res.status(202).json({
          ok: true,
          strategyName,
          jobId: result.runId,
          runId: result.runId,
          config,
        });
      }

      if (strategyName === "opening_range_breakout") {
        const config = buildOpeningRangeBreakoutBacktestConfig({
          startDate: parsed.data.startDate,
          endDate: parsed.data.endDate,
          symbols: parsed.data.symbols,
          config: parsed.data.config,
        });
        const result = await startBacktestRun(userId, config);
        await savePipelineStatus({
          userId,
          strategyName,
          status: "queued",
          blockingReason: null,
          missingData: [],
          lastBacktestId: result.runId,
        });
        scheduleCandidateBacktestStatusUpdate(userId, strategyName, result.runId);
        return res.status(202).json({
          ok: true,
          strategyName,
          jobId: result.runId,
          runId: result.runId,
          config,
        });
      }

      if (strategyName === "vix_mean_reversion") {
        const config = buildVixMeanReversionBacktestConfig({
          startDate: parsed.data.startDate,
          endDate: parsed.data.endDate,
          config: parsed.data.config,
        });
        const result = await startBacktestRun(userId, config);
        await savePipelineStatus({ userId, strategyName, status: "queued", blockingReason: null, missingData: [], lastBacktestId: result.runId });
        scheduleCandidateBacktestStatusUpdate(userId, strategyName, result.runId);
        return res.status(202).json({ ok: true, strategyName, jobId: result.runId, runId: result.runId, config });
      }

      if (strategyName === "trend_following_pullback") {
        const config = buildTrendFollowingPullbackBacktestConfig({
          startDate: parsed.data.startDate,
          endDate: parsed.data.endDate,
          symbols: parsed.data.symbols,
          config: parsed.data.config,
        });
        const result = await startBacktestRun(userId, config);
        await savePipelineStatus({ userId, strategyName, status: "queued", blockingReason: null, missingData: [], lastBacktestId: result.runId });
        scheduleCandidateBacktestStatusUpdate(userId, strategyName, result.runId);
        return res.status(202).json({ ok: true, strategyName, jobId: result.runId, runId: result.runId, config });
      }

      if (strategyName === "qqe_ssl_hybrid") {
        const config = buildQqeSslHybridBacktestConfig({
          startDate: parsed.data.startDate,
          endDate: parsed.data.endDate,
          symbols: parsed.data.symbols,
          config: parsed.data.config,
        });
        const result = await startBacktestRun(userId, config);
        await savePipelineStatus({ userId, strategyName, status: "queued", blockingReason: null, missingData: [], lastBacktestId: result.runId });
        scheduleCandidateBacktestStatusUpdate(userId, strategyName, result.runId);
        return res.status(202).json({ ok: true, strategyName, jobId: result.runId, runId: result.runId, config });
      }

      if (isDailyEtfMeanReversionStrategy(strategyName)) {
        const config = buildDailyEtfMeanReversionBacktestConfig({
          strategy: strategyName,
          startDate: parsed.data.startDate,
          endDate: parsed.data.endDate,
          symbols: parsed.data.symbols,
          config: parsed.data.config,
        });
        const result = await startBacktestRun(userId, config);
        await savePipelineStatus({ userId, strategyName, status: "queued", blockingReason: null, missingData: [], lastBacktestId: result.runId });
        scheduleCandidateBacktestStatusUpdate(userId, strategyName, result.runId);
        return res.status(202).json({ ok: true, strategyName, jobId: result.runId, runId: result.runId, config });
      }

      return res.status(501).json({
        ok: false,
        error: "No candidate runner available",
        strategyName,
      });
    } catch (err) {
      console.error("[research/strategy-pipeline/run-backtest]", err);
      res.status(500).json({
        ok: false,
        error: "Failed to start candidate backtest",
        message: (err as Error).message,
      });
    }
  });

  app.get("/api/research/strategy-pipeline/:strategyName/results", async (req, res) => {
    let strategyName: CandidateStrategyName;
    try {
      strategyName = assertCandidateStrategy(req.params.strategyName);
    } catch (err) {
      return res.status(404).json({
        ok: false,
        error: "Unknown strategy",
        message: (err as Error).message,
      });
    }

    try {
      const userId = getRequestUserId(req);
      const status = await storage.getStrategyResearchStatus(userId, strategyName);
      const backtestRuns = (await storage.listBacktestRuns(userId, { kind: "backtest", limit: 200 }))
        .filter((run) => backtestRunMatchesCandidate(run, strategyName))
        .map((run) => ({
          run,
          config: parseJsonColumn(run.configJson),
          summary: parseJsonColumn(run.summaryJson),
          result: parseJsonColumn(run.resultJson),
          progress: parseJsonColumn(run.progressJson),
        }));
      const walkForwardRuns = (await storage.listBacktestRuns(userId, { kind: "walk_forward", limit: 200 }))
        .filter((run) => backtestRunMatchesCandidate(run, strategyName))
        .map((run) => ({
          run,
          config: parseJsonColumn(run.configJson),
          summary: parseJsonColumn(run.summaryJson),
          result: parseJsonColumn(run.resultJson),
          progress: parseJsonColumn(run.progressJson),
        }));
      const tournament = status?.lastTournamentId
        ? await storage.getStrategyTournamentRun(status.lastTournamentId, userId)
        : undefined;
      const paperActivation = status?.paperActivationId
        ? await storage.getPaperStrategyActivation(userId, strategyName)
        : null;
      const paperValidationReports = paperActivation
        ? await storage.listPaperValidationReports(userId, { activationId: paperActivation.id, limit: 100 })
        : [];

      res.json({
        ok: true,
        strategyName,
        status,
        backtestRuns,
        walkForwardRuns,
        tournament: tournament
          ? {
              run: tournament,
              config: parseJsonColumn(tournament.configJson),
              report: parseJsonColumn(tournament.reportJson),
              failureReasons: parseJsonColumn(tournament.failureReasonsJson),
            }
          : null,
        paperActivation,
        paperValidationReports: paperValidationReports.map((report) => ({
          report,
          payload: parseJsonColumn(report.reportJson),
          failureReasons: parseJsonColumn(report.failureReasonsJson),
        })),
      });
    } catch (err) {
      console.error("[research/strategy-pipeline/results]", err);
      res.status(500).json({
        ok: false,
        error: "Failed to load candidate results",
        message: (err as Error).message,
      });
    }
  });

  app.get("/api/research/signal-gate-recommendations/review", async (req, res) => {
    const parsed = signalGateRecommendationQuerySchema.safeParse(req.query ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid query",
        details: parsed.error.flatten(),
      });
    }
    try {
      const userId = getRequestUserId(req);
      const report = await buildSignalGateRecommendationReport(storage, userId, {
        limit: parsed.data.limit,
        minClearSamples: parsed.data.minClearSamples,
      });
      const sinceIso = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
      const actions = await storage.listSignalGateRecommendationActions(userId, {
        sinceIso,
        limit: 500,
      });
      const reviewed = new Map(actions.map((action) => [action.recommendationId, action]));
      const pending = report.recommendations.filter((recommendation) => !reviewed.has(recommendation.id));
      res.json({
        ok: true,
        generatedAt: report.generatedAt,
        pending,
        reviewed: actions.map((action) => ({
          id: action.id,
          recommendationId: action.recommendationId,
          strategy: action.strategy,
          gateAction: action.gateAction,
          action: action.action,
          actionAt: action.actionAt,
          appliedBy: action.appliedBy,
          status: action.status,
          evidence: parseJsonColumn(action.evidenceJson),
          result: parseJsonColumn(action.resultJson),
        })),
        summary: {
          ...report.summary,
          pending: pending.length,
          reviewed: actions.length,
        },
        notes: report.notes,
      });
    } catch (err) {
      console.error("[research/signal-gate-recommendations/review]", err);
      res.status(500).json({
        error: "Failed to load signal gate review queue",
        message: (err as Error).message,
      });
    }
  });

  app.post("/api/research/signal-gate-recommendations/:id/apply", async (req, res) => {
    const parsed = signalGateRecommendationActionBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }
    try {
      const userId = getRequestUserId(req);
      const report = await buildSignalGateRecommendationReport(storage, userId, {
        limit: parsed.data.limit,
        minClearSamples: parsed.data.minClearSamples,
      });
      const recommendation = report.recommendations.find((item) => item.id === req.params.id);
      if (!recommendation) {
        return res.status(404).json({ error: "Recommendation not found" });
      }

      const now = new Date().toISOString();
      let result: Record<string, unknown> = {
        applied: true,
        message: "Recommendation recorded; no runtime gate was changed.",
      };
      if (recommendation.action === "create_research_sweep") {
        if (!recommendation.suggestedSweep) {
          return res.status(400).json({ error: "Recommendation does not include a sweep suggestion." });
        }
        const dates = defaultResearchSweepDates();
        const symbols = parsed.data.symbols == null
          ? Array.from(DEFAULT_STOCK_WATCHLIST).slice(0, 24)
          : Array.isArray(parsed.data.symbols)
            ? parsed.data.symbols
            : parsed.data.symbols.split(",").map((symbol) => symbol.trim()).filter(Boolean);
        const job = await sweepJobManager.start(storage, {
          userId,
          name: recommendation.suggestedSweep.name,
          strategy: recommendation.suggestedSweep.strategy as any,
          symbols,
          start: parsed.data.start ?? dates.start,
          end: parsed.data.end ?? dates.end,
          grid: recommendation.suggestedSweep.grid,
          preset: recommendation.suggestedSweep.preset,
          maxVariants: recommendation.suggestedSweep.maxVariants,
        });
        result = {
          applied: true,
          sweepRunId: job.sweepRunId,
          jobId: job.jobId,
          status: job.status,
          message: "Research sweep started from gate recommendation.",
        };
      }

      const action = await storage.logSignalGateRecommendationAction(userId, {
        recommendationId: recommendation.id,
        generatedAt: report.generatedAt,
        strategy: recommendation.strategy,
        gateAction: recommendation.action,
        action: "applied",
        actionAt: now,
        appliedBy: `user:${userId}`,
        status: String(result.status ?? "recorded"),
        evidenceJson: JSON.stringify(recommendation),
        resultJson: JSON.stringify(result),
      });
      res.json({ ok: true, recommendation, action, result });
    } catch (err) {
      console.error("[research/signal-gate-recommendations/apply]", err);
      res.status(500).json({
        error: "Failed to apply signal gate recommendation",
        message: (err as Error).message,
      });
    }
  });

  app.post("/api/research/signal-gate-recommendations/:id/dismiss", async (req, res) => {
    const parsed = signalGateRecommendationActionBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }
    try {
      const userId = getRequestUserId(req);
      const report = await buildSignalGateRecommendationReport(storage, userId, {
        limit: parsed.data.limit,
        minClearSamples: parsed.data.minClearSamples,
      });
      const recommendation = report.recommendations.find((item) => item.id === req.params.id);
      if (!recommendation) {
        return res.status(404).json({ error: "Recommendation not found" });
      }
      const result = { dismissed: true, message: "Recommendation dismissed by reviewer." };
      const action = await storage.logSignalGateRecommendationAction(userId, {
        recommendationId: recommendation.id,
        generatedAt: report.generatedAt,
        strategy: recommendation.strategy,
        gateAction: recommendation.action,
        action: "dismissed",
        actionAt: new Date().toISOString(),
        appliedBy: `user:${userId}`,
        status: "dismissed",
        evidenceJson: JSON.stringify(recommendation),
        resultJson: JSON.stringify(result),
      });
      res.json({ ok: true, recommendation, action, result });
    } catch (err) {
      console.error("[research/signal-gate-recommendations/dismiss]", err);
      res.status(500).json({
        error: "Failed to dismiss signal gate recommendation",
        message: (err as Error).message,
      });
    }
  });

  app.get("/api/research/strategy-evaluations", async (req, res) => {
    try {
      const userId = getRequestUserId(req);
      const limit = parsePositiveIntQuery(req.query.limit, 50) ?? 50;
      const strategy = typeof req.query.strategy === "string" && req.query.strategy.trim()
        ? req.query.strategy.trim()
        : undefined;
      const type = typeof req.query.type === "string" && req.query.type.trim()
        ? req.query.type.trim()
        : undefined;
      const evaluations = await storage.getStrategyEvaluations(userId, {
        strategy,
        type,
        limit,
      });
      res.json({ ok: true, evaluations });
    } catch (err) {
      console.error("[research/strategy-evaluations]", err);
      res.status(500).json({
        error: "Failed to load strategy evaluations",
        message: (err as Error).message,
      });
    }
  });

  app.post("/api/research/strategy-evaluations/run", async (req, res) => {
    const bodySchema = z.object({
      windowDays: z.number().int().positive().max(730).optional(),
      minTrades: z.number().int().positive().max(1000).optional(),
      minBucketTrades: z.number().int().positive().max(1000).optional(),
    });
    const parsed = bodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }
    try {
      const result = await evaluateStrategyPerformance(getRequestUserId(req), parsed.data, storage);
      res.json({ ok: true, ...result });
    } catch (err) {
      console.error("[research/strategy-evaluations/run]", err);
      res.status(500).json({
        error: "Failed to run strategy evaluator",
        message: (err as Error).message,
      });
    }
  });

  app.get("/api/research/signal-shadow/scheduler", async (req, res) => {
    try {
      const scheduler = getSignalShadowScheduler(storage);
      res.json(await scheduler.getFreshnessStatus(getRequestUserId(req)));
    } catch (err) {
      console.error("[research/signal-shadow/scheduler]", err);
      res.status(500).json({
        error: "Failed to load signal shadow scheduler status",
        message: (err as Error).message,
      });
    }
  });

  app.post("/api/research/signal-shadow/scheduler/run", async (req, res) => {
    try {
      const scheduler = getSignalShadowScheduler(storage);
      const state = await scheduler.runOnce("manual");
      const freshness = await scheduler.getFreshnessStatus(getRequestUserId(req));
      res.json({ state, freshness });
    } catch (err) {
      console.error("[research/signal-shadow/scheduler/run]", err);
      res.status(500).json({
        error: "Failed to run signal shadow scheduler",
        message: (err as Error).message,
      });
    }
  });

  app.post("/api/research/signal-shadow/maintenance", async (req, res) => {
    const parsed = shadowEvaluationMaintenanceBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid body", details: parsed.error.flatten() });
    }
    try {
      const report = await runShadowEvaluationMaintenance(
        storage,
        getRequestUserId(req),
        parsed.data,
      );
      res.json({ ok: true, report });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const confirmationError = message.includes("confirmationText=");
      res.status(confirmationError ? 400 : 500).json({
        error: confirmationError ? "Explicit confirmation required" : "Failed to inspect shadow evaluations",
        message,
      });
    }
  });

  app.get("/api/research/data/public-context/scheduler", async (_req, res) => {
    res.json(getPublicContextScheduler(storage).getState());
  });

  app.post("/api/research/data/public-context/scheduler/run", async (_req, res) => {
    const state = await getPublicContextScheduler(storage).runOnce();
    res.json({ ok: !state.lastError, state });
  });

  app.get("/api/research/rayner-forward-observer/scheduler", async (_req, res) => {
    res.json(getRaynerForwardObserverScheduler(storage).getState());
  });

  app.get("/api/research/paper-sandbox", async (req,res)=>{
    res.json({enabled:process.env.RESEARCH_RAYNER_PAPER_SANDBOX_ENABLED==="1",
      snapshot:await getLatestPaperSandbox(storage,getRequestUserId(req))});
  });

  app.get("/api/research/alpaca-paper-benchmark", async (req,res)=>{
    res.json({enabled:process.env.RESEARCH_ALPACA_PAPER_BENCHMARK_ENABLED==="1",
      state:await getPaperBenchmarkState(storage,getRequestUserId(req))});
  });

  app.post("/api/research/rayner-forward-observer/scheduler/run", async (_req, res) => {
    const state = await getRaynerForwardObserverScheduler(storage).runOnce();
    res.json({ ok: !state.lastError, state });
  });

  app.post("/api/admin/ml/train-signal-model", async (req, res) => {
    const parsed = signalModelTrainBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }

    try {
      const userId = getRequestUserId(req);
      const report = await trainSignalOpportunityModel(userId, {
        persist: parsed.data.persist !== false,
      });
      clearUserRouteCaches(userId);
      refreshMlDashboardCache(userId, "admin/ml/train-signal-model");
      res.json(report);
    } catch (err) {
      console.error("[admin/ml/train-signal-model]", err);
      res.status(500).json({
        error: "Signal model training failed",
        message: (err as Error).message,
      });
    }
  });

  app.get("/api/admin/ml/runtime-config", async (req, res) => {
    try {
      const userId = getRequestUserId(req);
      const runtimeConfig = await storage.getMlRuntimeConfig(userId);
      const [liveModelArtifact, shadowModelArtifact, latestModelArtifact] = await Promise.all([
        runtimeConfig.liveModel.startsWith("logistic-")
          ? storage.getMlModel(runtimeConfig.liveModel, userId)
          : Promise.resolve(null),
        runtimeConfig.shadowModel?.startsWith("logistic-")
          ? storage.getMlModel(runtimeConfig.shadowModel, userId)
          : Promise.resolve(null),
        storage.getLatestMlModel(userId),
      ]);

      res.json({
        live_model: runtimeConfig.liveModel,
        shadow_model: runtimeConfig.shadowModel,
        shadow_mode_enabled: runtimeConfig.shadowModeEnabled === 1,
        gate_mode: runtimeConfig.gateMode ?? "rank",
        ml_role: runtimeConfig.mlRole ?? "sizer",
        promoted_at: runtimeConfig.promotedAt ?? null,
        updated_at: runtimeConfig.updatedAt,
        artifacts: {
          live: liveModelArtifact
            ? {
                version: liveModelArtifact.version,
                trained_at: liveModelArtifact.trainedAt,
                holdout_auc: liveModelArtifact.holdoutAuc,
                holdout_brier: liveModelArtifact.holdoutBrier,
              }
            : null,
          shadow: shadowModelArtifact
            ? {
                version: shadowModelArtifact.version,
                trained_at: shadowModelArtifact.trainedAt,
                holdout_auc: shadowModelArtifact.holdoutAuc,
                holdout_brier: shadowModelArtifact.holdoutBrier,
              }
            : null,
          latest: latestModelArtifact
            ? {
                version: latestModelArtifact.version,
                trained_at: latestModelArtifact.trainedAt,
                holdout_auc: latestModelArtifact.holdoutAuc,
                holdout_brier: latestModelArtifact.holdoutBrier,
              }
            : null,
        },
      });
    } catch (err) {
      console.error("[admin/ml/runtime-config]", err);
      res.status(500).json({
        error: "Failed to load ML runtime config",
        message: (err as Error).message,
      });
    }
  });

  app.post("/api/admin/ml/promote", async (req, res) => {
    const parsed = mlPromoteBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }

    try {
      const userId = getRequestUserId(req);
      const [shadowSummary, runtimeConfig] = await Promise.all([
        buildShadowSummaryPayload(userId),
        storage.getMlRuntimeConfig(userId),
      ]);
      const targetModel =
        parsed.data.modelId ||
        parsed.data.modelVersion ||
        runtimeConfig.shadowModel ||
        "heuristic-v1";
      const isHeuristicModel = targetModel === "heuristic-v1";
      const trainedModel = isHeuristicModel
        ? null
        : await storage.getMlModel(targetModel, userId);
      if (!isHeuristicModel && !trainedModel) {
        return res.status(400).json({
          error: "Promotion failed",
          message: `No trained ${targetModel} model is available to promote.`,
        });
      }
      if (!isHeuristicModel && !shadowSummary.promotionGate.canPromote) {
        return res.status(400).json({
          error: "Promotion gate not met",
          shadowSummary,
        });
      }

      const promotedAt = new Date().toISOString();
      const metrics = await resolvePromotionMetrics({
        userId,
        walkForwardRunId: parsed.data.walkForwardRunId,
        winRate: parsed.data.winRate,
        profitFactor: parsed.data.profitFactor,
        maxDrawdown: parsed.data.maxDrawdown,
      });
      const updated = await storage.saveMlRuntimeConfig({
        liveModel: targetModel,
        shadowModel:
          isHeuristicModel
            ? runtimeConfig.shadowModel ?? "logistic-v2"
            : runtimeConfig.liveModel,
        shadowModeEnabled: 1,
        mlRole: isHeuristicModel ? "logging_only" : runtimeConfig.mlRole,
        promotedAt,
      }, userId);
      const promotion = await storage.createModelPromotion({
        modelId: targetModel,
        promotedAt,
        walkForwardRunId: metrics.walkForwardRunId,
        winRate: metrics.winRate,
        profitFactor: metrics.profitFactor,
        maxDrawdown: metrics.maxDrawdown,
      }, userId);
      clearUserRouteCaches(userId);
      refreshMlDashboardCache(userId, "admin/ml/promote");
      res.json({ ok: true, runtimeConfig: updated, promotion, shadowSummary });
    } catch (err) {
      console.error("[admin/ml/promote]", err);
      res.status(500).json({
        error: "Promotion failed",
        message: (err as Error).message,
      });
    }
  });

  app.get("/api/admin/ml/lightgbm-evaluate", requireAuth, async (req, res) => {
    try {
        const dataset = (req.query["dataset"] as string | undefined) ?? "run37_42_unique";
        const allowedDatasets = new Set(["run37", "run42", "run37_42_unique", "nim_all_unique"]);
        if (!allowedDatasets.has(dataset)) {
          return res.status(400).json({ error: "Invalid dataset. Use: run37, run42, run37_42_unique, nim_all_unique" });
        }
        const sidecarDir = join(process.cwd(), "server", "ml", "python-sidecar");
        const dbPath = join(process.cwd(), "data", "trading-agent.db");
        const python = process.platform === "win32" ? join(sidecarDir, ".venv", "Scripts", "python.exe") : join(sidecarDir, ".venv", "bin", "python");
        const scriptPath = join(sidecarDir, "evaluate_lightgbm.py");

        const output = await new Promise<string>((resolve, reject) => {
          const proc = spawn(python, [scriptPath, "--db", dbPath, "--dataset", dataset], {
            cwd: sidecarDir,
            timeout: 120_000,
          });
          const chunks: Buffer[] = [];
          const errChunks: Buffer[] = [];
          proc.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
          proc.stderr.on("data", (chunk: Buffer) => errChunks.push(chunk));
          proc.on("close", (code) => {
            if (code !== 0) {
              reject(new Error(`LightGBM evaluate exited ${code}: ${Buffer.concat(errChunks).toString().slice(0, 500)}`));
            } else {
              resolve(Buffer.concat(chunks).toString());
            }
          });
          proc.on("error", reject);
        });

        const report = JSON.parse(output) as Record<string, unknown>;
        res.json({ ok: true, dataset, report });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: "LightGBM evaluate failed", message: msg });
    }
  });

  app.get("/api/ml/kronos/health", async (_req, res) => {
    try {
      res.json(await getKronosHealth(readKronosConfigFromEnv()));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(503).json({ ok: false, enabled: true, error: "Kronos health check failed", message: msg });
    }
  });

  app.post("/api/ml/kronos/check-signal", async (req, res) => {
    const parsed = kronosCheckBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid Kronos check body",
        details: parsed.error.flatten(),
      });
    }
    try {
      const response = await requestKronosCheck(parsed.data, readKronosConfigFromEnv());
      res.json(response);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(503).json({ ok: false, error: "Kronos signal check failed", message: msg });
    }
  });

  app.get("/api/circuit-breaker", async (req, res) => {
    try {
      res.json(await buildCircuitBreakerPayload(getRequestUserId(req)));
    } catch (err) {
      console.error("[circuit-breaker]", err);
      res.status(500).json({
        error: "Failed to fetch circuit breaker status",
        message: (err as Error).message,
      });
    }
  });

  app.post("/api/admin/circuit-breaker/trip", async (req, res) => {
    const parsed = circuitBreakerManualBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }
    try {
      const userId = getRequestUserId(req);
      tripUserEngineCircuitBreaker(userId, parsed.data.reason ?? "Manual trip");
      clearUserRouteCaches(userId);
      res.json(await buildCircuitBreakerPayload(userId));
    } catch (err) {
      console.error("[admin/circuit-breaker/trip]", err);
      res.status(500).json({
        error: "Manual trip failed",
        message: (err as Error).message,
      });
    }
  });

  app.post("/api/admin/circuit-breaker/reset", async (req, res) => {
    try {
      const userId = getRequestUserId(req);
      await assertCircuitBreakerResetAllowedForUser(userId);
      resetUserEngineCircuitBreaker(userId);
      clearUserRouteCaches(userId);
      res.json(await buildCircuitBreakerPayload(userId));
    } catch (err) {
      const message = (err as Error).message;
      console.warn("[admin/circuit-breaker/reset]", message);
      res.status(409).json({
        error: "Circuit breaker reset failed",
        message,
      });
    }
  });

  app.get("/api/analytics/attribution", async (req, res) => {
    try {
      const days = parsePositiveIntQuery(req.query.days);
      const strategyFilter =
        typeof req.query.strategy === "string" && req.query.strategy.trim().length > 0
          ? req.query.strategy.trim()
          : null;
      const minTrades = parsePositiveIntQuery(req.query.minTrades, 1) ?? 1;
      const allClosedTrades = await storage.getClosedTrades(getRequestUserId(req));
      const nowMs = Date.now();
      const filteredTrades = allClosedTrades.filter((trade) => {
        if (strategyFilter && trade.strategy !== strategyFilter) return false;
        if (!days) return true;
        const closedTime = new Date(trade.closedAt ?? trade.timestamp).getTime();
        if (!Number.isFinite(closedTime)) return false;
        return closedTime >= nowMs - days * 24 * 60 * 60 * 1000;
      });

      const report = await buildAttributionReport(filteredTrades);
      res.json({
        ...report,
        buckets: report.buckets.filter((bucket) => bucket.tradeCount >= minTrades),
        filters: {
          days: days ?? null,
          strategy: strategyFilter,
          minTrades,
        },
      });
    } catch (err) {
      console.error("[analytics/attribution]", err);
      res.status(500).json({
        error: "Failed to build attribution report",
        message: (err as Error).message,
      });
    }
  });

  app.get("/api/analytics/shadow-evaluation", async (_req, res) => {
    try {
      res.json(await buildShadowSummaryPayload(getRequestUserId(_req)));
    } catch (err) {
      console.error("[analytics/shadow-evaluation]", err);
      res.status(500).json({
        error: "Failed to build shadow summary",
        message: (err as Error).message,
      });
    }
  });

  app.get("/api/analytics/signal-learning/summary", async (req, res) => {
    try {
      res.json(await buildSignalLearningSummary(getRequestUserId(req)));
    } catch (err) {
      console.error("[analytics/signal-learning/summary]", err);
      res.status(500).json({
        error: "Failed to build signal learning summary",
        message: (err as Error).message,
      });
    }
  });

  app.get("/api/analytics/signal-replay", async (req, res) => {
    try {
      const page = parsePositiveIntQuery(req.query.page, 1) ?? 1;
      const limit = parsePositiveIntQuery(req.query.limit, 50) ?? 50;
      const symbol =
        typeof req.query.symbol === "string" && req.query.symbol.trim().length > 0
          ? req.query.symbol.trim()
          : null;
      const strategy =
        typeof req.query.strategy === "string" && req.query.strategy.trim().length > 0
          ? req.query.strategy.trim()
          : null;
      const verdict =
        req.query.verdict === "correct" ||
        req.query.verdict === "incorrect" ||
        req.query.verdict === "mixed" ||
        req.query.verdict === "neutral" ||
        req.query.verdict === "all"
          ? req.query.verdict
          : null;
      const day =
        typeof req.query.day === "string" && isValidCalendarDayParam(req.query.day)
          ? req.query.day
          : null;
      res.json(
        await buildSignalReplayPage({
          userId: getRequestUserId(req),
          page,
          limit,
          symbol,
          strategy,
          verdict,
          day,
        }),
      );
    } catch (err) {
      console.error("[analytics/signal-replay]", err);
      res.status(500).json({
        error: "Failed to build signal replay page",
        message: (err as Error).message,
      });
    }
  });

  app.get("/api/analytics/signal-replay/:id", async (req, res) => {
    try {
      const signalId = parseInt(String(req.params.id ?? ""), 10);
      if (!Number.isFinite(signalId) || signalId <= 0) {
        return res.status(400).json({ error: "Invalid signal id" });
      }
      const detail = await buildSignalReplayDetail(getRequestUserId(req), signalId);
      if (!detail) {
        return res.status(404).json({ error: "Signal replay not found" });
      }
      res.json(detail);
    } catch (err) {
      console.error("[analytics/signal-replay/:id]", err);
      res.status(500).json({
        error: "Failed to build signal replay detail",
        message: (err as Error).message,
      });
    }
  });

  app.get("/api/analytics/recommendations", async (req, res) => {
    try {
      const days = parsePositiveIntQuery(req.query.days, 90) ?? 90;
      const [closedTrades, agentReward, dismissedLogs] = await Promise.all([
        storage.getClosedTrades(getRequestUserId(req)),
        storage.getAgentReward(getRequestUserId(req)),
        storage.getWeightRecommendationLogSince(new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(), getRequestUserId(req)),
      ]);
      const filteredTrades = closedTrades.filter((trade) => {
        const closedTime = new Date(trade.closedAt ?? trade.timestamp).getTime();
        return Number.isFinite(closedTime) && closedTime >= Date.now() - days * 24 * 60 * 60 * 1000;
      });
      const report = await buildAttributionReport(filteredTrades);
      const currentRegime = normalizeCurrentRegime(getPrimaryRuntimeRegime(getRequestUserId(req)));
      const currentWeights = parseStrategyWeights(agentReward?.strategyWeights);
      const suppressed = dismissedLogs
        .filter((row) => row.action === "dismissed")
        .map((row) => ({ strategy: row.strategy, regime: row.regime }));
      const recommendationSet = generateWeightRecommendations({
        report,
        currentWeights,
        currentRegime,
        suppressed,
      });

      res.json({
        ...recommendationSet,
        sourceDays: days,
      });
    } catch (err) {
      console.error("[analytics/recommendations]", err);
      res.status(500).json({
        error: "Failed to build recommendations",
        message: (err as Error).message,
      });
    }
  });

  app.get("/api/analytics/performance/summary", async (_req, res) => {
    try {
      const closedTrades = await storage.getClosedTrades(getRequestUserId(_req));
      const summary = buildPerformanceSummary(closedTrades);
      res.json(summary);
    } catch (err) {
      console.error("[analytics/performance/summary]", err);
      res.status(500).json({
        error: "Failed to build performance summary",
        message: (err as Error).message,
      });
    }
  });

  app.get("/api/analytics/performance/daily", async (req, res) => {
    try {
      const days = parseDaysQuery(req.query.days);
      const closedTrades = await storage.getClosedTrades(getRequestUserId(req));
      const daily = buildDailyPnLSeries(closedTrades, days);
      res.json(daily);
    } catch (err) {
      console.error("[analytics/performance/daily]", err);
      res.status(500).json({
        error: "Failed to build daily performance",
        message: (err as Error).message,
      });
    }
  });

  app.get("/api/analytics/performance/winrate", async (req, res) => {
    try {
      const window = parsePositiveIntQuery(req.query.window, 10) ?? 10;
      const closedTrades = await storage.getClosedTrades(getRequestUserId(req));
      const series = buildRollingWinRateSeries(closedTrades, window);
      res.json(series);
    } catch (err) {
      console.error("[analytics/performance/winrate]", err);
      res.status(500).json({
        error: "Failed to build win-rate series",
        message: (err as Error).message,
      });
    }
  });

  app.get("/api/analytics/performance/strategies", async (req, res) => {
    try {
      const days = parseDaysQuery(req.query.days);
      const closedTrades = await storage.getClosedTrades(getRequestUserId(req));
      const rows = buildStrategyBreakdown(closedTrades, days);
      res.json(rows);
    } catch (err) {
      console.error("[analytics/performance/strategies]", err);
      res.status(500).json({
        error: "Failed to build strategy breakdown",
        message: (err as Error).message,
      });
    }
  });

  app.get("/api/analytics/performance/trades", async (req, res) => {
    try {
      const page = parsePositiveIntQuery(req.query.page, 1) ?? 1;
      const limit = parsePositiveIntQuery(req.query.limit, 50) ?? 50;
      const strategy =
        typeof req.query.strategy === "string" && req.query.strategy.trim().length > 0
          ? req.query.strategy.trim()
          : null;
      const outcome =
        req.query.outcome === "win" || req.query.outcome === "loss" || req.query.outcome === "breakeven"
          ? req.query.outcome
          : null;
      const symbol =
        typeof req.query.symbol === "string" && req.query.symbol.trim().length > 0
          ? req.query.symbol.trim()
          : null;
      const dateFrom =
        typeof req.query.dateFrom === "string" && isValidCalendarDayParam(req.query.dateFrom)
          ? req.query.dateFrom
          : null;
      const dateTo =
        typeof req.query.dateTo === "string" && isValidCalendarDayParam(req.query.dateTo)
          ? req.query.dateTo
          : null;
      const sortBy = parseTradeSortBy(req.query.sortBy);
      const sortDir = parseSortDirection(req.query.sortDir);

      const [closedTrades, shadowRows] = await Promise.all([
        storage.getClosedTrades(getRequestUserId(req)),
        storage.getRecentShadowEvaluations(2000, getRequestUserId(req)),
      ]);
      const shadowByTradeId = new Map(
        shadowRows
          .filter((row) => row.tradeId != null)
          .map((row) => [row.tradeId as number, row] as const),
      );
      const circuitDates = collectTradeDateKeys(closedTrades);
      const circuitStates = await Promise.all(
        circuitDates.map(async (date) => [date, await storage.getCircuitBreakerState(date, getRequestUserId(req))] as const),
      );
      const circuitBreakerByDate = new Map(circuitStates);

      const payload = buildTradeLogPage({
        trades: closedTrades,
        filters: {
          page,
          limit,
          strategy,
          outcome,
          symbol,
          dateFrom,
          dateTo,
          sortBy,
          sortDir,
        },
        circuitBreakerByDate,
        shadowByTradeId,
      });

      res.json(payload);
    } catch (err) {
      console.error("[analytics/performance/trades]", err);
      res.status(500).json({
        error: "Failed to build trade log",
        message: (err as Error).message,
      });
    }
  });

  app.get("/api/analytics/daily-report", async (req, res) => {
    try {
      const calendarDay = resolveQueryCalendarDay(req.query.date ?? req.query.day);
      const [trades, signals, circuitBreakerState, runtimeConfig, reconciliationHistory] = await Promise.all([
        storage.getTradesForTorontoDay(calendarDay, getRequestUserId(req)),
        storage.getSignalsForTorontoDay(calendarDay, 100000, getRequestUserId(req)),
        storage.getCircuitBreakerState(calendarDay, getRequestUserId(req)),
        storage.getMlRuntimeConfig(getRequestUserId(req)),
        storage.getReconciliationHistory(getRequestUserId(req), 5000),
      ]);
      res.json(
        buildDailyReport({
          date: calendarDay,
          trades,
          signals,
          circuitBreakerState,
          liveModel: runtimeConfig.liveModel,
          reconciliationChecks: reconciliationHistory.filter((row) => row.checkedAt.startsWith(calendarDay)),
        }),
      );
    } catch (err) {
      console.error("[analytics/daily-report]", err);
      res.status(500).json({
        error: "Failed to build daily report",
        message: (err as Error).message,
      });
    }
  });

  app.get("/api/admin/live-validation/daily", async (req, res) => {
    try {
      const userId = getRequestUserId(req);
      const calendarDay = resolveQueryCalendarDay(req.query.date ?? req.query.day);
      const { startIso, endIso } = torontoDayUtcRange(calendarDay);
      const [
        trades,
        signals,
        runtimeConfig,
        recentShadowRows,
        latestReconciliation,
        circuitBreakerStatus,
        marketClock,
      ] = await Promise.all([
        storage.getTradesForTorontoDay(calendarDay, userId),
        storage.getSignalsForTorontoDay(calendarDay, 100000, userId),
        storage.getMlRuntimeConfig(userId),
        storage.getRecentShadowEvaluations(5000, userId),
        storage.getLatestReconciliation(userId),
        buildCircuitBreakerPayload(userId),
        withTimeout(alpaca.getMarketClock(userId).catch(() => null), 1_500, null),
      ]);

      const engine = getUserEngine(userId);
      const runtimeSnapshot = getRuntimeSnapshotForUser(userId);
      const mappedReconciliation = mapReconciliationEntry(latestReconciliation);
      const engineStatus: "running" | "stopped" | "warming_up" | "error" =
        !engine.running
          ? "stopped"
          : mappedReconciliation?.status === "error"
            ? "error"
            : runtimeSnapshot?.entryGuard.status === "warming_up"
              ? "warming_up"
              : "running";
      const pnlSummary = buildPnLSummary(trades);
      const signalSummary = buildSignalStatusSummary(signals);
      const shadowValidation = buildShadowValidationSummary(recentShadowRows, startIso, endIso);

      res.json({
        date: calendarDay,
        generatedAt: new Date().toISOString(),
        runtime: {
          liveModel: runtimeConfig.liveModel,
          shadowModel: runtimeConfig.shadowModel,
          shadowModeEnabled: !!runtimeConfig.shadowModeEnabled,
          gateMode: runtimeConfig.gateMode,
          mlRole: runtimeConfig.mlRole,
          nimLiveSignalFeatures: (process.env.NIM_LIVE_SIGNAL_FEATURES ?? "false").trim().toLowerCase() === "true",
          kronos: {
            enabled: readKronosConfigFromEnv().enabled,
            mode: readKronosConfigFromEnv().mode,
            failOpen: readKronosConfigFromEnv().failOpen,
          },
        },
        health: {
          engineStatus,
          engine,
          marketStatus: marketClock ? (marketClock.is_open ? "open" : "closed") : "unknown",
          isMarketOpen: marketClock?.is_open ?? null,
          nextClose: marketClock?.next_close ?? null,
          circuitBreakerStatus: circuitBreakerStatus.status,
          reconciliation: mappedReconciliation,
          wsStatus: runtimeSnapshot?.wsStatus ?? getMarketDataStreamHealth(),
        },
        pnl: pnlSummary,
        signals: signalSummary,
        shadowValidation,
        openTrades: trades
          .filter((trade) => trade.status === "open")
          .map((trade) => ({
            id: trade.id,
            symbol: trade.symbol,
            side: trade.side,
            strategy: trade.strategy,
            quantity: trade.quantity,
            entryPrice: trade.entryPrice,
            timestamp: trade.timestamp,
          })),
        verdict: buildLiveValidationVerdict({
          engineStatus,
          reconciliationStatus: mappedReconciliation?.status ?? null,
          signalSummary,
          pnlSummary,
        }),
      });
    } catch (err) {
      console.error("[admin/live-validation/daily]", err);
      res.status(500).json({
        error: "Failed to build live validation report",
        message: (err as Error).message,
      });
    }
  });

  app.post("/api/backtest/run", async (req, res) => {
    const parsed = backtestConfigSchema.safeParse(req.body ?? {});
    const relativeStrengthParsed = parsed.success
      ? null
      : relativeStrengthBacktestBodySchema.safeParse(req.body ?? {});
    const openingRangeParsed = parsed.success || relativeStrengthParsed?.success
      ? null
      : openingRangeBreakoutBacktestBodySchema.safeParse(req.body ?? {});
    const vixMeanReversionParsed = parsed.success || relativeStrengthParsed?.success || openingRangeParsed?.success
      ? null
      : vixMeanReversionBacktestBodySchema.safeParse(req.body ?? {});
    if (!parsed.success && !relativeStrengthParsed?.success && !openingRangeParsed?.success && !vixMeanReversionParsed?.success) {
      return res.status(400).json({
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }

    try {
      let config: BacktestConfig;
      if (parsed.success) {
        config = parsed.data;
      } else if (relativeStrengthParsed && relativeStrengthParsed.success) {
        config = buildRelativeStrengthBacktestConfig(relativeStrengthParsed.data);
      } else if (openingRangeParsed && openingRangeParsed.success) {
        config = buildOpeningRangeBreakoutBacktestConfig(openingRangeParsed.data);
      } else if (vixMeanReversionParsed && vixMeanReversionParsed.success) {
        config = buildVixMeanReversionBacktestConfig(vixMeanReversionParsed.data);
      } else {
        return res.status(400).json({ error: "Invalid body" });
      }
      const result = await startBacktestRun(getRequestUserId(req), config);
      res.json({
        ok: true,
        kind: "backtest",
        runId: result.runId,
      });
    } catch (error) {
      res.status(500).json({
        error: "Failed to start backtest",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.get("/api/backtest/status", async (req, res) => {
    try {
      const kind =
        req.query.kind === "walk_forward" || req.query.kind === "backtest"
          ? (req.query.kind as BacktestRunKind)
          : undefined;
      res.json(await buildBacktestStatusPayload(getRequestUserId(req), kind));
    } catch (error) {
      res.status(500).json({
        error: "Failed to load backtest status",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.get("/api/backtest/results", async (req, res) => {
    try {
      const latest = await storage.getLatestBacktestRun("backtest", getRequestUserId(req));
      res.json({
        run: latest,
        summary: parseJsonColumn(latest?.summaryJson),
        result: parseJsonColumn(latest?.resultJson),
      });
    } catch (error) {
      res.status(500).json({
        error: "Failed to load latest backtest result",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post("/api/backtest/walk-forward", async (req, res) => {
    const parsed = walkForwardBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }

    try {
      const result = await startWalkForwardRun(
        getRequestUserId(req),
        parsed.data.backtestConfig,
        parsed.data.walkForwardConfig,
      );
      res.json({
        ok: true,
        kind: "walk_forward",
        runId: result.runId,
      });
    } catch (error) {
      res.status(500).json({
        error: "Failed to start walk-forward run",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.get("/api/backtest/walk-forward/results", async (req, res) => {
    try {
      const latest = await storage.getLatestBacktestRun("walk_forward", getRequestUserId(req));
      res.json({
        run: latest,
        summary: parseJsonColumn(latest?.summaryJson),
        result: parseJsonColumn(latest?.resultJson),
      });
    } catch (error) {
      res.status(500).json({
        error: "Failed to load walk-forward results",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post("/api/backtest/generate-training-data", async (req, res) => {
    const parsed = generateTrainingDataBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }

    try {
      const payload = await generateTrainingDataFromRun(
        parsed.data.runId,
        getRequestUserId(req),
        parsed.data.opts,
      );
      res.json(payload);
    } catch (error) {
      res.status(500).json({
        error: "Failed to generate training data",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.get("/api/backtest/history", async (req, res) => {
    try {
      const kind =
        req.query.kind === "walk_forward" || req.query.kind === "backtest"
          ? (req.query.kind as BacktestRunKind)
          : undefined;
      const limit = parsePositiveIntQuery(req.query.limit, 20) ?? 20;
      const runs = await storage.listBacktestRuns(getRequestUserId(req), { kind, limit });
      res.json(
        runs.map((run) => ({
          ...run,
          summary: parseJsonColumn(run.summaryJson),
          progress: parseJsonColumn(run.progressJson),
        })),
      );
    } catch (error) {
      res.status(500).json({
        error: "Failed to load backtest history",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post("/api/research/tournament", async (req, res) => {
    const parsed = tournamentRunBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }

    try {
      const payload = await runTournamentFromBacktestRun(
        storage,
        getRequestUserId(req),
        parsed.data,
      );
      res.json({
        ok: true,
        ...payload,
      });
    } catch (error) {
      res.status(500).json({
        error: "Failed to run strategy tournament",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.get("/api/research/tournament/history", async (req, res) => {
    try {
      const limit = parsePositiveIntQuery(req.query.limit, 20) ?? 20;
      const status = typeof req.query.status === "string" && req.query.status.trim()
        ? req.query.status.trim()
        : undefined;
      const runs = await storage.listStrategyTournamentRuns(getRequestUserId(req), { limit, status });
      res.json(
        runs.map((run) => ({
          ...run,
          config: parseJsonColumn(run.configJson),
          report: parseJsonColumn(run.reportJson),
          failureReasons: parseJsonColumn(run.failureReasonsJson),
        })),
      );
    } catch (error) {
      res.status(500).json({
        error: "Failed to load strategy tournament history",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.get("/api/ops/pre-restart-check", async (req, res) => {
    try {
      const userId = getRequestUserId(req);
      const report = await buildPreRestartCheckReport(storage, {
        userId,
        getBrokerPositions: alpaca.getPositions,
      });
      res.json(report);
    } catch (err) {
      console.error("[ops/pre-restart-check]", err);
      res.status(500).json({
        error: "Failed to run pre-restart check",
        message: (err as Error).message,
      });
    }
  });

  app.get("/api/ops/engine-maintenance", async (_req, res) => {
    res.json(getScheduledEngineMaintenanceState());
  });

  app.post("/api/ops/engine-maintenance/run", async (_req, res) => {
    try {
      const report = await runScheduledEngineMaintenanceNow(storage, "manual_api");
      res.json(report);
    } catch (err) {
      console.error("[ops/engine-maintenance/run]", err);
      res.status(500).json({
        error: "Failed to run scheduled engine maintenance",
        message: (err as Error).message,
      });
    }
  });

  app.post("/api/research/data/backfill-bars", async (req, res) => {
    const parsed = researchBackfillBarsBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }

    const symbols = Array.isArray(parsed.data.symbols)
      ? parsed.data.symbols
      : parsed.data.symbols.split(",").map((symbol) => symbol.trim()).filter(Boolean);

    try {
      const report = await backfillAlpacaResearchBars(storage, {
        userId: getRequestUserId(req),
        symbols,
        timeframe: parsed.data.timeframe,
        start: parsed.data.start,
        end: parsed.data.end,
        source: parsed.data.source ?? "alpaca",
        failFast: parsed.data.failFast,
      });
      res.json({
        ok: report.failed.length === 0,
        report,
      });
    } catch (error) {
      if (error instanceof ResearchBackfillError) {
        return res.status(error.statusCode).json({
          error: error.message,
        });
      }
      res.status(500).json({
        error: "Failed to backfill research market bars",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post("/api/research/data/backfill-macro", async (req, res) => {
    const parsed = researchBackfillMacroBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }

    try {
      const report = await backfillFredMacroSnapshots(storage, {
        userId: getRequestUserId(req),
        start: parsed.data.start,
        end: parsed.data.end,
        source: parsed.data.source ?? "fred",
      });
      res.json({
        ok: true,
        report,
      });
    } catch (error) {
      if (error instanceof MacroBackfillError) {
        return res.status(error.statusCode).json({
          error: error.message,
        });
      }
      res.status(500).json({
        error: "Failed to backfill FRED macro snapshots",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post("/api/research/data/backfill-events", async (req, res) => {
    const parsed = researchBackfillEventsBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }

    const symbols = parsed.data.symbols == null
      ? []
      : Array.isArray(parsed.data.symbols)
        ? parsed.data.symbols
        : parsed.data.symbols.split(",").map((symbol) => symbol.trim()).filter(Boolean);

    try {
      const report = await backfillResearchEvents(storage, {
        userId: getRequestUserId(req),
        start: parsed.data.start,
        end: parsed.data.end,
        symbols,
        sources: parsed.data.sources,
      });
      res.json({
        ok: report.errors.length === 0,
        report,
      });
    } catch (error) {
      if (error instanceof EventBackfillError) {
        return res.status(error.statusCode).json({ error: error.message });
      }
      res.status(500).json({
        error: "Failed to backfill research events",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post("/api/research/data/public-context", async (req, res) => {
    const parsed = researchPublicContextBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: "Invalid body", details: parsed.error.flatten() });
    const symbols = typeof parsed.data.symbols === "string"
      ? parsed.data.symbols.split(",").map((value) => value.trim()).filter(Boolean)
      : parsed.data.symbols;
    try {
      const report = await backfillPublicContext(storage, {
        ...parsed.data,
        symbols,
        userId: getRequestUserId(req),
      });
      res.json({ ok: report.errors.length === 0, report });
    } catch (error) {
      if (error instanceof PublicContextBackfillError) return res.status(error.statusCode).json({ error: error.message });
      res.status(500).json({ error: "Failed to backfill public context", message: error instanceof Error ? error.message : String(error) });
    }
  });

  app.post("/api/research/execution-costs/rebuild", async (req, res) => {
    const parsed = executionCostsRebuildBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }

    try {
      const report = await rebuildPaperExecutionCostProfiles(storage, getRequestUserId(req), {
        generatedAt: parsed.data.generatedAt,
      });
      const latestProfile = await storage.getLatestExecutionCostProfile(getRequestUserId(req), {
        source: "paper",
        scopeType: "universe",
        scopeKey: "ALL",
      });
      res.json({
        ok: true,
        report,
        model: executionCostReportForUi({
          config: readExecutionCostModelConfigFromEnv(),
          latestProfile,
        }),
      });
    } catch (error) {
      res.status(500).json({
        error: "Failed to rebuild paper execution cost profiles",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.get("/api/research/execution-costs/latest", async (req, res) => {
    try {
      const userId = getRequestUserId(req);
      const profiles = await storage.listExecutionCostProfiles(userId, { source: "paper", limit: 20 });
      const latestProfile = await storage.getLatestExecutionCostProfile(userId, {
        source: "paper",
        scopeType: "universe",
        scopeKey: "ALL",
      });
      res.json({
        ok: true,
        model: executionCostReportForUi({
          config: readExecutionCostModelConfigFromEnv(),
          latestProfile,
        }),
        latestProfile,
        profiles,
      });
    } catch (error) {
      res.status(500).json({
        error: "Failed to load execution cost profiles",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post("/api/research/order-telemetry/rebuild", async (req, res) => {
    const parsed = orderTelemetryRebuildBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }

    try {
      const report = await rebuildOrderTelemetryFromBroker(storage, getRequestUserId(req), {
        fetchOrders: alpaca.getOrders,
        limit: parsed.data.limit,
        generatedAt: parsed.data.generatedAt,
      });
      res.json({ ok: true, report });
    } catch (error) {
      res.status(500).json({
        error: "Failed to rebuild paper order telemetry",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.get("/api/research/order-telemetry/latest", async (req, res) => {
    try {
      const snapshot = await latestOrderTelemetrySnapshot(storage, getRequestUserId(req), {
        limit: parsePositiveIntQuery(req.query.limit, 500) ?? 500,
      });
      res.json({ ok: true, ...snapshot });
    } catch (error) {
      res.status(500).json({
        error: "Failed to load paper order telemetry",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post("/api/research/sweeps", async (req, res) => {
    const parsed = researchSweepBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }

    const symbols = Array.isArray(parsed.data.symbols)
      ? parsed.data.symbols
      : parsed.data.symbols.split(",").map((symbol) => symbol.trim()).filter(Boolean);

    try {
      const job = await sweepJobManager.start(storage, {
        userId: getRequestUserId(req),
        name: parsed.data.name,
        strategy: parsed.data.strategy,
        symbols,
        start: parsed.data.start,
        end: parsed.data.end,
        grid: parsed.data.grid,
        preset: parsed.data.preset,
        maxVariants: parsed.data.maxVariants,
        gates: parsed.data.gates,
      });
      res.json({
        ok: true,
        sweepRunId: job.sweepRunId,
        jobId: job.jobId,
        status: job.status,
        job,
      });
    } catch (error) {
      const normalized = normalizeSweepStartError(error);
      if (normalized instanceof SweepError || normalized instanceof SweepJobError) {
        return res.status(normalized.statusCode).json({ error: normalized.message });
      }
      res.status(500).json({
        error: "Failed to start strategy sweep",
        message: normalized instanceof Error ? normalized.message : String(normalized),
      });
    }
  });

  app.get("/api/research/sweeps/history", async (req, res) => {
    try {
      const limit = parsePositiveIntQuery(req.query.limit, 20) ?? 20;
      const runs = await storage.listStrategySweepRuns(getRequestUserId(req), { limit });
      res.json(runs.map((run) => serializeSweepRun(run)));
    } catch (error) {
      res.status(500).json({
        error: "Failed to load sweep history",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.get("/api/research/sweeps/:id", async (req, res) => {
    try {
      const sweepId = Number(req.params.id);
      if (!Number.isInteger(sweepId) || sweepId <= 0) {
        return res.status(400).json({ error: "Invalid sweep id" });
      }
      const userId = getRequestUserId(req);
      res.json(await buildSweepResponse(storage, userId, sweepId));
    } catch (error) {
      if (error instanceof SweepJobError) {
        return res.status(error.statusCode).json({ error: error.message });
      }
      res.status(500).json({
        error: "Failed to load sweep",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post("/api/research/sweeps/:id/cancel", async (req, res) => {
    try {
      const sweepId = Number(req.params.id);
      if (!Number.isInteger(sweepId) || sweepId <= 0) {
        return res.status(400).json({ error: "Invalid sweep id" });
      }
      const userId = getRequestUserId(req);
      const job = await sweepJobManager.cancel(storage, userId, sweepId);
      res.json({
        ok: true,
        sweep: await buildSweepResponse(storage, userId, sweepId, job),
      });
    } catch (error) {
      if (error instanceof SweepJobError) {
        return res.status(error.statusCode).json({ error: error.message });
      }
      res.status(500).json({
        error: "Failed to cancel sweep",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.get("/api/backtest/readiness", async (req, res) => {
    try {
      res.json(await evaluateLiveReadiness(getRequestUserId(req)));
    } catch (error) {
      res.status(500).json({
        error: "Failed to evaluate live readiness",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.get("/api/backtest/auto/status", async (_req, res) => {
    res.json(getBacktestAutomationStatus());
  });

  app.post("/api/backtest/auto/start", async (req, res) => {
    try {
      res.json(
        await queueBacktestAutomation({
          userId: getRequestUserId(req),
          force: req.body?.force === true,
          reason: "manual",
        }),
      );
    } catch (error) {
      res.status(500).json({
        error: "Failed to start automatic backtest pipeline",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post("/api/backtest/auto/stop", async (req, res) => {
    try {
      res.json(stopBacktestAutomation(getRequestUserId(req)));
    } catch (error) {
      res.status(500).json({
        error: "Failed to stop automatic backtest pipeline",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post("/api/admin/weights/apply", async (req, res) => {
    const parsed = weightApplyBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }

    try {
      const days = parsed.data.days ?? 90;
      const [closedTrades, agentReward, dismissedLogs] = await Promise.all([
        storage.getClosedTrades(getRequestUserId(req)),
        storage.getAgentReward(getRequestUserId(req)),
        storage.getWeightRecommendationLogSince(new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(), getRequestUserId(req)),
      ]);
      const filteredTrades = closedTrades.filter((trade) => {
        const closedTime = new Date(trade.closedAt ?? trade.timestamp).getTime();
        return Number.isFinite(closedTime) && closedTime >= Date.now() - days * 24 * 60 * 60 * 1000;
      });
      const report = await buildAttributionReport(filteredTrades);
      const currentRegime = normalizeCurrentRegime(getPrimaryRuntimeRegime(getRequestUserId(req)));
      const currentWeights = parseStrategyWeights(agentReward?.strategyWeights);
      const suppressed = dismissedLogs
        .filter((row) => row.action === "dismissed")
        .map((row) => ({ strategy: row.strategy, regime: row.regime }));
      const recommendationSet = generateWeightRecommendations({
        report,
        currentWeights,
        currentRegime,
        suppressed,
      });
      const recommendation = recommendationSet.recommendations.find(
        (item) =>
          item.strategy === parsed.data.strategy &&
          item.recommendationId === parsed.data.recommendationId,
      );
      if (!recommendation) {
        return res.status(400).json({
          error: "Recommendation not found",
        });
      }

      const nextWeights = normalizeWeights(currentWeights, recommendation.strategy, parsed.data.recommendedWeight);
      const totalWeight = sumWeights(nextWeights);
      if (totalWeight < 0.99 || totalWeight > 1.01) {
        return res.status(400).json({
          error: "Weight normalization drifted out of tolerance",
          totalWeight,
        });
      }

      await storage.updateAgentReward({
        strategyWeights: JSON.stringify(nextWeights),
      }, getRequestUserId(req));
      await storage.logWeightRecommendationAction({
        generatedAt: recommendationSet.generatedAt,
        strategy: recommendation.strategy,
        regime: recommendation.regime,
        previousWeight: recommendation.currentWeight,
        recommendedWeight: recommendation.recommendedWeight,
        action: "applied",
        actionAt: new Date().toISOString(),
        confidence: recommendation.confidence,
        sampleSize: recommendation.sampleSize,
        winRateInRegime: recommendation.winRateInRegime,
      }, getRequestUserId(req));

      res.json({
        ok: true,
        weights: nextWeights,
        recommendation,
      });
    } catch (err) {
      console.error("[admin/weights/apply]", err);
      res.status(500).json({
        error: "Failed to apply recommendation",
        message: (err as Error).message,
      });
    }
  });

  app.post("/api/admin/weights/dismiss", async (req, res) => {
    const parsed = weightDismissBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }

    try {
      const days = parsed.data.days ?? 90;
      const [closedTrades, agentReward, dismissedLogs] = await Promise.all([
        storage.getClosedTrades(getRequestUserId(req)),
        storage.getAgentReward(getRequestUserId(req)),
        storage.getWeightRecommendationLogSince(new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(), getRequestUserId(req)),
      ]);
      const filteredTrades = closedTrades.filter((trade) => {
        const closedTime = new Date(trade.closedAt ?? trade.timestamp).getTime();
        return Number.isFinite(closedTime) && closedTime >= Date.now() - days * 24 * 60 * 60 * 1000;
      });
      const report = await buildAttributionReport(filteredTrades);
      const currentRegime = normalizeCurrentRegime(getPrimaryRuntimeRegime(getRequestUserId(req)));
      const currentWeights = parseStrategyWeights(agentReward?.strategyWeights);
      const suppressed = dismissedLogs
        .filter((row) => row.action === "dismissed")
        .map((row) => ({ strategy: row.strategy, regime: row.regime }));
      const recommendationSet = generateWeightRecommendations({
        report,
        currentWeights,
        currentRegime,
        suppressed,
      });
      const recommendation = recommendationSet.recommendations.find(
        (item) =>
          item.strategy === parsed.data.strategy &&
          item.recommendationId === parsed.data.recommendationId,
      );
      if (!recommendation) {
        return res.status(400).json({
          error: "Recommendation not found",
        });
      }

      await storage.logWeightRecommendationAction({
        generatedAt: recommendationSet.generatedAt,
        strategy: recommendation.strategy,
        regime: recommendation.regime,
        previousWeight: recommendation.currentWeight,
        recommendedWeight: recommendation.recommendedWeight,
        action: "dismissed",
        actionAt: new Date().toISOString(),
        confidence: recommendation.confidence,
        sampleSize: recommendation.sampleSize,
        winRateInRegime: recommendation.winRateInRegime,
      }, getRequestUserId(req));

      res.json({ ok: true, recommendation });
    } catch (err) {
      console.error("[admin/weights/dismiss]", err);
      res.status(500).json({
        error: "Failed to dismiss recommendation",
        message: (err as Error).message,
      });
    }
  });

  app.post("/api/admin/weights/apply-all-eligible", async (req, res) => {
    try {
      const days = parsePositiveIntQuery(req.body?.days, 90) ?? 90;
      const [closedTrades, agentReward, dismissedLogs] = await Promise.all([
        storage.getClosedTrades(getRequestUserId(req)),
        storage.getAgentReward(getRequestUserId(req)),
        storage.getWeightRecommendationLogSince(new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(), getRequestUserId(req)),
      ]);
      const filteredTrades = closedTrades.filter((trade) => {
        const closedTime = new Date(trade.closedAt ?? trade.timestamp).getTime();
        return Number.isFinite(closedTime) && closedTime >= Date.now() - days * 24 * 60 * 60 * 1000;
      });
      const report = await buildAttributionReport(filteredTrades);
      const currentRegime = normalizeCurrentRegime(getPrimaryRuntimeRegime(getRequestUserId(req)));
      const currentWeights = parseStrategyWeights(agentReward?.strategyWeights);
      const suppressed = dismissedLogs
        .filter((row) => row.action === "dismissed")
        .map((row) => ({ strategy: row.strategy, regime: row.regime }));
      const recommendationSet = generateWeightRecommendations({
        report,
        currentWeights,
        currentRegime,
        suppressed,
      });
      const eligible = recommendationSet.recommendations.filter((item) => item.autoApplyEligible);
      if (eligible.length === 0) {
        return res.status(400).json({
          error: "No auto-apply eligible recommendations",
        });
      }

      let nextWeights = { ...currentWeights };
      for (const recommendation of eligible) {
        nextWeights = normalizeWeights(nextWeights, recommendation.strategy, recommendation.recommendedWeight);
      }
      const totalWeight = sumWeights(nextWeights);
      if (totalWeight < 0.99 || totalWeight > 1.01) {
        return res.status(400).json({
          error: "Weight normalization drifted out of tolerance",
          totalWeight,
        });
      }

      await storage.updateAgentReward({
        strategyWeights: JSON.stringify(nextWeights),
      }, getRequestUserId(req));
      const actionAt = new Date().toISOString();
      for (const recommendation of eligible) {
        await storage.logWeightRecommendationAction({
          generatedAt: recommendationSet.generatedAt,
          strategy: recommendation.strategy,
          regime: recommendation.regime,
          previousWeight: recommendation.currentWeight,
          recommendedWeight: recommendation.recommendedWeight,
          action: "auto_applied",
          actionAt,
          confidence: recommendation.confidence,
          sampleSize: recommendation.sampleSize,
          winRateInRegime: recommendation.winRateInRegime,
        }, getRequestUserId(req));
      }

      res.json({
        ok: true,
        applied: eligible,
        weights: nextWeights,
      });
    } catch (err) {
      console.error("[admin/weights/apply-all-eligible]", err);
      res.status(500).json({
        error: "Failed to auto-apply recommendations",
        message: (err as Error).message,
      });
    }
  });

  // Dashboard summary — merges real Alpaca data + bot signals
  app.get("/api/dashboard", async (req, res) => {
    const startedAt = Date.now();
    const calendarDay = resolveQueryCalendarDay(req.query.day);
    const userId = getRequestUserId(req);
    const payload = await getCachedRouteValue(
      dashboardRouteCache,
      userRouteCacheKey(userId, `dashboard:${calendarDay}`),
      DASHBOARD_CACHE_TTL_MS,
      () => buildDashboardPayload(userId, calendarDay),
    );
    const elapsedMs = Date.now() - startedAt;
    if (elapsedMs > 5000) {
      console.warn(`[PERF WARNING] /api/dashboard took ${elapsedMs}ms for userId=${userId}`);
    }
    return res.json(payload);

  });

  app.get("/api/dashboard/core", async (req, res) => {
    const startedAt = Date.now();
    const calendarDay = resolveQueryCalendarDay(req.query.day);
    const userId = getRequestUserId(req);
    const payload = await getCachedRouteValue(
      dashboardRouteCache,
      userRouteCacheKey(userId, `dashboard-core:${calendarDay}`),
      5_000,
      () => buildDashboardCorePayload(userId, calendarDay),
    );
    const elapsedMs = Date.now() - startedAt;
    if (elapsedMs > 2_000) {
      console.warn(`[PERF WARNING] /api/dashboard/core took ${elapsedMs}ms for userId=${userId}`);
    }
    return res.json(payload);
  });

  app.get("/api/dashboard/positions", async (req, res) => {
    const startedAt = Date.now();
    const userId = getRequestUserId(req);
    const payload = await getCachedRouteValue(
      dashboardRouteCache,
      userRouteCacheKey(userId, "dashboard-positions"),
      15_000,
      () => buildDashboardPositionsPayload(userId),
    );
    const elapsedMs = Date.now() - startedAt;
    if (elapsedMs > 3_000) {
      console.warn(`[PERF WARNING] /api/dashboard/positions took ${elapsedMs}ms for userId=${userId}`);
    }
    return res.json(payload);
  });

  app.get("/api/dashboard/signals", async (req, res) => {
    const startedAt = Date.now();
    const calendarDay = resolveQueryCalendarDay(req.query.day);
    const userId = getRequestUserId(req);
    const payload = await getCachedRouteValue(
      dashboardRouteCache,
      userRouteCacheKey(userId, `dashboard-signals:${calendarDay}`),
      15_000,
      () => buildDashboardSignalsPayload(userId, calendarDay),
    );
    const elapsedMs = Date.now() - startedAt;
    if (elapsedMs > 3_000) {
      console.warn(`[PERF WARNING] /api/dashboard/signals took ${elapsedMs}ms for userId=${userId}`);
    }
    return res.json(payload);
  });

  app.get("/api/dashboard/ml", async (req, res) => {
    const startedAt = Date.now();
    const userId = getRequestUserId(req);
    try {
      const { payload, cached, cachedAt } = await getDashboardMlPayloadFromCache(userId);
      const elapsedMs = Date.now() - startedAt;
      if (elapsedMs > 5_000) {
        console.warn(`[PERF WARNING] /api/dashboard/ml took ${elapsedMs}ms for userId=${userId}`);
      }
      return res.json({ ...payload, cached, cachedAt });
    } catch (error) {
      console.error("[dashboard/ml]", error);
      return res.status(500).json({
        error: "Failed to load ML dashboard",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.get("/api/dashboard/analytics", async (req, res) => {
    const startedAt = Date.now();
    const userId = getRequestUserId(req);
    const payload = await getCachedRouteValue(
      dashboardRouteCache,
      userRouteCacheKey(userId, "dashboard-analytics"),
      30_000,
      () => buildDashboardAnalyticsPayload(userId),
    );
    const elapsedMs = Date.now() - startedAt;
    if (elapsedMs > 3_000) {
      console.warn(`[PERF WARNING] /api/dashboard/analytics took ${elapsedMs}ms for userId=${userId}`);
    }
    return res.json(payload);
  });

  // All trades (bot) — optional ?day=YYYY-MM-DD (Toronto calendar day, default today)
  app.get("/api/trades", async (req, res) => {
    const calendarDay = resolveQueryCalendarDay(req.query.day);
    const trades = await storage.getTradesForTorontoDay(calendarDay, getRequestUserId(req));
    res.json(trades);
  });

  // Closed trades (bot)
  app.get("/api/trades/closed", async (_req, res) => {
    const trades = await storage.getClosedTrades(getRequestUserId(_req));
    res.json(trades);
  });

  app.get("/api/research/paper-trade-activity", async (req, res) => {
    try {
      const userId = getRequestUserId(req);
      const calendarDay = resolveQueryCalendarDay(req.query.day);
      const limit = parsePositiveIntQuery(req.query.limit, 20) ?? 20;
      const { startIso, endIso } = torontoDayUtcRange(calendarDay);
      const [allTrades, openTrades, activeActivations] = await Promise.all([
        storage.getTrades(userId),
        storage.getOpenTrades(userId),
        storage.getPaperStrategyActivations(userId, { status: "paper_active", limit: 100 }),
      ]);

      const openedToday = allTrades.filter(
        (trade) => trade.timestamp >= startIso && trade.timestamp < endIso,
      );
      const closedToday = allTrades.filter(
        (trade) => trade.closedAt && trade.closedAt >= startIso && trade.closedAt < endIso,
      );
      const events = [
        ...openedToday.map((trade) => ({
          id: `entry-${trade.id}`,
          tradeId: trade.id,
          timestamp: trade.timestamp,
          symbol: trade.symbol,
          action: trade.side === "sell" ? "SELL_SHORT" : "BUY",
          quantity: trade.quantity,
          price: trade.entryPrice,
          strategy: trade.strategy,
          status: trade.status,
          pnl: null as number | null,
        })),
        ...closedToday.map((trade) => ({
          id: `exit-${trade.id}`,
          tradeId: trade.id,
          timestamp: trade.closedAt ?? trade.timestamp,
          symbol: trade.symbol,
          action: trade.side === "sell" ? "BUY_TO_COVER" : "SELL",
          quantity: trade.quantity,
          price: trade.exitPrice ?? trade.entryPrice,
          strategy: trade.strategy,
          status: "closed",
          pnl: trade.pnl == null ? null : Math.round(Number(trade.pnl) * 100) / 100,
        })),
      ]
        .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
        .slice(0, limit);

      const todayPnl = Math.round(
        closedToday.reduce((sum, trade) => sum + Number(trade.pnl ?? 0), 0) * 100,
      ) / 100;
      const activeStrategies = Array.from(new Set(activeActivations.map((activation) => activation.strategy)));
      const activeStrategyClosedTrades = activeStrategies.length > 0
        ? closedToday.filter((trade) => activeStrategies.includes(trade.strategy))
        : [];
      const activeStrategyPnl = Math.round(
        activeStrategyClosedTrades.reduce((sum, trade) => sum + Number(trade.pnl ?? 0), 0) * 100,
      ) / 100;
      const validationReports = (
        await Promise.all(
          activeActivations.map((activation) =>
            storage.listPaperValidationReports(userId, { activationId: activation.id, limit: 1 }),
          ),
        )
      ).flat();
      const failingValidation = validationReports.find((report) =>
        ["failed", "failed_validation", "auto_paused"].includes(report.status),
      );
      const expectation =
        activeActivations.length === 0
          ? {
              status: "no_active_paper_strategy",
              label: "NO ACTIVE PAPER STRATEGY",
              detail: "A strategy will appear here after it passes backtest, walk-forward, tournament, and paper activation gates.",
            }
          : failingValidation
            ? {
                status: "behind",
                label: "BEHIND",
                detail: `${failingValidation.strategy} latest paper validation status is ${failingValidation.status}.`,
              }
            : activeStrategyClosedTrades.length === 0
              ? {
                  status: "collecting",
                  label: "COLLECTING DATA",
                  detail: "Active paper strategy has not closed a trade today.",
                }
              : activeStrategyPnl >= 0
                ? {
                    status: "on_track",
                    label: "ON TRACK",
                    detail: "Active paper strategy realized P&L is non-negative today.",
                  }
                : {
                    status: "watch",
                    label: "WATCH",
                    detail: "Active paper strategy is negative today; nightly evaluator will compare against validation expectations.",
                  };

      res.json({
        ok: true,
        calendarDay,
        generatedAt: new Date().toISOString(),
        events,
        summary: {
          todayPnl,
          openPositions: openTrades.length,
          openPaperPositions: activeStrategies.length > 0
            ? openTrades.filter((trade) => activeStrategies.includes(trade.strategy)).length
            : openTrades.length,
          activeStrategies,
          activeStrategyPnl,
          closedTradesToday: closedToday.length,
          expectation,
        },
      });
    } catch (err) {
      console.error("[research/paper-trade-activity]", err);
      res.status(500).json({
        error: "Failed to load paper trade activity",
        message: (err as Error).message,
      });
    }
  });

  // Real Alpaca orders
  app.get("/api/orders", async (req, res) => {
    try {
      const orders = await alpaca.getOrders("all", 30, getRequestUserId(req));
      res.json(orders);
    } catch (err) {
      res.status(500).json({ error: "Failed to fetch orders" });
    }
  });

  // Portfolio
  app.get("/api/portfolio", async (_req, res) => {
    const portfolio = await storage.getPortfolio(getRequestUserId(_req));
    res.json(portfolio);
  });

  // Agent reward/performance
  app.get("/api/agent", async (_req, res) => {
    const reward = await storage.getAgentReward(getRequestUserId(_req));
    res.json(reward);
  });

  // Market data
  app.get("/api/market", async (_req, res) => {
    const data = getRuntimeSnapshotForUser(getRequestUserId(_req))?.marketData ?? { stocks: [], crypto: [] };
    res.json(data);
  });

  // Equity curve
  app.get("/api/equity", async (_req, res) => {
    const curve = await storage.getEquityCurve(getRequestUserId(_req));
    res.json(curve);
  });

  // Signals — optional ?day=YYYY-MM-DD (Toronto calendar day, default today)
  app.get("/api/signals", async (req, res) => {
    const calendarDay = resolveQueryCalendarDay(req.query.day);
    const signals = await storage.getSignalsForTorontoDay(calendarDay, 2000, getRequestUserId(req));
    res.json(signals);
  });

  // Real Alpaca account
  app.get("/api/account", async (req, res) => {
    try {
      const account = await alpaca.getAccount(getRequestUserId(req));
      res.json(account);
    } catch (err) {
      res.status(500).json({ error: "Failed to fetch account" });
    }
  });

  // Portfolio history from Alpaca
  app.get("/api/portfolio-history", async (req, res) => {
    try {
      const history = await alpaca.getPortfolioHistory("1W", "1H", getRequestUserId(req));
      res.json(history);
    } catch (err) {
      res.status(500).json({ error: "Failed to fetch portfolio history" });
    }
  });

  // Engine control
  app.post("/api/engine/start", async (req, res) => {
    const userId = getRequestUserId(req);
    await startUserEngine(userId);
    clearUserRouteCaches(userId);
    res.json({ status: "started", userId });
  });

  app.post("/api/engine/stop", async (req, res) => {
    const userId = getRequestUserId(req);
    await stopUserEngine(userId);
    clearUserRouteCaches(userId);
    res.json({ status: "stopped", userId });
  });

  // ============================================================
  // SENTIMENT API ENDPOINTS
  // ============================================================

  // Get sentiment API configuration status
  app.get("/api/sentiment/config", async (_req, res) => {
    res.json({
      configured: isNewsApiConfigured(),
      keyHint: getNewsApiKeyHint(),
    });
  });

  // Get batch sentiment for watchlist symbols
  app.get("/api/sentiment", async (req, res) => {
    if (!isNewsApiConfigured()) {
      return res.status(503).json({
        error: "Finnhub API not configured",
        message: "Set FINNHUB_API_KEY in environment or .env file",
      });
    }

    try {
      const userId = getRequestUserId(req);
      const runtimeSnapshot = getRuntimeSnapshotForUser(userId);
      const watchlistSymbols = runtimeSnapshot?.watchlistConfig?.stocks ?? getWatchlistConfig().stocks;
      const sentiments = await getCachedRouteValue(
        sentimentRouteCache,
        userRouteCacheKey(userId, "sentiment:watchlist"),
        SENTIMENT_ROUTE_CACHE_TTL_MS,
        () => getFastBatchSentiment(watchlistSymbols, userId),
      );
      res.json(sentiments);
    } catch (err) {
      console.error("[sentiment] Failed to fetch batch sentiment:", err);
      res.status(500).json({ error: "Failed to fetch sentiment data" });
    }
  });

  // Get sentiment for specific symbol
  app.get("/api/sentiment/:symbol", async (req, res) => {
    if (!isNewsApiConfigured()) {
      return res.status(503).json({
        error: "Finnhub API not configured",
        message: "Set FINNHUB_API_KEY in environment or .env file",
      });
    }

    try {
      const { symbol } = req.params;
      const userId = getRequestUserId(req);
      const stored = mapStoredSentimentToResult(await storage.getLatestSentiment(symbol, userId));
      if (stored) {
        queueSentimentRefresh([symbol], userId);
        return res.json(stored);
      }
      const result = await getSymbolSentiment(symbol, userId);
      res.json(result ?? null);
    } catch (err) {
      console.error("[sentiment] Failed to fetch sentiment:", err);
      res.status(500).json({ error: "Failed to fetch sentiment data" });
    }
  });

  // Check if sentiment aligns with trade direction
  const sentimentCheckSchema = z.object({
    symbol: z.string(),
    direction: z.enum(["bullish", "bearish"]),
  });

  app.post("/api/sentiment/check", async (req, res) => {
    if (!isNewsApiConfigured()) {
      return res.json({
        aligned: true,
        reason: "Sentiment API not configured - allowing trade",
        sentiment: { score: 0, confidence: 0 },
      });
    }

    const parsed = sentimentCheckSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }

    try {
      const { symbol, direction } = parsed.data;
      const sentiments = await getBatchSentiment([symbol], getRequestUserId(req));
      const sentiment = sentiments[symbol];

      if (!sentiment || sentiment.confidence < 0.3) {
        return res.json({
          aligned: true,
          reason: "Low sentiment confidence - allowing trade",
          sentiment,
        });
      }

      const tradeSide = direction === "bullish" ? "buy" : "sell";
      const aligned = isSentimentAligned(sentiment.score, tradeSide, 0.3);

      res.json({
        aligned,
        reason: aligned
          ? `Sentiment (${sentiment.score.toFixed(2)}) supports ${direction} trade`
          : `Sentiment (${sentiment.score.toFixed(2)}) conflicts with ${direction} trade`,
        sentiment,
      });
    } catch (err) {
      console.error("[sentiment] Check failed:", err);
      res.status(500).json({ error: "Failed to check sentiment" });
    }
  });

  // ============================================================
  // STRATEGY ALLOCATION ENDPOINTS
  // ============================================================

  // Get current strategy allocation
  app.get("/api/portfolio/strategy-allocation", async (req, res) => {
    try {
      const userId = getRequestUserId(req);
      const allocation = await storage.getLatestStrategyAllocationHistory(userId);

      if (!allocation) {
        return res.json({
          allocations: {},
          regime: "unknown",
          volatility: "normal",
          trend: "sideways",
          confidence: 0,
          sampleSize: 0,
          timestamp: new Date().toISOString(),
          rationale: "No allocation history available",
        });
      }

      const allocations = JSON.parse(allocation.allocationJson);

      res.json({
        allocations,
        regime: allocation.regime,
        volatility: allocation.volatility,
        trend: allocation.trend,
        confidence: allocation.confidence,
        sampleSize: allocation.sampleSize,
        timestamp: allocation.timestamp,
        rationale: allocation.rationale,
      });
    } catch (err) {
      console.error("[portfolio] Failed to get strategy allocation:", err);
      res.status(500).json({ error: "Failed to get strategy allocation" });
    }
  });

  // Get strategy allocation history
  app.get("/api/portfolio/strategy-allocation/history", async (req, res) => {
    try {
      const userId = getRequestUserId(req);
      const limit = parseInt(req.query.limit as string) || 30;
      const regime = req.query.regime as string | undefined;

      const history = await storage.getStrategyAllocationHistory(userId, {
        limit,
        regime,
      });

      res.json({
        history: history.map((h) => ({
          id: h.id,
          timestamp: h.timestamp,
          regime: h.regime,
          volatility: h.volatility,
          trend: h.trend,
          allocations: JSON.parse(h.allocationJson),
          rationale: h.rationale,
          confidence: h.confidence,
          sampleSize: h.sampleSize,
        })),
      });
    } catch (err) {
      console.error("[portfolio] Failed to get allocation history:", err);
      res.status(500).json({ error: "Failed to get allocation history" });
    }
  });

  // ============================================================
  // ENSEMBLE PREDICTIONS ENDPOINTS
  // ============================================================

  // Get ensemble predictions
  app.get("/api/ensemble/predictions", async (req, res) => {
    try {
      const userId = getRequestUserId(req);
      const symbol = req.query.symbol as string | undefined;
      const strategy = req.query.strategy as string | undefined;
      const limit = parseInt(req.query.limit as string) || 50;

      const predictions = await storage.getEnsemblePredictions(userId, {
        symbol,
        strategy,
        limit,
      });

      res.json({
        predictions: predictions.map((p) => ({
          id: p.id,
          symbol: p.symbol,
          strategy: p.strategy,
          direction: p.direction,
          timestamp: p.timestamp,
          heuristicProbability: p.heuristicProbability,
          logisticProbability: p.logisticProbability,
          ensembleProbability: p.ensembleProbability,
          ensembleDecision: p.ensembleDecision,
          modelWeights: JSON.parse(p.modelWeightsJson),
          confidence: p.confidence,
          outcome: p.outcome,
          pnl: p.pnl,
          resolvedAt: p.resolvedAt,
        })),
      });
    } catch (err) {
      console.error("[ensemble] Failed to get predictions:", err);
      res.status(500).json({ error: "Failed to get ensemble predictions" });
    }
  });

  // Get ensemble performance metrics
  app.get("/api/ensemble/performance", async (req, res) => {
    try {
      const userId = getRequestUserId(req);
      const days = parseInt(req.query.days as string) || 30;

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

      const calibration = Math.abs(avgProbability - winRate);

      res.json({
        totalPredictions,
        resolvedPredictions: resolvedPredictions.length,
        winRate,
        avgProbability,
        avgWinProbability,
        avgLossProbability,
        calibration,
      });
    } catch (err) {
      console.error("[ensemble] Failed to get performance:", err);
      res.status(500).json({ error: "Failed to get ensemble performance" });
    }
  });

  // ============================================================
  // MODEL PERFORMANCE HISTORY ENDPOINTS
  // ============================================================

  // Get model performance history
  app.get("/api/models/performance", async (req, res) => {
    try {
      const userId = getRequestUserId(req);
      const modelId = req.query.modelId as string | undefined;
      const regime = req.query.regime as string | undefined;
      const limit = parseInt(req.query.limit as string) || 50;

      const history = await storage.getModelPerformanceHistory(userId, {
        modelId,
        regime,
        limit,
      });

      res.json({
        history: history.map((h) => ({
          id: h.id,
          modelId: h.modelId,
          modelName: h.modelName,
          timestamp: h.timestamp,
          regime: h.regime,
          winRate: h.winRate,
          profitFactor: h.profitFactor,
          expectancy: h.expectancy,
          sampleSize: h.sampleSize,
          sharpeRatio: h.sharpeRatio,
          maxDrawdown: h.maxDrawdown,
        })),
      });
    } catch (err) {
      console.error("[models] Failed to get performance history:", err);
      res.status(500).json({ error: "Failed to get model performance history" });
    }
  });

  // ============================================================
  // STRATEGY HEALTH METRICS ENDPOINTS
  // ============================================================

  // Get strategy health metrics
  app.get("/api/strategy/health", async (req, res) => {
    try {
      const userId = getRequestUserId(req);
      const strategy = req.query.strategy as string | undefined;
      const limit = parseInt(req.query.limit as string) || 50;

      const metrics = await storage.getStrategyHealthMetrics(userId, {
        strategy,
        limit,
      });

      res.json({
        metrics: metrics.map((m) => ({
          id: m.id,
          strategy: m.strategy,
          timestamp: m.timestamp,
          regime: m.regime,
          healthScore: m.healthScore,
          winRate: m.winRate,
          profitFactor: m.profitFactor,
          recentTrades: m.recentTrades,
          recentWinRate: m.recentWinRate,
          volatility: m.volatility,
          drawdown: m.drawdown,
          status: m.status,
          degradationReason: m.degradationReason,
        })),
      });
    } catch (err) {
      console.error("[strategy] Failed to get health metrics:", err);
      res.status(500).json({ error: "Failed to get strategy health metrics" });
    }
  });

  // ============================================================
  // PORTFOLIO OPTIMIZATION HISTORY ENDPOINTS
  // ============================================================

  // Get portfolio optimization history
  app.get("/api/portfolio/optimization", async (req, res) => {
    try {
      const userId = getRequestUserId(req);
      const method = req.query.method as string | undefined;
      const limit = parseInt(req.query.limit as string) || 30;

      const history = await storage.getPortfolioOptimizationHistory(userId, {
        method,
        limit,
      });

      res.json({
        history: history.map((h) => ({
          id: h.id,
          timestamp: h.timestamp,
          method: h.method,
          regime: h.regime,
          portfolioValue: h.portfolioValue,
          cash: h.cash,
          allocation: JSON.parse(h.allocationJson),
          riskMetrics: JSON.parse(h.riskMetricsJson),
          expectedReturn: h.expectedReturn,
          expectedRisk: h.expectedRisk,
          sharpeRatio: h.sharpeRatio,
          rationale: h.rationale,
        })),
      });
    } catch (err) {
      console.error("[portfolio] Failed to get optimization history:", err);
      res.status(500).json({ error: "Failed to get optimization history" });
    }
  });

  // ============================================================
  // TRADE RATIONALE ENDPOINTS
  // ============================================================

  // Get trade rationale
  app.get("/api/trades/rationale", async (req, res) => {
    try {
      const userId = getRequestUserId(req);
      const tradeId = req.query.tradeId ? parseInt(req.query.tradeId as string) : undefined;
      const symbol = req.query.symbol as string | undefined;
      const limit = parseInt(req.query.limit as string) || 50;

      const rationales = await storage.getTradeRationale(userId, {
        tradeId,
        symbol,
        limit,
      });

      res.json({
        rationales: rationales.map((r) => ({
          id: r.id,
          tradeId: r.tradeId,
          symbol: r.symbol,
          strategy: r.strategy,
          direction: r.direction,
          timestamp: r.timestamp,
          regime: r.regime,
          signalStrength: r.signalStrength,
          mlProbability: r.mlProbability,
          ensembleDecision: r.ensembleDecision,
          strategyWeight: r.strategyWeight,
          modelContributions: JSON.parse(r.modelContributionsJson),
          riskFactors: JSON.parse(r.riskFactorsJson),
          rationale: r.rationale,
          confidence: r.confidence,
        })),
      });
    } catch (err) {
      console.error("[trades] Failed to get trade rationale:", err);
      res.status(500).json({ error: "Failed to get trade rationale" });
    }
  });

  // Get rationale for specific trade
  app.get("/api/trades/:tradeId/rationale", async (req, res) => {
    try {
      const userId = getRequestUserId(req);
      const tradeId = parseInt(req.params.tradeId);

      if (isNaN(tradeId)) {
        return res.status(400).json({ error: "Invalid trade ID" });
      }

      const rationale = await storage.getTradeRationaleByTradeId(userId, tradeId);

      if (!rationale) {
        return res.status(404).json({ error: "Rationale not found" });
      }

      res.json({
        id: rationale.id,
        tradeId: rationale.tradeId,
        symbol: rationale.symbol,
        strategy: rationale.strategy,
        direction: rationale.direction,
        timestamp: rationale.timestamp,
        regime: rationale.regime,
        signalStrength: rationale.signalStrength,
        mlProbability: rationale.mlProbability,
        ensembleDecision: rationale.ensembleDecision,
        strategyWeight: rationale.strategyWeight,
        modelContributions: JSON.parse(rationale.modelContributionsJson),
        riskFactors: JSON.parse(rationale.riskFactorsJson),
        rationale: rationale.rationale,
        confidence: rationale.confidence,
      });
    } catch (err) {
      console.error("[trades] Failed to get trade rationale:", err);
      res.status(500).json({ error: "Failed to get trade rationale" });
    }
  });

  // ============================================================
  // REGIME TRANSITION EVENTS ENDPOINTS
  // ============================================================

  // Get regime transition events
  app.get("/api/regime/transitions", async (req, res) => {
    try {
      const userId = getRequestUserId(req);
      const limit = parseInt(req.query.limit as string) || 30;

      const events = await storage.getRegimeTransitionEvents(userId, { limit });

      res.json({
        events: events.map((e) => ({
          id: e.id,
          timestamp: e.timestamp,
          fromRegime: e.fromRegime,
          toRegime: e.toRegime,
          fromVolatility: e.fromVolatility,
          toVolatility: e.toVolatility,
          fromTrend: e.fromTrend,
          toTrend: e.toTrend,
          confidence: e.confidence,
          detectionMethod: e.detectionMethod,
          impact: JSON.parse(e.impactJson),
          rationale: e.rationale,
        })),
      });
    } catch (err) {
      console.error("[regime] Failed to get transition events:", err);
      res.status(500).json({ error: "Failed to get regime transition events" });
    }
  });

  // ============================================================
  // EXPLAINABILITY DASHBOARD ENDPOINT
  // ============================================================

  // Get comprehensive explainability data
  app.get("/api/explainability/dashboard", async (req, res) => {
    try {
      const userId = getRequestUserId(req);

      // Get strategy allocation
      const allocation = await storage.getLatestStrategyAllocationHistory(userId);
      const allocations = allocation ? JSON.parse(allocation.allocationJson) : {};

      // Get ensemble performance
      const ensemblePredictions = await storage.getEnsemblePredictions(userId, { limit: 100 });
      const resolvedEnsemble = ensemblePredictions.filter((p) => p.outcome);
      const ensembleWins = resolvedEnsemble.filter((p) => p.outcome === "win").length;
      const ensembleWinRate = resolvedEnsemble.length > 0 ? ensembleWins / resolvedEnsemble.length : 0;

      // Get strategy health
      const strategyHealth = await storage.getStrategyHealthMetrics(userId, { limit: 20 });
      const healthByStrategy = new Map<string, any>();
      for (const h of strategyHealth) {
        if (!healthByStrategy.has(h.strategy)) {
          healthByStrategy.set(h.strategy, []);
        }
        healthByStrategy.get(h.strategy)!.push(h);
      }

      // Get recent trade rationales
      const recentRationales = await storage.getTradeRationale(userId, { limit: 10 });

      // Get model performance
      const modelPerformance = await storage.getModelPerformanceHistory(userId, { limit: 20 });

      // Get regime transitions
      const regimeTransitions = await storage.getRegimeTransitionEvents(userId, { limit: 10 });

      res.json({
        strategyAllocation: allocation ? {
          allocations,
          regime: allocation.regime,
          volatility: allocation.volatility,
          trend: allocation.trend,
          confidence: allocation.confidence,
          sampleSize: allocation.sampleSize,
          timestamp: allocation.timestamp,
          rationale: allocation.rationale,
        } : null,
        ensemblePerformance: {
          totalPredictions: ensemblePredictions.length,
          resolvedPredictions: resolvedEnsemble.length,
          winRate: ensembleWinRate,
        },
        strategyHealth: Object.fromEntries(
          Array.from(healthByStrategy.entries()).map(([strategy, metrics]) => [
            strategy,
            metrics[metrics.length - 1],
          ]),
        ),
        recentRationales: recentRationales.map((r) => ({
          id: r.id,
          tradeId: r.tradeId,
          symbol: r.symbol,
          strategy: r.strategy,
          direction: r.direction,
          timestamp: r.timestamp,
          rationale: r.rationale,
          confidence: r.confidence,
        })),
        modelPerformance: modelPerformance.map((m) => ({
          modelId: m.modelId,
          modelName: m.modelName,
          winRate: m.winRate,
          profitFactor: m.profitFactor,
          sampleSize: m.sampleSize,
          timestamp: m.timestamp,
        })),
        regimeTransitions: regimeTransitions.map((e) => ({
          timestamp: e.timestamp,
          fromRegime: e.fromRegime,
          toRegime: e.toRegime,
          confidence: e.confidence,
          rationale: e.rationale,
        })),
      });
    } catch (err) {
      console.error("[explainability] Failed to get dashboard data:", err);
      res.status(500).json({ error: "Failed to get explainability dashboard data" });
    }
  });

  // ============================================================
  // PORTFOLIO OPTIMIZATION ENDPOINTS
  // ============================================================

  // Get Kelly sizing recommendation
  app.get("/api/portfolio/kelly-sizing", async (req, res) => {
    try {
      const userId = getRequestUserId(req);
      const days = parseInt(req.query.days as string) || 90;

      // Get market regime from engine snapshot
      const runtimeSnapshot = getRuntimeSnapshotForUser(userId);
      const marketRegime = runtimeSnapshot?.primaryMarketRegime ?? null;

      const { getPositionSize, calculateKellySizing } = await import("./portfolio/kelly-sizer");

      const portfolio = await storage.getPortfolio(userId);
      const result = await getPositionSize(userId, portfolio.totalValue, marketRegime, days);

      res.json({
        positionValue: result.positionValue,
        positionPct: result.positionPct,
        kelly: result.kellyResult,
      });
    } catch (err) {
      console.error("[portfolio] Failed to get Kelly sizing:", err);
      res.status(500).json({ error: "Failed to get Kelly sizing" });
    }
  });

  // Get risk parity allocation
  app.get("/api/portfolio/risk-parity", async (req, res) => {
    try {
      const userId = getRequestUserId(req);
      const days = parseInt(req.query.days as string) || 90;

      // Get market regime from engine snapshot
      const runtimeSnapshot = getRuntimeSnapshotForUser(userId);
      const marketRegime = runtimeSnapshot?.primaryMarketRegime ?? null;

      const { calculateRiskParityAllocation } = await import("./portfolio/risk-parity");

      const result = await calculateRiskParityAllocation(userId, marketRegime, days);

      res.json(result);
    } catch (err) {
      console.error("[portfolio] Failed to get risk parity:", err);
      res.status(500).json({ error: "Failed to get risk parity allocation" });
    }
  });

  // Get diversification status
  app.get("/api/portfolio/diversification", async (req, res) => {
    try {
      const userId = getRequestUserId(req);

      const { getDiversificationRecommendations } = await import("./portfolio/diversification");

      const portfolio = await storage.getPortfolio(userId);
      const result = await getDiversificationRecommendations(userId, portfolio.totalValue);

      res.json(result);
    } catch (err) {
      console.error("[portfolio] Failed to get diversification:", err);
      res.status(500).json({ error: "Failed to get diversification status" });
    }
  });

  // Check diversification for a potential trade
  app.post("/api/portfolio/diversification/check", async (req, res) => {
    try {
      const userId = getRequestUserId(req);

      const { checkDiversification } = await import("./portfolio/diversification");

      const bodySchema = z.object({
        symbol: z.string(),
        positionValue: z.number(),
        portfolioValue: z.number(),
        constraints: z.record(z.string(), z.number()).optional(),
      });

      const parsed = bodySchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: "Invalid body",
          details: parsed.error.flatten(),
        });
      }

      const { symbol, positionValue, portfolioValue, constraints } = parsed.data;

      const result = await checkDiversification(
        userId,
        symbol,
        positionValue,
        portfolioValue,
        constraints,
      );

      res.json(result);
    } catch (err) {
      console.error("[portfolio] Failed to check diversification:", err);
      res.status(500).json({ error: "Failed to check diversification" });
    }
  });

  // ============================================================
  // PAPER STRATEGY ACTIVATION ENDPOINTS
  // ============================================================

  // Activate a strategy for paper trading
  app.post("/api/research/paper-activations", async (req, res) => {
    try {
      const userId = getRequestUserId(req);

      const bodySchema = z.object({
        tournamentRunId: z.number().int().positive().optional(),
        strategy: z.string().trim().min(1).optional(),
        strategyName: z.string().trim().min(1).optional(),
        paperOnly: z.literal(true).optional(),
        initialSizeShares: z.number().int().positive().max(10_000).optional(),
        maxPositions: z.number().int().positive().max(100).optional(),
        minRunDays: z.number().int().positive().max(365).optional(),
        autoPauseConfig: z.object({
          maxDrawdownMultiple: z.number().positive().max(10).optional(),
          minWinRateThreshold: z.number().min(0).max(1).optional(),
        }).optional(),
        evidenceChain: z.object({
          backtestId: z.number().int().positive().optional(),
          walkForwardId: z.number().int().positive().optional(),
          tournamentId: z.number().int().positive().optional(),
        }).optional(),
        notes: z.string().trim().max(2000).optional(),
      }).refine((body) => body.strategy || body.strategyName, {
        message: "strategy or strategyName is required",
      });

      const parsed = bodySchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: "Invalid body",
          details: parsed.error.flatten(),
        });
      }

      const strategy = parsed.data.strategy ?? parsed.data.strategyName!;
      const pipelineStatus = await storage.getStrategyResearchStatus(userId, strategy);
      const tournamentRunId =
        parsed.data.tournamentRunId ??
        parsed.data.evidenceChain?.tournamentId ??
        pipelineStatus?.lastTournamentId ??
        null;
      if (!tournamentRunId) {
        return res.status(400).json({
          error: "Paper activation requires tournament evidence",
          message:
            "Run and pass backtest, walk-forward, and tournament validation first. Provide tournamentRunId or store it in the strategy pipeline row.",
          strategy,
          evidenceChain: parsed.data.evidenceChain ?? null,
        });
      }

      const result = await activatePaperStrategy(storage, userId, {
        tournamentRunId,
        strategy,
        paperOnly: parsed.data.paperOnly ?? true,
        initialSizeShares: parsed.data.initialSizeShares,
        maxPositions: parsed.data.maxPositions,
        minRunDays: parsed.data.minRunDays,
        autoPauseConfig: parsed.data.autoPauseConfig,
        evidenceChain: parsed.data.evidenceChain,
        notes: parsed.data.notes,
      });
      await storage.upsertStrategyResearchStatus(userId, {
        strategyName: strategy,
        status: "paper_active",
        lastBacktestId: parsed.data.evidenceChain?.backtestId ?? pipelineStatus?.lastBacktestId ?? result.activation.sourceBacktestRunId ?? null,
        lastWalkforwardId: parsed.data.evidenceChain?.walkForwardId ?? pipelineStatus?.lastWalkforwardId ?? null,
        lastTournamentId: tournamentRunId,
        paperActivationId: result.activation.id,
        blockingReason: null,
        dataRequirements: "[]",
        updatedAt: new Date().toISOString(),
      });
      res.json({
        ok: true,
        reused: result.reused,
        activation: result.activation,
      });
    } catch (err) {
      if (err instanceof PaperActivationError) {
        return res.status(err.statusCode).json({
          error: err.message,
          details: err.details,
        });
      }
      res.status(500).json({
        error: "Failed to activate strategy for paper trading",
        message: (err as Error).message,
      });
    }
  });

  // Get paper strategy activations
  app.get("/api/research/paper-activations", async (req, res) => {
    try {
      const userId = getRequestUserId(req);
      const statusSchema = z
        .enum(["paper_active", "paused", "stopped", "failed_validation"])
        .optional();
      const parsedStatus = statusSchema.safeParse(req.query.status === undefined ? undefined : String(req.query.status));
      if (!parsedStatus.success) {
        return res.status(400).json({
          error: "Invalid paper activation status",
          details: parsedStatus.error.flatten(),
        });
      }
      const status = parsedStatus.data;
      const limit = parsePositiveIntQuery(req.query.limit, 50) ?? 50;

      const activations = await storage.getPaperStrategyActivations(userId, {
        status,
        limit,
      });

      res.json({
        activations: activations.map(activation => ({
          id: activation.id,
          sourceTournamentRunId: activation.sourceTournamentRunId,
          sourceBacktestRunId: activation.sourceBacktestRunId,
          strategy: activation.strategy,
          status: activation.status,
          activatedAt: activation.activatedAt,
          updatedAt: activation.updatedAt,
          pausedAt: activation.pausedAt,
          stoppedAt: activation.stoppedAt,
          activationRationale: activation.activationRationale,
          latestValidationStatus: activation.latestValidationStatus,
        })),
      });
    } catch (err) {
      console.error("[research/paper-activations] Failed to get activations:", err);
      res.status(500).json({
        error: "Failed to get paper strategy activations",
        message: (err as Error).message,
      });
    }
  });

  // Pause a paper strategy activation
  app.post("/api/research/paper-activations/:id/pause", async (req, res) => {
    try {
      const userId = getRequestUserId(req);
      const activationId = Number(req.params.id);
      if (!Number.isInteger(activationId) || activationId <= 0) {
        return res.status(400).json({
          error: "Invalid activation ID",
        });
      }

      const activation = await transitionPaperActivation(storage, userId, activationId, "paused");
      res.json({
        ok: true,
        activation,
      });
    } catch (err) {
      if (err instanceof PaperActivationError) {
        return res.status(err.statusCode).json({
          error: err.message,
          details: err.details,
        });
      }
      res.status(500).json({
        error: "Failed to pause paper strategy activation",
        message: (err as Error).message,
      });
    }
  });

  // Stop a paper strategy activation
  app.post("/api/research/paper-activations/:id/stop", async (req, res) => {
    try {
      const userId = getRequestUserId(req);
      const activationId = Number(req.params.id);
      if (!Number.isInteger(activationId) || activationId <= 0) {
        return res.status(400).json({
          error: "Invalid activation ID",
        });
      }

      const activation = await transitionPaperActivation(storage, userId, activationId, "stopped");
      res.json({
        ok: true,
        activation,
      });
    } catch (err) {
      if (err instanceof PaperActivationError) {
        return res.status(err.statusCode).json({
          error: err.message,
          details: err.details,
        });
      }
      res.status(500).json({
        error: "Failed to stop paper strategy activation",
        message: (err as Error).message,
      });
    }
  });

  app.post("/api/research/paper-validation/run", async (req, res) => {
    const parsed = paperValidationRunBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }
    try {
      const result = await runPaperOutcomeValidation(storage, getRequestUserId(req), parsed.data);
      res.json({
        ok: true,
        reports: result.reports,
        parsedReports: result.parsedReports,
      });
    } catch (err) {
      res.status(500).json({
        error: "Failed to run paper validation",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.get("/api/research/paper-validation/history", async (req, res) => {
    try {
      const limit = parsePositiveIntQuery(req.query.limit, 20) ?? 20;
      const activationId = req.query.activationId == null ? undefined : Number(req.query.activationId);
      if (activationId != null && (!Number.isInteger(activationId) || activationId <= 0)) {
        return res.status(400).json({ error: "Invalid activationId" });
      }
      const status = typeof req.query.status === "string" && req.query.status.trim()
        ? req.query.status.trim()
        : undefined;
      const reports = await getPaperValidationHistory(storage, getRequestUserId(req), {
        limit,
        activationId,
        status,
      });
      res.json({ reports });
    } catch (err) {
      res.status(500).json({
        error: "Failed to load paper validation history",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.get("/api/research/paper-validation/active", async (req, res) => {
    try {
      res.json(await getActivePaperValidationSnapshot(storage, getRequestUserId(req)));
    } catch (err) {
      res.status(500).json({
        error: "Failed to load active paper validation",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.post("/api/research/portfolio-allocation/run", async (req, res) => {
    const parsed = portfolioAllocationRunBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }
    try {
      const result = await runPaperPortfolioAllocation(storage, getRequestUserId(req), parsed.data);
      res.json({
        ok: true,
        row: result.row,
        report: result.report,
      });
    } catch (err) {
      res.status(500).json({
        error: "Failed to run paper portfolio allocation",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.get("/api/research/portfolio-allocation/latest", async (req, res) => {
    try {
      const latest = await getLatestPaperPortfolioAllocationReport(storage, getRequestUserId(req));
      res.json({
        ok: true,
        latest,
      });
    } catch (err) {
      res.status(500).json({
        error: "Failed to load paper portfolio allocation",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.post("/api/research/live-readiness/run", async (req, res) => {
    const parsed = liveReadinessRunBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }
    try {
      const result = await runLiveReadinessReport(storage, getRequestUserId(req), parsed.data);
      res.json({
        ok: true,
        row: result.row,
        report: result.report,
      });
    } catch (err) {
      res.status(500).json({
        error: "Failed to run live-readiness governance report",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.get("/api/research/live-readiness/latest", async (req, res) => {
    try {
      const latest = await getLatestLiveReadinessReport(storage, getRequestUserId(req));
      res.json({
        ok: true,
        latest,
      });
    } catch (err) {
      res.status(500).json({
        error: "Failed to load live-readiness governance report",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.post("/api/research/daily-report/run", async (req, res) => {
    const parsed = dailyResearchReportRunBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }
    try {
      const result = await runDailyResearchReport(storage, getRequestUserId(req), {
        generatedAt: parsed.data.generatedAt,
        orderFetchLimit: parsed.data.orderFetchLimit,
        fetchOrders: parsed.data.rebuildOrderTelemetry === false ? undefined : alpaca.getOrders,
        signalOutcomeBackfillLimit: parsed.data.signalOutcomeBackfillLimit,
      });
      res.json({
        ok: true,
        row: result.row,
        report: result.report,
      });
    } catch (err) {
      res.status(500).json({
        error: "Failed to run daily research report",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.get("/api/research/daily-report/latest", async (req, res) => {
    try {
      const latest = await getLatestDailyResearchReport(storage, getRequestUserId(req));
      res.json({
        ok: true,
        latest,
      });
    } catch (err) {
      res.status(500).json({
        error: "Failed to load daily research report",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.post("/api/research/data-quality/run", async (req, res) => {
    const parsed = dataQualityRunBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }
    const symbols = Array.isArray(parsed.data.symbols)
      ? parsed.data.symbols
      : parsed.data.symbols?.split(",").map((symbol) => symbol.trim()).filter(Boolean);
    try {
      const result = await runDataQualityReport(storage, getRequestUserId(req), {
        ...parsed.data,
        symbols,
      });
      res.json({
        ok: true,
        row: result.row,
        report: result.report,
      });
    } catch (err) {
      res.status(500).json({
        error: "Failed to run research data quality report",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.get("/api/research/data-quality/latest", async (req, res) => {
    try {
      const latest = await getLatestDataQualityReport(storage, getRequestUserId(req));
      res.json({
        ok: true,
        latest,
      });
    } catch (err) {
      res.status(500).json({
        error: "Failed to load research data quality report",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.get("/api/research/evidence-export/latest", async (req, res) => {
    try {
      const format = typeof req.query.format === "string" ? req.query.format.toLowerCase() : "json";
      const bundle = await buildEvidenceExportBundle(storage, getRequestUserId(req));
      if (format === "markdown" || format === "md") {
        res.type("text/markdown").send(renderEvidenceBundleMarkdown(bundle));
        return;
      }
      res.json({
        ok: true,
        bundle,
      });
    } catch (err) {
      res.status(500).json({
        error: "Failed to export research evidence bundle",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.get("/api/research/evidence-diff/latest", async (req, res) => {
    try {
      const diff = await buildEvidenceDiffReport(storage, getRequestUserId(req));
      res.json({
        ok: true,
        diff,
      });
    } catch (err) {
      res.status(500).json({
        error: "Failed to compare research evidence",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.get("/api/research/candidate-leaderboard", async (req, res) => {
    try {
      const leaderboard = await buildCandidateLeaderboard(storage, getRequestUserId(req));
      res.json({
        ok: true,
        leaderboard,
      });
    } catch (err) {
      res.status(500).json({
        error: "Failed to build research candidate leaderboard",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.post("/api/research/cleanup/run", async (req, res) => {
    const parsed = researchCleanupBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid body",
        details: parsed.error.flatten(),
      });
    }
    if (parsed.data.apply === true && parsed.data.confirmationText !== "APPLY CLEANUP") {
      return res.status(400).json({
        error: "Cleanup apply requires confirmationText='APPLY CLEANUP'.",
      });
    }
    try {
      const report = await runResearchCleanup(storage, getRequestUserId(req), {
        dryRun: parsed.data.apply === true ? false : parsed.data.dryRun ?? true,
        apply: parsed.data.apply === true,
        archive: parsed.data.archive,
        generatedAt: parsed.data.generatedAt,
        policy: parsed.data.policy,
      });
      res.json({
        ok: true,
        report,
      });
    } catch (err) {
      res.status(500).json({
        error: "Failed to run research cleanup",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });
}
