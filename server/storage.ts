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
  BacktestRunRow,
  InsertBacktestRun,
  BacktestTrainingExampleRow,
  InsertBacktestTrainingExample,
} from "@shared/schema";
import type { IStorage, MlReadinessStats, SignalHealth } from "./storage-types";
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
  private regimeStateByUser: Map<number, RegimeStateRow> = new Map();
  private mlSummaryCacheByUser: Map<number, Pick<MlSummaryCacheRow, "payload" | "computedAt">> = new Map();
  private signalHealthCacheByUser: Map<number, Pick<SignalHealthCacheRow, "payload" | "computedAt">> = new Map();
  private externalDataCache: Map<string, ExternalDataCacheRow> = new Map();
  private externalDataCacheId = 1;
  private historicalBarCache = new Map<string, HistoricalBarCacheRow>();
  private historicalBarCacheId = 1;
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
        momentum: 0.25,
        sentiment: 0.25,
        mean_reversion: 0.25,
        options: 0.25,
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
      mlRole: "sizer",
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
        momentum: 0.25,
        sentiment: 0.25,
        mean_reversion: 0.25,
        options: 0.25,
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

  async getSignalsPendingOutcomeResolution(beforeIso: string, limit = 100, userId = 1): Promise<Signal[]> {
    const beforeMs = new Date(beforeIso).getTime();
    return Array.from(this.signals.values())
      .filter((signal) => {
        if (signal.userId !== userId) return false;
        if (signal.outcomeResolvedAt) return false;
        const signalMs = new Date(signal.timestamp).getTime();
        return Number.isFinite(signalMs) && signalMs <= beforeMs;
      })
      .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime())
      .slice(0, limit);
  }

  async getResolvedSignals(limit = 250, userId = 1): Promise<Signal[]> {
    return Array.from(this.signals.values())
      .filter((signal) => signal.userId === userId && signal.outcomeResolvedAt != null)
      .sort((a, b) => new Date(b.outcomeResolvedAt ?? b.timestamp).getTime() - new Date(a.outcomeResolvedAt ?? a.timestamp).getTime())
      .slice(0, limit);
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
