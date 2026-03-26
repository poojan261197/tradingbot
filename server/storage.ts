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
