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
  BacktestRunRow,
  InsertBacktestRun,
  BacktestTrainingExampleRow,
  InsertBacktestTrainingExample,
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
  getSignalsPendingOutcomeResolution(beforeIso: string, limit?: number, userId?: number): Promise<Signal[]>;
  getResolvedSignals(limit?: number, userId?: number): Promise<Signal[]>;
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
}
