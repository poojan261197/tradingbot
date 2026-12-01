import path from "path";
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
  UserTuningConfigRow,
  CircuitBreakerStateRow,
  InsertCircuitBreakerState,
  DeferredLiquidationRow,
  WeightRecommendationLogRow,
  InsertWeightRecommendationLog,
  ReconciliationLogRow,
  InsertReconciliationLog,
  ExternalBrokerPositionRow,
  InsertExternalBrokerPosition,
  RegimeStateRow,
  MlSummaryCacheRow,
  SignalHealthCacheRow,
  ExternalDataCacheRow,
  InsertExternalDataCache,
  UserRow,
  InsertUser,
  SessionRow,
  InsertSession,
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
import type {
  IStorage,
  MlReadinessStats,
  ShadowEvaluationMaintenanceStats,
  SignalAssetCount,
  SignalHealth,
} from "./storage-types";
import { DbStorage } from "./db-storage";
import { torontoDateKeyFromIso, torontoTodayYmd } from "@shared/toronto-time";
import type { MarketRegimeSnapshot } from "./regime/market-regime";
import type { BacktestRunKind, BacktestRunProgress } from "./backtest/types";

export type { IStorage } from "./storage-types";

function extractUnderlyingSymbolKey(symbol: string): string {
  const trimmed = symbol.trim().toUpperCase();
  const optionMatch = trimmed.match(/^([A-Z]+)\d{6}[CP]\d{8}$/);
  if (optionMatch) return optionMatch[1];
  const prefixedLetters = trimmed.match(/^([A-Z]+)\d/);
  if (prefixedLetters) return prefixedLetters[1];
  return trimmed.replace(/[^A-Z0-9]/g, "");
}

export class MemStorage implements IStorage {
  private users: Map<number, UserRow> = new Map();
  private userId = 1;
  private sessions: Map<string, SessionRow> = new Map();
  private trades: Map<number, Trade> = new Map();
  private tradeId = 1;
  private agentRewards: Map<number, AgentReward> = new Map();
  private signals: Map<number, Signal> = new Map();
  private signalId = 1;
  private canadaPaperTrades: Map<number, CanadaPaperTradeRow> = new Map();
  private canadaPaperTradeId = 1;
  private portfolioByUser: Map<number, Portfolio> = new Map();
  private equityCurveByUser: Map<number, { timestamp: string; value: number }[]> = new Map();
  private latestMlModelByUser: Map<number, MlModelRow> = new Map();
  private latestSignalMlModelByUser: Map<number, SignalMlModelRow> = new Map();
  private shadowEvaluations: Map<number, ShadowEvaluationRow> = new Map();
  private shadowEvaluationId = 1;
  private mlRuntimeConfigByUser: Map<number, MlRuntimeConfigRow> = new Map();
  private modelPromotions: Map<number, ModelPromotionRow> = new Map();
  private modelPromotionId = 1;
  private userTuningConfigByUser: Map<number, UserTuningConfigRow> = new Map();
  private circuitBreakerByDate: Map<string, CircuitBreakerStateRow> = new Map();
  private deferredLiquidations: Map<string, DeferredLiquidationRow> = new Map();
  private weightRecommendationLog: WeightRecommendationLogRow[] = [];
  private reconciliationHistoryByUser: Map<number, ReconciliationLogRow[]> = new Map();
  private externalBrokerPositions = new Map<number, ExternalBrokerPositionRow>();
  private externalBrokerPositionId = 1;
  private regimeStateByUser: Map<number, RegimeStateRow> = new Map();
  private mlSummaryCacheByUser: Map<number, Pick<MlSummaryCacheRow, "payload" | "computedAt">> = new Map();
  private signalHealthCacheByUser: Map<number, Pick<SignalHealthCacheRow, "payload" | "computedAt">> = new Map();
  private externalDataCache: Map<string, ExternalDataCacheRow> = new Map();
  private externalDataCacheId = 1;
  private historicalBarCache = new Map<string, HistoricalBarCacheRow>();
  private historicalBarCacheId = 1;
  private researchMarketBars = new Map<string, ResearchMarketBarRow>();
  private researchMarketBarId = 1;
  private researchEvents = new Map<string, ResearchEventRow>();
  private researchEventId = 1;
  private strategyExperiments = new Map<number, StrategyExperimentRow>();
  private strategyExperimentId = 1;
  private strategyTournamentRuns = new Map<number, StrategyTournamentRunRow>();
  private strategyTournamentRunId = 1;
  private strategySweepRuns = new Map<number, StrategySweepRunRow>();
  private strategySweepRunId = 1;
  private strategySweepVariants = new Map<number, StrategySweepVariantRow>();
  private strategySweepVariantId = 1;
  private executionCostProfiles = new Map<number, ExecutionCostProfileRow>();
  private executionCostProfileId = 1;
  private paperOrderTelemetry = new Map<number, PaperOrderTelemetryRow>();
  private paperOrderTelemetryId = 1;
  private paperStrategyActivations = new Map<number, PaperStrategyActivationRow>();
  private paperStrategyActivationId = 1;
  private paperValidationReports = new Map<number, PaperValidationReportRow>();
  private paperValidationReportId = 1;
  private backtestRuns = new Map<number, BacktestRunRow>();
  private backtestRunId = 1;
  private backtestTrainingExamples = new Map<number, BacktestTrainingExampleRow>();
  private backtestTrainingExampleId = 1;

  constructor() {
    const now = new Date().toISOString();
    this.users.set(1, {
      id: 1,
      username: "legacy",
      passwordHash: "disabled",
      alpacaKeyId: process.env.APCA_API_KEY_ID?.trim() || "legacy-key",
      alpacaSecretKey: process.env.APCA_API_SECRET_KEY?.trim() || "legacy-secret",
      alpacaPaper: true,
      isActive: false,
      createdAt: now,
      lastLoginAt: null,
    });
    this.portfolioByUser.set(1, {
      id: 1,
      userId: 1,
      cash: 25000,
      totalValue: 25000,
      dailyPnl: 0,
      totalPnl: 0,
      updatedAt: now,
    });
    this.agentRewards.set(1, {
      id: 1,
      userId: 1,
      totalReward: 0,
      winRate: 0,
      totalTrades: 0,
      wins: 0,
      losses: 0,
      strategyWeights: JSON.stringify({
        momentum: 0.2,
        sentiment: 0.2,
        mean_reversion: 0.2,
        options: 0.2,
        rayner_rsi_pullback: 0.2,
      }),
      updatedAt: now,
    });
    this.equityCurveByUser.set(1, [{ timestamp: now, value: 25000 }]);
    this.mlRuntimeConfigByUser.set(1, {
      id: 1,
      userId: 1,
      liveModel: "heuristic-v1",
      shadowModel: "logistic-v1",
      shadowModeEnabled: 1,
      gateMode: "rank",
      mlRole: "logging_only",
      promotedAt: null,
      updatedAt: now,
    });
  }

  async getUserById(userId: number): Promise<UserRow | undefined> {
    return this.users.get(userId);
  }

  async getUserByUsername(username: string): Promise<UserRow | undefined> {
    return Array.from(this.users.values()).find((user) => user.username === username);
  }

  async getAllUsers(): Promise<UserRow[]> {
    return Array.from(this.users.values()).sort((a, b) => a.id - b.id);
  }

  async getActiveUsers(): Promise<UserRow[]> {
    return Array.from(this.users.values()).filter((user) => user.isActive);
  }

  async createUser(user: InsertUser): Promise<UserRow> {
    const id = this.userId++;
    const row: UserRow = {
      ...user,
      id,
      alpacaPaper: user.alpacaPaper ?? true,
      isActive: user.isActive ?? true,
      lastLoginAt: user.lastLoginAt ?? null,
    };
    this.users.set(id, row);
    return row;
  }

  async updateUser(id: number, updates: Partial<UserRow>): Promise<UserRow | undefined> {
    const existing = this.users.get(id);
    if (!existing) return undefined;
    const next: UserRow = {
      ...existing,
      ...updates,
      alpacaPaper: updates.alpacaPaper ?? existing.alpacaPaper,
      isActive: updates.isActive ?? existing.isActive,
      lastLoginAt: updates.lastLoginAt ?? existing.lastLoginAt,
    };
    this.users.set(id, next);
    return next;
  }

  async touchUserLastLogin(userId: number, timestamp: string): Promise<void> {
    const existing = this.users.get(userId);
    if (!existing) return;
    this.users.set(userId, { ...existing, lastLoginAt: timestamp });
  }

  async deleteUser(userId: number): Promise<boolean> {
    if (!this.users.has(userId)) return false;

    for (const [id, session] of Array.from(this.sessions.entries())) {
      if (session.userId === userId) this.sessions.delete(id);
    }
    for (const [id, trade] of Array.from(this.trades.entries())) {
      if (trade.userId === userId) this.trades.delete(id);
    }
    for (const [id, signal] of Array.from(this.signals.entries())) {
      if (signal.userId === userId) this.signals.delete(id);
    }
    for (const [id, trade] of Array.from(this.canadaPaperTrades.entries())) {
      if (trade.userId === userId) this.canadaPaperTrades.delete(id);
    }
    for (const [id, row] of Array.from(this.shadowEvaluations.entries())) {
      if (row.userId === userId) this.shadowEvaluations.delete(id);
    }
    this.weightRecommendationLog = this.weightRecommendationLog.filter((r) => r.userId !== userId);
    for (const key of Array.from(this.deferredLiquidations.keys())) {
      if (key.startsWith(`${userId}:`)) this.deferredLiquidations.delete(key);
    }
    for (const key of Array.from(this.circuitBreakerByDate.keys())) {
      if (key.startsWith(`${userId}:`)) this.circuitBreakerByDate.delete(key);
    }
    for (const key of Array.from(this.sentimentCache.keys())) {
      if (key.startsWith(`${userId}:`)) this.sentimentCache.delete(key);
    }
    this.reconciliationHistoryByUser.delete(userId);
    this.regimeStateByUser.delete(userId);
    this.mlSummaryCacheByUser.delete(userId);
    this.signalHealthCacheByUser.delete(userId);
    for (const key of Array.from(this.externalDataCache.keys())) {
      if (key.startsWith(`${userId}:`)) this.externalDataCache.delete(key);
    }
    for (const key of Array.from(this.historicalBarCache.keys())) {
      if (key.startsWith(`${userId}:`)) this.historicalBarCache.delete(key);
    }
    for (const key of Array.from(this.researchMarketBars.keys())) {
      if (key.startsWith(`${userId}:`)) this.researchMarketBars.delete(key);
    }
    for (const key of Array.from(this.researchEvents.keys())) {
      if (key.startsWith(`${userId}:`)) this.researchEvents.delete(key);
    }
    for (const [id, row] of Array.from(this.strategyExperiments.entries())) {
      if (row.userId === userId) this.strategyExperiments.delete(id);
    }
    for (const [id, row] of Array.from(this.strategyTournamentRuns.entries())) {
      if (row.userId === userId) this.strategyTournamentRuns.delete(id);
    }
    for (const [id, row] of Array.from(this.strategySweepRuns.entries())) {
      if (row.userId === userId) this.strategySweepRuns.delete(id);
    }
    for (const [id, row] of Array.from(this.strategySweepVariants.entries())) {
      if (row.userId === userId) this.strategySweepVariants.delete(id);
    }
    for (const [id, row] of Array.from(this.executionCostProfiles.entries())) {
      if (row.userId === userId) this.executionCostProfiles.delete(id);
    }
    for (const [id, row] of Array.from(this.paperOrderTelemetry.entries())) {
      if (row.userId === userId) this.paperOrderTelemetry.delete(id);
    }
    for (const [id, row] of Array.from(this.paperStrategyActivations.entries())) {
      if (row.userId === userId) this.paperStrategyActivations.delete(id);
    }
    for (const [id, row] of Array.from(this.backtestRuns.entries())) {
      if (row.userId === userId) this.backtestRuns.delete(id);
    }
    for (const [id, row] of Array.from(this.backtestTrainingExamples.entries())) {
      if (row.userId === userId) this.backtestTrainingExamples.delete(id);
    }
    for (const [id, row] of Array.from(this.modelPromotions.entries())) {
      if (row.userId === userId) this.modelPromotions.delete(id);
    }

    this.portfolioByUser.delete(userId);
    this.equityCurveByUser.delete(userId);
    this.agentRewards.delete(userId);
    this.latestMlModelByUser.delete(userId);
    this.latestSignalMlModelByUser.delete(userId);
    this.mlRuntimeConfigByUser.delete(userId);
    this.userTuningConfigByUser.delete(userId);
    this.users.delete(userId);
    return true;
  }

  async createSession(session: InsertSession): Promise<SessionRow> {
    const row: SessionRow = { ...session, ipAddress: session.ipAddress ?? null };
    this.sessions.set(row.id, row);
    return row;
  }

  async getSession(sessionId: string): Promise<SessionRow | undefined> {
    return this.sessions.get(sessionId);
  }

  async updateSession(sessionId: string, updates: Partial<SessionRow>): Promise<SessionRow | undefined> {
    const existing = this.sessions.get(sessionId);
    if (!existing) return undefined;
    const next = { ...existing, ...updates };
    this.sessions.set(sessionId, next);
    return next;
  }

  async deleteSession(sessionId: string): Promise<void> {
    this.sessions.delete(sessionId);
  }

  async deleteExpiredSessions(nowIso: string): Promise<void> {
    const nowMs = new Date(nowIso).getTime();
    for (const [id, session] of Array.from(this.sessions.entries())) {
      if (new Date(session.expiresAt).getTime() <= nowMs) {
        this.sessions.delete(id);
      }
    }
  }

  async getTrades(userId = 1): Promise<Trade[]> {
    return Array.from(this.trades.values()).filter((trade) => trade.userId === userId).sort(
      (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
    );
  }

  async getTradesForTorontoDay(dayYmd: string, userId = 1): Promise<Trade[]> {
    return (await this.getTrades(userId)).filter(
      (t) => torontoDateKeyFromIso(t.timestamp) === dayYmd,
    );
  }

  async getOpenTrades(userId = 1): Promise<Trade[]> {
    return Array.from(this.trades.values()).filter((t) => t.userId === userId && t.status === "open");
  }

  async getClosedTrades(userId = 1): Promise<Trade[]> {
    return Array.from(this.trades.values()).filter((t) => t.userId === userId && t.status === "closed");
  }

  async getRecentClosedTrades(limit = 500, userId = 1): Promise<Trade[]> {
    return Array.from(this.trades.values())
      .filter((t) => t.userId === userId && t.status === "closed")
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, Math.max(1, limit));
  }

  async getMLReadinessStats(userId = 1): Promise<MlReadinessStats> {
    const closedTrades = Array.from(this.trades.values()).filter(
      (trade) => trade.userId === userId && trade.status === "closed",
    );
    const featureRichTrades = closedTrades.filter(
      (trade) => typeof trade.mlFeaturesJson === "string" && trade.mlFeaturesJson.trim().length > 0,
    );
    return {
      totalClosed: closedTrades.length,
      totalFeatureRich: featureRichTrades.length,
      totalExploration: closedTrades.filter((trade) => trade.explorationTrade).length,
      winRateOnFeatureRich:
        featureRichTrades.length > 0
          ? featureRichTrades.filter((trade) => (trade.pnl ?? 0) > 0).length / featureRichTrades.length
          : null,
      tradesWithMLMetadata: closedTrades.filter(
        (trade) => trade.mlProbability != null && trade.mlModel != null,
      ).length,
    };
  }

  async getTodayTradeCountBySymbol(userId: number, symbol: string, dayYmd: string): Promise<number> {
    return Array.from(this.trades.values()).filter(
      (trade) =>
        trade.userId === userId &&
        trade.symbol === symbol &&
        torontoDateKeyFromIso(trade.timestamp) === dayYmd,
    ).length;
  }

  async getLastCloseTimeForSymbol(userId: number, symbol: string): Promise<Date | null> {
    const mostRecent = Array.from(this.trades.values())
      .filter((trade) => trade.userId === userId && trade.symbol === symbol && trade.status === "closed")
      .sort(
        (a, b) =>
          new Date(b.closedAt ?? b.timestamp).getTime() - new Date(a.closedAt ?? a.timestamp).getTime(),
      )[0];

    if (!mostRecent) return null;
    const parsed = new Date(mostRecent.closedAt ?? mostRecent.timestamp);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  async getLastCloseTimeForUnderlying(userId: number, underlying: string): Promise<Date | null> {
    const normalizedUnderlying = extractUnderlyingSymbolKey(underlying);
    const mostRecent = Array.from(this.trades.values())
      .filter((trade) => trade.userId === userId && trade.status === "closed")
      .sort(
        (a, b) =>
          new Date(b.closedAt ?? b.timestamp).getTime() - new Date(a.closedAt ?? a.timestamp).getTime(),
      )
      .find((trade) => extractUnderlyingSymbolKey(trade.symbol) === normalizedUnderlying);

    if (!mostRecent) return null;
    const parsed = new Date(mostRecent.closedAt ?? mostRecent.timestamp);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  async getTradesWithPendingClose(userId = 1): Promise<Trade[]> {
    return Array.from(this.trades.values())
      .filter(
        (trade) =>
          trade.userId === userId &&
          trade.status === "open" &&
          typeof trade.pendingCloseOrderId === "string" &&
          trade.pendingCloseOrderId.trim().length > 0,
      )
      .sort(
        (a, b) =>
          new Date(b.pendingCloseSince ?? b.timestamp).getTime() -
          new Date(a.pendingCloseSince ?? a.timestamp).getTime(),
      );
  }

  async getTradeWithPendingCloseBySymbol(userId: number, symbol: string): Promise<Trade | null> {
    return (
      Array.from(this.trades.values())
        .filter(
          (trade) =>
            trade.userId === userId &&
            trade.symbol === symbol &&
            trade.status === "open" &&
            typeof trade.pendingCloseOrderId === "string" &&
            trade.pendingCloseOrderId.trim().length > 0,
        )
        .sort(
          (a, b) =>
            new Date(b.pendingCloseSince ?? b.timestamp).getTime() -
            new Date(a.pendingCloseSince ?? a.timestamp).getTime(),
        )[0] ?? null
    );
  }

  async getTradeWithPendingCloseByUnderlying(userId: number, underlying: string): Promise<Trade | null> {
    const normalizedUnderlying = extractUnderlyingSymbolKey(underlying);
    return (
      Array.from(this.trades.values())
        .filter(
          (trade) =>
            trade.userId === userId &&
            trade.status === "open" &&
            typeof trade.pendingCloseOrderId === "string" &&
            trade.pendingCloseOrderId.trim().length > 0 &&
            extractUnderlyingSymbolKey(trade.symbol) === normalizedUnderlying,
        )
        .sort(
          (a, b) =>
            new Date(b.pendingCloseSince ?? b.timestamp).getTime() -
            new Date(a.pendingCloseSince ?? a.timestamp).getTime(),
        )[0] ?? null
    );
  }

  async createTrade(trade: InsertTrade, userId = 1): Promise<Trade> {
    const id = this.tradeId++;
    const newTrade: Trade = {
      ...trade,
      id,
      userId,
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
      pendingCloseOrderId: trade.pendingCloseOrderId ?? null,
      pendingCloseSince: trade.pendingCloseSince ?? null,
    };
    this.trades.set(id, newTrade);
    return newTrade;
  }

  async createTradeIfBelowDailySymbolCap(
    trade: InsertTrade,
    userId: number,
    dayYmd: string,
    maxTrades: number,
  ): Promise<{ trade: Trade | null; currentCount: number }> {
    const currentCount = await this.getTodayTradeCountBySymbol(userId, trade.symbol, dayYmd);
    if (currentCount >= maxTrades) {
      return { trade: null, currentCount };
    }
    const created = await this.createTrade(trade, userId);
    return {
      trade: created,
      currentCount: currentCount + 1,
    };
  }

  async updateTrade(id: number, updates: Partial<Trade>, userId = 1): Promise<Trade | undefined> {
    const trade = this.trades.get(id);
    if (!trade || trade.userId !== userId) return undefined;
    const updated = { ...trade, ...updates };
    this.trades.set(id, updated);
    return updated;
  }

  async setPendingCloseOrder(tradeId: number, orderId: string, userId = 1): Promise<void> {
    await this.updateTrade(
      tradeId,
      {
        pendingCloseOrderId: orderId,
        pendingCloseSince: new Date().toISOString(),
      },
      userId,
    );
  }

  async clearPendingCloseOrder(tradeId: number, userId = 1): Promise<void> {
    await this.updateTrade(
      tradeId,
      {
        pendingCloseOrderId: null,
        pendingCloseSince: null,
      },
      userId,
    );
  }

  async confirmTradeClosed(
    tradeId: number,
    fillPrice: number,
    fillTime: string,
    userId = 1,
  ): Promise<void> {
    await this.updateTrade(
      tradeId,
      {
        exitPrice: fillPrice,
        status: "closed",
        closedAt: fillTime,
        pendingCloseOrderId: null,
        pendingCloseSince: null,
      },
      userId,
    );
  }

  async getRegimeState(userId: number): Promise<MarketRegimeSnapshot | null> {
    const row = this.regimeStateByUser.get(userId);
    if (!row?.snapshotJson) return null;
    try {
      return JSON.parse(row.snapshotJson) as MarketRegimeSnapshot;
    } catch {
      return null;
    }
  }

  async upsertRegimeState(userId: number, state: MarketRegimeSnapshot): Promise<RegimeStateRow> {
    const current = this.regimeStateByUser.get(userId);
    const next: RegimeStateRow = {
      id: current?.id ?? this.regimeStateByUser.size + 1,
      userId,
      classification: state.regime,
      volatilityLabel: state.volatility,
      adx: state.adx,
      atrPct: state.atrPercent,
      confidence: state.confidence,
      snapshotJson: JSON.stringify(state),
      updatedAt: state.updatedAt,
    };
    this.regimeStateByUser.set(userId, next);
    return next;
  }

  async getAgentReward(userId = 1): Promise<AgentReward | undefined> {
    return this.agentRewards.get(userId);
  }

  async updateAgentReward(reward: Partial<InsertAgentReward>, userId = 1): Promise<AgentReward> {
    const current = this.agentRewards.get(userId) ?? {
      id: this.agentRewards.size + 1,
      userId,
      totalReward: 0,
      winRate: 0,
      totalTrades: 0,
      wins: 0,
      losses: 0,
      strategyWeights: JSON.stringify({
        momentum: 0.2,
        sentiment: 0.2,
        mean_reversion: 0.2,
        options: 0.2,
        rayner_rsi_pullback: 0.2,
      }),
      updatedAt: new Date().toISOString(),
    };
    const next = {
      ...current,
      ...reward,
      updatedAt: new Date().toISOString(),
    };
    this.agentRewards.set(userId, next);
    return next;
  }

  async getSignals(limit = 50, userId = 1): Promise<Signal[]> {
    return Array.from(this.signals.values())
      .filter((signal) => signal.userId === userId)
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, limit);
  }

  async getSignalsForTorontoDay(dayYmd: string, limit = 500, userId = 1): Promise<Signal[]> {
    return Array.from(this.signals.values())
      .filter((s) => s.userId === userId && torontoDateKeyFromIso(s.timestamp) === dayYmd)
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, limit);
  }

  async getSignalById(id: number, userId = 1): Promise<Signal | undefined> {
    const signal = this.signals.get(id);
    if (!signal || signal.userId !== userId) return undefined;
    return signal;
  }

  async createSignal(signal: InsertSignal, userId = 1): Promise<Signal> {
    const id = this.signalId++;
    const newSignal: Signal = {
      ...signal,
      id,
      userId,
      baseSymbol: signal.baseSymbol ?? null,
      assetType: signal.assetType ?? null,
      rawDirection: signal.rawDirection ?? null,
      rawStrength: signal.rawStrength ?? null,
      status: signal.status ?? "candidate",
      mlProbability: signal.mlProbability ?? null,
      mlConfidence: signal.mlConfidence ?? null,
      mlDecision: signal.mlDecision ?? null,
      mlThreshold: signal.mlThreshold ?? null,
      mlModel: signal.mlModel ?? null,
      referencePrice: signal.referencePrice ?? null,
      featureSnapshotJson: signal.featureSnapshotJson ?? null,
      shadowSnapshotJson: signal.shadowSnapshotJson ?? null,
      outcomeSummaryJson: signal.outcomeSummaryJson ?? null,
      outcomePrimaryLabel: signal.outcomePrimaryLabel ?? null,
      outcomePrimaryReturnPct: signal.outcomePrimaryReturnPct ?? null,
      mfePct: signal.mfePct ?? null,
      maePct: signal.maePct ?? null,
      outcomeResolvedAt: signal.outcomeResolvedAt ?? null,
    };
    this.signals.set(id, newSignal);
    return newSignal;
  }

  async updateSignal(id: number, updates: Partial<Signal>, userId = 1): Promise<Signal | undefined> {
    const existing = this.signals.get(id);
    if (!existing || existing.userId !== userId) return undefined;
    const next: Signal = { ...existing, ...updates, id: existing.id, userId: existing.userId };
    this.signals.set(id, next);
    return next;
  }

  async getSignalsPendingOutcomeResolution(
    beforeIso: string,
    limit = 100,
    userId = 1,
    options: { actionableOnly?: boolean; statuses?: string[]; strategies?: string[] } = {},
  ): Promise<Signal[]> {
    const beforeMs = new Date(beforeIso).getTime();
    const statuses = new Set((options.statuses ?? []).filter(Boolean));
    const strategies = new Set((options.strategies ?? []).filter(Boolean));
    return Array.from(this.signals.values())
      .filter((signal) => {
        if (signal.userId !== userId) return false;
        if (signal.outcomeResolvedAt) return false;
        if (
          options.actionableOnly &&
          signal.direction !== "bullish" &&
          signal.direction !== "bearish" &&
          !(signal.strategy === "options" && (signal.rawDirection === "bullish" || signal.rawDirection === "bearish"))
        ) return false;
        if (statuses.size > 0 && !statuses.has(signal.status)) return false;
        if (strategies.size > 0 && !strategies.has(signal.strategy)) return false;
        const signalMs = new Date(signal.timestamp).getTime();
        return Number.isFinite(signalMs) && signalMs <= beforeMs;
      })
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, limit);
  }

  async getResolvedSignals(limit = 250, userId = 1): Promise<Signal[]> {
    return Array.from(this.signals.values())
      .filter((signal) => signal.userId === userId && signal.outcomeResolvedAt != null)
      .sort((a, b) => new Date(b.outcomeResolvedAt ?? b.timestamp).getTime() - new Date(a.outcomeResolvedAt ?? a.timestamp).getTime())
      .slice(0, limit);
  }

  async getSignalAssetCountsSince(userId: number, sinceIso: string): Promise<SignalAssetCount[]> {
    const sinceMs = new Date(sinceIso).getTime();
    const grouped = new Map<string, { count: number; lastSignalAt: string | null }>();
    for (const signal of Array.from(this.signals.values())) {
      if (signal.userId !== userId) continue;
      const signalMs = new Date(signal.timestamp).getTime();
      if (!Number.isFinite(signalMs) || signalMs < sinceMs) continue;
      const assetType = signal.assetType ?? "unknown";
      const current = grouped.get(assetType) ?? { count: 0, lastSignalAt: null };
      current.count += 1;
      if (!current.lastSignalAt || signal.timestamp > current.lastSignalAt) {
        current.lastSignalAt = signal.timestamp;
      }
      grouped.set(assetType, current);
    }
    return Array.from(grouped.entries())
      .map(([assetType, row]) => ({ assetType, count: row.count, lastSignalAt: row.lastSignalAt }))
      .sort((a, b) => b.count - a.count || a.assetType.localeCompare(b.assetType));
  }

  async getSignalHealth(userId = 1): Promise<SignalHealth> {
    const userSignals = Array.from(this.signals.values()).filter((signal) => signal.userId === userId);
    const nowMs = Date.now();
    const last5Cutoff = nowMs - 5 * 60_000;
    const last60Cutoff = nowMs - 60 * 60_000;
    const todayYmd = torontoTodayYmd();
    const buildWindow = (rows: Signal[]) => {
      const total = rows.length;
      const filtered = rows.filter((signal) => signal.status === "filtered").length;
      const executionBlocked = rows.filter((signal) => signal.status === "execution_blocked").length;
      const candidates = rows.filter((signal) => signal.status === "candidate").length;
      const executed = rows.filter((signal) => signal.status === "executed").length;
      return {
        total,
        filtered,
        executionBlocked,
        candidates,
        executed,
        filterRate: total > 0 ? filtered / total : 0,
      };
    };
    const last5Signals = userSignals.filter((signal) => new Date(signal.timestamp).getTime() >= last5Cutoff);
    const last60Signals = userSignals.filter((signal) => new Date(signal.timestamp).getTime() >= last60Cutoff);
    const todaySignals = userSignals.filter((signal) => torontoDateKeyFromIso(signal.timestamp) === todayYmd);
    const normalizeReason = (reason: string) => {
      const lower = reason.toLowerCase();
      if (lower.includes("ml confidence too low")) return "ML confidence too low";
      if (lower.includes("options entries paused while regime confidence is low")) {
        return "Options entries paused while regime confidence is low";
      }
      if (lower.includes("mean reversion blocked in uncertain regime")) {
        return "Mean reversion blocked in uncertain regime";
      }
      if (lower.includes("effective confidence") && lower.includes("gate")) {
        return "Effective confidence below execution gate";
      }
      if (lower.includes("entry guard active")) return "Entry guard active";
      if (lower.includes("bearish crypto not executable on alpaca paper")) {
        return "Bearish crypto not executable on Alpaca paper";
      }
      return reason
        .replace(/^FILTERED:\s*/i, "")
        .replace(/^EXECUTION BLOCKED:\s*/i, "")
        .trim();
    };
    const blockerCounts = new Map<string, number>();
    for (const signal of todaySignals) {
      if (signal.status !== "filtered" && signal.status !== "execution_blocked") continue;
      const key = normalizeReason(signal.reason);
      blockerCounts.set(key, (blockerCounts.get(key) ?? 0) + 1);
    }
    const regimeCounts = new Map<string, number>();
    for (const signal of last60Signals) {
      const reason = signal.reason.toLowerCase();
      const regime = reason.includes("uncertain")
        ? "uncertain"
        : reason.includes("volatile")
          ? "volatile"
          : reason.includes("ranging")
            ? "ranging"
            : reason.includes("trending")
              ? "trending"
              : "unknown";
      regimeCounts.set(regime, (regimeCounts.get(regime) ?? 0) + 1);
    }
    const dominantRegime =
      Array.from(regimeCounts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ??
      "unknown";
    const lastSignalAt =
      userSignals.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())[0]?.timestamp ??
      null;
    const lastExecutedAt =
      userSignals
        .filter((signal) => signal.status === "executed")
        .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())[0]?.timestamp ?? null;

    const last5min = buildWindow(last5Signals);
    const last60min = buildWindow(last60Signals);
    return {
      last5min,
      last60min,
      today: buildWindow(todaySignals),
      topBlockers: Array.from(blockerCounts.entries())
        .map(([reason, count]) => ({ reason, count }))
        .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason))
        .slice(0, 5),
      signalsPerMinute: Math.round(last5min.total / 5),
      lastSignalAt,
      lastExecutedAt,
      dominantRegime,
      uncertainRegimePct: last60min.total > 0 ? (regimeCounts.get("uncertain") ?? 0) / last60min.total : 0,
    };
  }

  async getSignalHealthCache(userId: number): Promise<Pick<SignalHealthCacheRow, "payload" | "computedAt"> | null> {
    return this.signalHealthCacheByUser.get(userId) ?? null;
  }

  async setSignalHealthCache(userId: number, payload: string): Promise<void> {
    this.signalHealthCacheByUser.set(userId, {
      payload,
      computedAt: new Date().toISOString(),
    });
  }

  async pruneOldSignals(userId: number, retentionDays: number): Promise<number> {
    const cutoffMs = Date.now() - Math.max(1, Math.min(3650, Math.floor(retentionDays))) * 24 * 60 * 60_000;
    let deleted = 0;
    for (const [id, signal] of Array.from(this.signals.entries())) {
      if (signal.userId !== userId) continue;
      const signalMs = new Date(signal.timestamp).getTime();
      if (Number.isFinite(signalMs) && signalMs < cutoffMs) {
        this.signals.delete(id);
        deleted += 1;
      }
    }
    return deleted;
  }

  async getRecentCandidateSymbols(userId = 1, minutesBack: number): Promise<string[]> {
    const cutoffMs = Date.now() - Math.max(1, minutesBack) * 60_000;
    const buckets = new Map<string, number>();
    for (const signal of Array.from(this.signals.values())) {
      const signalMs = new Date(signal.timestamp).getTime();
      if (signal.userId !== userId || signal.status !== "candidate" || signalMs < cutoffMs) continue;
      const symbol = (signal.baseSymbol?.trim() || signal.symbol.trim()).toUpperCase();
      const current = buckets.get(symbol) ?? 0;
      buckets.set(symbol, Math.max(current, signalMs));
    }
    return Array.from(buckets.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([symbol]) => symbol);
  }

  async getSignalLearningStats(userId = 1): Promise<{
    totalSignals: number;
    resolvedSignals: number;
    correctSignals: number;
    incorrectSignals: number;
    mixedSignals: number;
    neutralSignals: number;
  }> {
    const userSignals = Array.from(this.signals.values()).filter((signal) => signal.userId === userId);
    const resolvedSignals = userSignals.filter((signal) => signal.outcomeResolvedAt != null);
    return {
      totalSignals: userSignals.length,
      resolvedSignals: resolvedSignals.length,
      correctSignals: resolvedSignals.filter((signal) => signal.outcomePrimaryLabel === "correct").length,
      incorrectSignals: resolvedSignals.filter((signal) => signal.outcomePrimaryLabel === "incorrect").length,
      mixedSignals: resolvedSignals.filter((signal) => signal.outcomePrimaryLabel === "mixed").length,
      neutralSignals: resolvedSignals.filter((signal) => signal.outcomePrimaryLabel === "neutral").length,
    };
  }

  async getCanadaPaperTrades(
    userId: number,
    options: { status?: "open" | "closed"; limit?: number } = {},
  ): Promise<CanadaPaperTradeRow[]> {
    const limit = Math.max(1, Math.min(5000, options.limit ?? 500));
    return Array.from(this.canadaPaperTrades.values())
      .filter((trade) => trade.userId === userId && (!options.status || trade.status === options.status))
      .sort((a, b) => new Date(b.openedAt).getTime() - new Date(a.openedAt).getTime())
      .slice(0, limit);
  }

  async getOpenCanadaPaperTradeBySymbol(userId: number, symbol: string): Promise<CanadaPaperTradeRow | null> {
    return (
      Array.from(this.canadaPaperTrades.values())
        .filter((trade) => trade.userId === userId && trade.symbol === symbol && trade.status === "open")
        .sort((a, b) => new Date(b.openedAt).getTime() - new Date(a.openedAt).getTime())[0] ?? null
    );
  }

  async createCanadaPaperTrade(trade: InsertCanadaPaperTrade, userId = 1): Promise<CanadaPaperTradeRow> {
    const id = this.canadaPaperTradeId++;
    const now = new Date().toISOString();
    const row: CanadaPaperTradeRow = {
      ...trade,
      id,
      userId,
      exchange: trade.exchange ?? "TSX",
      currency: trade.currency ?? "CAD",
      side: trade.side ?? "buy",
      exitPrice: trade.exitPrice ?? null,
      lastPrice: trade.lastPrice ?? null,
      pnl: trade.pnl ?? null,
      status: trade.status ?? "open",
      signalId: trade.signalId ?? null,
      featureSnapshotJson: trade.featureSnapshotJson ?? null,
      closedAt: trade.closedAt ?? null,
      updatedAt: trade.updatedAt ?? now,
    };
    this.canadaPaperTrades.set(id, row);
    return row;
  }

  async updateCanadaPaperTrade(
    id: number,
    updates: Partial<CanadaPaperTradeRow>,
    userId = 1,
  ): Promise<CanadaPaperTradeRow | undefined> {
    const existing = this.canadaPaperTrades.get(id);
    if (!existing || existing.userId !== userId) return undefined;
    const next: CanadaPaperTradeRow = {
      ...existing,
      ...updates,
      id: existing.id,
      userId: existing.userId,
      updatedAt: updates.updatedAt ?? new Date().toISOString(),
    };
    this.canadaPaperTrades.set(id, next);
    return next;
  }

  async getPortfolio(userId = 1): Promise<Portfolio> {
    const existing = this.portfolioByUser.get(userId);
    if (existing) return existing;
    const row: Portfolio = {
      id: this.portfolioByUser.size + 1,
      userId,
      cash: 25000,
      totalValue: 25000,
      dailyPnl: 0,
      totalPnl: 0,
      updatedAt: new Date().toISOString(),
    };
    this.portfolioByUser.set(userId, row);
    return row;
  }

  async updatePortfolio(updates: Partial<InsertPortfolio>, userId = 1): Promise<Portfolio> {
    const current = await this.getPortfolio(userId);
    const next = {
      ...current,
      ...updates,
      updatedAt: new Date().toISOString(),
    };
    this.portfolioByUser.set(userId, next);
    return next;
  }

  async getEquityCurve(userId = 1): Promise<{ timestamp: string; value: number }[]> {
    return this.equityCurveByUser.get(userId) ?? [];
  }

  async addEquityPoint(point: { timestamp: string; value: number }, userId = 1): Promise<void> {
    const existing = this.equityCurveByUser.get(userId) ?? [];
    existing.push(point);
    this.equityCurveByUser.set(userId, existing);
  }

  async getAlpacaCredentials() {
    const user = this.users.get(1);
    if (!user) return undefined;
    return {
      id: 1,
      apiKeyId: user.alpacaKeyId,
      apiSecretKey: user.alpacaSecretKey,
      updatedAt: user.createdAt,
    };
  }

  async saveAlpacaCredentials(creds: { apiKeyId: string; apiSecretKey: string }): Promise<void> {
    const existing = this.users.get(1);
    if (!existing) return;
    this.users.set(1, {
      ...existing,
      alpacaKeyId: creds.apiKeyId.trim(),
      alpacaSecretKey: creds.apiSecretKey.trim(),
    });
  }

  async clearAlpacaCredentials(): Promise<void> {
    const existing = this.users.get(1);
    if (!existing) return;
    this.users.set(1, {
      ...existing,
      alpacaKeyId: "",
      alpacaSecretKey: "",
    });
  }

  // ============================================================
  // NEWS SENTIMENT METHODS (in-memory stub)
  // ============================================================
  private sentimentCache = new Map<string, NewsSentiment>();

  async getLatestSentiment(symbol: string, userId = 1): Promise<NewsSentiment | undefined> {
    return this.sentimentCache.get(`${userId}:${symbol}`);
  }

  async saveSentiment(sentiment: InsertNewsSentiment, userId = 1): Promise<NewsSentiment> {
    const id = this.sentimentCache.size + 1;
    const result: NewsSentiment = {
      ...sentiment,
      id,
      userId,
      articleCount: sentiment.articleCount ?? 0,
      direction: sentiment.direction ?? null,
      reasoning: sentiment.reasoning ?? null,
      catalysts: sentiment.catalysts ?? null,
      timeHorizon: sentiment.timeHorizon ?? null,
      modelUsed: sentiment.modelUsed ?? null,
    };
    this.sentimentCache.set(`${userId}:${sentiment.symbol}`, result);
    return result;
  }

  async getSentimentHistory(
    symbol: string,
    _limit?: number
    ,
    userId = 1
  ): Promise<NewsSentiment[]> {
    return Array.from(this.sentimentCache.values())
      .filter((row) => row.userId === userId && row.symbol === symbol)
      .sort(
      (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
    );
  }

  async upsertReconciliationStatus(userId: number, entry: InsertReconciliationLog): Promise<void> {
    const history = this.reconciliationHistoryByUser.get(userId) ?? [];
    const row: ReconciliationLogRow = {
      id: history.length + 1,
      userId,
      checkedAt: entry.checkedAt,
      brokerPositionCount: entry.brokerPositionCount,
      dbPositionCount: entry.dbPositionCount,
      divergenceCount: entry.divergenceCount,
      divergenceDetails: entry.divergenceDetails ?? null,
      status: entry.status,
      resolvedCount: entry.resolvedCount ?? 0,
      errorMessage: entry.errorMessage ?? null,
    };
    history.push(row);
    this.reconciliationHistoryByUser.set(userId, history);
  }

  async getLatestReconciliation(userId: number): Promise<ReconciliationLogRow | null> {
    const history = this.reconciliationHistoryByUser.get(userId) ?? [];
    return history.length > 0 ? history[history.length - 1] : null;
  }

  async getReconciliationHistory(userId: number, limit: number): Promise<ReconciliationLogRow[]> {
    const history = this.reconciliationHistoryByUser.get(userId) ?? [];
    return history.slice(-Math.max(1, limit)).reverse();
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

  async getLatestMlModel(userId = 1): Promise<MlModelRow | undefined> {
    return this.latestMlModelByUser.get(userId);
  }

  async getMlModel(version: string, userId = 1): Promise<MlModelRow | undefined> {
    const row = this.latestMlModelByUser.get(userId);
    if (row?.version === version) return row;
    return undefined;
  }

  async saveMlModel(model: InsertMlModel, userId = 1): Promise<MlModelRow> {
    const current = this.latestMlModelByUser.get(userId);
    const nextId = (current?.id ?? 0) + 1;
    const row: MlModelRow = {
      id: nextId,
      userId,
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
    this.latestMlModelByUser.set(userId, row);
    return row;
  }

  async getLatestSignalMlModel(userId = 1): Promise<SignalMlModelRow | undefined> {
    return this.latestSignalMlModelByUser.get(userId);
  }

  async getSignalMlModel(version: string, userId = 1): Promise<SignalMlModelRow | undefined> {
    const row = this.latestSignalMlModelByUser.get(userId);
    if (row?.version === version) return row;
    return undefined;
  }

  async saveSignalMlModel(model: InsertSignalMlModel, userId = 1): Promise<SignalMlModelRow> {
    const current = this.latestSignalMlModelByUser.get(userId);
    const nextId = (current?.id ?? 0) + 1;
    const row: SignalMlModelRow = {
      id: nextId,
      userId,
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
    this.latestSignalMlModelByUser.set(userId, row);
    return row;
  }

  async getMlSummaryCache(userId: number): Promise<Pick<MlSummaryCacheRow, "payload" | "computedAt"> | null> {
    return this.mlSummaryCacheByUser.get(userId) ?? null;
  }

  async setMlSummaryCache(userId: number, payload: string): Promise<void> {
    this.mlSummaryCacheByUser.set(userId, {
      payload,
      computedAt: new Date().toISOString(),
    });
  }

  private externalDataCacheKey(
    userId: number,
    kind: string,
    provider: string,
    subjectKey: string,
  ): string {
    return `${userId}:${kind}:${provider}:${subjectKey}`;
  }

  async getExternalDataCache(
    userId: number,
    kind: string,
    provider: string,
    subjectKey: string,
  ): Promise<ExternalDataCacheRow | null> {
    return this.externalDataCache.get(this.externalDataCacheKey(userId, kind, provider, subjectKey)) ?? null;
  }

  async setExternalDataCache(
    entry: InsertExternalDataCache & { userId: number },
  ): Promise<ExternalDataCacheRow> {
    const key = this.externalDataCacheKey(entry.userId, entry.kind, entry.provider, entry.subjectKey);
    const existing = this.externalDataCache.get(key);
    const row: ExternalDataCacheRow = {
      id: existing?.id ?? this.externalDataCacheId++,
      userId: entry.userId,
      kind: entry.kind,
      provider: entry.provider,
      subjectKey: entry.subjectKey,
      payloadJson: entry.payloadJson,
      fetchedAt: entry.fetchedAt,
      expiresAt: entry.expiresAt,
      sourceVersion: entry.sourceVersion ?? null,
      errorMessage: entry.errorMessage ?? null,
    };
    this.externalDataCache.set(key, row);
    return row;
  }

  async pruneExpiredExternalDataCache(nowIso: string): Promise<number> {
    let deleted = 0;
    for (const [key, row] of Array.from(this.externalDataCache.entries())) {
      if (row.expiresAt < nowIso) {
        this.externalDataCache.delete(key);
        deleted += 1;
      }
    }
    return deleted;
  }

  private historicalBarCacheKey(
    userId: number,
    symbol: string,
    timeframe: string,
    timestamp: string,
  ): string {
    return `${userId}:${symbol}:${timeframe}:${timestamp}`;
  }

  private researchMarketBarKey(
    userId: number,
    symbol: string,
    timeframe: string,
    source: string,
    timestamp: string,
  ): string {
    return `${userId}:${symbol}:${timeframe}:${source}:${timestamp}`;
  }

  private researchEventKey(
    userId: number,
    category: string,
    provider: string,
    subjectKey: string,
    eventTime: string,
  ): string {
    return `${userId}:${category}:${provider}:${subjectKey}:${eventTime}`;
  }

  async getHistoricalBars(
    userId: number,
    symbol: string,
    timeframe: string,
    startIso: string,
    endIso: string,
  ): Promise<HistoricalBarCacheRow[]> {
    return Array.from(this.historicalBarCache.values())
      .filter(
        (row) =>
          row.userId === userId &&
          row.symbol === symbol &&
          row.timeframe === timeframe &&
          row.timestamp >= startIso &&
          row.timestamp <= endIso,
      )
      .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
  }

  async upsertHistoricalBars(
    userId: number,
    rows: Array<InsertHistoricalBarCache>,
  ): Promise<number> {
    let upserted = 0;
    for (const row of rows) {
      const key = this.historicalBarCacheKey(userId, row.symbol, row.timeframe, row.timestamp);
      const existing = this.historicalBarCache.get(key);
      this.historicalBarCache.set(key, {
        id: existing?.id ?? this.historicalBarCacheId++,
        userId,
        symbol: row.symbol,
        assetType: row.assetType ?? "stock",
        timeframe: row.timeframe,
        timestamp: row.timestamp,
        open: row.open,
        high: row.high,
        low: row.low,
        close: row.close,
        volume: row.volume,
        fetchedAt: row.fetchedAt,
      });
      upserted += 1;
    }
    return upserted;
  }

  async getResearchMarketBars(
    userId: number,
    params: {
      symbol: string;
      timeframe: string;
      source?: string;
      startIso: string;
      endIso: string;
    },
  ): Promise<ResearchMarketBarRow[]> {
    return Array.from(this.researchMarketBars.values())
      .filter(
        (row) =>
          row.userId === userId &&
          row.symbol === params.symbol &&
          row.timeframe === params.timeframe &&
          (params.source == null || row.source === params.source) &&
          row.timestamp >= params.startIso &&
          row.timestamp <= params.endIso,
      )
      .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
  }

  async upsertResearchMarketBars(
    userId: number,
    rows: Array<InsertResearchMarketBar>,
  ): Promise<number> {
    let upserted = 0;
    for (const row of rows) {
      const key = this.researchMarketBarKey(userId, row.symbol, row.timeframe, row.source, row.timestamp);
      const existing = this.researchMarketBars.get(key);
      this.researchMarketBars.set(key, {
        id: existing?.id ?? this.researchMarketBarId++,
        userId,
        symbol: row.symbol,
        assetType: row.assetType ?? "stock",
        timeframe: row.timeframe,
        source: row.source,
        timestamp: row.timestamp,
        open: row.open,
        high: row.high,
        low: row.low,
        close: row.close,
        volume: row.volume,
        vwap: row.vwap ?? null,
        tradeCount: row.tradeCount ?? null,
        availableAt: row.availableAt,
        fetchedAt: row.fetchedAt,
        qualityFlagsJson: row.qualityFlagsJson ?? null,
      });
      upserted += 1;
    }
    return upserted;
  }

  async getResearchEvents(
    userId: number,
    params: {
      category?: string;
      subjectKey?: string;
      provider?: string;
      startIso?: string;
      endIso?: string;
      asOfIso?: string;
    },
  ): Promise<ResearchEventRow[]> {
    return Array.from(this.researchEvents.values())
      .filter(
        (row) =>
          row.userId === userId &&
          (params.category == null || row.category === params.category) &&
          (params.subjectKey == null || row.subjectKey === params.subjectKey) &&
          (params.provider == null || row.provider === params.provider) &&
          (params.startIso == null || row.eventTime >= params.startIso) &&
          (params.endIso == null || row.eventTime <= params.endIso) &&
          (params.asOfIso == null || row.availableAt <= params.asOfIso),
      )
      .sort((a, b) => new Date(a.availableAt).getTime() - new Date(b.availableAt).getTime());
  }

  async upsertResearchEvents(
    userId: number,
    rows: Array<InsertResearchEvent>,
  ): Promise<number> {
    let upserted = 0;
    for (const row of rows) {
      const key = this.researchEventKey(userId, row.category, row.provider, row.subjectKey, row.eventTime);
      const existing = this.researchEvents.get(key);
      this.researchEvents.set(key, {
        id: existing?.id ?? this.researchEventId++,
        userId,
        category: row.category,
        provider: row.provider,
        subjectKey: row.subjectKey,
        sourceId: row.sourceId ?? null,
        eventTime: row.eventTime,
        availableAt: row.availableAt,
        fetchedAt: row.fetchedAt,
        payloadJson: row.payloadJson,
        qualityFlagsJson: row.qualityFlagsJson ?? null,
      });
      upserted += 1;
    }
    return upserted;
  }

  async createStrategyExperiment(
    userId: number,
    experiment: Omit<InsertStrategyExperiment, "userId">,
  ): Promise<StrategyExperimentRow> {
    const row: StrategyExperimentRow = {
      id: this.strategyExperimentId++,
      userId,
      name: experiment.name,
      strategy: experiment.strategy,
      configJson: experiment.configJson,
      hypothesis: experiment.hypothesis ?? null,
      status: experiment.status ?? "research_candidate",
      createdAt: experiment.createdAt,
      updatedAt: experiment.updatedAt,
    };
    this.strategyExperiments.set(row.id, row);
    return row;
  }

  async saveStrategyTournamentRun(
    userId: number,
    run: Omit<InsertStrategyTournamentRun, "userId">,
  ): Promise<StrategyTournamentRunRow> {
    const row: StrategyTournamentRunRow = {
      id: this.strategyTournamentRunId++,
      userId,
      name: run.name,
      status: run.status,
      configJson: run.configJson,
      reportJson: run.reportJson ?? null,
      failureReasonsJson: run.failureReasonsJson ?? null,
      createdAt: run.createdAt,
      completedAt: run.completedAt ?? null,
    };
    this.strategyTournamentRuns.set(row.id, row);
    return row;
  }

  async listStrategyTournamentRuns(
    userId: number,
    options?: { limit?: number; status?: string },
  ): Promise<StrategyTournamentRunRow[]> {
    const limit = Math.max(1, options?.limit ?? 20);
    return Array.from(this.strategyTournamentRuns.values())
      .filter((row) => row.userId === userId && (options?.status == null || row.status === options.status))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, limit);
  }

  async getStrategyTournamentRun(id: number, userId: number): Promise<StrategyTournamentRunRow | undefined> {
    const row = this.strategyTournamentRuns.get(id);
    return row?.userId === userId ? row : undefined;
  }

  async createStrategySweepRun(
    userId: number,
    run: Omit<InsertStrategySweepRun, "userId">,
  ): Promise<StrategySweepRunRow> {
    const row: StrategySweepRunRow = {
      id: this.strategySweepRunId++,
      userId,
      name: run.name,
      status: run.status,
      strategy: run.strategy,
      symbolsJson: run.symbolsJson,
      startDate: run.startDate,
      endDate: run.endDate,
      configGridJson: run.configGridJson,
      totalVariants: run.totalVariants,
      completedVariants: run.completedVariants ?? 0,
      failureReason: run.failureReason ?? null,
      createdAt: run.createdAt,
      updatedAt: run.updatedAt,
    };
    this.strategySweepRuns.set(row.id, row);
    return row;
  }

  async updateStrategySweepRun(
    id: number,
    updates: Partial<StrategySweepRunRow>,
    userId: number,
  ): Promise<StrategySweepRunRow | undefined> {
    const existing = this.strategySweepRuns.get(id);
    if (!existing || existing.userId !== userId) return undefined;
    const next: StrategySweepRunRow = { ...existing, ...updates, id: existing.id, userId };
    this.strategySweepRuns.set(id, next);
    return next;
  }

  async listStrategySweepRuns(
    userId: number,
    options?: { limit?: number; status?: string },
  ): Promise<StrategySweepRunRow[]> {
    const limit = Math.max(1, options?.limit ?? 20);
    return Array.from(this.strategySweepRuns.values())
      .filter((row) => row.userId === userId && (options?.status == null || row.status === options.status))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime() || b.id - a.id)
      .slice(0, limit);
  }

  async listActiveStrategySweepRuns(options?: { statuses?: string[]; limit?: number }): Promise<StrategySweepRunRow[]> {
    const statuses = new Set(options?.statuses ?? ["queued", "running", "cancel_requested"]);
    const limit = Math.max(1, options?.limit ?? 500);
    return Array.from(this.strategySweepRuns.values())
      .filter((row) => statuses.has(row.status))
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime() || a.id - b.id)
      .slice(0, limit);
  }

  async getStrategySweepRun(id: number, userId: number): Promise<StrategySweepRunRow | undefined> {
    const row = this.strategySweepRuns.get(id);
    return row?.userId === userId ? row : undefined;
  }

  async createStrategySweepVariant(
    userId: number,
    variant: Omit<InsertStrategySweepVariant, "userId">,
  ): Promise<StrategySweepVariantRow> {
    const row: StrategySweepVariantRow = {
      id: this.strategySweepVariantId++,
      userId,
      sweepRunId: variant.sweepRunId,
      variantIndex: variant.variantIndex,
      strategy: variant.strategy,
      configJson: variant.configJson,
      backtestRunId: variant.backtestRunId ?? null,
      tournamentRunId: variant.tournamentRunId ?? null,
      rank: variant.rank ?? null,
      promotionDecision: variant.promotionDecision ?? "rejected",
      failureReasonsJson: variant.failureReasonsJson ?? null,
      aggregateMetricsJson: variant.aggregateMetricsJson ?? null,
      macroRegimeMetricsJson: variant.macroRegimeMetricsJson ?? null,
      status: variant.status ?? "queued",
      errorMessage: variant.errorMessage ?? null,
      createdAt: variant.createdAt,
      updatedAt: variant.updatedAt,
    };
    this.strategySweepVariants.set(row.id, row);
    return row;
  }

  async updateStrategySweepVariant(
    id: number,
    updates: Partial<StrategySweepVariantRow>,
    userId: number,
  ): Promise<StrategySweepVariantRow | undefined> {
    const existing = this.strategySweepVariants.get(id);
    if (!existing || existing.userId !== userId) return undefined;
    const next: StrategySweepVariantRow = { ...existing, ...updates, id: existing.id, userId };
    this.strategySweepVariants.set(id, next);
    return next;
  }

  async listStrategySweepVariants(userId: number, sweepRunId: number): Promise<StrategySweepVariantRow[]> {
    return Array.from(this.strategySweepVariants.values())
      .filter((row) => row.userId === userId && row.sweepRunId === sweepRunId)
      .sort((a, b) => a.variantIndex - b.variantIndex || a.id - b.id);
  }

  async saveExecutionCostProfile(
    userId: number,
    profile: Omit<InsertExecutionCostProfile, "userId">,
  ): Promise<ExecutionCostProfileRow> {
    const row: ExecutionCostProfileRow = {
      id: this.executionCostProfileId++,
      userId,
      source: profile.source ?? "paper",
      scopeType: profile.scopeType ?? "universe",
      scopeKey: profile.scopeKey ?? "ALL",
      sampleSize: profile.sampleSize ?? 0,
      avgSlippageBps: profile.avgSlippageBps ?? 0,
      p50SlippageBps: profile.p50SlippageBps ?? null,
      p90SlippageBps: profile.p90SlippageBps ?? null,
      p95SlippageBps: profile.p95SlippageBps ?? null,
      estimatedSpreadBps: profile.estimatedSpreadBps ?? null,
      rejectRate: profile.rejectRate ?? null,
      missedRate: profile.missedRate ?? null,
      generatedAt: profile.generatedAt,
      payloadJson: profile.payloadJson,
    };
    this.executionCostProfiles.set(row.id, row);
    return row;
  }

  async listExecutionCostProfiles(
    userId: number,
    options?: { source?: string; scopeType?: string; scopeKey?: string; asOfIso?: string; limit?: number },
  ): Promise<ExecutionCostProfileRow[]> {
    const limit = Math.max(1, options?.limit ?? 50);
    return Array.from(this.executionCostProfiles.values())
      .filter(
        (row) =>
          row.userId === userId &&
          (options?.source == null || row.source === options.source) &&
          (options?.scopeType == null || row.scopeType === options.scopeType) &&
          (options?.scopeKey == null || row.scopeKey === options.scopeKey) &&
          (options?.asOfIso == null || row.generatedAt <= options.asOfIso),
      )
      .sort((a, b) => new Date(b.generatedAt).getTime() - new Date(a.generatedAt).getTime() || b.id - a.id)
      .slice(0, limit);
  }

  async getLatestExecutionCostProfile(
    userId: number,
    options?: { source?: string; scopeType?: string; scopeKey?: string; asOfIso?: string },
  ): Promise<ExecutionCostProfileRow | null> {
    return (await this.listExecutionCostProfiles(userId, { ...options, limit: 1 }))[0] ?? null;
  }

  async upsertPaperOrderTelemetry(
    userId: number,
    entry: Omit<InsertPaperOrderTelemetry, "userId">,
  ): Promise<PaperOrderTelemetryRow> {
    const existing = entry.brokerOrderId
      ? Array.from(this.paperOrderTelemetry.values()).find(
          (row) => row.userId === userId && row.brokerOrderId === entry.brokerOrderId,
        )
      : undefined;
    const row: PaperOrderTelemetryRow = {
      id: existing?.id ?? this.paperOrderTelemetryId++,
      userId,
      brokerOrderId: entry.brokerOrderId ?? null,
      clientOrderId: entry.clientOrderId ?? null,
      signalTimestamp: entry.signalTimestamp ?? null,
      submittedAt: entry.submittedAt ?? null,
      acceptedAt: entry.acceptedAt ?? null,
      filledAt: entry.filledAt ?? null,
      canceledAt: entry.canceledAt ?? null,
      rejectedAt: entry.rejectedAt ?? null,
      symbol: entry.symbol,
      side: entry.side,
      requestedQty: entry.requestedQty ?? null,
      filledQty: entry.filledQty ?? null,
      requestedPrice: entry.requestedPrice ?? null,
      notionalPrice: entry.notionalPrice ?? null,
      avgFillPrice: entry.avgFillPrice ?? null,
      orderType: entry.orderType ?? null,
      timeInForce: entry.timeInForce ?? null,
      status: entry.status,
      rejectionReason: entry.rejectionReason ?? null,
      cancelReason: entry.cancelReason ?? null,
      relatedTradeId: entry.relatedTradeId ?? null,
      strategy: entry.strategy ?? null,
      configJson: entry.configJson ?? null,
      activationId: entry.activationId ?? null,
      macroRegime: entry.macroRegime ?? null,
      eventContextJson: entry.eventContextJson ?? null,
      rawBrokerPayloadJson: entry.rawBrokerPayloadJson,
      createdAt: existing?.createdAt ?? entry.createdAt,
      updatedAt: entry.updatedAt,
    };
    this.paperOrderTelemetry.set(row.id, row);
    return row;
  }

  async listPaperOrderTelemetry(
    userId: number,
    options?: { symbol?: string; status?: string; asOfIso?: string; limit?: number },
  ): Promise<PaperOrderTelemetryRow[]> {
    const limit = Math.max(1, options?.limit ?? 500);
    return Array.from(this.paperOrderTelemetry.values())
      .filter(
        (row) =>
          row.userId === userId &&
          (options?.symbol == null || row.symbol === options.symbol) &&
          (options?.status == null || row.status === options.status) &&
          (options?.asOfIso == null || row.updatedAt <= options.asOfIso),
      )
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime() || b.id - a.id)
      .slice(0, limit);
  }

  async createBacktestRun(run: InsertBacktestRun, userId = 1): Promise<BacktestRunRow> {
    const row: BacktestRunRow = {
      id: this.backtestRunId++,
      userId,
      kind: run.kind,
      status: run.status,
      configJson: run.configJson,
      resultJson: run.resultJson ?? null,
      summaryJson: run.summaryJson ?? null,
      progressJson: run.progressJson ?? null,
      errorMessage: run.errorMessage ?? null,
      createdAt: run.createdAt,
      startedAt: run.startedAt ?? null,
      completedAt: run.completedAt ?? null,
      trainingGeneratedAt: run.trainingGeneratedAt ?? null,
    };
    this.backtestRuns.set(row.id, row);
    return row;
  }

  async updateBacktestRun(
    id: number,
    updates: Partial<BacktestRunRow>,
    userId = 1,
  ): Promise<BacktestRunRow | undefined> {
    const existing = this.backtestRuns.get(id);
    if (!existing || existing.userId !== userId) return undefined;
    const next: BacktestRunRow = { ...existing, ...updates };
    this.backtestRuns.set(id, next);
    return next;
  }

  async getBacktestRun(id: number, userId = 1): Promise<BacktestRunRow | undefined> {
    const row = this.backtestRuns.get(id);
    return row?.userId === userId ? row : undefined;
  }

  async getLatestBacktestRun(kind: BacktestRunKind, userId = 1): Promise<BacktestRunRow | undefined> {
    return Array.from(this.backtestRuns.values())
      .filter((row) => row.userId === userId && row.kind === kind)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())[0];
  }

  async listBacktestRuns(
    userId: number,
    options?: { kind?: BacktestRunKind; limit?: number },
  ): Promise<BacktestRunRow[]> {
    const limit = Math.max(1, options?.limit ?? 50);
    return Array.from(this.backtestRuns.values())
      .filter((row) => row.userId === userId && (!options?.kind || row.kind === options.kind))
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, limit);
  }

  async saveBacktestProgress(
    runId: number,
    progress: BacktestRunProgress,
    userId = 1,
  ): Promise<void> {
    const existing = await this.getBacktestRun(runId, userId);
    if (!existing) return;
    await this.updateBacktestRun(
      runId,
      {
        progressJson: JSON.stringify(progress),
      },
      userId,
    );
  }

  async createBacktestTrainingExamples(
    rows: Array<InsertBacktestTrainingExample>,
    userId = 1,
  ): Promise<number> {
    for (const row of rows) {
      const id = this.backtestTrainingExampleId++;
      this.backtestTrainingExamples.set(id, {
        id,
        userId,
        runId: row.runId,
        source: row.source ?? "backtest",
        quality: row.quality ?? "medium",
        symbol: row.symbol,
        strategy: row.strategy,
        side: row.side,
        outcome: row.outcome,
        entryTime: row.entryTime,
        exitTime: row.exitTime,
        entryPrice: row.entryPrice,
        exitPrice: row.exitPrice,
        pnl: row.pnl,
        holdBars: row.holdBars,
        regime: row.regime,
        mlProbability: row.mlProbability ?? null,
        mlFeaturesJson: row.mlFeaturesJson,
        nimSentimentScore: row.nimSentimentScore ?? 0,
        nimMacroStance: row.nimMacroStance ?? 0,
        nimSignalQuality: row.nimSignalQuality ?? 0.5,
        nimAvailable: row.nimAvailable ?? 0,
        createdAt: row.createdAt,
      });
    }
    return rows.length;
  }

  async getBacktestTrainingExamples(
    userId: number,
    options?: { runId?: number; limit?: number },
  ): Promise<BacktestTrainingExampleRow[]> {
    const limit = Math.max(1, options?.limit ?? 5000);
    return Array.from(this.backtestTrainingExamples.values())
      .filter(
        (row) =>
          row.userId === userId &&
          (options?.runId == null || row.runId === options.runId),
      )
      .sort((a, b) => new Date(a.entryTime).getTime() - new Date(b.entryTime).getTime())
      .slice(0, limit);
  }

  async getRecentShadowEvaluations(limit = 250, userId = 1): Promise<ShadowEvaluationRow[]> {
    return Array.from(this.shadowEvaluations.values())
      .filter((row) => row.userId === userId)
      .sort((a, b) => new Date(b.entryTime).getTime() - new Date(a.entryTime).getTime())
      .slice(0, limit);
  }

  async getResolvedShadowEvaluations(limit = 200, userId = 1): Promise<ShadowEvaluationRow[]> {
    return Array.from(this.shadowEvaluations.values())
      .filter(
        (row) =>
          row.userId === userId &&
          row.tradeId != null &&
          row.outcome != null &&
          row.resolvedAt != null,
      )
      .sort((a, b) => new Date(b.resolvedAt ?? b.entryTime).getTime() - new Date(a.resolvedAt ?? a.entryTime).getTime())
      .slice(0, limit);
  }

  async getShadowEvaluationMaintenanceStats(
    beforeIso: string,
    userId = 1,
  ): Promise<ShadowEvaluationMaintenanceStats> {
    const rows = Array.from(this.shadowEvaluations.values()).filter((row) => row.userId === userId);
    const orphaned = rows.filter(
      (row) => row.tradeId == null && row.outcome == null && row.resolvedAt == null,
    );
    const staleOrphaned = orphaned.filter((row) => row.entryTime < beforeIso);
    return {
      total: rows.length,
      resolved: rows.filter((row) => row.outcome != null && row.resolvedAt != null).length,
      tradeLinked: rows.filter((row) => row.tradeId != null).length,
      orphaned: orphaned.length,
      staleOrphaned: staleOrphaned.length,
      oldestStaleOrphanedAt:
        staleOrphaned.map((row) => row.entryTime).sort((a, b) => a.localeCompare(b))[0] ?? null,
    };
  }

  async pruneStaleOrphanedShadowEvaluations(
    beforeIso: string,
    limit: number,
    userId = 1,
  ): Promise<number> {
    const ids = Array.from(this.shadowEvaluations.values())
      .filter(
        (row) =>
          row.userId === userId &&
          row.tradeId == null &&
          row.outcome == null &&
          row.resolvedAt == null &&
          row.entryTime < beforeIso,
      )
      .sort((a, b) => a.id - b.id)
      .slice(0, Math.max(1, Math.min(500, Math.floor(limit))))
      .map((row) => row.id);
    for (const id of ids) this.shadowEvaluations.delete(id);
    return ids.length;
  }

  async createShadowEvaluation(evaluation: InsertShadowEvaluation, userId = 1): Promise<ShadowEvaluationRow> {
    const id = this.shadowEvaluationId++;
    const row: ShadowEvaluationRow = {
      id,
      userId,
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
    userId = 1,
  ): Promise<ShadowEvaluationRow | undefined> {
    const existing = this.shadowEvaluations.get(id);
    if (!existing || existing.userId !== userId) return undefined;
    const updated = { ...existing, ...updates };
    this.shadowEvaluations.set(id, updated);
    return updated;
  }

  async resolveShadowEvaluationsForTrade(
    tradeId: number,
    resolution: { outcome: "win" | "loss"; pnl: number; resolvedAt: string },
    userId = 1,
  ): Promise<number> {
    let resolvedCount = 0;
    for (const [id, row] of Array.from(this.shadowEvaluations.entries())) {
      if (row.userId !== userId || row.tradeId !== tradeId) continue;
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

  async getMlRuntimeConfig(userId = 1): Promise<MlRuntimeConfigRow> {
    const existing = this.mlRuntimeConfigByUser.get(userId);
    if (existing) return existing;
    const row: MlRuntimeConfigRow = {
      id: this.mlRuntimeConfigByUser.size + 1,
      userId,
      liveModel: "heuristic-v1",
      shadowModel: "logistic-v1",
      shadowModeEnabled: 1,
      gateMode: "rank",
      mlRole: "sizer",
      promotedAt: null,
      updatedAt: new Date().toISOString(),
    };
    this.mlRuntimeConfigByUser.set(userId, row);
    return row;
  }

  async saveMlRuntimeConfig(config: Partial<InsertMlRuntimeConfig>, userId = 1): Promise<MlRuntimeConfigRow> {
    const current = await this.getMlRuntimeConfig(userId);
    const next = {
      ...current,
      ...config,
      id: current.id,
      userId,
      liveModel: config.liveModel ?? current.liveModel,
      shadowModel: config.shadowModel ?? current.shadowModel,
      shadowModeEnabled: config.shadowModeEnabled ?? current.shadowModeEnabled,
      gateMode: config.gateMode ?? current.gateMode,
      mlRole: config.mlRole ?? current.mlRole,
      promotedAt: config.promotedAt ?? current.promotedAt,
      updatedAt: config.updatedAt ?? new Date().toISOString(),
    };
    this.mlRuntimeConfigByUser.set(userId, next);
    return next;
  }

  async createModelPromotion(promotion: InsertModelPromotion, userId = 1): Promise<ModelPromotionRow> {
    const row: ModelPromotionRow = {
      id: this.modelPromotionId++,
      userId,
      modelId: promotion.modelId,
      promotedAt: promotion.promotedAt,
      walkForwardRunId: promotion.walkForwardRunId ?? null,
      winRate: promotion.winRate ?? null,
      profitFactor: promotion.profitFactor ?? null,
      maxDrawdown: promotion.maxDrawdown ?? null,
    };
    this.modelPromotions.set(row.id, row);
    return row;
  }

  async getRecentModelPromotions(limit = 20, userId = 1): Promise<ModelPromotionRow[]> {
    return Array.from(this.modelPromotions.values())
      .filter((row) => row.userId === userId)
      .sort((a, b) => b.promotedAt.localeCompare(a.promotedAt) || b.id - a.id)
      .slice(0, Math.max(1, Math.min(100, Math.floor(limit))));
  }

  async getUserTuningConfig(userId = 1): Promise<UserTuningConfigRow | null> {
    return this.userTuningConfigByUser.get(userId) ?? null;
  }

  async saveUserTuningConfig(settingsJson: string, userId = 1): Promise<UserTuningConfigRow> {
    const row: UserTuningConfigRow = {
      userId,
      settingsJson,
      updatedAt: new Date().toISOString(),
    };
    this.userTuningConfigByUser.set(userId, row);
    return row;
  }

  async clearUserTuningConfig(userId = 1): Promise<void> {
    this.userTuningConfigByUser.delete(userId);
  }

  async getCircuitBreakerState(date: string, userId = 1): Promise<CircuitBreakerStateRow | null> {
    return this.circuitBreakerByDate.get(`${userId}:${date}`) ?? null;
  }

  async upsertCircuitBreakerState(
    state: Partial<InsertCircuitBreakerState> & { date: string },
    userId = 1,
  ): Promise<CircuitBreakerStateRow> {
    const key = `${userId}:${state.date}`;
    const existing = this.circuitBreakerByDate.get(key);
    const nextId = existing?.id ?? this.circuitBreakerByDate.size + 1;
    const row: CircuitBreakerStateRow = {
      id: nextId,
      userId,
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
      manualResetsToday: state.manualResetsToday ?? existing?.manualResetsToday ?? 0,
      updatedAt: state.updatedAt ?? new Date().toISOString(),
    };
    this.circuitBreakerByDate.set(key, row);
    return row;
  }

  async checkpointWal(): Promise<void> {
    return;
  }

  async incrementCircuitBreakerBlockedTrades(date: string, userId = 1): Promise<CircuitBreakerStateRow> {
    const existing = await this.getCircuitBreakerState(date, userId);
    return this.upsertCircuitBreakerState({
      date,
      status: existing?.status ?? "active",
      tradesBlockedToday: (existing?.tradesBlockedToday ?? 0) + 1,
    }, userId);
  }

  async markDeferredLiquidation(symbol: string, reason: string, userId = 1): Promise<DeferredLiquidationRow> {
    const key = `${userId}:${symbol}`;
    const existing = this.deferredLiquidations.get(key);
    const now = new Date().toISOString();
    const row: DeferredLiquidationRow = {
      id: existing?.id ?? this.deferredLiquidations.size + 1,
      userId,
      symbol,
      reason,
      requestedAt: existing?.requestedAt ?? now,
      updatedAt: now,
    };
    this.deferredLiquidations.set(key, row);
    return row;
  }

  async getDeferredLiquidations(userId = 1): Promise<DeferredLiquidationRow[]> {
    return Array.from(this.deferredLiquidations.values())
      .filter((row) => row.userId === userId)
      .sort(
      (a, b) => new Date(a.requestedAt).getTime() - new Date(b.requestedAt).getTime(),
    );
  }

  async clearDeferredLiquidation(symbol: string, userId = 1): Promise<void> {
    this.deferredLiquidations.delete(`${userId}:${symbol}`);
  }

  async logWeightRecommendationAction(
    entry: InsertWeightRecommendationLog,
    userId = 1,
  ): Promise<WeightRecommendationLogRow> {
    const row: WeightRecommendationLogRow = {
      id: this.weightRecommendationLog.length + 1,
      userId,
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

  async getWeightRecommendationLogSince(sinceIso: string, userId = 1): Promise<WeightRecommendationLogRow[]> {
    const sinceMs = new Date(sinceIso).getTime();
    return this.weightRecommendationLog
      .filter((row) => {
        if (row.userId !== userId) return false;
        const rowMs = new Date(row.actionAt ?? row.generatedAt).getTime();
        return Number.isFinite(rowMs) && rowMs >= sinceMs;
      })
      .sort((a, b) => new Date(b.actionAt ?? b.generatedAt).getTime() - new Date(a.actionAt ?? a.generatedAt).getTime());
  }

  // ============================================================
  // STRATEGY ALLOCATION HISTORY
  // ============================================================

  private strategyAllocationHistory: StrategyAllocationHistoryRow[] = [];
  private strategyAllocationHistoryId = 1;

  async saveStrategyAllocationHistory(
    userId: number,
    entry: Omit<InsertStrategyAllocationHistory, "userId">,
  ): Promise<StrategyAllocationHistoryRow> {
    const row: StrategyAllocationHistoryRow = {
      id: this.strategyAllocationHistoryId++,
      userId,
      timestamp: entry.timestamp,
      regime: entry.regime,
      volatility: entry.volatility,
      trend: entry.trend,
      allocationJson: entry.allocationJson,
      rationale: entry.rationale ?? null,
      confidence: entry.confidence,
      sampleSize: entry.sampleSize,
    };
    this.strategyAllocationHistory.push(row);
    return row;
  }

  async getLatestStrategyAllocationHistory(userId: number): Promise<StrategyAllocationHistoryRow | null> {
    const rows = this.strategyAllocationHistory
      .filter((row) => row.userId === userId)
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    return rows[0] ?? null;
  }

  async getStrategyAllocationHistory(
    userId: number,
    options?: { limit?: number; regime?: string },
  ): Promise<StrategyAllocationHistoryRow[]> {
    let rows = this.strategyAllocationHistory
      .filter((row) => row.userId === userId);

    if (options?.regime) {
      rows = rows.filter((row) => row.regime === options.regime);
    }

    rows = rows.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    if (options?.limit) {
      rows = rows.slice(0, options.limit);
    }

    return rows;
  }

  // ============================================================
  // ENSEMBLE PREDICTIONS
  // ============================================================

  private ensemblePredictions: EnsemblePredictionRow[] = [];
  private ensemblePredictionId = 1;

  async saveEnsemblePrediction(
    userId: number,
    entry: Omit<InsertEnsemblePrediction, "userId">,
  ): Promise<EnsemblePredictionRow> {
    const row: EnsemblePredictionRow = {
      id: this.ensemblePredictionId++,
      userId,
      symbol: entry.symbol,
      strategy: entry.strategy,
      direction: entry.direction,
      timestamp: entry.timestamp,
      heuristicProbability: entry.heuristicProbability,
      logisticProbability: entry.logisticProbability ?? null,
      ensembleProbability: entry.ensembleProbability,
      ensembleDecision: entry.ensembleDecision,
      modelWeightsJson: entry.modelWeightsJson,
      confidence: entry.confidence,
      outcome: entry.outcome ?? null,
      pnl: entry.pnl ?? null,
      resolvedAt: entry.resolvedAt ?? null,
    };
    this.ensemblePredictions.push(row);
    return row;
  }

  async getEnsemblePredictions(
    userId: number,
    options?: { symbol?: string; strategy?: string; direction?: string; limit?: number },
  ): Promise<EnsemblePredictionRow[]> {
    let rows = this.ensemblePredictions.filter((row) => row.userId === userId);

    if (options?.symbol) {
      rows = rows.filter((row) => row.symbol === options.symbol);
    }
    if (options?.strategy) {
      rows = rows.filter((row) => row.strategy === options.strategy);
    }
    if (options?.direction) {
      rows = rows.filter((row) => row.direction === options.direction);
    }

    rows = rows.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    if (options?.limit) {
      rows = rows.slice(0, options.limit);
    }

    return rows;
  }

  async resolveEnsemblePrediction(
    id: number,
    resolution: { outcome: "win" | "loss"; pnl: number; resolvedAt: string },
    userId = 1,
  ): Promise<void> {
    const row = this.ensemblePredictions.find((r) => r.id === id && r.userId === userId);
    if (row) {
      row.outcome = resolution.outcome;
      row.pnl = resolution.pnl;
      row.resolvedAt = resolution.resolvedAt;
    }
  }

  async updateEnsemblePrediction(
    id: number,
    updates: Partial<Omit<InsertEnsemblePrediction, "userId">>,
    userId = 1,
  ): Promise<void> {
    const row = this.ensemblePredictions.find((r) => r.id === id && r.userId === userId);
    if (row) {
      Object.assign(row, updates);
    }
  }

  // ============================================================
  // MODEL PERFORMANCE HISTORY
  // ============================================================

  private modelPerformanceHistory: ModelPerformanceHistoryRow[] = [];
  private modelPerformanceHistoryId = 1;

  async saveModelPerformanceHistory(
    userId: number,
    entry: Omit<InsertModelPerformanceHistory, "userId">,
  ): Promise<ModelPerformanceHistoryRow> {
    const row: ModelPerformanceHistoryRow = {
      id: this.modelPerformanceHistoryId++,
      userId,
      modelId: entry.modelId,
      modelName: entry.modelName,
      timestamp: entry.timestamp,
      regime: entry.regime,
      volatility: entry.volatility ?? "normal",
      trend: entry.trend ?? "sideways",
      winRate: entry.winRate,
      profitFactor: entry.profitFactor,
      expectancy: entry.expectancy,
      sampleSize: entry.sampleSize,
      sharpeRatio: entry.sharpeRatio ?? null,
      maxDrawdown: entry.maxDrawdown ?? null,
    };
    this.modelPerformanceHistory.push(row);
    return row;
  }

  async getModelPerformanceHistory(
    userId: number,
    options?: { modelId?: string; regime?: string; limit?: number },
  ): Promise<ModelPerformanceHistoryRow[]> {
    let rows = this.modelPerformanceHistory.filter((row) => row.userId === userId);

    if (options?.modelId) {
      rows = rows.filter((row) => row.modelId === options.modelId);
    }
    if (options?.regime) {
      rows = rows.filter((row) => row.regime === options.regime);
    }

    rows = rows.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    if (options?.limit) {
      rows = rows.slice(0, options.limit);
    }

    return rows;
  }

  async getLatestModelPerformanceHistory(
    userId: number,
    modelId: string,
  ): Promise<ModelPerformanceHistoryRow | null> {
    const rows = this.modelPerformanceHistory
      .filter((row) => row.userId === userId && row.modelId === modelId)
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    return rows[0] ?? null;
  }

  // ============================================================
  // STRATEGY HEALTH METRICS
  // ============================================================

  private strategyHealthMetrics: StrategyHealthMetricsRow[] = [];
  private strategyHealthMetricsId = 1;
  private strategyEvaluations: StrategyEvaluationRow[] = [];
  private strategyEvaluationId = 1;
  private strategyResearchStatuses: StrategyResearchStatusRow[] = [];
  private strategyResearchStatusId = 1;
  private signalGateRecommendationActions: SignalGateRecommendationActionRow[] = [];
  private signalGateRecommendationActionId = 1;

  async saveStrategyHealthMetrics(
    userId: number,
    entry: Omit<InsertStrategyHealthMetrics, "userId">,
  ): Promise<StrategyHealthMetricsRow> {
    const row: StrategyHealthMetricsRow = {
      id: this.strategyHealthMetricsId++,
      userId,
      strategy: entry.strategy,
      timestamp: entry.timestamp,
      regime: entry.regime,
      healthScore: entry.healthScore,
      winRate: entry.winRate,
      profitFactor: entry.profitFactor,
      recentTrades: entry.recentTrades,
      recentWinRate: entry.recentWinRate,
      volatility: entry.volatility,
      drawdown: entry.drawdown,
      status: entry.status,
      degradationReason: entry.degradationReason ?? null,
    };
    this.strategyHealthMetrics.push(row);
    return row;
  }

  async getStrategyHealthMetrics(
    userId: number,
    options?: { strategy?: string; limit?: number },
  ): Promise<StrategyHealthMetricsRow[]> {
    let rows = this.strategyHealthMetrics.filter((row) => row.userId === userId);

    if (options?.strategy) {
      rows = rows.filter((row) => row.strategy === options.strategy);
    }

    rows = rows.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    if (options?.limit) {
      rows = rows.slice(0, options.limit);
    }

    return rows;
  }

  async getLatestStrategyHealthMetrics(
    userId: number,
    strategy: string,
  ): Promise<StrategyHealthMetricsRow | null> {
    const rows = this.strategyHealthMetrics
      .filter((row) => row.userId === userId && row.strategy === strategy)
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    return rows[0] ?? null;
  }

  async upsertExternalBrokerPosition(
    userId: number,
    entry: Omit<InsertExternalBrokerPosition, "userId">,
  ): Promise<ExternalBrokerPositionRow> {
    const existing = Array.from(this.externalBrokerPositions.values()).find(
      (row) => row.userId === userId && row.symbol === entry.symbol && row.resolvedAt == null,
    );
    const row: ExternalBrokerPositionRow = {
      id: existing?.id ?? this.externalBrokerPositionId++,
      userId,
      symbol: entry.symbol,
      side: entry.side,
      quantity: entry.quantity,
      assetClass: entry.assetClass,
      disposition: entry.disposition ?? "unmanaged_external",
      reason: entry.reason,
      brokerObservedAt: entry.brokerObservedAt,
      createdAt: existing?.createdAt ?? entry.createdAt,
      updatedAt: entry.updatedAt,
      resolvedAt: entry.resolvedAt ?? null,
    };
    this.externalBrokerPositions.set(row.id, row);
    return row;
  }

  async getActiveExternalBrokerPositions(userId: number): Promise<ExternalBrokerPositionRow[]> {
    return Array.from(this.externalBrokerPositions.values())
      .filter((row) => row.userId === userId && row.resolvedAt == null)
      .sort((a, b) => a.symbol.localeCompare(b.symbol));
  }

  async resolveExternalBrokerPosition(userId: number, symbol: string, resolvedAt: string): Promise<void> {
    for (const [id, row] of Array.from(this.externalBrokerPositions.entries())) {
      if (row.userId === userId && row.symbol === symbol && row.resolvedAt == null) {
        this.externalBrokerPositions.set(id, { ...row, resolvedAt, updatedAt: resolvedAt });
      }
    }
  }

  async saveStrategyEvaluation(
    userId: number,
    entry: Omit<InsertStrategyEvaluation, "userId">,
  ): Promise<StrategyEvaluationRow> {
    const row: StrategyEvaluationRow = {
      id: this.strategyEvaluationId++,
      userId,
      type: entry.type ?? "performance",
      strategy: entry.strategy,
      evaluatedAt: entry.evaluatedAt,
      windowDays: entry.windowDays,
      tradeCount: entry.tradeCount ?? null,
      winRate: entry.winRate ?? null,
      avgPnl: entry.avgPnl ?? null,
      totalPnl: entry.totalPnl ?? null,
      profitFactor: entry.profitFactor ?? null,
      sharpeRatio: entry.sharpeRatio ?? null,
      recommendation: entry.recommendation ?? null,
      recommendationReason: entry.recommendationReason ?? null,
    };
    this.strategyEvaluations.push(row);
    return row;
  }

  async getStrategyEvaluations(
    userId: number,
    options?: { strategy?: string; type?: string; limit?: number },
  ): Promise<StrategyEvaluationRow[]> {
    let rows = this.strategyEvaluations.filter((row) => row.userId === userId);
    if (options?.strategy) {
      rows = rows.filter((row) => row.strategy === options.strategy);
    }
    if (options?.type) {
      rows = rows.filter((row) => row.type === options.type);
    }
    rows.sort((a, b) => new Date(b.evaluatedAt).getTime() - new Date(a.evaluatedAt).getTime());
    return options?.limit ? rows.slice(0, options.limit) : rows;
  }

  async upsertStrategyResearchStatus(
    userId: number,
    entry: Omit<InsertStrategyResearchStatus, "userId">,
  ): Promise<StrategyResearchStatusRow> {
    const existing = this.strategyResearchStatuses.find(
      (row) => row.userId === userId && row.strategyName === entry.strategyName,
    );
    const row: StrategyResearchStatusRow = {
      id: existing?.id ?? this.strategyResearchStatusId++,
      userId,
      strategyName: entry.strategyName,
      status: entry.status,
      lastBacktestId: entry.lastBacktestId ?? existing?.lastBacktestId ?? null,
      lastWalkforwardId: entry.lastWalkforwardId ?? existing?.lastWalkforwardId ?? null,
      lastTournamentId: entry.lastTournamentId ?? existing?.lastTournamentId ?? null,
      paperActivationId: entry.paperActivationId ?? existing?.paperActivationId ?? null,
      blockingReason: entry.blockingReason ?? null,
      dataRequirements: entry.dataRequirements ?? "[]",
      updatedAt: entry.updatedAt,
    };
    if (existing) {
      this.strategyResearchStatuses = this.strategyResearchStatuses.map((current) =>
        current.id === existing.id ? row : current,
      );
    } else {
      this.strategyResearchStatuses.push(row);
    }
    return row;
  }

  async getStrategyResearchStatus(
    userId: number,
    strategyName: string,
  ): Promise<StrategyResearchStatusRow | null> {
    return this.strategyResearchStatuses.find(
      (row) => row.userId === userId && row.strategyName === strategyName,
    ) ?? null;
  }

  async listStrategyResearchStatuses(userId: number): Promise<StrategyResearchStatusRow[]> {
    return this.strategyResearchStatuses
      .filter((row) => row.userId === userId)
      .sort((a, b) => a.strategyName.localeCompare(b.strategyName));
  }

  async logSignalGateRecommendationAction(
    userId: number,
    entry: Omit<InsertSignalGateRecommendationAction, "userId">,
  ): Promise<SignalGateRecommendationActionRow> {
    const row: SignalGateRecommendationActionRow = {
      id: this.signalGateRecommendationActionId++,
      userId,
      recommendationId: entry.recommendationId,
      generatedAt: entry.generatedAt,
      strategy: entry.strategy,
      gateAction: entry.gateAction,
      action: entry.action,
      actionAt: entry.actionAt,
      appliedBy: entry.appliedBy,
      status: entry.status,
      evidenceJson: entry.evidenceJson,
      resultJson: entry.resultJson ?? null,
    };
    this.signalGateRecommendationActions.push(row);
    return row;
  }

  async listSignalGateRecommendationActions(
    userId: number,
    options?: { recommendationId?: string; limit?: number; sinceIso?: string },
  ): Promise<SignalGateRecommendationActionRow[]> {
    let rows = this.signalGateRecommendationActions.filter((row) => row.userId === userId);
    if (options?.recommendationId) {
      rows = rows.filter((row) => row.recommendationId === options.recommendationId);
    }
    if (options?.sinceIso) {
      rows = rows.filter((row) => row.actionAt >= options.sinceIso!);
    }
    rows.sort((a, b) => new Date(b.actionAt).getTime() - new Date(a.actionAt).getTime());
    return options?.limit ? rows.slice(0, options.limit) : rows;
  }

  // ============================================================
  // PORTFOLIO OPTIMIZATION HISTORY
  // ============================================================

  private portfolioOptimizationHistory: PortfolioOptimizationHistoryRow[] = [];
  private portfolioOptimizationHistoryId = 1;

  async savePortfolioOptimizationHistory(
    userId: number,
    entry: Omit<InsertPortfolioOptimizationHistory, "userId">,
  ): Promise<PortfolioOptimizationHistoryRow> {
    const row: PortfolioOptimizationHistoryRow = {
      id: this.portfolioOptimizationHistoryId++,
      userId,
      timestamp: entry.timestamp,
      method: entry.method,
      regime: entry.regime,
      portfolioValue: entry.portfolioValue,
      cash: entry.cash,
      allocationJson: entry.allocationJson,
      riskMetricsJson: entry.riskMetricsJson,
      expectedReturn: entry.expectedReturn,
      expectedRisk: entry.expectedRisk,
      sharpeRatio: entry.sharpeRatio,
      rationale: entry.rationale ?? null,
    };
    this.portfolioOptimizationHistory.push(row);
    return row;
  }

  async getPortfolioOptimizationHistory(
    userId: number,
    options?: { method?: string; limit?: number },
  ): Promise<PortfolioOptimizationHistoryRow[]> {
    let rows = this.portfolioOptimizationHistory.filter((row) => row.userId === userId);

    if (options?.method) {
      rows = rows.filter((row) => row.method === options.method);
    }

    rows = rows.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    if (options?.limit) {
      rows = rows.slice(0, options.limit);
    }

    return rows;
  }

  async getLatestPortfolioOptimizationHistory(
    userId: number,
  ): Promise<PortfolioOptimizationHistoryRow | null> {
    const rows = this.portfolioOptimizationHistory
      .filter((row) => row.userId === userId)
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    return rows[0] ?? null;
  }

  // ============================================================
  // TRADE RATIONALE
  // ============================================================

  private tradeRationale: TradeRationaleRow[] = [];
  private tradeRationaleId = 1;

  async saveTradeRationale(
    userId: number,
    entry: Omit<InsertTradeRationale, "userId">,
  ): Promise<TradeRationaleRow> {
    const row: TradeRationaleRow = {
      id: this.tradeRationaleId++,
      userId,
      tradeId: entry.tradeId ?? null,
      symbol: entry.symbol,
      strategy: entry.strategy,
      direction: entry.direction,
      timestamp: entry.timestamp,
      regime: entry.regime,
      signalStrength: entry.signalStrength,
      mlProbability: entry.mlProbability,
      ensembleDecision: entry.ensembleDecision,
      strategyWeight: entry.strategyWeight,
      modelContributionsJson: entry.modelContributionsJson,
      riskFactorsJson: entry.riskFactorsJson,
      rationale: entry.rationale,
      confidence: entry.confidence,
    };
    this.tradeRationale.push(row);
    return row;
  }

  async getTradeRationale(
    userId: number,
    options?: { tradeId?: number; symbol?: string; limit?: number },
  ): Promise<TradeRationaleRow[]> {
    let rows = this.tradeRationale.filter((row) => row.userId === userId);

    if (options?.tradeId) {
      rows = rows.filter((row) => row.tradeId === options.tradeId);
    }
    if (options?.symbol) {
      rows = rows.filter((row) => row.symbol === options.symbol);
    }

    rows = rows.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    if (options?.limit) {
      rows = rows.slice(0, options.limit);
    }

    return rows;
  }

  async getTradeRationaleByTradeId(userId: number, tradeId: number): Promise<TradeRationaleRow | null> {
    const row = this.tradeRationale.find((r) => r.userId === userId && r.tradeId === tradeId);
    return row ?? null;
  }

  // ============================================================
  // REGIME TRANSITION EVENTS
  // ============================================================

  private regimeTransitionEvents: RegimeTransitionEventRow[] = [];
  private regimeTransitionEventId = 1;

  async saveRegimeTransitionEvent(
    userId: number,
    entry: Omit<InsertRegimeTransitionEvent, "userId">,
  ): Promise<RegimeTransitionEventRow> {
    const row: RegimeTransitionEventRow = {
      id: this.regimeTransitionEventId++,
      userId,
      timestamp: entry.timestamp,
      fromRegime: entry.fromRegime,
      toRegime: entry.toRegime,
      fromVolatility: entry.fromVolatility,
      toVolatility: entry.toVolatility,
      fromTrend: entry.fromTrend,
      toTrend: entry.toTrend,
      confidence: entry.confidence,
      detectionMethod: entry.detectionMethod,
      impactJson: entry.impactJson,
      rationale: entry.rationale ?? null,
    };
    this.regimeTransitionEvents.push(row);
    return row;
  }

  async getRegimeTransitionEvents(
    userId: number,
    options?: { limit?: number },
  ): Promise<RegimeTransitionEventRow[]> {
    let rows = this.regimeTransitionEvents.filter((row) => row.userId === userId);

    rows = rows.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    if (options?.limit) {
      rows = rows.slice(0, options.limit);
    }

    return rows;
  }

  async getLatestRegimeTransitionEvent(userId: number): Promise<RegimeTransitionEventRow | null> {
    const rows = this.regimeTransitionEvents
      .filter((row) => row.userId === userId)
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    return rows[0] ?? null;
  }

  async savePaperStrategyActivation(
    userId: number,
    entry: Omit<InsertPaperStrategyActivation, "userId">,
  ): Promise<PaperStrategyActivationRow> {
    const row: PaperStrategyActivationRow = {
      id: this.paperStrategyActivationId++,
      userId,
      sourceTournamentRunId: entry.sourceTournamentRunId,
      sourceBacktestRunId: entry.sourceBacktestRunId ?? null,
      strategy: entry.strategy,
      status: entry.status ?? "paper_active",
      activatedAt: entry.activatedAt,
      updatedAt: entry.updatedAt,
      pausedAt: entry.pausedAt ?? null,
      stoppedAt: entry.stoppedAt ?? null,
      activationRationale: entry.activationRationale,
      configSnapshotJson: entry.configSnapshotJson,
      promotionGateSnapshotJson: entry.promotionGateSnapshotJson,
      latestValidationStatus: entry.latestValidationStatus,
      notes: entry.notes ?? null,
    };
    this.paperStrategyActivations.set(row.id, row);
    return row;
  }

  async getPaperStrategyActivations(
    userId: number,
    options?: { status?: string; limit?: number },
  ): Promise<PaperStrategyActivationRow[]> {
    const limit = Math.max(1, options?.limit ?? 50);
    return Array.from(this.paperStrategyActivations.values())
      .filter((row) => row.userId === userId && (options?.status == null || row.status === options.status))
      .sort((a, b) => new Date(b.activatedAt).getTime() - new Date(a.activatedAt).getTime() || b.id - a.id)
      .slice(0, limit);
  }

  async getPaperStrategyActivation(
    userId: number,
    strategy: string,
  ): Promise<PaperStrategyActivationRow | null> {
    return Array.from(this.paperStrategyActivations.values())
      .filter((row) => row.userId === userId && row.strategy === strategy)
      .sort((a, b) => new Date(b.activatedAt).getTime() - new Date(a.activatedAt).getTime() || b.id - a.id)[0] ?? null;
  }

  async updatePaperStrategyActivation(
    id: number,
    updates: Partial<PaperStrategyActivationRow>,
    userId: number,
  ): Promise<PaperStrategyActivationRow | undefined> {
    const existing = this.paperStrategyActivations.get(id);
    if (!existing || existing.userId !== userId) return undefined;
    const next: PaperStrategyActivationRow = { ...existing, ...updates, id: existing.id, userId };
    this.paperStrategyActivations.set(id, next);
    return next;
  }

  async deletePaperStrategyActivation(id: number, userId: number): Promise<boolean> {
    const existing = this.paperStrategyActivations.get(id);
    if (!existing || existing.userId !== userId) return false;
    return this.paperStrategyActivations.delete(id);
  }

  async savePaperValidationReport(
    userId: number,
    report: Omit<InsertPaperValidationReport, "userId">,
  ): Promise<PaperValidationReportRow> {
    const row: PaperValidationReportRow = {
      id: this.paperValidationReportId++,
      userId,
      activationId: report.activationId ?? null,
      sourceTournamentRunId: report.sourceTournamentRunId ?? null,
      sourceBacktestRunId: report.sourceBacktestRunId ?? null,
      strategy: report.strategy,
      status: report.status,
      paperTradeCount: report.paperTradeCount ?? 0,
      expectedExpectancy: report.expectedExpectancy ?? null,
      paperExpectancy: report.paperExpectancy ?? null,
      driftPct: report.driftPct ?? null,
      reportJson: report.reportJson,
      failureReasonsJson: report.failureReasonsJson,
      generatedAt: report.generatedAt,
    };
    this.paperValidationReports.set(row.id, row);
    return row;
  }

  async listPaperValidationReports(
    userId: number,
    options?: { activationId?: number; status?: string; limit?: number },
  ): Promise<PaperValidationReportRow[]> {
    const limit = Math.max(1, options?.limit ?? 50);
    return Array.from(this.paperValidationReports.values())
      .filter(
        (row) =>
          row.userId === userId &&
          (options?.activationId == null || row.activationId === options.activationId) &&
          (options?.status == null || row.status === options.status),
      )
      .sort((a, b) => new Date(b.generatedAt).getTime() - new Date(a.generatedAt).getTime() || b.id - a.id)
      .slice(0, limit);
  }

  async deleteResearchArtifacts(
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
  }> {
    const uniqueIds = (values?: number[]) => Array.from(new Set(values ?? [])).filter((id) => Number.isInteger(id));
    const counts = {
      portfolioOptimizationHistory: 0,
      paperValidationReports: 0,
      executionCostProfiles: 0,
      paperOrderTelemetry: 0,
      strategySweepRuns: 0,
      strategySweepVariants: 0,
      strategyTournamentRuns: 0,
    };

    const portfolioIds = new Set(uniqueIds(ids.portfolioOptimizationHistoryIds));
    if (portfolioIds.size > 0) {
      const before = this.portfolioOptimizationHistory.length;
      this.portfolioOptimizationHistory = this.portfolioOptimizationHistory.filter(
        (row) => !(row.userId === userId && portfolioIds.has(row.id)),
      );
      counts.portfolioOptimizationHistory = before - this.portfolioOptimizationHistory.length;
    }

    for (const id of uniqueIds(ids.paperValidationReportIds)) {
      const row = this.paperValidationReports.get(id);
      if (row?.userId === userId && this.paperValidationReports.delete(id)) counts.paperValidationReports += 1;
    }

    for (const id of uniqueIds(ids.executionCostProfileIds)) {
      const row = this.executionCostProfiles.get(id);
      if (row?.userId === userId && this.executionCostProfiles.delete(id)) counts.executionCostProfiles += 1;
    }

    for (const id of uniqueIds(ids.paperOrderTelemetryIds)) {
      const row = this.paperOrderTelemetry.get(id);
      if (row?.userId === userId && this.paperOrderTelemetry.delete(id)) counts.paperOrderTelemetry += 1;
    }

    for (const id of uniqueIds(ids.strategySweepVariantIds)) {
      const row = this.strategySweepVariants.get(id);
      if (row?.userId === userId && this.strategySweepVariants.delete(id)) counts.strategySweepVariants += 1;
    }

    for (const id of uniqueIds(ids.strategySweepRunIds)) {
      const row = this.strategySweepRuns.get(id);
      if (row?.userId !== userId) continue;
      for (const [variantId, variant] of Array.from(this.strategySweepVariants.entries())) {
        if (variant.userId === userId && variant.sweepRunId === id && this.strategySweepVariants.delete(variantId)) {
          counts.strategySweepVariants += 1;
        }
      }
      if (this.strategySweepRuns.delete(id)) counts.strategySweepRuns += 1;
    }

    for (const id of uniqueIds(ids.strategyTournamentRunIds)) {
      const row = this.strategyTournamentRuns.get(id);
      if (row?.userId === userId && this.strategyTournamentRuns.delete(id)) counts.strategyTournamentRuns += 1;
    }

    return counts;
  }

  // ============================================================
  // HELPER METHODS
  // ============================================================

  async getTradesByUser(userId: number, days?: number): Promise<Trade[]> {
    let rows = Array.from(this.trades.values()).filter((row) => row.userId === userId);

    if (days) {
      const cutoffDate = new Date();
      cutoffDate.setDate(cutoffDate.getDate() - days);
      const cutoffIso = cutoffDate.toISOString();
      rows = rows.filter((row) => row.timestamp >= cutoffIso);
    }

    return rows.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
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
