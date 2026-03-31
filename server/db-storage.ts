import fs from "fs";
import path from "path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { asc, desc, eq, sql } from "drizzle-orm";
import {
  trades,
  agentRewards,
  signals,
  portfolio,
  equityCurve,
  alpacaCredentials,
  newsSentiment,
  externalApiKeys,
  mlModels,
  shadowEvaluations,
  mlRuntimeConfig,
  circuitBreakerState,
  deferredLiquidations,
  weightRecommendationLog,
} from "@shared/schema";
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
import { torontoDateKeyFromIso } from "@shared/toronto-time";

const DEFAULT_WEIGHTS = {
  momentum: 0.25,
  sentiment: 0.25,
  mean_reversion: 0.25,
  options: 0.25,
};

const EQUITY_LIMIT = Math.min(
  100_000,
  Math.max(1000, parseInt(process.env.EQUITY_CURVE_MAX_POINTS || "25000", 10)),
);

export class DbStorage implements IStorage {
  private sqlite: Database.Database;
  private db: ReturnType<typeof drizzle>;
  private initPromise: Promise<void> | null = null;

  constructor(filePath: string) {
    const abs = path.isAbsolute(filePath)
      ? filePath
      : path.join(process.cwd(), filePath);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    this.sqlite = new Database(abs);
    this.sqlite.pragma("journal_mode = WAL");
    this.db = drizzle(this.sqlite);
  }

  async init(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = Promise.resolve().then(() => {
        this.seedIfEmpty();
      });
    }
    await this.initPromise;
  }

  close(): void {
    this.sqlite.close();
  }

  private seedIfEmpty(): void {
    const now = new Date().toISOString();

    const pRows = this.db.select().from(portfolio).orderBy(asc(portfolio.id)).limit(1).all();
    if (pRows.length === 0) {
      this.db.insert(portfolio).values({
        cash: 25000,
        totalValue: 25000,
        dailyPnl: 0,
        totalPnl: 0,
        updatedAt: now,
      }).run();
      this.db.insert(equityCurve).values({
        timestamp: now,
        value: 25000,
      }).run();
    }

    const aRows = this.db.select().from(agentRewards).orderBy(asc(agentRewards.id)).limit(1).all();
    if (aRows.length === 0) {
      this.db.insert(agentRewards).values({
        totalReward: 0,
        winRate: 0,
        totalTrades: 0,
        wins: 0,
        losses: 0,
        strategyWeights: JSON.stringify(DEFAULT_WEIGHTS),
        updatedAt: now,
      }).run();
    }
  }

  async getTrades(): Promise<Trade[]> {
    await this.init();
    return this.db.select().from(trades).orderBy(desc(trades.timestamp)).all();
  }

  async getTradesForTorontoDay(dayYmd: string): Promise<Trade[]> {
    await this.init();
    const batch = this.db
      .select()
      .from(trades)
      .orderBy(desc(trades.timestamp))
      .limit(8000)
      .all();
    return batch.filter((t) => torontoDateKeyFromIso(t.timestamp) === dayYmd);
  }

  async getOpenTrades(): Promise<Trade[]> {
    await this.init();
    return this.db
      .select()
      .from(trades)
      .where(eq(trades.status, "open"))
      .orderBy(desc(trades.timestamp))
      .all();
  }

  async getClosedTrades(): Promise<Trade[]> {
    await this.init();
    return this.db
      .select()
      .from(trades)
      .where(eq(trades.status, "closed"))
      .orderBy(desc(trades.timestamp))
      .all();
  }

  async createTrade(t: InsertTrade): Promise<Trade> {
    await this.init();
    const row = this.db
      .insert(trades)
      .values({
        symbol: t.symbol,
        side: t.side,
        type: t.type,
        strategy: t.strategy,
        quantity: t.quantity,
        entryPrice: t.entryPrice,
        exitPrice: t.exitPrice ?? null,
        pnl: t.pnl ?? null,
        status: t.status ?? "open",
        signal: t.signal,
        confidence: t.confidence,
        mlProbability: t.mlProbability ?? null,
        mlConfidence: t.mlConfidence ?? null,
        mlDecision: t.mlDecision ?? null,
        mlThreshold: t.mlThreshold ?? null,
        mlModel: t.mlModel ?? null,
        mlFeaturesJson: t.mlFeaturesJson ?? null,
        explorationTrade: t.explorationTrade ?? false,
        timestamp: t.timestamp,
        closedAt: t.closedAt ?? null,
      })
      .returning()
      .get();
    return row;
  }

  async updateTrade(id: number, updates: Partial<Trade>): Promise<Trade | undefined> {
    await this.init();
    const existing = this.db.select().from(trades).where(eq(trades.id, id)).limit(1).get();
    if (!existing) return undefined;
    const merged = { ...existing, ...updates };
    const { id: _rowId, ...data } = merged;
    const row = this.db
      .update(trades)
      .set(data)
      .where(eq(trades.id, id))
      .returning()
      .get();
    return row;
  }

  async getAgentReward(): Promise<AgentReward | undefined> {
    await this.init();
    return this.db.select().from(agentRewards).orderBy(asc(agentRewards.id)).limit(1).get();
  }

  async updateAgentReward(reward: Partial<InsertAgentReward>): Promise<AgentReward> {
    await this.init();
    const current = await this.getAgentReward();
    const now = new Date().toISOString();
    if (!current) {
      return this.db
        .insert(agentRewards)
        .values({
          totalReward: reward.totalReward ?? 0,
          winRate: reward.winRate ?? 0,
          totalTrades: reward.totalTrades ?? 0,
          wins: reward.wins ?? 0,
          losses: reward.losses ?? 0,
          strategyWeights:
            reward.strategyWeights ?? JSON.stringify(DEFAULT_WEIGHTS),
          updatedAt: reward.updatedAt ?? now,
        })
        .returning()
        .get();
    }

    const merged = { ...current, ...reward, updatedAt: now };
    return this.db
      .update(agentRewards)
      .set({
        totalReward: merged.totalReward,
        winRate: merged.winRate,
        totalTrades: merged.totalTrades,
        wins: merged.wins,
        losses: merged.losses,
        strategyWeights: merged.strategyWeights,
        updatedAt: merged.updatedAt,
      })
      .where(eq(agentRewards.id, current.id))
      .returning()
      .get();
  }

  async getSignals(limit = 50): Promise<Signal[]> {
    await this.init();
    return this.db
      .select()
      .from(signals)
      .orderBy(desc(signals.timestamp))
      .limit(limit)
      .all();
  }

  async getSignalsForTorontoDay(dayYmd: string, limit = 500): Promise<Signal[]> {
    await this.init();
    const batch = this.db
      .select()
      .from(signals)
      .orderBy(desc(signals.timestamp))
      .limit(12000)
      .all();
    return batch
      .filter((s) => torontoDateKeyFromIso(s.timestamp) === dayYmd)
      .slice(0, limit);
  }

  async createSignal(s: InsertSignal): Promise<Signal> {
    await this.init();
    return this.db
      .insert(signals)
      .values({
        symbol: s.symbol,
        strategy: s.strategy,
        direction: s.direction,
        strength: s.strength,
        rawDirection: s.rawDirection ?? null,
        rawStrength: s.rawStrength ?? null,
        status: s.status ?? "candidate",
        reason: s.reason,
        mlProbability: s.mlProbability ?? null,
        mlConfidence: s.mlConfidence ?? null,
        mlDecision: s.mlDecision ?? null,
        mlThreshold: s.mlThreshold ?? null,
        mlModel: s.mlModel ?? null,
        timestamp: s.timestamp,
      })
      .returning()
      .get();
  }

  async getPortfolio(): Promise<Portfolio> {
    await this.init();
    const row = this.db.select().from(portfolio).orderBy(asc(portfolio.id)).limit(1).get();
    if (!row) throw new Error("portfolio row missing after seed");
    return row;
  }

  async updatePortfolio(updates: Partial<InsertPortfolio>): Promise<Portfolio> {
    await this.init();
    const current = await this.getPortfolio();
    const now = new Date().toISOString();
    const merged = { ...current, ...updates, updatedAt: now };
    return this.db
      .update(portfolio)
      .set({
        cash: merged.cash,
        totalValue: merged.totalValue,
        dailyPnl: merged.dailyPnl,
        totalPnl: merged.totalPnl,
        updatedAt: merged.updatedAt,
      })
      .where(eq(portfolio.id, current.id))
      .returning()
      .get();
  }

  async getEquityCurve(): Promise<{ timestamp: string; value: number }[]> {
    await this.init();
    const rows = this.db
      .select({
        timestamp: equityCurve.timestamp,
        value: equityCurve.value,
      })
      .from(equityCurve)
      .orderBy(desc(equityCurve.id))
      .limit(EQUITY_LIMIT)
      .all();
    return rows.reverse();
  }

  async addEquityPoint(point: { timestamp: string; value: number }): Promise<void> {
    await this.init();
    this.db.insert(equityCurve).values({
      timestamp: point.timestamp,
      value: point.value,
    }).run();
  }

  async getAlpacaCredentials(): Promise<AlpacaCredentialsRow | undefined> {
    await this.init();
    return this.db.select().from(alpacaCredentials).where(eq(alpacaCredentials.id, 1)).get();
  }

  async saveAlpacaCredentials(creds: { apiKeyId: string; apiSecretKey: string }): Promise<void> {
    await this.init();
    const now = new Date().toISOString();
    const apiKeyId = creds.apiKeyId.trim();
    const apiSecretKey = creds.apiSecretKey.trim();
    this.db
      .insert(alpacaCredentials)
      .values({ id: 1, apiKeyId, apiSecretKey, updatedAt: now })
      .onConflictDoUpdate({
        target: alpacaCredentials.id,
        set: { apiKeyId, apiSecretKey, updatedAt: now },
      })
      .run();
  }

  async clearAlpacaCredentials(): Promise<void> {
    await this.init();
    this.db.delete(alpacaCredentials).where(eq(alpacaCredentials.id, 1)).run();
  }

  // ============================================================
  // NEWS SENTIMENT METHODS
  // ============================================================

  async getLatestSentiment(symbol: string): Promise<NewsSentiment | undefined> {
    await this.init();
    return this.db
      .select()
      .from(newsSentiment)
      .where(eq(newsSentiment.symbol, symbol))
      .orderBy(desc(newsSentiment.timestamp))
      .limit(1)
      .get();
  }

  async saveSentiment(sentiment: InsertNewsSentiment): Promise<NewsSentiment> {
    await this.init();
    return this.db
      .insert(newsSentiment)
      .values({
        symbol: sentiment.symbol,
        score: sentiment.score,
        confidence: sentiment.confidence,
        articleCount: sentiment.articleCount,
        timestamp: sentiment.timestamp,
      })
      .returning()
      .get();
  }

  async getSentimentHistory(
    symbol: string,
    limit: number = 100
  ): Promise<NewsSentiment[]> {
    await this.init();
    return this.db
      .select()
      .from(newsSentiment)
      .where(eq(newsSentiment.symbol, symbol))
      .orderBy(desc(newsSentiment.timestamp))
      .limit(limit)
      .all();
  }

  // ============================================================
  // EXTERNAL API KEYS METHODS
  // ============================================================

  async getExternalApiKeys(): Promise<ExternalApiKeysRow | undefined> {
    await this.init();
    return this.db
      .select()
      .from(externalApiKeys)
      .where(eq(externalApiKeys.id, 1))
      .get();
  }

  async saveExternalApiKeys(keys: {
    finnhubApiKey?: string;
  }): Promise<void> {
    await this.init();
    const now = new Date().toISOString();
    const existing = await this.getExternalApiKeys();

    if (existing) {
      this.db
        .update(externalApiKeys)
        .set({
          finnhubApiKey: keys.finnhubApiKey ?? existing.finnhubApiKey,
          updatedAt: now,
        })
        .where(eq(externalApiKeys.id, 1))
        .run();
    } else {
      this.db
        .insert(externalApiKeys)
        .values({
          id: 1,
          finnhubApiKey: keys.finnhubApiKey ?? null,
          updatedAt: now,
        })
        .run();
    }

    const mlRuntimeRows = this.db.select().from(mlRuntimeConfig).where(eq(mlRuntimeConfig.id, 1)).all();
    if (mlRuntimeRows.length === 0) {
      this.db.insert(mlRuntimeConfig).values({
        id: 1,
        liveModel: "heuristic-v1",
        shadowModel: "logistic-v1",
        shadowModeEnabled: 1,
        promotedAt: null,
        updatedAt: now,
      }).run();
    }
  }

  async clearExternalApiKeys(): Promise<void> {
    await this.init();
    this.db.delete(externalApiKeys).where(eq(externalApiKeys.id, 1)).run();
  }

  async getLatestMlModel(): Promise<MlModelRow | undefined> {
    await this.init();
    return this.db
      .select()
      .from(mlModels)
      .orderBy(desc(mlModels.trainedAt), desc(mlModels.id))
      .limit(1)
      .get();
  }

  async getMlModel(version: string): Promise<MlModelRow | undefined> {
    await this.init();
    return this.db
      .select()
      .from(mlModels)
      .where(eq(mlModels.version, version))
      .orderBy(desc(mlModels.trainedAt), desc(mlModels.id))
      .limit(1)
      .get();
  }

  async saveMlModel(model: InsertMlModel): Promise<MlModelRow> {
    await this.init();
    return this.db
      .insert(mlModels)
      .values({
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
      })
      .returning()
      .get();
  }

  async getRecentShadowEvaluations(limit = 250): Promise<ShadowEvaluationRow[]> {
    await this.init();
    return this.db
      .select()
      .from(shadowEvaluations)
      .orderBy(desc(shadowEvaluations.entryTime), desc(shadowEvaluations.id))
      .limit(limit)
      .all();
  }

  async getResolvedShadowEvaluations(limit = 200): Promise<ShadowEvaluationRow[]> {
    await this.init();
    return this.db
      .select()
      .from(shadowEvaluations)
      .where(sql`${shadowEvaluations.tradeId} is not null and ${shadowEvaluations.outcome} is not null and ${shadowEvaluations.resolvedAt} is not null`)
      .orderBy(desc(shadowEvaluations.resolvedAt), desc(shadowEvaluations.id))
      .limit(limit)
      .all();
  }

  async createShadowEvaluation(evaluation: InsertShadowEvaluation): Promise<ShadowEvaluationRow> {
    await this.init();
    return this.db
      .insert(shadowEvaluations)
      .values({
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
      })
      .returning()
      .get();
  }

  async updateShadowEvaluation(
    id: number,
    updates: Partial<ShadowEvaluationRow>,
  ): Promise<ShadowEvaluationRow | undefined> {
    await this.init();
    const existing = this.db
      .select()
      .from(shadowEvaluations)
      .where(eq(shadowEvaluations.id, id))
      .limit(1)
      .get();
    if (!existing) return undefined;
    const merged = { ...existing, ...updates };
    const { id: _rowId, ...data } = merged;
    return this.db
      .update(shadowEvaluations)
      .set(data)
      .where(eq(shadowEvaluations.id, id))
      .returning()
      .get();
  }

  async resolveShadowEvaluationsForTrade(
    tradeId: number,
    resolution: { outcome: "win" | "loss"; pnl: number; resolvedAt: string },
  ): Promise<number> {
    await this.init();
    const result = this.db
      .update(shadowEvaluations)
      .set({
        outcome: resolution.outcome,
        pnl: resolution.pnl,
        resolvedAt: resolution.resolvedAt,
      })
      .where(eq(shadowEvaluations.tradeId, tradeId))
      .run();
    return result.changes ?? 0;
  }

  async getMlRuntimeConfig(): Promise<MlRuntimeConfigRow> {
    await this.init();
    const row = this.db
      .select()
      .from(mlRuntimeConfig)
      .where(eq(mlRuntimeConfig.id, 1))
      .limit(1)
      .get();
    if (row) return row;
    const now = new Date().toISOString();
    return this.db
      .insert(mlRuntimeConfig)
      .values({
        id: 1,
        liveModel: "heuristic-v1",
        shadowModel: "logistic-v1",
        shadowModeEnabled: 1,
        promotedAt: null,
        updatedAt: now,
      })
      .returning()
      .get();
  }

  async saveMlRuntimeConfig(config: Partial<InsertMlRuntimeConfig>): Promise<MlRuntimeConfigRow> {
    await this.init();
    const current = await this.getMlRuntimeConfig();
    const merged = {
      ...current,
      ...config,
      id: 1,
      updatedAt: config.updatedAt ?? new Date().toISOString(),
    };
    return this.db
      .insert(mlRuntimeConfig)
      .values(merged)
      .onConflictDoUpdate({
        target: mlRuntimeConfig.id,
        set: {
          liveModel: merged.liveModel,
          shadowModel: merged.shadowModel,
          shadowModeEnabled: merged.shadowModeEnabled,
          promotedAt: merged.promotedAt,
          updatedAt: merged.updatedAt,
        },
      })
      .returning()
      .get();
  }

  async getCircuitBreakerState(date: string): Promise<CircuitBreakerStateRow | null> {
    await this.init();
    return (
      this.db
        .select()
        .from(circuitBreakerState)
        .where(eq(circuitBreakerState.date, date))
        .orderBy(desc(circuitBreakerState.updatedAt), desc(circuitBreakerState.id))
        .limit(1)
        .get() ?? null
    );
  }

  async upsertCircuitBreakerState(
    state: Partial<InsertCircuitBreakerState> & { date: string },
  ): Promise<CircuitBreakerStateRow> {
    await this.init();
    const existing = await this.getCircuitBreakerState(state.date);
    if (existing) {
      const merged = {
        ...existing,
        ...state,
        updatedAt: state.updatedAt ?? new Date().toISOString(),
      };
      const { id, ...data } = merged;
      return this.db
        .update(circuitBreakerState)
        .set(data)
        .where(eq(circuitBreakerState.id, id))
        .returning()
        .get();
    }

    return this.db
      .insert(circuitBreakerState)
      .values({
        date: state.date,
        status: state.status ?? "active",
        tripReason: state.tripReason ?? null,
        tripTime: state.tripTime ?? null,
        resumeTime: state.resumeTime ?? null,
        lastResetTime: state.lastResetTime ?? null,
        dailyStartEquity: state.dailyStartEquity ?? null,
        currentEquity: state.currentEquity ?? null,
        dailyLossPct: state.dailyLossPct ?? null,
        consecutiveLosses: state.consecutiveLosses ?? 0,
        tradesBlockedToday: state.tradesBlockedToday ?? 0,
        updatedAt: state.updatedAt ?? new Date().toISOString(),
      })
      .returning()
      .get();
  }

  async incrementCircuitBreakerBlockedTrades(date: string): Promise<CircuitBreakerStateRow> {
    await this.init();
    const existing = await this.getCircuitBreakerState(date);
    return this.upsertCircuitBreakerState({
      date,
      status: existing?.status ?? "active",
      tradesBlockedToday: (existing?.tradesBlockedToday ?? 0) + 1,
    });
  }

  async markDeferredLiquidation(symbol: string, reason: string): Promise<DeferredLiquidationRow> {
    await this.init();
    const now = new Date().toISOString();
    const existing = this.db
      .select()
      .from(deferredLiquidations)
      .where(eq(deferredLiquidations.symbol, symbol))
      .limit(1)
      .get();
    if (existing) {
      return this.db
        .update(deferredLiquidations)
        .set({
          reason,
          updatedAt: now,
        })
        .where(eq(deferredLiquidations.id, existing.id))
        .returning()
        .get();
    }

    return this.db
      .insert(deferredLiquidations)
      .values({
        symbol,
        reason,
        requestedAt: now,
        updatedAt: now,
      })
      .returning()
      .get();
  }

  async getDeferredLiquidations(): Promise<DeferredLiquidationRow[]> {
    await this.init();
    return this.db
      .select()
      .from(deferredLiquidations)
      .orderBy(asc(deferredLiquidations.requestedAt), asc(deferredLiquidations.id))
      .all();
  }

  async clearDeferredLiquidation(symbol: string): Promise<void> {
    await this.init();
    this.db.delete(deferredLiquidations).where(eq(deferredLiquidations.symbol, symbol)).run();
  }

  async logWeightRecommendationAction(
    entry: InsertWeightRecommendationLog,
  ): Promise<WeightRecommendationLogRow> {
    await this.init();
    return this.db
      .insert(weightRecommendationLog)
      .values({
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
      })
      .returning()
      .get();
  }

  async getWeightRecommendationLogSince(sinceIso: string): Promise<WeightRecommendationLogRow[]> {
    await this.init();
    const rows = this.db
      .select()
      .from(weightRecommendationLog)
      .orderBy(desc(weightRecommendationLog.actionAt), desc(weightRecommendationLog.generatedAt), desc(weightRecommendationLog.id))
      .all();
    const sinceMs = new Date(sinceIso).getTime();
    return rows.filter((row) => {
      const rowMs = new Date(row.actionAt ?? row.generatedAt).getTime();
      return Number.isFinite(rowMs) && rowMs >= sinceMs;
    });
  }
}
