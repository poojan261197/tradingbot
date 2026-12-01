import type {
  Trade,
  InsertTrade,
  AgentReward,
  InsertAgentReward,
  Signal,
  InsertSignal,
  CanadaPaperTradeRow,
  InsertCanadaPaperTrade,
  Portfolio,
  InsertPortfolio,
  NewsSentiment,
  InsertNewsSentiment,
  ExternalApiKeysRow,
  MlModelRow,
  InsertMlModel,
  SignalMlModelRow,
  InsertSignalMlModel,
  ShadowEvaluationRow,
  InsertShadowEvaluation,
  MlRuntimeConfigRow,
  InsertMlRuntimeConfig,
  ModelPromotionRow,
  InsertModelPromotion,
  CircuitBreakerStateRow,
  InsertCircuitBreakerState,
  DeferredLiquidationRow,
  WeightRecommendationLogRow,
  InsertWeightRecommendationLog,
  ReconciliationLogRow,
  InsertReconciliationLog,
  ExternalBrokerPositionRow,
  InsertExternalBrokerPosition,
  UserRow,
  InsertUser,
  SessionRow,
  InsertSession,
  AlpacaCredentialsRow,
  UserTuningConfigRow,
  RegimeStateRow,
  MlSummaryCacheRow,
  SignalHealthCacheRow,
  ExternalDataCacheRow,
  InsertExternalDataCache,
  HistoricalBarCacheRow,
  InsertHistoricalBarCache,
  ResearchMarketBarRow,
  InsertResearchMarketBar,
  ResearchEventRow,
  InsertResearchEvent,
  BacktestRunRow,
  InsertBacktestRun,
  StrategyExperimentRow,
  InsertStrategyExperiment,
  StrategyTournamentRunRow,
  InsertStrategyTournamentRun,
  StrategySweepRunRow,
  InsertStrategySweepRun,
  StrategySweepVariantRow,
  InsertStrategySweepVariant,
  ExecutionCostProfileRow,
  InsertExecutionCostProfile,
  PaperOrderTelemetryRow,
  InsertPaperOrderTelemetry,
  BacktestTrainingExampleRow,
  InsertBacktestTrainingExample,
  StrategyAllocationHistoryRow,
  InsertStrategyAllocationHistory,
  EnsemblePredictionRow,
  InsertEnsemblePrediction,
  ModelPerformanceHistoryRow,
  InsertModelPerformanceHistory,
  StrategyHealthMetricsRow,
  InsertStrategyHealthMetrics,
  StrategyEvaluationRow,
  InsertStrategyEvaluation,
  StrategyResearchStatusRow,
  InsertStrategyResearchStatus,
  SignalGateRecommendationActionRow,
  InsertSignalGateRecommendationAction,
  PortfolioOptimizationHistoryRow,
  InsertPortfolioOptimizationHistory,
  TradeRationaleRow,
  InsertTradeRationale,
  RegimeTransitionEventRow,
  InsertRegimeTransitionEvent,
  PaperStrategyActivationRow,
  InsertPaperStrategyActivation,
  PaperValidationReportRow,
  InsertPaperValidationReport,
} from "@shared/schema";
import type { MarketRegimeSnapshot } from "./regime/market-regime";
import type {
  BacktestRunKind,
  BacktestRunProgress,
} from "./backtest/types";

export interface MlReadinessStats {
  totalClosed: number;
  totalFeatureRich: number;
  totalExploration: number;
  winRateOnFeatureRich: number | null;
  tradesWithMLMetadata: number;
}

export interface SignalHealthWindow {
  total: number;
  filtered: number;
  executionBlocked: number;
  candidates: number;
  executed: number;
  filterRate: number;
}

export interface SignalHealth {
  last5min: SignalHealthWindow;
  last60min: SignalHealthWindow;
  today: SignalHealthWindow;
  topBlockers: { reason: string; count: number }[];
  signalsPerMinute: number;
  lastSignalAt: string | null;
  lastExecutedAt: string | null;
  dominantRegime: string;
  uncertainRegimePct: number;
}

export interface SignalAssetCount {
  assetType: string;
  count: number;
  lastSignalAt: string | null;
}

export interface ShadowEvaluationMaintenanceStats {
  total: number;
  resolved: number;
  tradeLinked: number;
  orphaned: number;
  staleOrphaned: number;
  oldestStaleOrphanedAt: string | null;
}

export interface IStorage {
  getUserById(userId: number): Promise<UserRow | undefined>;
  getUserByUsername(username: string): Promise<UserRow | undefined>;
  getAllUsers(): Promise<UserRow[]>;
  getActiveUsers(): Promise<UserRow[]>;
  createUser(user: InsertUser): Promise<UserRow>;
  updateUser(id: number, updates: Partial<UserRow>): Promise<UserRow | undefined>;
  touchUserLastLogin(userId: number, timestamp: string): Promise<void>;
  /** Removes the user and all rows scoped by user_id. Returns false if no such user. */
  deleteUser(userId: number): Promise<boolean>;

  createSession(session: InsertSession): Promise<SessionRow>;
  getSession(sessionId: string): Promise<SessionRow | undefined>;
  updateSession(sessionId: string, updates: Partial<SessionRow>): Promise<SessionRow | undefined>;
  deleteSession(sessionId: string): Promise<void>;
  deleteExpiredSessions(nowIso: string): Promise<void>;

  getTrades(userId?: number): Promise<Trade[]>;
  /** Bot trades opened on this Toronto calendar day (opened-at timestamp). */
  getTradesForTorontoDay(dayYmd: string, userId?: number): Promise<Trade[]>;
  getOpenTrades(userId?: number): Promise<Trade[]>;
  getClosedTrades(userId?: number): Promise<Trade[]>;
  getRecentClosedTrades(limit?: number, userId?: number): Promise<Trade[]>;
  getMLReadinessStats(userId?: number): Promise<MlReadinessStats>;
  getTodayTradeCountBySymbol(userId: number, symbol: string, dayYmd: string): Promise<number>;
  getLastCloseTimeForSymbol(userId: number, symbol: string): Promise<Date | null>;
  getLastCloseTimeForUnderlying(userId: number, underlying: string): Promise<Date | null>;
  getTradesWithPendingClose(userId?: number): Promise<Trade[]>;
  getTradeWithPendingCloseBySymbol(userId: number, symbol: string): Promise<Trade | null>;
  getTradeWithPendingCloseByUnderlying(userId: number, underlying: string): Promise<Trade | null>;
  createTrade(trade: InsertTrade, userId?: number): Promise<Trade>;
  createTradeIfBelowDailySymbolCap(
    trade: InsertTrade,
    userId: number,
    dayYmd: string,
    maxTrades: number,
  ): Promise<{ trade: Trade | null; currentCount: number }>;
  updateTrade(id: number, updates: Partial<Trade>, userId?: number): Promise<Trade | undefined>;
  setPendingCloseOrder(tradeId: number, orderId: string, userId?: number): Promise<void>;
  clearPendingCloseOrder(tradeId: number, userId?: number): Promise<void>;
  confirmTradeClosed(tradeId: number, fillPrice: number, fillTime: string, userId?: number): Promise<void>;

  getAgentReward(userId?: number): Promise<AgentReward | undefined>;
  updateAgentReward(reward: Partial<InsertAgentReward>, userId?: number): Promise<AgentReward>;

  getSignals(limit?: number, userId?: number): Promise<Signal[]>;
  /** Signals whose timestamp falls on this Toronto calendar day (newest first). */
  getSignalsForTorontoDay(dayYmd: string, limit?: number, userId?: number): Promise<Signal[]>;
  createSignal(signal: InsertSignal, userId?: number): Promise<Signal>;
  updateSignal(id: number, updates: Partial<Signal>, userId?: number): Promise<Signal | undefined>;
  getSignalById(id: number, userId?: number): Promise<Signal | undefined>;
  getSignalsPendingOutcomeResolution(
    beforeIso: string,
    limit?: number,
    userId?: number,
    options?: {
      actionableOnly?: boolean;
      statuses?: string[];
      strategies?: string[];
    },
  ): Promise<Signal[]>;
  getResolvedSignals(limit?: number, userId?: number): Promise<Signal[]>;
  getSignalAssetCountsSince(userId: number, sinceIso: string): Promise<SignalAssetCount[]>;
  getSignalHealth(userId?: number): Promise<SignalHealth>;
  getSignalHealthCache(userId: number): Promise<Pick<SignalHealthCacheRow, "payload" | "computedAt"> | null>;
  setSignalHealthCache(userId: number, payload: string): Promise<void>;
  pruneOldSignals(userId: number, retentionDays: number): Promise<number>;
  checkpointWal(): Promise<void>;
  getRecentCandidateSymbols(userId: number, minutesBack: number): Promise<string[]>;
  getSignalLearningStats(userId?: number): Promise<{
    totalSignals: number;
    resolvedSignals: number;
    correctSignals: number;
    incorrectSignals: number;
    mixedSignals: number;
    neutralSignals: number;
  }>;

  getCanadaPaperTrades(
    userId: number,
    options?: { status?: "open" | "closed"; limit?: number },
  ): Promise<CanadaPaperTradeRow[]>;
  getOpenCanadaPaperTradeBySymbol(userId: number, symbol: string): Promise<CanadaPaperTradeRow | null>;
  createCanadaPaperTrade(trade: InsertCanadaPaperTrade, userId?: number): Promise<CanadaPaperTradeRow>;
  updateCanadaPaperTrade(
    id: number,
    updates: Partial<CanadaPaperTradeRow>,
    userId?: number,
  ): Promise<CanadaPaperTradeRow | undefined>;

  getPortfolio(userId?: number): Promise<Portfolio>;
  updatePortfolio(updates: Partial<InsertPortfolio>, userId?: number): Promise<Portfolio>;

  getEquityCurve(userId?: number): Promise<{ timestamp: string; value: number }[]>;
  addEquityPoint(point: { timestamp: string; value: number }, userId?: number): Promise<void>;

  // Legacy single-tenant Alpaca credentials during auth migration
  getAlpacaCredentials(): Promise<AlpacaCredentialsRow | undefined>;
  saveAlpacaCredentials(creds: { apiKeyId: string; apiSecretKey: string }): Promise<void>;
  clearAlpacaCredentials(): Promise<void>;

  // News sentiment methods
  getLatestSentiment(symbol: string, userId?: number): Promise<NewsSentiment | undefined>;
  saveSentiment(sentiment: InsertNewsSentiment, userId?: number): Promise<NewsSentiment>;
  getSentimentHistory(symbol: string, limit?: number, userId?: number): Promise<NewsSentiment[]>;

  // External API keys (Finnhub, etc.)
  getExternalApiKeys(): Promise<ExternalApiKeysRow | undefined>;
  saveExternalApiKeys(keys: { finnhubApiKey?: string }): Promise<void>;
  clearExternalApiKeys(): Promise<void>;

  getLatestMlModel(userId?: number): Promise<MlModelRow | undefined>;
  getMlModel(version: string, userId?: number): Promise<MlModelRow | undefined>;
  saveMlModel(model: InsertMlModel, userId?: number): Promise<MlModelRow>;
  getLatestSignalMlModel(userId?: number): Promise<SignalMlModelRow | undefined>;
  getSignalMlModel(version: string, userId?: number): Promise<SignalMlModelRow | undefined>;
  saveSignalMlModel(model: InsertSignalMlModel, userId?: number): Promise<SignalMlModelRow>;

  getRecentShadowEvaluations(limit?: number, userId?: number): Promise<ShadowEvaluationRow[]>;
  getResolvedShadowEvaluations(limit?: number, userId?: number): Promise<ShadowEvaluationRow[]>;
  getShadowEvaluationMaintenanceStats(
    beforeIso: string,
    userId?: number,
  ): Promise<ShadowEvaluationMaintenanceStats>;
  pruneStaleOrphanedShadowEvaluations(
    beforeIso: string,
    limit: number,
    userId?: number,
  ): Promise<number>;
  createShadowEvaluation(evaluation: InsertShadowEvaluation, userId?: number): Promise<ShadowEvaluationRow>;
  updateShadowEvaluation(
    id: number,
    updates: Partial<ShadowEvaluationRow>,
    userId?: number,
  ): Promise<ShadowEvaluationRow | undefined>;
  resolveShadowEvaluationsForTrade(
    tradeId: number,
    resolution: { outcome: "win" | "loss"; pnl: number; resolvedAt: string },
    userId?: number,
  ): Promise<number>;

  getMlRuntimeConfig(userId?: number): Promise<MlRuntimeConfigRow>;
  saveMlRuntimeConfig(config: Partial<InsertMlRuntimeConfig>, userId?: number): Promise<MlRuntimeConfigRow>;
  createModelPromotion(promotion: InsertModelPromotion, userId?: number): Promise<ModelPromotionRow>;
  getRecentModelPromotions(limit?: number, userId?: number): Promise<ModelPromotionRow[]>;
  getMlSummaryCache(userId: number): Promise<Pick<MlSummaryCacheRow, "payload" | "computedAt"> | null>;
  setMlSummaryCache(userId: number, payload: string): Promise<void>;
  getExternalDataCache(
    userId: number,
    kind: string,
    provider: string,
    subjectKey: string,
  ): Promise<ExternalDataCacheRow | null>;
  setExternalDataCache(
    entry: InsertExternalDataCache & { userId: number },
  ): Promise<ExternalDataCacheRow>;
  pruneExpiredExternalDataCache(nowIso: string): Promise<number>;
  getRegimeState(userId: number): Promise<MarketRegimeSnapshot | null>;
  upsertRegimeState(userId: number, state: MarketRegimeSnapshot): Promise<RegimeStateRow>;
  getUserTuningConfig(userId?: number): Promise<UserTuningConfigRow | null>;
  saveUserTuningConfig(settingsJson: string, userId?: number): Promise<UserTuningConfigRow>;
  clearUserTuningConfig(userId?: number): Promise<void>;

  getCircuitBreakerState(date: string, userId?: number): Promise<CircuitBreakerStateRow | null>;
  upsertCircuitBreakerState(
    state: Partial<InsertCircuitBreakerState> & { date: string },
    userId?: number,
  ): Promise<CircuitBreakerStateRow>;
  incrementCircuitBreakerBlockedTrades(date: string, userId?: number): Promise<CircuitBreakerStateRow>;

  markDeferredLiquidation(symbol: string, reason: string, userId?: number): Promise<DeferredLiquidationRow>;
  getDeferredLiquidations(userId?: number): Promise<DeferredLiquidationRow[]>;
  clearDeferredLiquidation(symbol: string, userId?: number): Promise<void>;

  logWeightRecommendationAction(
    entry: InsertWeightRecommendationLog,
    userId?: number,
  ): Promise<WeightRecommendationLogRow>;
  getWeightRecommendationLogSince(sinceIso: string, userId?: number): Promise<WeightRecommendationLogRow[]>;

  upsertReconciliationStatus(userId: number, entry: InsertReconciliationLog): Promise<void>;
  getLatestReconciliation(userId: number): Promise<ReconciliationLogRow | null>;
  getReconciliationHistory(userId: number, limit: number): Promise<ReconciliationLogRow[]>;
  upsertExternalBrokerPosition(userId: number, entry: Omit<InsertExternalBrokerPosition, "userId">): Promise<ExternalBrokerPositionRow>;
  getActiveExternalBrokerPositions(userId: number): Promise<ExternalBrokerPositionRow[]>;
  resolveExternalBrokerPosition(userId: number, symbol: string, resolvedAt: string): Promise<void>;

  getHistoricalBars(
    userId: number,
    symbol: string,
    timeframe: string,
    startIso: string,
    endIso: string,
  ): Promise<HistoricalBarCacheRow[]>;
  upsertHistoricalBars(
    userId: number,
    rows: Array<InsertHistoricalBarCache>,
  ): Promise<number>;
  getResearchMarketBars(
    userId: number,
    params: {
      symbol: string;
      timeframe: string;
      source?: string;
      startIso: string;
      endIso: string;
    },
  ): Promise<ResearchMarketBarRow[]>;
  upsertResearchMarketBars(
    userId: number,
    rows: Array<InsertResearchMarketBar>,
  ): Promise<number>;
  getResearchEvents(
    userId: number,
    params: {
      category?: string;
      subjectKey?: string;
      provider?: string;
      startIso?: string;
      endIso?: string;
      asOfIso?: string;
    },
  ): Promise<ResearchEventRow[]>;
  upsertResearchEvents(
    userId: number,
    rows: Array<InsertResearchEvent>,
  ): Promise<number>;
  createStrategyExperiment(
    userId: number,
    experiment: Omit<InsertStrategyExperiment, "userId">,
  ): Promise<StrategyExperimentRow>;
  saveStrategyTournamentRun(
    userId: number,
    run: Omit<InsertStrategyTournamentRun, "userId">,
  ): Promise<StrategyTournamentRunRow>;
  listStrategyTournamentRuns(
    userId: number,
    options?: { limit?: number; status?: string },
  ): Promise<StrategyTournamentRunRow[]>;
  getStrategyTournamentRun(id: number, userId: number): Promise<StrategyTournamentRunRow | undefined>;
  createStrategySweepRun(
    userId: number,
    run: Omit<InsertStrategySweepRun, "userId">,
  ): Promise<StrategySweepRunRow>;
  updateStrategySweepRun(
    id: number,
    updates: Partial<StrategySweepRunRow>,
    userId: number,
  ): Promise<StrategySweepRunRow | undefined>;
  listStrategySweepRuns(
    userId: number,
    options?: { limit?: number; status?: string },
  ): Promise<StrategySweepRunRow[]>;
  listActiveStrategySweepRuns(options?: { statuses?: string[]; limit?: number }): Promise<StrategySweepRunRow[]>;
  getStrategySweepRun(id: number, userId: number): Promise<StrategySweepRunRow | undefined>;
  createStrategySweepVariant(
    userId: number,
    variant: Omit<InsertStrategySweepVariant, "userId">,
  ): Promise<StrategySweepVariantRow>;
  updateStrategySweepVariant(
    id: number,
    updates: Partial<StrategySweepVariantRow>,
    userId: number,
  ): Promise<StrategySweepVariantRow | undefined>;
  listStrategySweepVariants(userId: number, sweepRunId: number): Promise<StrategySweepVariantRow[]>;
  saveExecutionCostProfile(
    userId: number,
    profile: Omit<InsertExecutionCostProfile, "userId">,
  ): Promise<ExecutionCostProfileRow>;
  listExecutionCostProfiles(
    userId: number,
    options?: { source?: string; scopeType?: string; scopeKey?: string; asOfIso?: string; limit?: number },
  ): Promise<ExecutionCostProfileRow[]>;
  getLatestExecutionCostProfile(
    userId: number,
    options?: { source?: string; scopeType?: string; scopeKey?: string; asOfIso?: string },
  ): Promise<ExecutionCostProfileRow | null>;
  upsertPaperOrderTelemetry(
    userId: number,
    row: Omit<InsertPaperOrderTelemetry, "userId">,
  ): Promise<PaperOrderTelemetryRow>;
  listPaperOrderTelemetry(
    userId: number,
    options?: { symbol?: string; status?: string; asOfIso?: string; limit?: number },
  ): Promise<PaperOrderTelemetryRow[]>;

  createBacktestRun(run: InsertBacktestRun, userId?: number): Promise<BacktestRunRow>;
  updateBacktestRun(
    id: number,
    updates: Partial<BacktestRunRow>,
    userId?: number,
  ): Promise<BacktestRunRow | undefined>;
  getBacktestRun(id: number, userId?: number): Promise<BacktestRunRow | undefined>;
  getLatestBacktestRun(kind: BacktestRunKind, userId?: number): Promise<BacktestRunRow | undefined>;
  listBacktestRuns(
    userId: number,
    options?: { kind?: BacktestRunKind; limit?: number },
  ): Promise<BacktestRunRow[]>;
  saveBacktestProgress(
    runId: number,
    progress: BacktestRunProgress,
    userId?: number,
  ): Promise<void>;

  createBacktestTrainingExamples(
    rows: Array<InsertBacktestTrainingExample>,
    userId?: number,
  ): Promise<number>;
  getBacktestTrainingExamples(
    userId: number,
    options?: { runId?: number; limit?: number },
  ): Promise<BacktestTrainingExampleRow[]>;

  // Strategy allocation history
  saveStrategyAllocationHistory(
    userId: number,
    entry: Omit<InsertStrategyAllocationHistory, "userId">,
  ): Promise<StrategyAllocationHistoryRow>;
  getLatestStrategyAllocationHistory(userId: number): Promise<StrategyAllocationHistoryRow | null>;
  getStrategyAllocationHistory(
    userId: number,
    options?: { limit?: number; regime?: string },
  ): Promise<StrategyAllocationHistoryRow[]>;

  // Ensemble predictions
  saveEnsemblePrediction(
    userId: number,
    entry: Omit<InsertEnsemblePrediction, "userId">,
  ): Promise<EnsemblePredictionRow>;
  getEnsemblePredictions(
    userId: number,
    options?: { symbol?: string; strategy?: string; direction?: string; limit?: number },
  ): Promise<EnsemblePredictionRow[]>;
  updateEnsemblePrediction(
    id: number,
    updates: Partial<Omit<InsertEnsemblePrediction, "userId">>,
    userId?: number,
  ): Promise<void>;
  resolveEnsemblePrediction(
    id: number,
    resolution: { outcome: "win" | "loss"; pnl: number; resolvedAt: string },
    userId?: number,
  ): Promise<void>;

  // Model performance history
  saveModelPerformanceHistory(
    userId: number,
    entry: Omit<InsertModelPerformanceHistory, "userId">,
  ): Promise<ModelPerformanceHistoryRow>;
  getModelPerformanceHistory(
    userId: number,
    options?: { modelId?: string; regime?: string; limit?: number },
  ): Promise<ModelPerformanceHistoryRow[]>;
  getLatestModelPerformanceHistory(
    userId: number,
    modelId: string,
  ): Promise<ModelPerformanceHistoryRow | null>;

  // Strategy health metrics
  saveStrategyHealthMetrics(
    userId: number,
    entry: Omit<InsertStrategyHealthMetrics, "userId">,
  ): Promise<StrategyHealthMetricsRow>;
  getStrategyHealthMetrics(
    userId: number,
    options?: { strategy?: string; limit?: number },
  ): Promise<StrategyHealthMetricsRow[]>;
  getLatestStrategyHealthMetrics(
    userId: number,
    strategy: string,
  ): Promise<StrategyHealthMetricsRow | null>;

  // Strategy performance evaluations
  saveStrategyEvaluation(
    userId: number,
    entry: Omit<InsertStrategyEvaluation, "userId">,
  ): Promise<StrategyEvaluationRow>;
  getStrategyEvaluations(
    userId: number,
    options?: { strategy?: string; type?: string; limit?: number },
  ): Promise<StrategyEvaluationRow[]>;

  upsertStrategyResearchStatus(
    userId: number,
    entry: Omit<InsertStrategyResearchStatus, "userId">,
  ): Promise<StrategyResearchStatusRow>;
  getStrategyResearchStatus(
    userId: number,
    strategyName: string,
  ): Promise<StrategyResearchStatusRow | null>;
  listStrategyResearchStatuses(userId: number): Promise<StrategyResearchStatusRow[]>;

  // Signal gate recommendation review actions
  logSignalGateRecommendationAction(
    userId: number,
    entry: Omit<InsertSignalGateRecommendationAction, "userId">,
  ): Promise<SignalGateRecommendationActionRow>;
  listSignalGateRecommendationActions(
    userId: number,
    options?: { recommendationId?: string; limit?: number; sinceIso?: string },
  ): Promise<SignalGateRecommendationActionRow[]>;

  // Portfolio optimization history
  savePortfolioOptimizationHistory(
    userId: number,
    entry: Omit<InsertPortfolioOptimizationHistory, "userId">,
  ): Promise<PortfolioOptimizationHistoryRow>;
  getPortfolioOptimizationHistory(
    userId: number,
    options?: { method?: string; limit?: number },
  ): Promise<PortfolioOptimizationHistoryRow[]>;
  getLatestPortfolioOptimizationHistory(
    userId: number,
  ): Promise<PortfolioOptimizationHistoryRow | null>;

  // Trade rationale
  saveTradeRationale(
    userId: number,
    entry: Omit<InsertTradeRationale, "userId">,
  ): Promise<TradeRationaleRow>;
  getTradeRationale(
    userId: number,
    options?: { tradeId?: number; symbol?: string; limit?: number },
  ): Promise<TradeRationaleRow[]>;
  getTradeRationaleByTradeId(userId: number, tradeId: number): Promise<TradeRationaleRow | null>;

  // Regime transition events
  saveRegimeTransitionEvent(
    userId: number,
    entry: Omit<InsertRegimeTransitionEvent, "userId">,
  ): Promise<RegimeTransitionEventRow>;
  getRegimeTransitionEvents(
    userId: number,
    options?: { limit?: number },
  ): Promise<RegimeTransitionEventRow[]>;
  getLatestRegimeTransitionEvent(userId: number): Promise<RegimeTransitionEventRow | null>;

  // Paper strategy activations
  savePaperStrategyActivation(
    userId: number,
    entry: Omit<InsertPaperStrategyActivation, "userId">,
  ): Promise<PaperStrategyActivationRow>;
  getPaperStrategyActivations(
    userId: number,
    options?: { status?: string; limit?: number },
  ): Promise<PaperStrategyActivationRow[]>;
  getPaperStrategyActivation(
    userId: number,
    strategy: string,
  ): Promise<PaperStrategyActivationRow | null>;
  updatePaperStrategyActivation(
    id: number,
    updates: Partial<PaperStrategyActivationRow>,
    userId: number,
  ): Promise<PaperStrategyActivationRow | undefined>;
  deletePaperStrategyActivation(id: number, userId: number): Promise<boolean>;
  savePaperValidationReport(
    userId: number,
    report: Omit<InsertPaperValidationReport, "userId">,
  ): Promise<PaperValidationReportRow>;
  listPaperValidationReports(
    userId: number,
    options?: { activationId?: number; status?: string; limit?: number },
  ): Promise<PaperValidationReportRow[]>;
  deleteResearchArtifacts(
    userId: number,
    ids: {
      portfolioOptimizationHistoryIds?: number[];
      paperValidationReportIds?: number[];
      executionCostProfileIds?: number[];
      paperOrderTelemetryIds?: number[];
      strategySweepRunIds?: number[];
      strategySweepVariantIds?: number[];
      strategyTournamentRunIds?: number[];
    },
  ): Promise<{
    portfolioOptimizationHistory: number;
    paperValidationReports: number;
    executionCostProfiles: number;
    paperOrderTelemetry: number;
    strategySweepRuns: number;
    strategySweepVariants: number;
    strategyTournamentRuns: number;
  }>;

  // Helper method for getting trades by user with date filter
  getTradesByUser(userId: number, days?: number): Promise<Trade[]>;
}
