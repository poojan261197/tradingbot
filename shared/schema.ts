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
  mlRole: text("ml_role").notNull().default("logging_only"),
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

/** Broker positions explicitly acknowledged as external to the bot. */
export const externalBrokerPositions = sqliteTable(
  "external_broker_positions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().references(() => users.id),
    symbol: text("symbol").notNull(),
    side: text("side").notNull(),
    quantity: real("quantity").notNull(),
    assetClass: text("asset_class").notNull(),
    disposition: text("disposition").notNull().default("unmanaged_external"),
    reason: text("reason").notNull(),
    brokerObservedAt: text("broker_observed_at").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    resolvedAt: text("resolved_at"),
  },
  (table) => ({
    userSymbolIdx: index("external_broker_positions_user_symbol_idx").on(table.userId, table.symbol, table.resolvedAt),
  }),
);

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

export const researchMarketBars = sqliteTable(
  "research_market_bars",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().default(1).references(() => users.id),
    symbol: text("symbol").notNull(),
    assetType: text("asset_type").notNull().default("stock"),
    timeframe: text("timeframe").notNull(),
    source: text("source").notNull(),
    timestamp: text("timestamp").notNull(),
    open: real("open").notNull(),
    high: real("high").notNull(),
    low: real("low").notNull(),
    close: real("close").notNull(),
    volume: real("volume").notNull(),
    vwap: real("vwap"),
    tradeCount: integer("trade_count"),
    availableAt: text("available_at").notNull(),
    fetchedAt: text("fetched_at").notNull(),
    qualityFlagsJson: text("quality_flags_json"),
  },
  (table) => ({
    uniqueBarIdx: uniqueIndex("research_market_bars_unique_idx").on(
      table.userId,
      table.symbol,
      table.timeframe,
      table.source,
      table.timestamp,
    ),
    lookupIdx: index("research_market_bars_lookup_idx").on(
      table.userId,
      table.symbol,
      table.timeframe,
      table.source,
      table.timestamp,
    ),
    availabilityIdx: index("research_market_bars_availability_idx").on(table.userId, table.availableAt),
  }),
);

export const researchEvents = sqliteTable(
  "research_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().default(1).references(() => users.id),
    category: text("category").notNull(),
    provider: text("provider").notNull(),
    subjectKey: text("subject_key").notNull(),
    sourceId: text("source_id"),
    eventTime: text("event_time").notNull(),
    availableAt: text("available_at").notNull(),
    fetchedAt: text("fetched_at").notNull(),
    payloadJson: text("payload_json").notNull(),
    qualityFlagsJson: text("quality_flags_json"),
  },
  (table) => ({
    uniqueEventIdx: uniqueIndex("research_events_unique_idx").on(
      table.userId,
      table.category,
      table.provider,
      table.subjectKey,
      table.eventTime,
    ),
    lookupIdx: index("research_events_lookup_idx").on(
      table.userId,
      table.category,
      table.subjectKey,
      table.availableAt,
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

export const strategyExperiments = sqliteTable(
  "strategy_experiments",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().default(1).references(() => users.id),
    name: text("name").notNull(),
    strategy: text("strategy").notNull(),
    configJson: text("config_json").notNull(),
    hypothesis: text("hypothesis"),
    status: text("status").notNull().default("research_candidate"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => ({
    userStrategyIdx: index("strategy_experiments_user_strategy_idx").on(table.userId, table.strategy, table.createdAt),
    userStatusIdx: index("strategy_experiments_user_status_idx").on(table.userId, table.status, table.updatedAt),
  }),
);

export const strategyTournamentRuns = sqliteTable(
  "strategy_tournament_runs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().default(1).references(() => users.id),
    name: text("name").notNull(),
    status: text("status").notNull(),
    configJson: text("config_json").notNull(),
    reportJson: text("report_json"),
    failureReasonsJson: text("failure_reasons_json"),
    createdAt: text("created_at").notNull(),
    completedAt: text("completed_at"),
  },
  (table) => ({
    userCreatedIdx: index("strategy_tournament_runs_user_created_idx").on(table.userId, table.createdAt),
    userStatusIdx: index("strategy_tournament_runs_user_status_idx").on(table.userId, table.status, table.createdAt),
  }),
);

export const strategySweepRuns = sqliteTable(
  "strategy_sweep_runs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().default(1).references(() => users.id),
    name: text("name").notNull(),
    status: text("status").notNull(),
    strategy: text("strategy").notNull(),
    symbolsJson: text("symbols_json").notNull(),
    startDate: text("start_date").notNull(),
    endDate: text("end_date").notNull(),
    configGridJson: text("config_grid_json").notNull(),
    totalVariants: integer("total_variants").notNull(),
    completedVariants: integer("completed_variants").notNull().default(0),
    failureReason: text("failure_reason"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => ({
    userCreatedIdx: index("strategy_sweep_runs_user_created_idx").on(table.userId, table.createdAt),
    userStatusIdx: index("strategy_sweep_runs_user_status_idx").on(table.userId, table.status, table.createdAt),
  }),
);

export const strategySweepVariants = sqliteTable(
  "strategy_sweep_variants",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().default(1).references(() => users.id),
    sweepRunId: integer("sweep_run_id").notNull().references(() => strategySweepRuns.id),
    variantIndex: integer("variant_index").notNull(),
    strategy: text("strategy").notNull(),
    configJson: text("config_json").notNull(),
    backtestRunId: integer("backtest_run_id").references(() => backtestRuns.id),
    tournamentRunId: integer("tournament_run_id").references(() => strategyTournamentRuns.id),
    rank: real("rank"),
    promotionDecision: text("promotion_decision").notNull().default("rejected"),
    failureReasonsJson: text("failure_reasons_json"),
    aggregateMetricsJson: text("aggregate_metrics_json"),
    macroRegimeMetricsJson: text("macro_regime_metrics_json"),
    status: text("status").notNull().default("queued"),
    errorMessage: text("error_message"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => ({
    sweepIdx: index("strategy_sweep_variants_sweep_idx").on(table.userId, table.sweepRunId, table.variantIndex),
    decisionIdx: index("strategy_sweep_variants_decision_idx").on(table.userId, table.promotionDecision, table.rank),
  }),
);

export const executionCostProfiles = sqliteTable(
  "execution_cost_profiles",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().default(1).references(() => users.id),
    source: text("source").notNull().default("paper"),
    scopeType: text("scope_type").notNull().default("universe"),
    scopeKey: text("scope_key").notNull().default("ALL"),
    sampleSize: integer("sample_size").notNull().default(0),
    avgSlippageBps: real("avg_slippage_bps").notNull().default(0),
    p50SlippageBps: real("p50_slippage_bps"),
    p90SlippageBps: real("p90_slippage_bps"),
    p95SlippageBps: real("p95_slippage_bps"),
    estimatedSpreadBps: real("estimated_spread_bps"),
    rejectRate: real("reject_rate"),
    missedRate: real("missed_rate"),
    generatedAt: text("generated_at").notNull(),
    payloadJson: text("payload_json").notNull(),
  },
  (table) => ({
    latestIdx: index("execution_cost_profiles_latest_idx").on(
      table.userId,
      table.source,
      table.scopeType,
      table.scopeKey,
      table.generatedAt,
    ),
    generatedIdx: index("execution_cost_profiles_user_generated_idx").on(table.userId, table.generatedAt),
  }),
);

export const paperOrderTelemetry = sqliteTable(
  "paper_order_telemetry",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().default(1).references(() => users.id),
    brokerOrderId: text("broker_order_id"),
    clientOrderId: text("client_order_id"),
    signalTimestamp: text("signal_timestamp"),
    submittedAt: text("submitted_at"),
    acceptedAt: text("accepted_at"),
    filledAt: text("filled_at"),
    canceledAt: text("canceled_at"),
    rejectedAt: text("rejected_at"),
    symbol: text("symbol").notNull(),
    side: text("side").notNull(),
    requestedQty: real("requested_qty"),
    filledQty: real("filled_qty"),
    requestedPrice: real("requested_price"),
    notionalPrice: real("notional_price"),
    avgFillPrice: real("avg_fill_price"),
    orderType: text("order_type"),
    timeInForce: text("time_in_force"),
    status: text("status").notNull(),
    rejectionReason: text("rejection_reason"),
    cancelReason: text("cancel_reason"),
    relatedTradeId: integer("related_trade_id").references(() => trades.id),
    strategy: text("strategy"),
    configJson: text("config_json"),
    activationId: integer("activation_id"),
    macroRegime: text("macro_regime"),
    eventContextJson: text("event_context_json"),
    rawBrokerPayloadJson: text("raw_broker_payload_json").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => ({
    brokerOrderIdx: uniqueIndex("paper_order_telemetry_broker_order_idx").on(table.userId, table.brokerOrderId),
    userUpdatedIdx: index("paper_order_telemetry_user_updated_idx").on(table.userId, table.updatedAt),
    symbolStatusIdx: index("paper_order_telemetry_symbol_status_idx").on(table.userId, table.symbol, table.status),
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
export const insertResearchMarketBarSchema = createInsertSchema(researchMarketBars).omit({ id: true });
export const insertResearchEventSchema = createInsertSchema(researchEvents).omit({ id: true });
export const insertBacktestRunSchema = createInsertSchema(backtestRuns).omit({ id: true });
export const insertStrategyExperimentSchema = createInsertSchema(strategyExperiments).omit({ id: true });
export const insertStrategyTournamentRunSchema = createInsertSchema(strategyTournamentRuns).omit({ id: true });
export const insertStrategySweepRunSchema = createInsertSchema(strategySweepRuns).omit({ id: true });
export const insertStrategySweepVariantSchema = createInsertSchema(strategySweepVariants).omit({ id: true });
export const insertExecutionCostProfileSchema = createInsertSchema(executionCostProfiles).omit({ id: true });
export const insertPaperOrderTelemetrySchema = createInsertSchema(paperOrderTelemetry).omit({ id: true });
export const insertBacktestTrainingExampleSchema = createInsertSchema(backtestTrainingExamples).omit({ id: true });
export type MlModelRow = typeof mlModels.$inferSelect;
export type InsertMlModel = z.infer<typeof insertMlModelSchema>;
export type SignalMlModelRow = typeof signalMlModels.$inferSelect;
export type InsertSignalMlModel = z.infer<typeof insertSignalMlModelSchema>;
export type HistoricalBarCacheRow = typeof historicalBarCache.$inferSelect;
export type InsertHistoricalBarCache = z.infer<typeof insertHistoricalBarCacheSchema>;
export type ResearchMarketBarRow = typeof researchMarketBars.$inferSelect;
export type InsertResearchMarketBar = z.infer<typeof insertResearchMarketBarSchema>;
export type ResearchEventRow = typeof researchEvents.$inferSelect;
export type InsertResearchEvent = z.infer<typeof insertResearchEventSchema>;
export type BacktestRunRow = typeof backtestRuns.$inferSelect;
export type InsertBacktestRun = z.infer<typeof insertBacktestRunSchema>;
export type StrategyExperimentRow = typeof strategyExperiments.$inferSelect;
export type InsertStrategyExperiment = z.infer<typeof insertStrategyExperimentSchema>;
export type StrategyTournamentRunRow = typeof strategyTournamentRuns.$inferSelect;
export type InsertStrategyTournamentRun = z.infer<typeof insertStrategyTournamentRunSchema>;
export type StrategySweepRunRow = typeof strategySweepRuns.$inferSelect;
export type InsertStrategySweepRun = z.infer<typeof insertStrategySweepRunSchema>;
export type StrategySweepVariantRow = typeof strategySweepVariants.$inferSelect;
export type InsertStrategySweepVariant = z.infer<typeof insertStrategySweepVariantSchema>;
export type ExecutionCostProfileRow = typeof executionCostProfiles.$inferSelect;
export type InsertExecutionCostProfile = z.infer<typeof insertExecutionCostProfileSchema>;
export type PaperOrderTelemetryRow = typeof paperOrderTelemetry.$inferSelect;
export type InsertPaperOrderTelemetry = z.infer<typeof insertPaperOrderTelemetrySchema>;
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
export const insertExternalBrokerPositionSchema = createInsertSchema(externalBrokerPositions).omit({ id: true });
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
export type ExternalBrokerPositionRow = typeof externalBrokerPositions.$inferSelect;
export type InsertExternalBrokerPosition = z.infer<typeof insertExternalBrokerPositionSchema>;
export type RegimeStateRow = typeof regimeState.$inferSelect;
export type InsertRegimeState = z.infer<typeof insertRegimeStateSchema>;
export type MlSummaryCacheRow = typeof mlSummaryCache.$inferSelect;
export type InsertMlSummaryCache = z.infer<typeof insertMlSummaryCacheSchema>;
export type SignalHealthCacheRow = typeof signalHealthCache.$inferSelect;
export type InsertSignalHealthCache = z.infer<typeof insertSignalHealthCacheSchema>;
export type ExternalDataCacheRow = typeof externalDataCache.$inferSelect;
export type InsertExternalDataCache = z.infer<typeof insertExternalDataCacheSchema>;

// ============================================================
// STRATEGY ALLOCATION HISTORY - Track strategy weight changes
// ============================================================

export const strategyAllocationHistory = sqliteTable(
  "strategy_allocation_history",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().default(1).references(() => users.id),
    timestamp: text("timestamp").notNull(),
    regime: text("regime").notNull(),
    volatility: text("volatility").notNull(),
    trend: text("trend").notNull(),
    allocationJson: text("allocation_json").notNull(),
    rationale: text("rationale"),
    confidence: real("confidence").notNull(),
    sampleSize: integer("sample_size").notNull(),
  },
  (table) => ({
    userTimestampIdx: index("strategy_allocation_history_user_timestamp_idx").on(table.userId, table.timestamp),
    regimeIdx: index("strategy_allocation_history_regime_idx").on(table.userId, table.regime),
  }),
);

// ============================================================
// ENSEMBLE PREDICTIONS - Track ensemble model predictions
// ============================================================

export const ensemblePredictions = sqliteTable(
  "ensemble_predictions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().default(1).references(() => users.id),
    symbol: text("symbol").notNull(),
    strategy: text("strategy").notNull(),
    direction: text("direction").notNull(),
    timestamp: text("timestamp").notNull(),
    heuristicProbability: real("heuristic_probability").notNull(),
    logisticProbability: real("logistic_probability"),
    ensembleProbability: real("ensemble_probability").notNull(),
    ensembleDecision: text("ensemble_decision").notNull(),
    modelWeightsJson: text("model_weights_json").notNull(),
    confidence: real("confidence").notNull(),
    outcome: text("outcome"),
    pnl: real("pnl"),
    resolvedAt: text("resolved_at"),
  },
  (table) => ({
    userTimestampIdx: index("ensemble_predictions_user_timestamp_idx").on(table.userId, table.timestamp),
    symbolIdx: index("ensemble_predictions_symbol_idx").on(table.userId, table.symbol),
    strategyIdx: index("ensemble_predictions_strategy_idx").on(table.userId, table.strategy),
  }),
);

// ============================================================
// MODEL PERFORMANCE HISTORY - Track model performance over time
// ============================================================

export const modelPerformanceHistory = sqliteTable(
  "model_performance_history",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().default(1).references(() => users.id),
    modelId: text("model_id").notNull(),
    modelName: text("model_name").notNull(),
    timestamp: text("timestamp").notNull(),
    regime: text("regime").notNull(),
    volatility: text("volatility").notNull().default("normal"),
    trend: text("trend").notNull().default("sideways"),
    winRate: real("win_rate").notNull(),
    profitFactor: real("profit_factor").notNull(),
    expectancy: real("expectancy").notNull(),
    sampleSize: integer("sample_size").notNull(),
    sharpeRatio: real("sharpe_ratio"),
    maxDrawdown: real("max_drawdown"),
  },
  (table) => ({
    userTimestampIdx: index("model_performance_history_user_timestamp_idx").on(table.userId, table.timestamp),
    modelIdx: index("model_performance_history_model_idx").on(table.userId, table.modelId),
    regimeIdx: index("model_performance_history_regime_idx").on(table.userId, table.regime),
  }),
);

// ============================================================
// STRATEGY HEALTH METRICS - Track strategy health metrics
// ============================================================

export const strategyHealthMetrics = sqliteTable(
  "strategy_health_metrics",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().default(1).references(() => users.id),
    strategy: text("strategy").notNull(),
    timestamp: text("timestamp").notNull(),
    regime: text("regime").notNull(),
    healthScore: real("health_score").notNull(),
    winRate: real("win_rate").notNull(),
    profitFactor: real("profit_factor").notNull(),
    recentTrades: integer("recent_trades").notNull(),
    recentWinRate: real("recent_win_rate").notNull(),
    volatility: real("volatility").notNull(),
    drawdown: real("drawdown").notNull(),
    status: text("status").notNull(),
    degradationReason: text("degradation_reason"),
  },
  (table) => ({
    userTimestampIdx: index("strategy_health_metrics_user_timestamp_idx").on(table.userId, table.timestamp),
    strategyIdx: index("strategy_health_metrics_strategy_idx").on(table.userId, table.strategy),
    statusIdx: index("strategy_health_metrics_status_idx").on(table.userId, table.status),
  }),
);

export const strategyEvaluations = sqliteTable(
  "strategy_evaluations",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().default(1).references(() => users.id),
    type: text("type").notNull().default("performance"),
    strategy: text("strategy").notNull(),
    evaluatedAt: text("evaluated_at").notNull(),
    windowDays: integer("window_days").notNull(),
    tradeCount: integer("trade_count"),
    winRate: real("win_rate"),
    avgPnl: real("avg_pnl"),
    totalPnl: real("total_pnl"),
    profitFactor: real("profit_factor"),
    sharpeRatio: real("sharpe_ratio"),
    recommendation: text("recommendation"),
    recommendationReason: text("recommendation_reason"),
  },
  (table) => ({
    evaluatedAtIdx: index("strategy_evaluations_evaluated_at_idx").on(table.userId, table.evaluatedAt),
    strategyIdx: index("strategy_evaluations_strategy_idx").on(table.userId, table.strategy, table.evaluatedAt),
  }),
);

export const strategyResearchStatus = sqliteTable(
  "strategy_research_status",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().references(() => users.id),
    strategyName: text("strategy_name").notNull(),
    status: text("status").notNull(),
    lastBacktestId: integer("last_backtest_id").references(() => backtestRuns.id),
    lastWalkforwardId: integer("last_walkforward_id").references(() => backtestRuns.id),
    lastTournamentId: integer("last_tournament_id").references(() => strategyTournamentRuns.id),
    paperActivationId: integer("paper_activation_id"),
    blockingReason: text("blocking_reason"),
    dataRequirements: text("data_requirements").notNull().default("[]"),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => ({
    uniqueStrategyIdx: uniqueIndex("strategy_research_status_user_strategy_idx").on(
      table.userId,
      table.strategyName,
    ),
    userStatusIdx: index("strategy_research_status_user_status_idx").on(table.userId, table.status, table.updatedAt),
  }),
);

export const signalGateRecommendationActions = sqliteTable(
  "signal_gate_recommendation_actions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().default(1).references(() => users.id),
    recommendationId: text("recommendation_id").notNull(),
    generatedAt: text("generated_at").notNull(),
    strategy: text("strategy").notNull(),
    gateAction: text("gate_action").notNull(),
    action: text("action").notNull(),
    actionAt: text("action_at").notNull(),
    appliedBy: text("applied_by").notNull(),
    status: text("status").notNull(),
    evidenceJson: text("evidence_json").notNull(),
    resultJson: text("result_json"),
  },
  (table) => ({
    userActionAtIdx: index("signal_gate_recommendation_actions_user_action_at_idx").on(table.userId, table.actionAt),
    userRecommendationIdx: index("signal_gate_recommendation_actions_user_recommendation_idx").on(table.userId, table.recommendationId, table.actionAt),
  }),
);

// ============================================================
// PORTFOLIO OPTIMIZATION HISTORY - Track portfolio optimization decisions
// ============================================================

export const portfolioOptimizationHistory = sqliteTable(
  "portfolio_optimization_history",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().default(1).references(() => users.id),
    timestamp: text("timestamp").notNull(),
    method: text("method").notNull(),
    regime: text("regime").notNull(),
    portfolioValue: real("portfolio_value").notNull(),
    cash: real("cash").notNull(),
    allocationJson: text("allocation_json").notNull(),
    riskMetricsJson: text("risk_metrics_json").notNull(),
    expectedReturn: real("expected_return").notNull(),
    expectedRisk: real("expected_risk").notNull(),
    sharpeRatio: real("sharpe_ratio").notNull(),
    rationale: text("rationale"),
  },
  (table) => ({
    userTimestampIdx: index("portfolio_optimization_history_user_timestamp_idx").on(table.userId, table.timestamp),
    methodIdx: index("portfolio_optimization_history_method_idx").on(table.userId, table.method),
  }),
);

// ============================================================
// TRADE RATIONALE - Track trade explanations
// ============================================================

export const tradeRationale = sqliteTable(
  "trade_rationale",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().default(1).references(() => users.id),
    tradeId: integer("trade_id").references(() => trades.id),
    symbol: text("symbol").notNull(),
    strategy: text("strategy").notNull(),
    direction: text("direction").notNull(),
    timestamp: text("timestamp").notNull(),
    regime: text("regime").notNull(),
    signalStrength: real("signal_strength").notNull(),
    mlProbability: real("ml_probability").notNull(),
    ensembleDecision: text("ensemble_decision").notNull(),
    strategyWeight: real("strategy_weight").notNull(),
    modelContributionsJson: text("model_contributions_json").notNull(),
    riskFactorsJson: text("risk_factors_json").notNull(),
    rationale: text("rationale").notNull(),
    confidence: real("confidence").notNull(),
  },
  (table) => ({
    userTimestampIdx: index("trade_rationale_user_timestamp_idx").on(table.userId, table.timestamp),
    tradeIdIdx: index("trade_rationale_trade_id_idx").on(table.userId, table.tradeId),
    symbolIdx: index("trade_rationale_symbol_idx").on(table.userId, table.symbol),
  }),
);

// ============================================================
// REGIME TRANSITION EVENTS - Track regime change detections
// ============================================================

export const regimeTransitionEvents = sqliteTable(
  "regime_transition_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().default(1).references(() => users.id),
    timestamp: text("timestamp").notNull(),
    fromRegime: text("from_regime").notNull(),
    toRegime: text("to_regime").notNull(),
    fromVolatility: text("from_volatility").notNull(),
    toVolatility: text("to_volatility").notNull(),
    fromTrend: text("from_trend").notNull(),
    toTrend: text("to_trend").notNull(),
    confidence: real("confidence").notNull(),
    detectionMethod: text("detection_method").notNull(),
    impactJson: text("impact_json").notNull(),
    rationale: text("rationale"),
  },
  (table) => ({
    userTimestampIdx: index("regime_transition_events_user_timestamp_idx").on(table.userId, table.timestamp),
    fromRegimeIdx: index("regime_transition_events_from_regime_idx").on(table.userId, table.fromRegime),
    toRegimeIdx: index("regime_transition_events_to_regime_idx").on(table.userId, table.toRegime),
  }),
);

// ============================================================
// TYPE EXPORTS AND INSERT SCHEMAS
// ============================================================

export const insertStrategyAllocationHistorySchema = createInsertSchema(strategyAllocationHistory).omit({ id: true });
export const insertEnsemblePredictionSchema = createInsertSchema(ensemblePredictions).omit({ id: true });
export const insertModelPerformanceHistorySchema = createInsertSchema(modelPerformanceHistory).omit({ id: true });
export const insertStrategyHealthMetricsSchema = createInsertSchema(strategyHealthMetrics).omit({ id: true });
export const insertStrategyEvaluationSchema = createInsertSchema(strategyEvaluations).omit({ id: true });
export const insertStrategyResearchStatusSchema = createInsertSchema(strategyResearchStatus).omit({ id: true });
export const insertSignalGateRecommendationActionSchema = createInsertSchema(signalGateRecommendationActions).omit({ id: true });
export const insertPortfolioOptimizationHistorySchema = createInsertSchema(portfolioOptimizationHistory).omit({ id: true });
export const insertTradeRationaleSchema = createInsertSchema(tradeRationale).omit({ id: true });
export const insertRegimeTransitionEventSchema = createInsertSchema(regimeTransitionEvents).omit({ id: true });

export type StrategyAllocationHistoryRow = typeof strategyAllocationHistory.$inferSelect;
export type InsertStrategyAllocationHistory = z.infer<typeof insertStrategyAllocationHistorySchema>;

export type EnsemblePredictionRow = typeof ensemblePredictions.$inferSelect;
export type InsertEnsemblePrediction = z.infer<typeof insertEnsemblePredictionSchema>;

export type ModelPerformanceHistoryRow = typeof modelPerformanceHistory.$inferSelect;
export type InsertModelPerformanceHistory = z.infer<typeof insertModelPerformanceHistorySchema>;

export type StrategyHealthMetricsRow = typeof strategyHealthMetrics.$inferSelect;
export type InsertStrategyHealthMetrics = z.infer<typeof insertStrategyHealthMetricsSchema>;

export type StrategyEvaluationRow = typeof strategyEvaluations.$inferSelect;
export type InsertStrategyEvaluation = z.infer<typeof insertStrategyEvaluationSchema>;

export type StrategyResearchStatusRow = typeof strategyResearchStatus.$inferSelect;
export type InsertStrategyResearchStatus = z.infer<typeof insertStrategyResearchStatusSchema>;

export type SignalGateRecommendationActionRow = typeof signalGateRecommendationActions.$inferSelect;
export type InsertSignalGateRecommendationAction = z.infer<typeof insertSignalGateRecommendationActionSchema>;

export type PortfolioOptimizationHistoryRow = typeof portfolioOptimizationHistory.$inferSelect;
export type InsertPortfolioOptimizationHistory = z.infer<typeof insertPortfolioOptimizationHistorySchema>;

export type TradeRationaleRow = typeof tradeRationale.$inferSelect;
export type InsertTradeRationale = z.infer<typeof insertTradeRationaleSchema>;

export type RegimeTransitionEventRow = typeof regimeTransitionEvents.$inferSelect;
export type InsertRegimeTransitionEvent = z.infer<typeof insertRegimeTransitionEventSchema>;

// ============================================================
// PAPER STRATEGY ACTIVATION - Track paper-only strategy activation state
// ============================================================

export const paperStrategyActivations = sqliteTable(
  "paper_strategy_activations",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().default(1).references(() => users.id),
    sourceTournamentRunId: integer("source_tournament_run_id").notNull().references(() => strategyTournamentRuns.id),
    sourceBacktestRunId: integer("source_backtest_run_id").references(() => backtestRuns.id),
    strategy: text("strategy").notNull(),
    status: text("status").notNull().default("paper_active"),
    activatedAt: text("activated_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    pausedAt: text("paused_at"),
    stoppedAt: text("stopped_at"),
    activationRationale: text("activation_rationale").notNull(),
    configSnapshotJson: text("config_snapshot_json").notNull(),
    promotionGateSnapshotJson: text("promotion_gate_snapshot_json").notNull(),
    latestValidationStatus: text("latest_validation_status").notNull(),
    notes: text("notes"),
  },
  (table) => ({
    userStatusIdx: index("paper_strategy_activations_user_status_idx").on(table.userId, table.status),
    userStrategyIdx: index("paper_strategy_activations_user_strategy_idx").on(table.userId, table.strategy),
  }),
);

export const insertPaperStrategyActivationSchema = createInsertSchema(paperStrategyActivations).omit({ id: true });
export type PaperStrategyActivationRow = typeof paperStrategyActivations.$inferSelect;
export type InsertPaperStrategyActivation = z.infer<typeof insertPaperStrategyActivationSchema>;

export const paperValidationReports = sqliteTable(
  "paper_validation_reports",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id").notNull().default(1).references(() => users.id),
    activationId: integer("activation_id").references(() => paperStrategyActivations.id),
    sourceTournamentRunId: integer("source_tournament_run_id").references(() => strategyTournamentRuns.id),
    sourceBacktestRunId: integer("source_backtest_run_id").references(() => backtestRuns.id),
    strategy: text("strategy").notNull(),
    status: text("status").notNull(),
    paperTradeCount: integer("paper_trade_count").notNull().default(0),
    expectedExpectancy: real("expected_expectancy"),
    paperExpectancy: real("paper_expectancy"),
    driftPct: real("drift_pct"),
    reportJson: text("report_json").notNull(),
    failureReasonsJson: text("failure_reasons_json").notNull(),
    generatedAt: text("generated_at").notNull(),
  },
  (table) => ({
    userGeneratedIdx: index("paper_validation_reports_user_generated_idx").on(table.userId, table.generatedAt),
    activationIdx: index("paper_validation_reports_activation_idx").on(table.userId, table.activationId, table.generatedAt),
    statusIdx: index("paper_validation_reports_status_idx").on(table.userId, table.status, table.generatedAt),
  }),
);

export const insertPaperValidationReportSchema = createInsertSchema(paperValidationReports).omit({ id: true });
export type PaperValidationReportRow = typeof paperValidationReports.$inferSelect;
export type InsertPaperValidationReport = z.infer<typeof insertPaperValidationReportSchema>;
