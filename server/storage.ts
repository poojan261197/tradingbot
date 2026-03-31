import path from "path";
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
import type { IStorage } from "./storage-types";
import { DbStorage } from "./db-storage";
import { torontoDateKeyFromIso } from "@shared/toronto-time";

export type { IStorage } from "./storage-types";

export class MemStorage implements IStorage {
  private trades: Map<number, Trade> = new Map();
  private tradeId = 1;
  private agentReward: AgentReward | undefined;
  private signals: Map<number, Signal> = new Map();
  private signalId = 1;
  private portfolioState: Portfolio;
  private equityCurve: { timestamp: string; value: number }[] = [];
  private alpacaCreds: AlpacaCredentialsRow | undefined;
  private latestMlModel: MlModelRow | undefined;
  private shadowEvaluations: Map<number, ShadowEvaluationRow> = new Map();
  private shadowEvaluationId = 1;
  private mlRuntimeConfig: MlRuntimeConfigRow = {
    id: 1,
    liveModel: "heuristic-v1",
    shadowModel: "logistic-v1",
    shadowModeEnabled: 1,
    promotedAt: null,
    updatedAt: new Date().toISOString(),
  };
  private circuitBreakerByDate: Map<string, CircuitBreakerStateRow> = new Map();
  private deferredLiquidations: Map<string, DeferredLiquidationRow> = new Map();
  private weightRecommendationLog: WeightRecommendationLogRow[] = [];

  constructor() {
    const now = new Date().toISOString();
    this.portfolioState = {
      id: 1,
      cash: 25000,
      totalValue: 25000,
      dailyPnl: 0,
      totalPnl: 0,
      updatedAt: now,
    };
    this.agentReward = {
      id: 1,
      totalReward: 0,
      winRate: 0,
      totalTrades: 0,
      wins: 0,
      losses: 0,
      strategyWeights: JSON.stringify({
        momentum: 0.25,
        sentiment: 0.25,
        mean_reversion: 0.25,
        options: 0.25,
      }),
      updatedAt: now,
    };
    this.equityCurve.push({ timestamp: now, value: 25000 });
  }

  async getTrades(): Promise<Trade[]> {
    return Array.from(this.trades.values()).sort(
      (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
    );
  }

  async getTradesForTorontoDay(dayYmd: string): Promise<Trade[]> {
    return (await this.getTrades()).filter(
      (t) => torontoDateKeyFromIso(t.timestamp) === dayYmd,
    );
  }

  async getOpenTrades(): Promise<Trade[]> {
    return Array.from(this.trades.values()).filter((t) => t.status === "open");
  }

  async getClosedTrades(): Promise<Trade[]> {
    return Array.from(this.trades.values()).filter((t) => t.status === "closed");
  }

  async createTrade(trade: InsertTrade): Promise<Trade> {
    const id = this.tradeId++;
    const newTrade: Trade = {
      ...trade,
      id,
      exitPrice: trade.exitPrice ?? null,
      pnl: trade.pnl ?? null,
      closedAt: trade.closedAt ?? null,
      status: trade.status ?? "open",
      mlProbability: trade.mlProbability ?? null,
      mlConfidence: trade.mlConfidence ?? null,
      mlDecision: trade.mlDecision ?? null,
      mlThreshold: trade.mlThreshold ?? null,
      mlModel: trade.mlModel ?? null,
      mlFeaturesJson: trade.mlFeaturesJson ?? null,
      explorationTrade: trade.explorationTrade ?? false,
    };
    this.trades.set(id, newTrade);
    return newTrade;
  }

  async updateTrade(id: number, updates: Partial<Trade>): Promise<Trade | undefined> {
    const trade = this.trades.get(id);
    if (!trade) return undefined;
    const updated = { ...trade, ...updates };
    this.trades.set(id, updated);
    return updated;
  }

  async getAgentReward(): Promise<AgentReward | undefined> {
    return this.agentReward;
  }

  async updateAgentReward(reward: Partial<InsertAgentReward>): Promise<AgentReward> {
    this.agentReward = {
      ...this.agentReward!,
      ...reward,
      updatedAt: new Date().toISOString(),
    };
    return this.agentReward;
  }

  async getSignals(limit = 50): Promise<Signal[]> {
    return Array.from(this.signals.values())
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, limit);
  }

  async getSignalsForTorontoDay(dayYmd: string, limit = 500): Promise<Signal[]> {
    return Array.from(this.signals.values())
      .filter((s) => torontoDateKeyFromIso(s.timestamp) === dayYmd)
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, limit);
  }

  async createSignal(signal: InsertSignal): Promise<Signal> {
    const id = this.signalId++;
    const newSignal: Signal = {
      ...signal,
      id,
      rawDirection: signal.rawDirection ?? null,
      rawStrength: signal.rawStrength ?? null,
      status: signal.status ?? "candidate",
      mlProbability: signal.mlProbability ?? null,
      mlConfidence: signal.mlConfidence ?? null,
      mlDecision: signal.mlDecision ?? null,
      mlThreshold: signal.mlThreshold ?? null,
      mlModel: signal.mlModel ?? null,
    };
    this.signals.set(id, newSignal);
    return newSignal;
  }

  async getPortfolio(): Promise<Portfolio> {
    return this.portfolioState;
  }

  async updatePortfolio(updates: Partial<InsertPortfolio>): Promise<Portfolio> {
    this.portfolioState = {
      ...this.portfolioState,
      ...updates,
      updatedAt: new Date().toISOString(),
    };
    return this.portfolioState;
  }

  async getEquityCurve(): Promise<{ timestamp: string; value: number }[]> {
    return this.equityCurve;
  }

  async addEquityPoint(point: { timestamp: string; value: number }): Promise<void> {
    this.equityCurve.push(point);
  }

  async getAlpacaCredentials(): Promise<AlpacaCredentialsRow | undefined> {
    return this.alpacaCreds;
  }

  async saveAlpacaCredentials(creds: { apiKeyId: string; apiSecretKey: string }): Promise<void> {
    const now = new Date().toISOString();
    this.alpacaCreds = {
      id: 1,
      apiKeyId: creds.apiKeyId.trim(),
      apiSecretKey: creds.apiSecretKey.trim(),
      updatedAt: now,
    };
  }

  async clearAlpacaCredentials(): Promise<void> {
    this.alpacaCreds = undefined;
  }

  // ============================================================
  // NEWS SENTIMENT METHODS (in-memory stub)
  // ============================================================
  private sentimentCache = new Map<string, NewsSentiment>();

  async getLatestSentiment(symbol: string): Promise<NewsSentiment | undefined> {
    return this.sentimentCache.get(symbol);
  }

  async saveSentiment(sentiment: InsertNewsSentiment): Promise<NewsSentiment> {
    const id = this.sentimentCache.size + 1;
    const result: NewsSentiment = {
      ...sentiment,
      id,
      articleCount: sentiment.articleCount ?? 0,
    };
    this.sentimentCache.set(sentiment.symbol, result);
    return result;
  }

  async getSentimentHistory(
    _symbol: string,
    _limit?: number
  ): Promise<NewsSentiment[]> {
    return Array.from(this.sentimentCache.values()).sort(
      (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
    );
  }

  // ============================================================
  // EXTERNAL API KEYS (in-memory stub)
  // ============================================================
  private externalKeys: ExternalApiKeysRow | undefined;

  async getExternalApiKeys(): Promise<ExternalApiKeysRow | undefined> {
    return this.externalKeys;
  }

  async saveExternalApiKeys(keys: { finnhubApiKey?: string }): Promise<void> {
    const now = new Date().toISOString();
    this.externalKeys = {
      id: 1,
      finnhubApiKey: keys.finnhubApiKey ?? this.externalKeys?.finnhubApiKey ?? null,
      updatedAt: now,
    };
  }

  async clearExternalApiKeys(): Promise<void> {
    this.externalKeys = undefined;
  }

  async getLatestMlModel(): Promise<MlModelRow | undefined> {
    return this.latestMlModel;
  }

  async getMlModel(version: string): Promise<MlModelRow | undefined> {
    if (this.latestMlModel?.version === version) return this.latestMlModel;
    return undefined;
  }

  async saveMlModel(model: InsertMlModel): Promise<MlModelRow> {
    const nextId = (this.latestMlModel?.id ?? 0) + 1;
    const row: MlModelRow = {
      id: nextId,
      version: model.version,
      modelType: model.modelType,
      featureNamesJson: model.featureNamesJson,
      droppedFeatureNamesJson: model.droppedFeatureNamesJson,
      coefficientsJson: model.coefficientsJson,
      intercept: model.intercept,
      normalizationJson: model.normalizationJson,
      trainSampleCount: model.trainSampleCount,
      holdoutSampleCount: model.holdoutSampleCount,
      trainAuc: model.trainAuc ?? null,
      holdoutAuc: model.holdoutAuc ?? null,
      trainBrier: model.trainBrier ?? null,
      holdoutBrier: model.holdoutBrier ?? null,
      metadataJson: model.metadataJson ?? null,
      reportJson: model.reportJson ?? null,
      trainedAt: model.trainedAt,
    };
    this.latestMlModel = row;
    return row;
  }

  async getRecentShadowEvaluations(limit = 250): Promise<ShadowEvaluationRow[]> {
    return Array.from(this.shadowEvaluations.values())
      .sort((a, b) => new Date(b.entryTime).getTime() - new Date(a.entryTime).getTime())
      .slice(0, limit);
  }

  async getResolvedShadowEvaluations(limit = 200): Promise<ShadowEvaluationRow[]> {
    return Array.from(this.shadowEvaluations.values())
      .filter((row) => row.tradeId != null && row.outcome != null && row.resolvedAt != null)
      .sort((a, b) => new Date(b.resolvedAt ?? b.entryTime).getTime() - new Date(a.resolvedAt ?? a.entryTime).getTime())
      .slice(0, limit);
  }

  async createShadowEvaluation(evaluation: InsertShadowEvaluation): Promise<ShadowEvaluationRow> {
    const id = this.shadowEvaluationId++;
    const row: ShadowEvaluationRow = {
      id,
      tradeId: evaluation.tradeId ?? null,
      symbol: evaluation.symbol,
      strategy: evaluation.strategy,
      direction: evaluation.direction,
      strength: evaluation.strength,
      liveModel: evaluation.liveModel,
      liveProbability: evaluation.liveProbability,
      liveDecision: evaluation.liveDecision,
      heuristicProbability: evaluation.heuristicProbability,
      heuristicDecision: evaluation.heuristicDecision,
      logisticProbability: evaluation.logisticProbability ?? null,
      logisticDecision: evaluation.logisticDecision ?? null,
      agreedOnDecision: evaluation.agreedOnDecision ?? 0,
      outcome: evaluation.outcome ?? null,
      pnl: evaluation.pnl ?? null,
      entryTime: evaluation.entryTime,
      resolvedAt: evaluation.resolvedAt ?? null,
    };
    this.shadowEvaluations.set(id, row);
    return row;
  }

  async updateShadowEvaluation(
    id: number,
    updates: Partial<ShadowEvaluationRow>,
  ): Promise<ShadowEvaluationRow | undefined> {
    const existing = this.shadowEvaluations.get(id);
    if (!existing) return undefined;
    const updated = { ...existing, ...updates };
    this.shadowEvaluations.set(id, updated);
    return updated;
  }

  async resolveShadowEvaluationsForTrade(
    tradeId: number,
    resolution: { outcome: "win" | "loss"; pnl: number; resolvedAt: string },
  ): Promise<number> {
    let resolvedCount = 0;
    for (const [id, row] of Array.from(this.shadowEvaluations.entries())) {
      if (row.tradeId !== tradeId) continue;
      this.shadowEvaluations.set(id, {
        ...row,
        outcome: resolution.outcome,
        pnl: resolution.pnl,
        resolvedAt: resolution.resolvedAt,
      });
      resolvedCount += 1;
    }
    return resolvedCount;
  }

  async getMlRuntimeConfig(): Promise<MlRuntimeConfigRow> {
    return this.mlRuntimeConfig;
  }

  async saveMlRuntimeConfig(config: Partial<InsertMlRuntimeConfig>): Promise<MlRuntimeConfigRow> {
    this.mlRuntimeConfig = {
      ...this.mlRuntimeConfig,
      ...config,
      id: 1,
      liveModel: config.liveModel ?? this.mlRuntimeConfig.liveModel,
      shadowModel: config.shadowModel ?? this.mlRuntimeConfig.shadowModel,
      shadowModeEnabled: config.shadowModeEnabled ?? this.mlRuntimeConfig.shadowModeEnabled,
      promotedAt: config.promotedAt ?? this.mlRuntimeConfig.promotedAt,
      updatedAt: config.updatedAt ?? new Date().toISOString(),
    };
    return this.mlRuntimeConfig;
  }

  async getCircuitBreakerState(date: string): Promise<CircuitBreakerStateRow | null> {
    return this.circuitBreakerByDate.get(date) ?? null;
  }

  async upsertCircuitBreakerState(
    state: Partial<InsertCircuitBreakerState> & { date: string },
  ): Promise<CircuitBreakerStateRow> {
    const existing = this.circuitBreakerByDate.get(state.date);
    const nextId = existing?.id ?? this.circuitBreakerByDate.size + 1;
    const row: CircuitBreakerStateRow = {
      id: nextId,
      date: state.date,
      status: state.status ?? existing?.status ?? "active",
      tripReason: state.tripReason ?? existing?.tripReason ?? null,
      tripTime: state.tripTime ?? existing?.tripTime ?? null,
      resumeTime: state.resumeTime ?? existing?.resumeTime ?? null,
      lastResetTime: state.lastResetTime ?? existing?.lastResetTime ?? null,
      dailyStartEquity: state.dailyStartEquity ?? existing?.dailyStartEquity ?? null,
      currentEquity: state.currentEquity ?? existing?.currentEquity ?? null,
      dailyLossPct: state.dailyLossPct ?? existing?.dailyLossPct ?? null,
      consecutiveLosses: state.consecutiveLosses ?? existing?.consecutiveLosses ?? 0,
      tradesBlockedToday: state.tradesBlockedToday ?? existing?.tradesBlockedToday ?? 0,
      updatedAt: state.updatedAt ?? new Date().toISOString(),
    };
    this.circuitBreakerByDate.set(state.date, row);
    return row;
  }

  async incrementCircuitBreakerBlockedTrades(date: string): Promise<CircuitBreakerStateRow> {
    const existing = await this.getCircuitBreakerState(date);
    return this.upsertCircuitBreakerState({
      date,
      status: existing?.status ?? "active",
      tradesBlockedToday: (existing?.tradesBlockedToday ?? 0) + 1,
    });
  }

  async markDeferredLiquidation(symbol: string, reason: string): Promise<DeferredLiquidationRow> {
    const existing = this.deferredLiquidations.get(symbol);
    const now = new Date().toISOString();
    const row: DeferredLiquidationRow = {
      id: existing?.id ?? this.deferredLiquidations.size + 1,
      symbol,
      reason,
      requestedAt: existing?.requestedAt ?? now,
      updatedAt: now,
    };
    this.deferredLiquidations.set(symbol, row);
    return row;
  }

  async getDeferredLiquidations(): Promise<DeferredLiquidationRow[]> {
    return Array.from(this.deferredLiquidations.values()).sort(
      (a, b) => new Date(a.requestedAt).getTime() - new Date(b.requestedAt).getTime(),
    );
  }

  async clearDeferredLiquidation(symbol: string): Promise<void> {
    this.deferredLiquidations.delete(symbol);
  }

  async logWeightRecommendationAction(
    entry: InsertWeightRecommendationLog,
  ): Promise<WeightRecommendationLogRow> {
    const row: WeightRecommendationLogRow = {
      id: this.weightRecommendationLog.length + 1,
      generatedAt: entry.generatedAt,
      strategy: entry.strategy,
      regime: entry.regime,
      previousWeight: entry.previousWeight,
      recommendedWeight: entry.recommendedWeight,
      action: entry.action,
      actionAt: entry.actionAt ?? null,
      confidence: entry.confidence,
      sampleSize: entry.sampleSize,
      winRateInRegime: entry.winRateInRegime,
    };
    this.weightRecommendationLog.push(row);
    return row;
  }

  async getWeightRecommendationLogSince(sinceIso: string): Promise<WeightRecommendationLogRow[]> {
    const sinceMs = new Date(sinceIso).getTime();
    return this.weightRecommendationLog
      .filter((row) => {
        const rowMs = new Date(row.actionAt ?? row.generatedAt).getTime();
        return Number.isFinite(rowMs) && rowMs >= sinceMs;
      })
      .sort((a, b) => new Date(b.actionAt ?? b.generatedAt).getTime() - new Date(a.actionAt ?? a.generatedAt).getTime());
  }
}

let dbInstance: DbStorage | null = null;

function resolveSqlitePath(): string {
  const raw =
    process.env.SQLITE_PATH?.trim().replace(/^file:/, "") ||
    path.join("data", "trading-agent.db");
  return path.isAbsolute(raw) ? raw : path.join(process.cwd(), raw);
}

function createStorage(): IStorage {
  const useMemory =
    process.env.STORAGE === "memory" || process.env.USE_MEM_STORAGE === "1";

  if (useMemory) {
    console.warn(
      "[storage] STORAGE=memory — in-memory only; data is lost on restart.",
    );
    return new MemStorage();
  }

  const sqliteAbs = resolveSqlitePath();
  dbInstance = new DbStorage(sqliteAbs);
  console.log(
    `[storage] SQLite at ${sqliteAbs} — trades, signals, portfolio, agent, and equity curve persist. Run once: npm run db:push`,
  );
  return dbInstance;
}

export const storage: IStorage = createStorage();

/** Run once before routes/engine use the DB; no-op for in-memory. */
export async function initStorage(): Promise<void> {
  if (dbInstance) {
    await dbInstance.init();
  }
}
