import { sqliteTable, text, integer, real } from "drizzle-orm/sqlite-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export const trades = sqliteTable("trades", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  symbol: text("symbol").notNull(),
  side: text("side").notNull(),
  type: text("type").notNull(),
  strategy: text("strategy").notNull(),
  quantity: real("quantity").notNull(),
  entryPrice: real("entry_price").notNull(),
  exitPrice: real("exit_price"),
  pnl: real("pnl"),
  status: text("status").notNull().default("open"),
  signal: text("signal").notNull(),
  confidence: real("confidence").notNull(),
  mlProbability: real("ml_probability"),
  mlConfidence: real("ml_confidence"),
  mlDecision: text("ml_decision"),
  mlThreshold: real("ml_threshold"),
  mlModel: text("ml_model"),
  mlFeaturesJson: text("ml_features_json"),
  timestamp: text("timestamp").notNull(),
  closedAt: text("closed_at"),
});

export const agentRewards = sqliteTable("agent_rewards", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  totalReward: real("total_reward").notNull().default(0),
  winRate: real("win_rate").notNull().default(0),
  totalTrades: integer("total_trades").notNull().default(0),
  wins: integer("wins").notNull().default(0),
  losses: integer("losses").notNull().default(0),
  strategyWeights: text("strategy_weights").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const signals = sqliteTable("signals", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  symbol: text("symbol").notNull(),
  strategy: text("strategy").notNull(),
  direction: text("direction").notNull(),
  strength: real("strength").notNull(),
  rawDirection: text("raw_direction"),
  rawStrength: real("raw_strength"),
  status: text("status").notNull().default("candidate"),
  reason: text("reason").notNull(),
  mlProbability: real("ml_probability"),
  mlConfidence: real("ml_confidence"),
  mlDecision: text("ml_decision"),
  mlThreshold: real("ml_threshold"),
  mlModel: text("ml_model"),
  timestamp: text("timestamp").notNull(),
});

export const portfolio = sqliteTable("portfolio", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  cash: real("cash").notNull().default(25000),
  totalValue: real("total_value").notNull().default(25000),
  dailyPnl: real("daily_pnl").notNull().default(0),
  totalPnl: real("total_pnl").notNull().default(0),
  updatedAt: text("updated_at").notNull(),
});

export const equityCurve = sqliteTable("equity_curve", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  timestamp: text("timestamp").notNull(),
  value: real("value").notNull(),
});

/** Single row (id = 1): Alpaca paper API key + secret; prefer over env when present. */
export const alpacaCredentials = sqliteTable("alpaca_credentials", {
  id: integer("id").primaryKey(),
  apiKeyId: text("api_key_id").notNull(),
  apiSecretKey: text("api_secret_key").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const insertTradeSchema = createInsertSchema(trades).omit({ id: true });
export const insertAgentRewardSchema = createInsertSchema(agentRewards).omit({ id: true });
export const insertSignalSchema = createInsertSchema(signals).omit({ id: true });
export const insertPortfolioSchema = createInsertSchema(portfolio).omit({ id: true });

export type Trade = typeof trades.$inferSelect;
export type InsertTrade = z.infer<typeof insertTradeSchema>;
export type AgentReward = typeof agentRewards.$inferSelect;
export type InsertAgentReward = z.infer<typeof insertAgentRewardSchema>;
export type Signal = typeof signals.$inferSelect;
export type InsertSignal = z.infer<typeof insertSignalSchema>;
export type Portfolio = typeof portfolio.$inferSelect;
export type InsertPortfolio = z.infer<typeof insertPortfolioSchema>;

export type AlpacaCredentialsRow = typeof alpacaCredentials.$inferSelect;

// ============================================================
// NEWS SENTIMENT - Real-time sentiment data from Finnhub
// ============================================================

export const newsSentiment = sqliteTable("news_sentiment", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  symbol: text("symbol").notNull(),
  score: real("score").notNull(),
  confidence: real("confidence").notNull(),
  articleCount: integer("article_count").notNull().default(0),
  timestamp: text("timestamp").notNull(),
});

export const insertNewsSentimentSchema = createInsertSchema(newsSentiment).omit({ id: true });
export type NewsSentiment = typeof newsSentiment.$inferSelect;
export type InsertNewsSentiment = z.infer<typeof insertNewsSentimentSchema>;

// ============================================================
// EXTERNAL API KEYS - Store keys in DB (like Alpaca credentials)
// ============================================================

export const externalApiKeys = sqliteTable("external_api_keys", {
  id: integer("id").primaryKey(),
  finnhubApiKey: text("finnhub_api_key"),
  updatedAt: text("updated_at").notNull(),
});

export type ExternalApiKeysRow = typeof externalApiKeys.$inferSelect;
