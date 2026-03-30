import type {
  Trade,
  InsertTrade,
  AgentReward,
  InsertAgentReward,
  Signal,
  InsertSignal,
  Portfolio,
  InsertPortfolio,
  AlpacaCredentialsRow,
  NewsSentiment,
  InsertNewsSentiment,
  ExternalApiKeysRow,
  MlModelRow,
  InsertMlModel,
  ShadowEvaluationRow,
  InsertShadowEvaluation,
  MlRuntimeConfigRow,
  InsertMlRuntimeConfig,
  CircuitBreakerStateRow,
  InsertCircuitBreakerState,
  DeferredLiquidationRow,
  WeightRecommendationLogRow,
  InsertWeightRecommendationLog,
} from "@shared/schema";

export interface IStorage {
  getTrades(): Promise<Trade[]>;
  /** Bot trades opened on this Toronto calendar day (opened-at timestamp). */
  getTradesForTorontoDay(dayYmd: string): Promise<Trade[]>;
  getOpenTrades(): Promise<Trade[]>;
  getClosedTrades(): Promise<Trade[]>;
  createTrade(trade: InsertTrade): Promise<Trade>;
  updateTrade(id: number, updates: Partial<Trade>): Promise<Trade | undefined>;

  getAgentReward(): Promise<AgentReward | undefined>;
  updateAgentReward(reward: Partial<InsertAgentReward>): Promise<AgentReward>;

  getSignals(limit?: number): Promise<Signal[]>;
  /** Signals whose timestamp falls on this Toronto calendar day (newest first). */
  getSignalsForTorontoDay(dayYmd: string, limit?: number): Promise<Signal[]>;
  createSignal(signal: InsertSignal): Promise<Signal>;

  getPortfolio(): Promise<Portfolio>;
  updatePortfolio(updates: Partial<InsertPortfolio>): Promise<Portfolio>;

  getEquityCurve(): Promise<{ timestamp: string; value: number }[]>;
  addEquityPoint(point: { timestamp: string; value: number }): Promise<void>;

  getAlpacaCredentials(): Promise<AlpacaCredentialsRow | undefined>;
  saveAlpacaCredentials(creds: { apiKeyId: string; apiSecretKey: string }): Promise<void>;
  clearAlpacaCredentials(): Promise<void>;

  // News sentiment methods
  getLatestSentiment(symbol: string): Promise<NewsSentiment | undefined>;
  saveSentiment(sentiment: InsertNewsSentiment): Promise<NewsSentiment>;
  getSentimentHistory(symbol: string, limit?: number): Promise<NewsSentiment[]>;

  // External API keys (Finnhub, etc.)
  getExternalApiKeys(): Promise<ExternalApiKeysRow | undefined>;
  saveExternalApiKeys(keys: { finnhubApiKey?: string }): Promise<void>;
  clearExternalApiKeys(): Promise<void>;

  getLatestMlModel(): Promise<MlModelRow | undefined>;
  getMlModel(version: string): Promise<MlModelRow | undefined>;
  saveMlModel(model: InsertMlModel): Promise<MlModelRow>;

  getRecentShadowEvaluations(limit?: number): Promise<ShadowEvaluationRow[]>;
  getResolvedShadowEvaluations(limit?: number): Promise<ShadowEvaluationRow[]>;
  createShadowEvaluation(evaluation: InsertShadowEvaluation): Promise<ShadowEvaluationRow>;
  updateShadowEvaluation(id: number, updates: Partial<ShadowEvaluationRow>): Promise<ShadowEvaluationRow | undefined>;
  resolveShadowEvaluationsForTrade(
    tradeId: number,
    resolution: { outcome: "win" | "loss"; pnl: number; resolvedAt: string },
  ): Promise<number>;

  getMlRuntimeConfig(): Promise<MlRuntimeConfigRow>;
  saveMlRuntimeConfig(config: Partial<InsertMlRuntimeConfig>): Promise<MlRuntimeConfigRow>;

  getCircuitBreakerState(date: string): Promise<CircuitBreakerStateRow | null>;
  upsertCircuitBreakerState(
    state: Partial<InsertCircuitBreakerState> & { date: string },
  ): Promise<CircuitBreakerStateRow>;
  incrementCircuitBreakerBlockedTrades(date: string): Promise<CircuitBreakerStateRow>;

  markDeferredLiquidation(symbol: string, reason: string): Promise<DeferredLiquidationRow>;
  getDeferredLiquidations(): Promise<DeferredLiquidationRow[]>;
  clearDeferredLiquidation(symbol: string): Promise<void>;

  logWeightRecommendationAction(entry: InsertWeightRecommendationLog): Promise<WeightRecommendationLogRow>;
  getWeightRecommendationLogSince(sinceIso: string): Promise<WeightRecommendationLogRow[]>;
}
