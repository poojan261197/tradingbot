import { index, sqliteTable, text, integer, real, uniqueIndex } from "drizzle-orm/sqlite-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export const users = sqliteTable("users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  username: text("username").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  alpacaKeyId: text("alpaca_key_id").notNull(),
  alpacaSecretKey: text("alpaca_secret_key").notNull(),
  alpacaPaper: integer("alpaca_paper", { mode: "boolean" }).notNull().default(true),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  createdAt: text("created_at").notNull(),
  lastLoginAt: text("last_login_at"),
});

export const sessions = sqliteTable("sessions", {
  id: text("id").primaryKey(),
  userId: integer("user_id").notNull().references(() => users.id),
  createdAt: text("created_at").notNull(),
  expiresAt: text("expires_at").notNull(),
  ipAddress: text("ip_address"),
});

export const trades = sqliteTable(
  "trades",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().default(1).references(() => users.id),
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
    explorationTrade: integer("exploration_trade", { mode: "boolean" }).notNull().default(false),
    timestamp: text("timestamp").notNull(),
    closedAt: text("closed_at"),
    pendingCloseOrderId: text("pending_close_order_id"),
    pendingCloseSince: text("pending_close_since"),
  },
  (table) => ({
    userTimestampIdx: index("trades_user_timestamp_idx").on(table.userId, table.timestamp),
    userSymbolIdx: index("trades_user_symbol_idx").on(table.userId, table.symbol),
    userStatusIdx: index("trades_user_status_idx").on(table.userId, table.status),
  }),
);

export const agentRewards = sqliteTable("agent_rewards", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().default(1).references(() => users.id),
  totalReward: real("total_reward").notNull().default(0),
  winRate: real("win_rate").notNull().default(0),
  totalTrades: integer("total_trades").notNull().default(0),
  wins: integer("wins").notNull().default(0),
  losses: integer("losses").notNull().default(0),
  strategyWeights: text("strategy_weights").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const signals = sqliteTable(
  "signals",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().default(1).references(() => users.id),
    symbol: text("symbol").notNull(),
    baseSymbol: text("base_symbol"),
    assetType: text("asset_type"),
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
    referencePrice: real("reference_price"),
    featureSnapshotJson: text("feature_snapshot_json"),
    shadowSnapshotJson: text("shadow_snapshot_json"),
    outcomeSummaryJson: text("outcome_summary_json"),
    outcomePrimaryLabel: text("outcome_primary_label"),
    outcomePrimaryReturnPct: real("outcome_primary_return_pct"),
    mfePct: real("mfe_pct"),
    maePct: real("mae_pct"),
    outcomeResolvedAt: text("outcome_resolved_at"),
    timestamp: text("timestamp").notNull(),
  },
  (table) => ({
    userTimestampIdx: index("signals_user_timestamp_idx").on(table.userId, table.timestamp),
    userStatusIdx: index("signals_user_status_idx").on(table.userId, table.status),
    userStrategyIdx: index("signals_user_strategy_idx").on(table.userId, table.strategy),
    userStatusTimestampIdx: index("signals_user_status_timestamp_idx").on(table.userId, table.status, table.timestamp),
  }),
);

export const canadaPaperTrades = sqliteTable(
  "canada_paper_trades",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().default(1).references(() => users.id),
    symbol: text("symbol").notNull(),
    providerSymbol: text("provider_symbol").notNull(),
    provider: text("provider").notNull(),
    exchange: text("exchange").notNull().default("TSX"),
    currency: text("currency").notNull().default("CAD"),
    side: text("side").notNull().default("buy"),
    strategy: text("strategy").notNull(),
    quantity: real("quantity").notNull(),
    entryPrice: real("entry_price").notNull(),
    exitPrice: real("exit_price"),
    lastPrice: real("last_price"),
    pnl: real("pnl"),
    status: text("status").notNull().default("open"),
    signalId: integer("signal_id"),
    confidence: real("confidence").notNull(),
    reason: text("reason").notNull(),
    featureSnapshotJson: text("feature_snapshot_json"),
    openedAt: text("opened_at").notNull(),
    closedAt: text("closed_at"),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => ({
    userStatusIdx: index("canada_paper_trades_user_status_idx").on(table.userId, table.status),
    userSymbolIdx: index("canada_paper_trades_user_symbol_idx").on(table.userId, table.symbol),
    userOpenedIdx: index("canada_paper_trades_user_opened_idx").on(table.userId, table.openedAt),
  }),
);

export const portfolio = sqliteTable("portfolio", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().default(1).references(() => users.id),
  cash: real("cash").notNull().default(25000),
  totalValue: real("total_value").notNull().default(25000),
  dailyPnl: real("daily_pnl").notNull().default(0),
  totalPnl: real("total_pnl").notNull().default(0),
  updatedAt: text("updated_at").notNull(),
});

export const equityCurve = sqliteTable("equity_curve", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().default(1).references(() => users.id),
  timestamp: text("timestamp").notNull(),
  value: real("value").notNull(),
});

/** Legacy single-tenant credentials row kept temporarily during auth migration. */
export const alpacaCredentials = sqliteTable("alpaca_credentials", {
  id: integer("id").primaryKey(),
  apiKeyId: text("api_key_id").notNull(),
  apiSecretKey: text("api_secret_key").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const insertTradeSchema = createInsertSchema(trades).omit({ id: true });
export const insertAgentRewardSchema = createInsertSchema(agentRewards).omit({ id: true });
export const insertSignalSchema = createInsertSchema(signals).omit({ id: true });
export const insertCanadaPaperTradeSchema = createInsertSchema(canadaPaperTrades).omit({ id: true });
export const insertPortfolioSchema = createInsertSchema(portfolio).omit({ id: true });
export const insertUserSchema = createInsertSchema(users).omit({ id: true });
export const insertSessionSchema = createInsertSchema(sessions);

export type Trade = typeof trades.$inferSelect;
export type InsertTrade = z.infer<typeof insertTradeSchema>;
export type AgentReward = typeof agentRewards.$inferSelect;
export type InsertAgentReward = z.infer<typeof insertAgentRewardSchema>;
export type Signal = typeof signals.$inferSelect;
export type InsertSignal = z.infer<typeof insertSignalSchema>;
export type CanadaPaperTradeRow = typeof canadaPaperTrades.$inferSelect;
export type InsertCanadaPaperTrade = z.infer<typeof insertCanadaPaperTradeSchema>;
export type Portfolio = typeof portfolio.$inferSelect;
export type InsertPortfolio = z.infer<typeof insertPortfolioSchema>;
export type UserRow = typeof users.$inferSelect;
export type InsertUser = z.infer<typeof insertUserSchema>;
export type SessionRow = typeof sessions.$inferSelect;
export type InsertSession = z.infer<typeof insertSessionSchema>;
export type AlpacaCredentialsRow = typeof alpacaCredentials.$inferSelect;

// ============================================================
// NEWS SENTIMENT - Real-time sentiment data from Finnhub
// ============================================================

export const newsSentiment = sqliteTable("news_sentiment", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().default(1).references(() => users.id),
  symbol: text("symbol").notNull(),
  score: real("score").notNull(),
  confidence: real("confidence").notNull(),
  articleCount: integer("article_count").notNull().default(0),
  direction: text("direction"),
  reasoning: text("reasoning"),
  catalysts: text("catalysts"),
  timeHorizon: text("time_horizon"),
  modelUsed: text("model_used"),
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

export const mlModels = sqliteTable("ml_models", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().default(1).references(() => users.id),
  version: text("version").notNull(),
  modelType: text("model_type").notNull(),
  featureNamesJson: text("feature_names_json").notNull(),
  droppedFeatureNamesJson: text("dropped_feature_names_json").notNull(),
  coefficientsJson: text("coefficients_json").notNull(),
  intercept: real("intercept").notNull(),
  normalizationJson: text("normalization_json").notNull(),
  trainSampleCount: integer("train_sample_count").notNull(),
  holdoutSampleCount: integer("holdout_sample_count").notNull(),
  trainAuc: real("train_auc"),
  holdoutAuc: real("holdout_auc"),
  trainBrier: real("train_brier"),
  holdoutBrier: real("holdout_brier"),
  metadataJson: text("metadata_json"),
  reportJson: text("report_json"),
  trainedAt: text("trained_at").notNull(),
});

export const signalMlModels = sqliteTable("signal_ml_models", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().default(1).references(() => users.id),
  version: text("version").notNull(),
  modelType: text("model_type").notNull(),
  featureNamesJson: text("feature_names_json").notNull(),
  droppedFeatureNamesJson: text("dropped_feature_names_json").notNull(),
  coefficientsJson: text("coefficients_json").notNull(),
  intercept: real("intercept").notNull(),
  normalizationJson: text("normalization_json").notNull(),
  trainSampleCount: integer("train_sample_count").notNull(),
  holdoutSampleCount: integer("holdout_sample_count").notNull(),
  trainAuc: real("train_auc"),
  holdoutAuc: real("holdout_auc"),
  trainBrier: real("train_brier"),
  holdoutBrier: real("holdout_brier"),
  metadataJson: text("metadata_json"),
  reportJson: text("report_json"),
  trainedAt: text("trained_at").notNull(),
});

export const shadowEvaluations = sqliteTable("shadow_evaluations", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().default(1).references(() => users.id),
  tradeId: integer("trade_id"),
  symbol: text("symbol").notNull(),
  strategy: text("strategy").notNull(),
  direction: text("direction").notNull(),
  strength: real("strength").notNull(),
  liveModel: text("live_model").notNull(),
  liveProbability: real("live_probability").notNull(),
  liveDecision: text("live_decision").notNull(),
  heuristicProbability: real("heuristic_probability").notNull(),
  heuristicDecision: text("heuristic_decision").notNull(),
  logisticProbability: real("logistic_probability"),
  logisticDecision: text("logistic_decision"),
  agreedOnDecision: integer("agreed_on_decision").notNull().default(0),
  outcome: text("outcome"),
  pnl: real("pnl"),
  entryTime: text("entry_time").notNull(),
  resolvedAt: text("resolved_at"),
});

export const mlRuntimeConfig = sqliteTable("ml_runtime_config", {
  id: integer("id").primaryKey(),
  userId: integer("user_id").notNull().default(1).references(() => users.id),
  liveModel: text("live_model").notNull().default("heuristic-v1"),
  shadowModel: text("shadow_model"),
  shadowModeEnabled: integer("shadow_mode_enabled").notNull().default(1),
  gateMode: text("gate_mode").notNull().default("rank"),
  mlRole: text("ml_role").notNull().default("sizer"),
  promotedAt: text("promoted_at"),
  updatedAt: text("updated_at").notNull(),
});

export const modelPromotions = sqliteTable(
  "model_promotions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().default(1).references(() => users.id),
    modelId: text("model_id").notNull(),
    promotedAt: text("promoted_at").notNull(),
    walkForwardRunId: integer("walk_forward_run_id").references(() => backtestRuns.id),
    winRate: real("win_rate"),
    profitFactor: real("profit_factor"),
    maxDrawdown: real("max_drawdown"),
  },
  (table) => ({
    userPromotedAtIdx: index("model_promotions_user_promoted_at_idx").on(table.userId, table.promotedAt),
  }),
);

export const userTuningConfig = sqliteTable("user_tuning_config", {
  userId: integer("user_id").primaryKey().references(() => users.id),
  settingsJson: text("settings_json").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const circuitBreakerState = sqliteTable("circuit_breaker_state", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().default(1).references(() => users.id),
  date: text("date").notNull(),
  status: text("status").notNull(),
  tripReason: text("trip_reason"),
  tripTime: text("trip_time"),
  resumeTime: text("resume_time"),
  lastResetTime: text("last_reset_time"),
  dailyStartEquity: real("daily_start_equity"),
  currentEquity: real("current_equity"),
  dailyLossPct: real("daily_loss_pct"),
  consecutiveLosses: integer("consecutive_losses").notNull().default(0),
  tradesBlockedToday: integer("trades_blocked_today").notNull().default(0),
  manualResetsToday: integer("manual_resets_today").notNull().default(0),
  updatedAt: text("updated_at").notNull(),
});

export const deferredLiquidations = sqliteTable("deferred_liquidations", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().default(1).references(() => users.id),
  symbol: text("symbol").notNull(),
  reason: text("reason").notNull(),
  requestedAt: text("requested_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const weightRecommendationLog = sqliteTable("weight_recommendation_log", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().default(1).references(() => users.id),
  generatedAt: text("generated_at").notNull(),
  strategy: text("strategy").notNull(),
  regime: text("regime").notNull(),
  previousWeight: real("previous_weight").notNull(),
  recommendedWeight: real("recommended_weight").notNull(),
  action: text("action").notNull(),
  actionAt: text("action_at"),
  confidence: text("confidence").notNull(),
  sampleSize: integer("sample_size").notNull(),
  winRateInRegime: real("win_rate_in_regime").notNull(),
});

export const reconciliationLog = sqliteTable("reconciliation_log", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().references(() => users.id),
  checkedAt: text("checked_at").notNull(),
  brokerPositionCount: integer("broker_position_count").notNull(),
  dbPositionCount: integer("db_position_count").notNull(),
  divergenceCount: integer("divergence_count").notNull(),
  divergenceDetails: text("divergence_details"),
  status: text("status").notNull(),
  resolvedCount: integer("resolved_count").notNull().default(0),
  errorMessage: text("error_message"),
});

export const regimeState = sqliteTable("regime_state", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().references(() => users.id).unique(),
  classification: text("classification").notNull(),
  volatilityLabel: text("volatility_label"),
  adx: real("adx"),
  atrPct: real("atr_pct"),
  confidence: real("confidence"),
  snapshotJson: text("snapshot_json"),
  updatedAt: text("updated_at").notNull(),
});

export const mlSummaryCache = sqliteTable("ml_summary_cache", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().references(() => users.id).unique(),
  payload: text("payload").notNull(),
  computedAt: text("computed_at").notNull(),
});

export const signalHealthCache = sqliteTable("signal_health_cache", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id").notNull().references(() => users.id).unique(),
  payload: text("payload").notNull(),
  computedAt: text("computed_at").notNull(),
});

export const externalDataCache = sqliteTable(
  "external_data_cache",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().references(() => users.id),
    kind: text("kind").notNull(),
    provider: text("provider").notNull(),
    subjectKey: text("subject_key").notNull(),
    payloadJson: text("payload_json").notNull(),
    fetchedAt: text("fetched_at").notNull(),
    expiresAt: text("expires_at").notNull(),
    sourceVersion: text("source_version"),
    errorMessage: text("error_message"),
  },
  (table) => ({
    uniqueKeyIdx: uniqueIndex("external_data_cache_unique_idx").on(
      table.userId,
      table.kind,
      table.provider,
      table.subjectKey,
    ),
    expiryIdx: index("external_data_cache_expiry_idx").on(table.userId, table.kind, table.expiresAt),
  }),
);

export const historicalBarCache = sqliteTable(
  "historical_bar_cache",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().default(1).references(() => users.id),
    symbol: text("symbol").notNull(),
    assetType: text("asset_type").notNull().default("stock"),
    timeframe: text("timeframe").notNull(),
    timestamp: text("timestamp").notNull(),
    open: real("open").notNull(),
    high: real("high").notNull(),
    low: real("low").notNull(),
    close: real("close").notNull(),
    volume: real("volume").notNull(),
    fetchedAt: text("fetched_at").notNull(),
  },
  (table) => ({
    uniqueBarIdx: uniqueIndex("historical_bar_cache_unique_idx").on(
      table.userId,
      table.symbol,
      table.timeframe,
      table.timestamp,
    ),
    lookupIdx: index("historical_bar_cache_lookup_idx").on(
      table.userId,
      table.symbol,
      table.timeframe,
      table.timestamp,
    ),
  }),
);

export const backtestRuns = sqliteTable(
  "backtest_runs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().default(1).references(() => users.id),
    kind: text("kind").notNull(),
    status: text("status").notNull(),
    configJson: text("config_json").notNull(),
    resultJson: text("result_json"),
    summaryJson: text("summary_json"),
    progressJson: text("progress_json"),
    errorMessage: text("error_message"),
    createdAt: text("created_at").notNull(),
    startedAt: text("started_at"),
    completedAt: text("completed_at"),
    trainingGeneratedAt: text("training_generated_at"),
  },
  (table) => ({
    userKindCreatedIdx: index("backtest_runs_user_kind_created_idx").on(
      table.userId,
      table.kind,
      table.createdAt,
    ),
    userStatusCreatedIdx: index("backtest_runs_user_status_created_idx").on(
      table.userId,
      table.status,
      table.createdAt,
    ),
  }),
);

export const backtestTrainingExamples = sqliteTable(
  "backtest_training_examples",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().default(1).references(() => users.id),
    runId: integer("run_id").notNull().references(() => backtestRuns.id),
    source: text("source").notNull().default("backtest"),
    quality: text("quality").notNull().default("medium"),
    symbol: text("symbol").notNull(),
    strategy: text("strategy").notNull(),
    side: text("side").notNull(),
    outcome: text("outcome").notNull(),
    entryTime: text("entry_time").notNull(),
    exitTime: text("exit_time").notNull(),
    entryPrice: real("entry_price").notNull(),
    exitPrice: real("exit_price").notNull(),
    pnl: real("pnl").notNull(),
    holdBars: integer("hold_bars").notNull(),
    regime: text("regime").notNull(),
    mlProbability: real("ml_probability"),
    mlFeaturesJson: text("ml_features_json").notNull(),
    nimSentimentScore: real("nim_sentiment_score").notNull().default(0),
    nimMacroStance: real("nim_macro_stance").notNull().default(0),
    nimSignalQuality: real("nim_signal_quality").notNull().default(0.5),
    nimAvailable: integer("nim_available").notNull().default(0),
    createdAt: text("created_at").notNull(),
  },
  (table) => ({
    runIdx: index("backtest_training_examples_run_idx").on(table.userId, table.runId, table.createdAt),
    strategyIdx: index("backtest_training_examples_strategy_idx").on(table.userId, table.strategy, table.createdAt),
  }),
);

export type ExternalApiKeysRow = typeof externalApiKeys.$inferSelect;
export const insertMlModelSchema = createInsertSchema(mlModels).omit({ id: true });
export const insertSignalMlModelSchema = createInsertSchema(signalMlModels).omit({ id: true });
export const insertHistoricalBarCacheSchema = createInsertSchema(historicalBarCache).omit({ id: true });
export const insertBacktestRunSchema = createInsertSchema(backtestRuns).omit({ id: true });
export const insertBacktestTrainingExampleSchema = createInsertSchema(backtestTrainingExamples).omit({ id: true });
export type MlModelRow = typeof mlModels.$inferSelect;
export type InsertMlModel = z.infer<typeof insertMlModelSchema>;
export type SignalMlModelRow = typeof signalMlModels.$inferSelect;
export type InsertSignalMlModel = z.infer<typeof insertSignalMlModelSchema>;
export type HistoricalBarCacheRow = typeof historicalBarCache.$inferSelect;
export type InsertHistoricalBarCache = z.infer<typeof insertHistoricalBarCacheSchema>;
export type BacktestRunRow = typeof backtestRuns.$inferSelect;
export type InsertBacktestRun = z.infer<typeof insertBacktestRunSchema>;
export type BacktestTrainingExampleRow = typeof backtestTrainingExamples.$inferSelect;
export type InsertBacktestTrainingExample = z.infer<typeof insertBacktestTrainingExampleSchema>;
export const insertShadowEvaluationSchema = createInsertSchema(shadowEvaluations).omit({ id: true });
export const insertMlRuntimeConfigSchema = createInsertSchema(mlRuntimeConfig).omit({ id: true });
export const insertModelPromotionSchema = createInsertSchema(modelPromotions).omit({ id: true });
export const insertUserTuningConfigSchema = createInsertSchema(userTuningConfig);
export const insertCircuitBreakerStateSchema = createInsertSchema(circuitBreakerState).omit({ id: true });
export const insertDeferredLiquidationSchema = createInsertSchema(deferredLiquidations).omit({ id: true });
export const insertWeightRecommendationLogSchema = createInsertSchema(weightRecommendationLog).omit({ id: true });
export const insertReconciliationLogSchema = createInsertSchema(reconciliationLog).omit({ id: true });
export const insertRegimeStateSchema = createInsertSchema(regimeState).omit({ id: true });
export const insertMlSummaryCacheSchema = createInsertSchema(mlSummaryCache).omit({ id: true });
export const insertSignalHealthCacheSchema = createInsertSchema(signalHealthCache).omit({ id: true });
export const insertExternalDataCacheSchema = createInsertSchema(externalDataCache).omit({ id: true });
export type ShadowEvaluationRow = typeof shadowEvaluations.$inferSelect;
export type InsertShadowEvaluation = z.infer<typeof insertShadowEvaluationSchema>;
export type MlRuntimeConfigRow = typeof mlRuntimeConfig.$inferSelect;
export type InsertMlRuntimeConfig = z.infer<typeof insertMlRuntimeConfigSchema>;
export type ModelPromotionRow = typeof modelPromotions.$inferSelect;
export type InsertModelPromotion = z.infer<typeof insertModelPromotionSchema>;
export type UserTuningConfigRow = typeof userTuningConfig.$inferSelect;
export type InsertUserTuningConfig = z.infer<typeof insertUserTuningConfigSchema>;
export type CircuitBreakerStateRow = typeof circuitBreakerState.$inferSelect;
export type InsertCircuitBreakerState = z.infer<typeof insertCircuitBreakerStateSchema>;
export type DeferredLiquidationRow = typeof deferredLiquidations.$inferSelect;
export type InsertDeferredLiquidation = z.infer<typeof insertDeferredLiquidationSchema>;
export type WeightRecommendationLogRow = typeof weightRecommendationLog.$inferSelect;
export type InsertWeightRecommendationLog = z.infer<typeof insertWeightRecommendationLogSchema>;
export type ReconciliationLogRow = typeof reconciliationLog.$inferSelect;
export type InsertReconciliationLog = z.infer<typeof insertReconciliationLogSchema>;
export type RegimeStateRow = typeof regimeState.$inferSelect;
export type InsertRegimeState = z.infer<typeof insertRegimeStateSchema>;
export type MlSummaryCacheRow = typeof mlSummaryCache.$inferSelect;
export type InsertMlSummaryCache = z.infer<typeof insertMlSummaryCacheSchema>;
export type SignalHealthCacheRow = typeof signalHealthCache.$inferSelect;
export type InsertSignalHealthCache = z.infer<typeof insertSignalHealthCacheSchema>;
export type ExternalDataCacheRow = typeof externalDataCache.$inferSelect;
export type InsertExternalDataCache = z.infer<typeof insertExternalDataCacheSchema>;
