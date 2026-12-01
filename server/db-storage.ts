import fs from "fs";
import path from "path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { asc, desc, eq, sql, and, inArray } from "drizzle-orm";
import {
  users,
  sessions,
  trades,
  agentRewards,
  signals,
  canadaPaperTrades,
  portfolio,
  equityCurve,
  alpacaCredentials,
  newsSentiment,
  externalApiKeys,
  mlModels,
  signalMlModels,
  shadowEvaluations,
  mlRuntimeConfig,
  modelPromotions,
  userTuningConfig,
  circuitBreakerState,
  deferredLiquidations,
  weightRecommendationLog,
  reconciliationLog,
  externalBrokerPositions,
  regimeState,
  mlSummaryCache,
  signalHealthCache,
  externalDataCache,
  historicalBarCache,
  researchMarketBars,
  researchEvents,
  backtestRuns,
  strategyExperiments,
  strategyTournamentRuns,
  strategySweepRuns,
  strategySweepVariants,
  executionCostProfiles,
  paperOrderTelemetry,
  backtestTrainingExamples,
  strategyAllocationHistory,
  ensemblePredictions,
  modelPerformanceHistory,
  strategyHealthMetrics,
  strategyEvaluations,
  strategyResearchStatus,
  signalGateRecommendationActions,
  portfolioOptimizationHistory,
  tradeRationale,
  regimeTransitionEvents,
  paperStrategyActivations,
  paperValidationReports,
} from "@shared/schema";
import type {
  Trade,
  InsertTrade,
  UserRow,
  InsertUser,
  SessionRow,
  InsertSession,
  AgentReward,
  InsertAgentReward,
  Signal,
  InsertSignal,
  CanadaPaperTradeRow,
  InsertCanadaPaperTrade,
  Portfolio,
  InsertPortfolio,
  AlpacaCredentialsRow,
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
  SignalHealthWindow,
} from "./storage-types";
import { torontoDateKeyFromIso, torontoDayUtcRange } from "@shared/toronto-time";
import type { MarketRegimeSnapshot } from "./regime/market-regime";
import type { BacktestRunKind, BacktestRunProgress } from "./backtest/types";

const DEFAULT_WEIGHTS = {
  momentum: 0.2,
  sentiment: 0.2,
  mean_reversion: 0.2,
  options: 0.2,
  rayner_rsi_pullback: 0.2,
};

function extractUnderlyingSymbolKey(symbol: string): string {
  const trimmed = symbol.trim().toUpperCase();
  const optionMatch = trimmed.match(/^([A-Z]+)\d{6}[CP]\d{8}$/);
  if (optionMatch) return optionMatch[1];
  const prefixedLetters = trimmed.match(/^([A-Z]+)\d/);
  if (prefixedLetters) return prefixedLetters[1];
  return trimmed.replace(/[^A-Z0-9]/g, "");
}

function buildFallbackRegimeSnapshot(row: RegimeStateRow): MarketRegimeSnapshot {
  const regime =
    row.classification === "trending" ||
    row.classification === "ranging" ||
    row.classification === "uncertain"
      ? row.classification
      : "uncertain";
  const volatility =
    row.volatilityLabel === "high" ||
    row.volatilityLabel === "normal" ||
    row.volatilityLabel === "low"
      ? row.volatilityLabel
      : "normal";
  return {
    symbol: "SPY",
    regime,
    volatility,
    trend: "sideways",
    adx: Number(row.adx ?? 0),
    plusDI: 0,
    minusDI: 0,
    atr: 0,
    atrPercent: Number(row.atrPct ?? 0),
    confidence: Number(row.confidence ?? 0),
    positionSizeMultiplier: regime === "uncertain" ? 0.7 : 1,
    strategyMultipliers: {
      momentum: 1,
      sentiment: 1,
      mean_reversion: 1,
      options: 1,
    },
    summary: `${regime} | ${volatility} vol`,
    updatedAt: row.updatedAt,
  };
}

const EQUITY_LIMIT = Math.min(
  100_000,
  Math.max(1000, parseInt(process.env.EQUITY_CURVE_MAX_POINTS || "25000", 10)),
);
const SQLITE_BUSY_TIMEOUT_MS = 15_000;
const SQLITE_BUSY_RETRY_DELAYS_MS = [250, 750, 1_500] as const;

export class DbStorage implements IStorage {
  private sqlite: Database.Database;
  private db: ReturnType<typeof drizzle>;
  private initPromise: Promise<void> | null = null;

  constructor(filePath: string) {
    const abs = path.isAbsolute(filePath)
      ? filePath
      : path.join(process.cwd(), filePath);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    this.sqlite = new Database(abs, { timeout: SQLITE_BUSY_TIMEOUT_MS });
    this.sqlite.pragma(`busy_timeout = ${SQLITE_BUSY_TIMEOUT_MS}`);
    this.sqlite.pragma("journal_mode = WAL");
    this.db = drizzle(this.sqlite);
  }

  async init(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = this.runWithBusyRetry("storage init", () => {
        this.ensurePerformanceIndexes();
        this.seedIfEmpty();
      });
    }
    await this.initPromise;
  }

  close(): void {
    this.sqlite.close();
  }

  private isBusyError(error: unknown): boolean {
    if (!(error instanceof Error)) return false;
    const sqliteCode = (error as Error & { code?: string }).code;
    return sqliteCode === "SQLITE_BUSY" || /database is locked/i.test(error.message);
  }

  private async runWithBusyRetry<T>(label: string, operation: () => T): Promise<T> {
    let attempt = 0;
    while (true) {
      try {
        return operation();
      } catch (error) {
        if (!this.isBusyError(error) || attempt >= SQLITE_BUSY_RETRY_DELAYS_MS.length) {
          throw error;
        }
        const delayMs = SQLITE_BUSY_RETRY_DELAYS_MS[attempt];
        console.warn(
          `[storage] ${label} hit SQLITE_BUSY; retrying in ${delayMs}ms (${attempt + 1}/${SQLITE_BUSY_RETRY_DELAYS_MS.length})`,
        );
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        attempt += 1;
      }
    }
  }

  private seedIfEmpty(): void {
    const now = new Date().toISOString();

    const firstUser = this.db
      .select({ id: users.id })
      .from(users)
      .orderBy(asc(users.id))
      .limit(1)
      .get();
    // Portfolio / agent_rewards reference users.id — skip until at least one user exists
    // (avoids FOREIGN KEY constraint failed on fresh DB before create-user).
    if (!firstUser) {
      return;
    }
    const seedUserId = firstUser.id;

    const pRows = this.db.select().from(portfolio).orderBy(asc(portfolio.id)).limit(1).all();
    if (pRows.length === 0) {
      this.db.insert(portfolio).values({
        userId: seedUserId,
        cash: 25000,
        totalValue: 25000,
        dailyPnl: 0,
        totalPnl: 0,
        updatedAt: now,
      }).run();
      this.db.insert(equityCurve).values({
        userId: seedUserId,
        timestamp: now,
        value: 25000,
      }).run();
    }

    const aRows = this.db.select().from(agentRewards).orderBy(asc(agentRewards.id)).limit(1).all();
    if (aRows.length === 0) {
      this.db.insert(agentRewards).values({
        userId: seedUserId,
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

  /** First dashboard read for a user with no row yet (multi-user; seed only guaranteed userId 1). */
  private ensurePortfolioRowForUser(userId: number): Portfolio {
    const user = this.db.select().from(users).where(eq(users.id, userId)).limit(1).get();
    if (!user) {
      throw new Error(`portfolio: no user with id ${userId}`);
    }
    const now = new Date().toISOString();
    const inserted = this.db
      .insert(portfolio)
      .values({
        userId,
        cash: 25000,
        totalValue: 25000,
        dailyPnl: 0,
        totalPnl: 0,
        updatedAt: now,
      })
      .returning()
      .get();
    if (!inserted) {
      throw new Error("portfolio: insert failed");
    }
    this.db
      .insert(equityCurve)
      .values({
        userId,
        timestamp: now,
        value: 25000,
      })
      .run();
    return inserted;
  }

  private userEq<TColumn>(column: TColumn, userId?: number) {
    return userId == null ? undefined : eq(column as never, userId as never);
  }

  private ensurePerformanceIndexes(): void {
    this.sqlite.exec(`
      CREATE TABLE IF NOT EXISTS external_data_cache (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id),
        kind TEXT NOT NULL,
        provider TEXT NOT NULL,
        subject_key TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        fetched_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        source_version TEXT,
        error_message TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_trades_user_status_timestamp
        ON trades(user_id, status, timestamp DESC);
      CREATE INDEX IF NOT EXISTS idx_trades_user_pending_close
        ON trades(user_id, status, pending_close_order_id, pending_close_since DESC);
      CREATE INDEX IF NOT EXISTS idx_trades_user_symbol
        ON trades(user_id, symbol);
      CREATE INDEX IF NOT EXISTS idx_signals_user_timestamp
        ON signals(user_id, timestamp DESC);
      CREATE INDEX IF NOT EXISTS idx_signals_user_status
        ON signals(user_id, status);
      CREATE INDEX IF NOT EXISTS idx_signals_user_status_timestamp
        ON signals(user_id, status, timestamp DESC);
      CREATE INDEX IF NOT EXISTS idx_signals_user_strategy
        ON signals(user_id, strategy);
      CREATE TABLE IF NOT EXISTS canada_paper_trades (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id),
        symbol TEXT NOT NULL,
        provider_symbol TEXT NOT NULL,
        provider TEXT NOT NULL,
        exchange TEXT NOT NULL DEFAULT 'TSX',
        currency TEXT NOT NULL DEFAULT 'CAD',
        side TEXT NOT NULL DEFAULT 'buy',
        strategy TEXT NOT NULL,
        quantity REAL NOT NULL,
        entry_price REAL NOT NULL,
        exit_price REAL,
        last_price REAL,
        pnl REAL,
        status TEXT NOT NULL DEFAULT 'open',
        signal_id INTEGER,
        confidence REAL NOT NULL,
        reason TEXT NOT NULL,
        feature_snapshot_json TEXT,
        opened_at TEXT NOT NULL,
        closed_at TEXT,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_canada_paper_trades_user_status
        ON canada_paper_trades(user_id, status);
      CREATE INDEX IF NOT EXISTS idx_canada_paper_trades_user_symbol
        ON canada_paper_trades(user_id, symbol);
      CREATE INDEX IF NOT EXISTS idx_canada_paper_trades_user_opened
        ON canada_paper_trades(user_id, opened_at DESC);
      CREATE INDEX IF NOT EXISTS idx_shadow_evaluations_user_entry
        ON shadow_evaluations(user_id, entry_time DESC, id DESC);
      CREATE INDEX IF NOT EXISTS idx_shadow_evaluations_user_resolved
        ON shadow_evaluations(user_id, resolved_at DESC, id DESC);
      CREATE INDEX IF NOT EXISTS idx_equity_curve_user_id
        ON equity_curve(user_id, id DESC);
      CREATE INDEX IF NOT EXISTS idx_reconciliation_log_user_checked
        ON reconciliation_log(user_id, checked_at DESC);
      CREATE INDEX IF NOT EXISTS idx_news_sentiment_user_symbol_timestamp
        ON news_sentiment(user_id, symbol, timestamp DESC);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_external_data_cache_unique
        ON external_data_cache(user_id, kind, provider, subject_key);
      CREATE INDEX IF NOT EXISTS idx_external_data_cache_expiry
        ON external_data_cache(user_id, kind, expires_at);
      CREATE TABLE IF NOT EXISTS research_market_bars (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id),
        symbol TEXT NOT NULL,
        asset_type TEXT NOT NULL DEFAULT 'stock',
        timeframe TEXT NOT NULL,
        source TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        open REAL NOT NULL,
        high REAL NOT NULL,
        low REAL NOT NULL,
        close REAL NOT NULL,
        volume REAL NOT NULL,
        vwap REAL,
        trade_count INTEGER,
        available_at TEXT NOT NULL,
        fetched_at TEXT NOT NULL,
        quality_flags_json TEXT
      );
      CREATE UNIQUE INDEX IF NOT EXISTS research_market_bars_unique_idx
        ON research_market_bars(user_id, symbol, timeframe, source, timestamp);
      CREATE INDEX IF NOT EXISTS research_market_bars_lookup_idx
        ON research_market_bars(user_id, symbol, timeframe, source, timestamp);
      CREATE INDEX IF NOT EXISTS research_market_bars_availability_idx
        ON research_market_bars(user_id, available_at);
      CREATE TABLE IF NOT EXISTS research_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id),
        category TEXT NOT NULL,
        provider TEXT NOT NULL,
        subject_key TEXT NOT NULL,
        source_id TEXT,
        event_time TEXT NOT NULL,
        available_at TEXT NOT NULL,
        fetched_at TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        quality_flags_json TEXT
      );
      CREATE UNIQUE INDEX IF NOT EXISTS research_events_unique_idx
        ON research_events(user_id, category, provider, subject_key, event_time);
      CREATE INDEX IF NOT EXISTS research_events_lookup_idx
        ON research_events(user_id, category, subject_key, available_at);
      CREATE TABLE IF NOT EXISTS strategy_experiments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id),
        name TEXT NOT NULL,
        strategy TEXT NOT NULL,
        config_json TEXT NOT NULL,
        hypothesis TEXT,
        status TEXT NOT NULL DEFAULT 'research_candidate',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS strategy_experiments_user_strategy_idx
        ON strategy_experiments(user_id, strategy, created_at);
      CREATE INDEX IF NOT EXISTS strategy_experiments_user_status_idx
        ON strategy_experiments(user_id, status, updated_at);
      CREATE TABLE IF NOT EXISTS strategy_tournament_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id),
        name TEXT NOT NULL,
        status TEXT NOT NULL,
        config_json TEXT NOT NULL,
        report_json TEXT,
        failure_reasons_json TEXT,
        created_at TEXT NOT NULL,
        completed_at TEXT
      );
      CREATE INDEX IF NOT EXISTS strategy_tournament_runs_user_created_idx
        ON strategy_tournament_runs(user_id, created_at);
      CREATE INDEX IF NOT EXISTS strategy_tournament_runs_user_status_idx
        ON strategy_tournament_runs(user_id, status, created_at);
      CREATE TABLE IF NOT EXISTS strategy_sweep_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id),
        name TEXT NOT NULL,
        status TEXT NOT NULL,
        strategy TEXT NOT NULL,
        symbols_json TEXT NOT NULL,
        start_date TEXT NOT NULL,
        end_date TEXT NOT NULL,
        config_grid_json TEXT NOT NULL,
        total_variants INTEGER NOT NULL,
        completed_variants INTEGER NOT NULL DEFAULT 0,
        failure_reason TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS strategy_sweep_runs_user_created_idx
        ON strategy_sweep_runs(user_id, created_at);
      CREATE INDEX IF NOT EXISTS strategy_sweep_runs_user_status_idx
        ON strategy_sweep_runs(user_id, status, created_at);
      CREATE TABLE IF NOT EXISTS strategy_sweep_variants (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id),
        sweep_run_id INTEGER NOT NULL REFERENCES strategy_sweep_runs(id),
        variant_index INTEGER NOT NULL,
        strategy TEXT NOT NULL,
        config_json TEXT NOT NULL,
        backtest_run_id INTEGER REFERENCES backtest_runs(id),
        tournament_run_id INTEGER REFERENCES strategy_tournament_runs(id),
        rank REAL,
        promotion_decision TEXT NOT NULL DEFAULT 'rejected',
        failure_reasons_json TEXT,
        aggregate_metrics_json TEXT,
        macro_regime_metrics_json TEXT,
        status TEXT NOT NULL DEFAULT 'queued',
        error_message TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS strategy_sweep_variants_sweep_idx
        ON strategy_sweep_variants(user_id, sweep_run_id, variant_index);
      CREATE INDEX IF NOT EXISTS strategy_sweep_variants_decision_idx
        ON strategy_sweep_variants(user_id, promotion_decision, rank);
      CREATE TABLE IF NOT EXISTS execution_cost_profiles (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id),
        source TEXT NOT NULL DEFAULT 'paper',
        scope_type TEXT NOT NULL DEFAULT 'universe',
        scope_key TEXT NOT NULL DEFAULT 'ALL',
        sample_size INTEGER NOT NULL DEFAULT 0,
        avg_slippage_bps REAL NOT NULL DEFAULT 0,
        p50_slippage_bps REAL,
        p90_slippage_bps REAL,
        p95_slippage_bps REAL,
        estimated_spread_bps REAL,
        reject_rate REAL,
        missed_rate REAL,
        generated_at TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS execution_cost_profiles_latest_idx
        ON execution_cost_profiles(user_id, source, scope_type, scope_key, generated_at);
      CREATE INDEX IF NOT EXISTS execution_cost_profiles_user_generated_idx
        ON execution_cost_profiles(user_id, generated_at);
      CREATE TABLE IF NOT EXISTS paper_order_telemetry (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id),
        broker_order_id TEXT,
        client_order_id TEXT,
        signal_timestamp TEXT,
        submitted_at TEXT,
        accepted_at TEXT,
        filled_at TEXT,
        canceled_at TEXT,
        rejected_at TEXT,
        symbol TEXT NOT NULL,
        side TEXT NOT NULL,
        requested_qty REAL,
        filled_qty REAL,
        requested_price REAL,
        notional_price REAL,
        avg_fill_price REAL,
        order_type TEXT,
        time_in_force TEXT,
        status TEXT NOT NULL,
        rejection_reason TEXT,
        cancel_reason TEXT,
        related_trade_id INTEGER REFERENCES trades(id),
        strategy TEXT,
        config_json TEXT,
        activation_id INTEGER,
        macro_regime TEXT,
        event_context_json TEXT,
        raw_broker_payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS paper_order_telemetry_broker_order_idx
        ON paper_order_telemetry(user_id, broker_order_id);
      CREATE INDEX IF NOT EXISTS paper_order_telemetry_user_updated_idx
        ON paper_order_telemetry(user_id, updated_at);
      CREATE INDEX IF NOT EXISTS paper_order_telemetry_symbol_status_idx
        ON paper_order_telemetry(user_id, symbol, status);
      CREATE TABLE IF NOT EXISTS paper_strategy_activations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id),
        source_tournament_run_id INTEGER NOT NULL REFERENCES strategy_tournament_runs(id),
        source_backtest_run_id INTEGER REFERENCES backtest_runs(id),
        strategy TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'paper_active',
        activated_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        paused_at TEXT,
        stopped_at TEXT,
        activation_rationale TEXT NOT NULL,
        config_snapshot_json TEXT NOT NULL,
        promotion_gate_snapshot_json TEXT NOT NULL,
        latest_validation_status TEXT NOT NULL,
        notes TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_paper_strategy_activations_user_status
        ON paper_strategy_activations(user_id, status);
      CREATE INDEX IF NOT EXISTS idx_paper_strategy_activations_user_strategy
        ON paper_strategy_activations(user_id, strategy);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_paper_strategy_activations_active_source_strategy
        ON paper_strategy_activations(user_id, source_tournament_run_id, strategy)
        WHERE status = 'paper_active';
      CREATE TABLE IF NOT EXISTS external_broker_positions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id),
        symbol TEXT NOT NULL,
        side TEXT NOT NULL,
        quantity REAL NOT NULL,
        asset_class TEXT NOT NULL,
        disposition TEXT NOT NULL DEFAULT 'unmanaged_external',
        reason TEXT NOT NULL,
        broker_observed_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        resolved_at TEXT
      );
      CREATE INDEX IF NOT EXISTS external_broker_positions_user_symbol_idx
        ON external_broker_positions(user_id, symbol, resolved_at);
      CREATE TABLE IF NOT EXISTS paper_validation_reports (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id),
        activation_id INTEGER REFERENCES paper_strategy_activations(id),
        source_tournament_run_id INTEGER REFERENCES strategy_tournament_runs(id),
        source_backtest_run_id INTEGER REFERENCES backtest_runs(id),
        strategy TEXT NOT NULL,
        status TEXT NOT NULL,
        paper_trade_count INTEGER NOT NULL DEFAULT 0,
        expected_expectancy REAL,
        paper_expectancy REAL,
        drift_pct REAL,
        report_json TEXT NOT NULL,
        failure_reasons_json TEXT NOT NULL,
        generated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS paper_validation_reports_user_generated_idx
        ON paper_validation_reports(user_id, generated_at);
      CREATE INDEX IF NOT EXISTS paper_validation_reports_activation_idx
        ON paper_validation_reports(user_id, activation_id, generated_at);
      CREATE INDEX IF NOT EXISTS paper_validation_reports_status_idx
        ON paper_validation_reports(user_id, status, generated_at);
      CREATE TABLE IF NOT EXISTS model_promotions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id),
        model_id TEXT NOT NULL,
        promoted_at TEXT NOT NULL,
        walk_forward_run_id INTEGER REFERENCES backtest_runs(id),
        win_rate REAL,
        profit_factor REAL,
        max_drawdown REAL
      );
      CREATE INDEX IF NOT EXISTS model_promotions_user_promoted_at_idx
        ON model_promotions(user_id, promoted_at);
      CREATE TABLE IF NOT EXISTS strategy_evaluations (
        id INTEGER PRIMARY KEY,
        user_id INTEGER NOT NULL DEFAULT 1,
        type TEXT NOT NULL DEFAULT 'performance',
        strategy TEXT NOT NULL,
        evaluated_at TEXT NOT NULL,
        window_days INTEGER NOT NULL,
        trade_count INTEGER,
        win_rate REAL,
        avg_pnl REAL,
        total_pnl REAL,
        profit_factor REAL,
        sharpe_ratio REAL,
        recommendation TEXT,
        recommendation_reason TEXT
      );
      CREATE INDEX IF NOT EXISTS strategy_evaluations_evaluated_at_idx
        ON strategy_evaluations(user_id, evaluated_at);
      CREATE INDEX IF NOT EXISTS strategy_evaluations_strategy_idx
        ON strategy_evaluations(user_id, strategy, evaluated_at);
      CREATE TABLE IF NOT EXISTS strategy_research_status (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        strategy_name TEXT NOT NULL,
        status TEXT NOT NULL,
        last_backtest_id INTEGER,
        last_walkforward_id INTEGER,
        last_tournament_id INTEGER,
        paper_activation_id INTEGER,
        blocking_reason TEXT,
        data_requirements TEXT NOT NULL DEFAULT '[]',
        updated_at TEXT NOT NULL,
        UNIQUE(user_id, strategy_name)
      );
      CREATE INDEX IF NOT EXISTS strategy_research_status_user_status_idx
        ON strategy_research_status(user_id, status, updated_at);
      CREATE TABLE IF NOT EXISTS signal_gate_recommendation_actions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id),
        recommendation_id TEXT NOT NULL,
        generated_at TEXT NOT NULL,
        strategy TEXT NOT NULL,
        gate_action TEXT NOT NULL,
        action TEXT NOT NULL,
        action_at TEXT NOT NULL,
        applied_by TEXT NOT NULL,
        status TEXT NOT NULL,
        evidence_json TEXT NOT NULL,
        result_json TEXT
      );
      CREATE INDEX IF NOT EXISTS signal_gate_recommendation_actions_user_action_at_idx
        ON signal_gate_recommendation_actions(user_id, action_at);
      CREATE INDEX IF NOT EXISTS signal_gate_recommendation_actions_user_recommendation_idx
        ON signal_gate_recommendation_actions(user_id, recommendation_id, action_at);
    `);
    this.ensureStrategyEvaluationColumns();
    this.ensureBacktestTrainingExampleNimColumns();
    this.ensureMlRuntimeConfigColumns();
  }

  private ensureStrategyEvaluationColumns(): void {
    const table = this.sqlite
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'strategy_evaluations'`)
      .get();
    if (!table) return;
    const columns = new Set(
      (
        this.sqlite
          .prepare(`PRAGMA table_info(strategy_evaluations)`)
          .all() as Array<{ name: string }>
      ).map((column) => column.name),
    );
    if (!columns.has("type")) {
      this.sqlite.prepare(`ALTER TABLE strategy_evaluations ADD COLUMN type TEXT DEFAULT 'performance' NOT NULL`).run();
    }
    if (!columns.has("user_id")) {
      this.sqlite.prepare(`ALTER TABLE strategy_evaluations ADD COLUMN user_id INTEGER DEFAULT 1 NOT NULL`).run();
    }
  }

  private ensureMlRuntimeConfigColumns(): void {
    const table = this.sqlite
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ml_runtime_config'`)
      .get();
    if (!table) return;
    const columns = new Set(
      (
        this.sqlite
          .prepare(`PRAGMA table_info(ml_runtime_config)`)
          .all() as Array<{ name: string }>
      ).map((column) => column.name),
    );
    if (!columns.has("gate_mode")) {
      this.sqlite.prepare(`ALTER TABLE ml_runtime_config ADD COLUMN gate_mode TEXT DEFAULT 'rank' NOT NULL`).run();
    }
    if (!columns.has("ml_role")) {
      this.sqlite.prepare(`ALTER TABLE ml_runtime_config ADD COLUMN ml_role TEXT DEFAULT 'logging_only' NOT NULL`).run();
    }
  }

  private ensureBacktestTrainingExampleNimColumns(): void {
    const table = this.sqlite
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'backtest_training_examples'`)
      .get();
    if (!table) return;
    const columns = new Set(
      (
        this.sqlite
          .prepare(`PRAGMA table_info(backtest_training_examples)`)
          .all() as Array<{ name: string }>
      ).map((column) => column.name),
    );
    const additions = [
      { name: "nim_sentiment_score", sql: "ALTER TABLE backtest_training_examples ADD COLUMN nim_sentiment_score REAL DEFAULT 0" },
      { name: "nim_macro_stance", sql: "ALTER TABLE backtest_training_examples ADD COLUMN nim_macro_stance REAL DEFAULT 0" },
      { name: "nim_signal_quality", sql: "ALTER TABLE backtest_training_examples ADD COLUMN nim_signal_quality REAL DEFAULT 0.5" },
      { name: "nim_available", sql: "ALTER TABLE backtest_training_examples ADD COLUMN nim_available INTEGER DEFAULT 0" },
    ];
    for (const addition of additions) {
      if (!columns.has(addition.name)) {
        this.sqlite.prepare(addition.sql).run();
      }
    }
  }

  private getSignalWindowCounts(
    userId: number,
    params: { sinceIso?: string; startIso?: string; endIso?: string },
  ): SignalHealthWindow {
    const conditions = [`user_id = @userId`];
    if (params.sinceIso) conditions.push(`timestamp >= @sinceIso`);
    if (params.startIso) conditions.push(`timestamp >= @startIso`);
    if (params.endIso) conditions.push(`timestamp < @endIso`);
    const whereClause = conditions.join(" and ");
    const row = this.sqlite
      .prepare(
        `
        select
          count(*) as total,
          sum(case when status = 'filtered' then 1 else 0 end) as filtered,
          sum(case when status = 'execution_blocked' then 1 else 0 end) as execution_blocked,
          sum(case when status = 'candidate' then 1 else 0 end) as candidates,
          sum(case when status = 'executed' then 1 else 0 end) as executed
        from signals
        where ${whereClause}
        `,
      )
      .get({
        userId,
        sinceIso: params.sinceIso,
        startIso: params.startIso,
        endIso: params.endIso,
      }) as
      | {
          total?: number;
          filtered?: number;
          execution_blocked?: number;
          candidates?: number;
          executed?: number;
        }
      | undefined;
    const total = Number(row?.total ?? 0);
    const filtered = Number(row?.filtered ?? 0);
    const executionBlocked = Number(row?.execution_blocked ?? 0);
    const candidates = Number(row?.candidates ?? 0);
    const executed = Number(row?.executed ?? 0);
    return {
      total,
      filtered,
      executionBlocked,
      candidates,
      executed,
      filterRate: total > 0 ? filtered / total : 0,
    };
  }

  async getUserById(userId: number): Promise<UserRow | undefined> {
    await this.init();
    return this.db.select().from(users).where(eq(users.id, userId)).limit(1).get();
  }

  async getUserByUsername(username: string): Promise<UserRow | undefined> {
    await this.init();
    return this.db.select().from(users).where(eq(users.username, username)).limit(1).get();
  }

  async getAllUsers(): Promise<UserRow[]> {
    await this.init();
    return this.db.select().from(users).orderBy(asc(users.id)).all();
  }

  async getActiveUsers(): Promise<UserRow[]> {
    await this.init();
    return this.db.select().from(users).where(eq(users.isActive, true)).orderBy(asc(users.id)).all();
  }

  async createUser(user: InsertUser): Promise<UserRow> {
    await this.init();
    return this.db.insert(users).values({
      username: user.username,
      passwordHash: user.passwordHash,
      alpacaKeyId: user.alpacaKeyId,
      alpacaSecretKey: user.alpacaSecretKey,
      alpacaPaper: user.alpacaPaper ?? true,
      isActive: user.isActive ?? true,
      createdAt: user.createdAt,
      lastLoginAt: user.lastLoginAt ?? null,
    }).returning().get();
  }

  async updateUser(id: number, updates: Partial<UserRow>): Promise<UserRow | undefined> {
    await this.init();
    const existing = await this.getUserById(id);
    if (!existing) return undefined;
    const merged = { ...existing, ...updates };
    const { id: _rowId, ...data } = merged;
    return this.db.update(users).set(data).where(eq(users.id, id)).returning().get();
  }

  async touchUserLastLogin(userId: number, timestamp: string): Promise<void> {
    await this.init();
    this.db.update(users).set({ lastLoginAt: timestamp }).where(eq(users.id, userId)).run();
  }

  async deleteUser(userId: number): Promise<boolean> {
    await this.init();
    const user = await this.getUserById(userId);
    if (!user) return false;

    const run = (): void => {
      this.db.delete(sessions).where(eq(sessions.userId, userId)).run();
      this.db.delete(weightRecommendationLog).where(eq(weightRecommendationLog.userId, userId)).run();
      this.db.delete(deferredLiquidations).where(eq(deferredLiquidations.userId, userId)).run();
      this.db.delete(circuitBreakerState).where(eq(circuitBreakerState.userId, userId)).run();
      this.db.delete(mlRuntimeConfig).where(eq(mlRuntimeConfig.userId, userId)).run();
      this.db.delete(userTuningConfig).where(eq(userTuningConfig.userId, userId)).run();
      this.db.delete(shadowEvaluations).where(eq(shadowEvaluations.userId, userId)).run();
      this.db.delete(mlModels).where(eq(mlModels.userId, userId)).run();
      this.db.delete(signalMlModels).where(eq(signalMlModels.userId, userId)).run();
      this.db.delete(mlSummaryCache).where(eq(mlSummaryCache.userId, userId)).run();
      this.db.delete(signalHealthCache).where(eq(signalHealthCache.userId, userId)).run();
      this.db.delete(externalDataCache).where(eq(externalDataCache.userId, userId)).run();
      this.db.delete(historicalBarCache).where(eq(historicalBarCache.userId, userId)).run();
      this.db.delete(researchMarketBars).where(eq(researchMarketBars.userId, userId)).run();
      this.db.delete(researchEvents).where(eq(researchEvents.userId, userId)).run();
      this.db.delete(strategyExperiments).where(eq(strategyExperiments.userId, userId)).run();
      this.db.delete(paperStrategyActivations).where(eq(paperStrategyActivations.userId, userId)).run();
      this.db.delete(strategySweepVariants).where(eq(strategySweepVariants.userId, userId)).run();
      this.db.delete(strategySweepRuns).where(eq(strategySweepRuns.userId, userId)).run();
      this.db.delete(strategyTournamentRuns).where(eq(strategyTournamentRuns.userId, userId)).run();
      this.db.delete(backtestTrainingExamples).where(eq(backtestTrainingExamples.userId, userId)).run();
      this.db.delete(modelPromotions).where(eq(modelPromotions.userId, userId)).run();
      this.db.delete(backtestRuns).where(eq(backtestRuns.userId, userId)).run();
      this.db.delete(reconciliationLog).where(eq(reconciliationLog.userId, userId)).run();
      this.db.delete(newsSentiment).where(eq(newsSentiment.userId, userId)).run();
      this.db.delete(equityCurve).where(eq(equityCurve.userId, userId)).run();
      this.db.delete(portfolio).where(eq(portfolio.userId, userId)).run();
      this.db.delete(agentRewards).where(eq(agentRewards.userId, userId)).run();
      this.db.delete(signals).where(eq(signals.userId, userId)).run();
      this.db.delete(canadaPaperTrades).where(eq(canadaPaperTrades.userId, userId)).run();
      this.db.delete(trades).where(eq(trades.userId, userId)).run();
      this.db.delete(users).where(eq(users.id, userId)).run();
    };

    this.sqlite.transaction(run)();
    return true;
  }

  async createSession(session: InsertSession): Promise<SessionRow> {
    await this.init();
    return this.db.insert(sessions).values({
      id: session.id,
      userId: session.userId,
      createdAt: session.createdAt,
      expiresAt: session.expiresAt,
      ipAddress: session.ipAddress ?? null,
    }).returning().get();
  }

  async getSession(sessionId: string): Promise<SessionRow | undefined> {
    await this.init();
    return this.db.select().from(sessions).where(eq(sessions.id, sessionId)).limit(1).get();
  }

  async updateSession(sessionId: string, updates: Partial<SessionRow>): Promise<SessionRow | undefined> {
    await this.init();
    const existing = await this.getSession(sessionId);
    if (!existing) return undefined;
    const merged = { ...existing, ...updates };
    const { id: _rowId, ...data } = merged;
    return this.db.update(sessions).set(data).where(eq(sessions.id, sessionId)).returning().get();
  }

  async deleteSession(sessionId: string): Promise<void> {
    await this.init();
    this.db.delete(sessions).where(eq(sessions.id, sessionId)).run();
  }

  async deleteExpiredSessions(nowIso: string): Promise<void> {
    await this.init();
    this.db.delete(sessions).where(sql`${sessions.expiresAt} <= ${nowIso}`).run();
  }

  async getTrades(userId?: number): Promise<Trade[]> {
    await this.init();
    const query = this.db.select().from(trades);
    if (userId != null) {
      return query.where(eq(trades.userId, userId)).orderBy(desc(trades.timestamp)).all();
    }
    return query.orderBy(desc(trades.timestamp)).all();
  }

  async getTradesForTorontoDay(dayYmd: string, userId?: number): Promise<Trade[]> {
    await this.init();
    const { startIso, endIso } = torontoDayUtcRange(dayYmd);
    if (userId != null) {
      return this.db
        .select()
        .from(trades)
        .where(sql`${trades.userId} = ${userId} and ${trades.timestamp} >= ${startIso} and ${trades.timestamp} < ${endIso}`)
        .orderBy(desc(trades.timestamp))
        .all();
    }
    return this.db
      .select()
      .from(trades)
      .where(sql`${trades.timestamp} >= ${startIso} and ${trades.timestamp} < ${endIso}`)
      .orderBy(desc(trades.timestamp))
      .all();
  }

  async getOpenTrades(userId?: number): Promise<Trade[]> {
    await this.init();
    if (userId != null) {
      return this.db
        .select()
        .from(trades)
        .where(sql`${trades.userId} = ${userId} and ${trades.status} = 'open'`)
        .orderBy(desc(trades.timestamp))
        .all();
    }
    return this.db
      .select()
      .from(trades)
      .where(eq(trades.status, "open"))
      .orderBy(desc(trades.timestamp))
      .all();
  }

  async getClosedTrades(userId?: number): Promise<Trade[]> {
    await this.init();
    if (userId != null) {
      return this.db
        .select()
        .from(trades)
        .where(sql`${trades.userId} = ${userId} and ${trades.status} = 'closed'`)
        .orderBy(desc(trades.timestamp))
        .all();
    }
    return this.db
      .select()
      .from(trades)
      .where(eq(trades.status, "closed"))
      .orderBy(desc(trades.timestamp))
      .all();
  }

  async getRecentClosedTrades(limit = 500, userId?: number): Promise<Trade[]> {
    await this.init();
    const safeLimit = Math.max(1, limit);
    if (userId != null) {
      return this.db
        .select()
        .from(trades)
        .where(sql`${trades.userId} = ${userId} and ${trades.status} = 'closed'`)
        .orderBy(desc(trades.timestamp))
        .limit(safeLimit)
        .all();
    }
    return this.db
      .select()
      .from(trades)
      .where(eq(trades.status, "closed"))
      .orderBy(desc(trades.timestamp))
      .limit(safeLimit)
      .all();
  }

  async getMLReadinessStats(userId = 1): Promise<MlReadinessStats> {
    await this.init();
    const row = this.sqlite
      .prepare(
        `
        select
          count(*) as totalClosed,
          sum(case when ml_features_json is not null and trim(ml_features_json) <> '' then 1 else 0 end) as totalFeatureRich,
          sum(case when exploration_trade = 1 then 1 else 0 end) as totalExploration,
          avg(
            case
              when ml_features_json is not null and trim(ml_features_json) <> ''
                then case when pnl > 0 then 1.0 else 0.0 end
              else null
            end
          ) as winRateOnFeatureRich,
          sum(case when ml_probability is not null and ml_model is not null then 1 else 0 end) as tradesWithMLMetadata
        from trades
        where user_id = @userId and status = 'closed'
        `,
      )
      .get({ userId }) as
      | {
          totalClosed?: number;
          totalFeatureRich?: number;
          totalExploration?: number;
          winRateOnFeatureRich?: number | null;
          tradesWithMLMetadata?: number;
        }
      | undefined;

    return {
      totalClosed: Number(row?.totalClosed ?? 0),
      totalFeatureRich: Number(row?.totalFeatureRich ?? 0),
      totalExploration: Number(row?.totalExploration ?? 0),
      winRateOnFeatureRich:
        row?.winRateOnFeatureRich == null ? null : Number(row.winRateOnFeatureRich),
      tradesWithMLMetadata: Number(row?.tradesWithMLMetadata ?? 0),
    };
  }

  async getTodayTradeCountBySymbol(userId: number, symbol: string, dayYmd: string): Promise<number> {
    await this.init();
    const { startIso, endIso } = torontoDayUtcRange(dayYmd);
    const row = this.sqlite
      .prepare(
        `
        select count(*) as tradeCount
        from trades
        where user_id = @userId
          and symbol = @symbol
          and timestamp >= @startIso
          and timestamp < @endIso
        `,
      )
      .get({
        userId,
        symbol,
        startIso,
        endIso,
      }) as { tradeCount?: number } | undefined;
    return Number(row?.tradeCount ?? 0);
  }

  async getLastCloseTimeForSymbol(userId: number, symbol: string): Promise<Date | null> {
    await this.init();
    const row = this.sqlite
      .prepare(
        `
        select coalesce(closed_at, timestamp) as closed_at
        from trades
        where user_id = @userId
          and symbol = @symbol
          and status = 'closed'
          and coalesce(closed_at, timestamp) is not null
        order by coalesce(closed_at, timestamp) desc
        limit 1
        `,
      )
      .get({ userId, symbol }) as { closed_at?: string | null } | undefined;
    if (!row?.closed_at) return null;
    const parsed = new Date(row.closed_at);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  async getLastCloseTimeForUnderlying(userId: number, underlying: string): Promise<Date | null> {
    await this.init();
    const rows = this.sqlite
      .prepare(
        `
        select symbol, coalesce(closed_at, timestamp) as closed_at
        from trades
        where user_id = @userId
          and status = 'closed'
          and coalesce(closed_at, timestamp) is not null
        order by coalesce(closed_at, timestamp) desc
        limit 1000
        `,
      )
      .all({ userId }) as Array<{ symbol?: string; closed_at?: string | null }>;

    const normalizedUnderlying = extractUnderlyingSymbolKey(underlying);
    for (const row of rows) {
      const symbol = row.symbol?.trim();
      const closedAt = row.closed_at;
      if (!symbol || !closedAt) continue;
      if (extractUnderlyingSymbolKey(symbol) !== normalizedUnderlying) continue;
      const parsed = new Date(closedAt);
      if (Number.isNaN(parsed.getTime())) continue;
      return parsed;
    }
    return null;
  }

  async getTradesWithPendingClose(userId = 1): Promise<Trade[]> {
    await this.init();
    return this.db
      .select()
      .from(trades)
      .where(
        sql`${trades.userId} = ${userId}
          and ${trades.status} = 'open'
          and ${trades.pendingCloseOrderId} is not null`,
      )
      .orderBy(desc(trades.pendingCloseSince), desc(trades.id))
      .all();
  }

  async getTradeWithPendingCloseBySymbol(userId: number, symbol: string): Promise<Trade | null> {
    await this.init();
    const row = this.db
      .select()
      .from(trades)
      .where(
        sql`${trades.userId} = ${userId}
          and ${trades.symbol} = ${symbol}
          and ${trades.status} = 'open'
          and ${trades.pendingCloseOrderId} is not null`,
      )
      .orderBy(desc(trades.pendingCloseSince), desc(trades.id))
      .limit(1)
      .get();
    return row ?? null;
  }

  async getTradeWithPendingCloseByUnderlying(userId: number, underlying: string): Promise<Trade | null> {
    await this.init();
    const normalizedUnderlying = extractUnderlyingSymbolKey(underlying);
    const rows = this.db
      .select()
      .from(trades)
      .where(
        sql`${trades.userId} = ${userId}
          and ${trades.status} = 'open'
          and ${trades.pendingCloseOrderId} is not null`,
      )
      .orderBy(desc(trades.pendingCloseSince), desc(trades.id))
      .limit(500)
      .all();
    return rows.find((trade) => extractUnderlyingSymbolKey(trade.symbol) === normalizedUnderlying) ?? null;
  }

  async createTrade(t: InsertTrade, userId = 1): Promise<Trade> {
    await this.init();
    const row = this.db
      .insert(trades)
      .values({
        userId,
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
        pendingCloseOrderId: t.pendingCloseOrderId ?? null,
        pendingCloseSince: t.pendingCloseSince ?? null,
      })
      .returning()
      .get();
    return row;
  }

  async createTradeIfBelowDailySymbolCap(
    t: InsertTrade,
    userId: number,
    dayYmd: string,
    maxTrades: number,
  ): Promise<{ trade: Trade | null; currentCount: number }> {
    await this.init();
    const { startIso, endIso } = torontoDayUtcRange(dayYmd);
    const runTransaction = this.sqlite.transaction(() => {
      const row = this.sqlite
        .prepare(
          `
          select count(*) as tradeCount
          from trades
          where user_id = @userId
            and symbol = @symbol
            and timestamp >= @startIso
            and timestamp < @endIso
          `,
        )
        .get({
          userId,
          symbol: t.symbol,
          startIso,
          endIso,
        }) as { tradeCount?: number } | undefined;
      const currentCount = Number(row?.tradeCount ?? 0);
      if (currentCount >= maxTrades) {
        return { trade: null, currentCount };
      }

      const inserted = this.db
        .insert(trades)
        .values({
          userId,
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
          pendingCloseOrderId: t.pendingCloseOrderId ?? null,
          pendingCloseSince: t.pendingCloseSince ?? null,
        })
        .returning()
        .get();
      return {
        trade: inserted,
        currentCount: currentCount + 1,
      };
    });

    return runTransaction();
  }

  async updateTrade(id: number, updates: Partial<Trade>, userId?: number): Promise<Trade | undefined> {
    await this.init();
    const existing = userId != null
      ? this.db.select().from(trades).where(sql`${trades.id} = ${id} and ${trades.userId} = ${userId}`).limit(1).get()
      : this.db.select().from(trades).where(eq(trades.id, id)).limit(1).get();
    if (!existing) return undefined;
    const merged = { ...existing, ...updates };
    const { id: _rowId, ...data } = merged;
    const row = userId != null
      ? this.db.update(trades).set(data).where(sql`${trades.id} = ${id} and ${trades.userId} = ${userId}`).returning().get()
      : this.db.update(trades).set(data).where(eq(trades.id, id)).returning().get();
    return row;
  }

  async setPendingCloseOrder(tradeId: number, orderId: string, userId?: number): Promise<void> {
    await this.updateTrade(
      tradeId,
      {
        pendingCloseOrderId: orderId,
        pendingCloseSince: new Date().toISOString(),
      },
      userId,
    );
  }

  async clearPendingCloseOrder(tradeId: number, userId?: number): Promise<void> {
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
    userId?: number,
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
    await this.init();
    const row = this.db
      .select()
      .from(regimeState)
      .where(eq(regimeState.userId, userId))
      .limit(1)
      .get();
    if (!row) return null;
    if (row.snapshotJson) {
      try {
        return JSON.parse(row.snapshotJson) as MarketRegimeSnapshot;
      } catch {
        // Fall through to the coarse fallback shape.
      }
    }
    return buildFallbackRegimeSnapshot(row);
  }

  async upsertRegimeState(userId: number, state: MarketRegimeSnapshot): Promise<RegimeStateRow> {
    await this.init();
    this.sqlite
      .prepare(
        `
        insert into regime_state (
          user_id,
          classification,
          volatility_label,
          adx,
          atr_pct,
          confidence,
          snapshot_json,
          updated_at
        ) values (
          @userId,
          @classification,
          @volatilityLabel,
          @adx,
          @atrPct,
          @confidence,
          @snapshotJson,
          @updatedAt
        )
        on conflict(user_id) do update set
          classification = excluded.classification,
          volatility_label = excluded.volatility_label,
          adx = excluded.adx,
          atr_pct = excluded.atr_pct,
          confidence = excluded.confidence,
          snapshot_json = excluded.snapshot_json,
          updated_at = excluded.updated_at
        `,
      )
      .run({
        userId,
        classification: state.regime,
        volatilityLabel: state.volatility,
        adx: state.adx,
        atrPct: state.atrPercent,
        confidence: state.confidence,
        snapshotJson: JSON.stringify(state),
        updatedAt: state.updatedAt,
      });

    const row = this.db
      .select()
      .from(regimeState)
      .where(eq(regimeState.userId, userId))
      .limit(1)
      .get();
    if (!row) {
      throw new Error(`Failed to upsert regime state for user ${userId}`);
    }
    return row;
  }

  async getAgentReward(userId = 1): Promise<AgentReward | undefined> {
    await this.init();
    return this.db
      .select()
      .from(agentRewards)
      .where(eq(agentRewards.userId, userId))
      .orderBy(asc(agentRewards.id))
      .limit(1)
      .get();
  }

  async updateAgentReward(reward: Partial<InsertAgentReward>, userId = 1): Promise<AgentReward> {
    await this.init();
    const current = await this.getAgentReward(userId);
    const now = new Date().toISOString();
    if (!current) {
      return this.db
        .insert(agentRewards)
        .values({
          userId,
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
      .where(sql`${agentRewards.id} = ${current.id} and ${agentRewards.userId} = ${userId}`)
      .returning()
      .get();
  }

  async getSignals(limit = 50, userId?: number): Promise<Signal[]> {
    await this.init();
    if (userId != null) {
      return this.db
        .select()
        .from(signals)
        .where(eq(signals.userId, userId))
        .orderBy(desc(signals.id))
        .limit(limit)
        .all();
    }
    return this.db
      .select()
      .from(signals)
      .orderBy(desc(signals.id))
      .limit(limit)
      .all();
  }

  async getSignalsForTorontoDay(dayYmd: string, limit = 500, userId?: number): Promise<Signal[]> {
    await this.init();
    const { startIso, endIso } = torontoDayUtcRange(dayYmd);
    const safeLimit = Math.max(1, limit);
    if (userId != null) {
      return this.db
        .select()
        .from(signals)
        .where(sql`${signals.userId} = ${userId} and ${signals.timestamp} >= ${startIso} and ${signals.timestamp} < ${endIso}`)
        .orderBy(desc(signals.id))
        .limit(safeLimit)
        .all();
    }
    return this.db
      .select()
      .from(signals)
      .where(sql`${signals.timestamp} >= ${startIso} and ${signals.timestamp} < ${endIso}`)
      .orderBy(desc(signals.id))
      .limit(safeLimit)
      .all();
  }

  async getSignalById(id: number, userId = 1): Promise<Signal | undefined> {
    await this.init();
    return this.db
      .select()
      .from(signals)
      .where(sql`${signals.id} = ${id} and ${signals.userId} = ${userId}`)
      .limit(1)
      .get();
  }

  async createSignal(s: InsertSignal, userId = 1): Promise<Signal> {
    await this.init();
    return this.db
      .insert(signals)
      .values({
        userId,
        symbol: s.symbol,
        baseSymbol: s.baseSymbol ?? null,
        assetType: s.assetType ?? null,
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
        referencePrice: s.referencePrice ?? null,
        featureSnapshotJson: s.featureSnapshotJson ?? null,
        shadowSnapshotJson: s.shadowSnapshotJson ?? null,
        outcomeSummaryJson: s.outcomeSummaryJson ?? null,
        outcomePrimaryLabel: s.outcomePrimaryLabel ?? null,
        outcomePrimaryReturnPct: s.outcomePrimaryReturnPct ?? null,
        mfePct: s.mfePct ?? null,
        maePct: s.maePct ?? null,
        outcomeResolvedAt: s.outcomeResolvedAt ?? null,
        timestamp: s.timestamp,
      })
      .returning()
      .get();
  }

  async updateSignal(id: number, updates: Partial<Signal>, userId = 1): Promise<Signal | undefined> {
    await this.init();
    const existing = await this.getSignalById(id, userId);
    if (!existing) return undefined;
    const merged = { ...existing, ...updates };
    const { id: _rowId, ...data } = merged;
    return this.db
      .update(signals)
      .set(data)
      .where(sql`${signals.id} = ${id} and ${signals.userId} = ${userId}`)
      .returning()
      .get();
  }

  async getSignalsPendingOutcomeResolution(
    beforeIso: string,
    limit = 100,
    userId = 1,
    options: { actionableOnly?: boolean; statuses?: string[]; strategies?: string[] } = {},
  ): Promise<Signal[]> {
    await this.init();
    const safeLimit = Math.max(1, Math.min(5000, Math.floor(limit)));
    const statuses = Array.from(new Set((options.statuses ?? []).map((value) => value.trim()).filter(Boolean)));
    const strategies = Array.from(new Set((options.strategies ?? []).map((value) => value.trim()).filter(Boolean)));
    const statusClause = statuses.length > 0
      ? sql`and ${signals.status} in (${sql.join(statuses.map((status) => sql`${status}`), sql`, `)})`
      : sql``;
    const strategyClause = strategies.length > 0
      ? sql`and ${signals.strategy} in (${sql.join(strategies.map((strategy) => sql`${strategy}`), sql`, `)})`
      : sql``;
    const directionClause = options.actionableOnly
      ? sql`and (
            ${signals.direction} in ('bullish', 'bearish')
            or (${signals.strategy} = 'options' and ${signals.rawDirection} in ('bullish', 'bearish'))
          )`
      : sql``;
    return this.db
      .select()
      .from(signals)
      .where(
        sql`${signals.userId} = ${userId}
            and ${signals.outcomeResolvedAt} is null
            and ${signals.timestamp} <= ${beforeIso}
            ${directionClause}
            ${statusClause}
            ${strategyClause}`,
      )
      .orderBy(desc(signals.timestamp), desc(signals.id))
      .limit(safeLimit)
      .all();
  }

  async getResolvedSignals(limit = 250, userId = 1): Promise<Signal[]> {
    await this.init();
    return this.db
      .select()
      .from(signals)
      .where(sql`${signals.userId} = ${userId} and ${signals.outcomeResolvedAt} is not null`)
      .orderBy(desc(signals.outcomeResolvedAt), desc(signals.id))
      .limit(limit)
      .all();
  }

  async getSignalAssetCountsSince(userId: number, sinceIso: string): Promise<SignalAssetCount[]> {
    await this.init();
    const rows = this.sqlite
      .prepare(
        `
        select
          coalesce(asset_type, 'unknown') as assetType,
          count(*) as count,
          max(timestamp) as lastSignalAt
        from signals
        where user_id = @userId
          and timestamp >= @sinceIso
        group by coalesce(asset_type, 'unknown')
        order by count desc, assetType asc
        `,
      )
      .all({ userId, sinceIso }) as Array<{
        assetType: string;
        count: number;
        lastSignalAt: string | null;
      }>;
    return rows.map((row) => ({
      assetType: row.assetType,
      count: Number(row.count) || 0,
      lastSignalAt: row.lastSignalAt ?? null,
    }));
  }

  async getSignalHealth(userId = 1): Promise<SignalHealth> {
    await this.init();
    const now = new Date();
    const last5Iso = new Date(now.getTime() - 5 * 60_000).toISOString();
    const last60Iso = new Date(now.getTime() - 60 * 60_000).toISOString();
    const todayRange = torontoDayUtcRange(torontoDateKeyFromIso(now.toISOString()));
    const last5min = this.getSignalWindowCounts(userId, { sinceIso: last5Iso });
    const last60min = this.getSignalWindowCounts(userId, { sinceIso: last60Iso });
    const today = this.getSignalWindowCounts(userId, {
      startIso: todayRange.startIso,
      endIso: todayRange.endIso,
    });

    const timestampsRow = this.sqlite
      .prepare(
        `
        select
          max(timestamp) as lastSignalAt,
          max(case when status = 'executed' then timestamp else null end) as lastExecutedAt
        from signals
        where user_id = @userId
        `,
      )
      .get({ userId }) as
      | {
          lastSignalAt?: string | null;
          lastExecutedAt?: string | null;
        }
      | undefined;

    const topBlockers = (
      this.sqlite
        .prepare(
          `
          select
            case
              when lower(reason) like '%ml confidence too low%' then 'ML confidence too low'
              when lower(reason) like '%options entries paused while regime confidence is low%' then 'Options entries paused while regime confidence is low'
              when lower(reason) like '%mean reversion blocked in uncertain regime%' then 'Mean reversion blocked in uncertain regime'
              when lower(reason) like '%effective confidence%' and lower(reason) like '%gate%' then 'Effective confidence below execution gate'
              when lower(reason) like '%entry guard active%' then 'Entry guard active'
              when lower(reason) like '%bearish crypto not executable on alpaca paper%' then 'Bearish crypto not executable on Alpaca paper'
              else trim(replace(replace(reason, 'FILTERED: ', ''), 'EXECUTION BLOCKED: ', ''))
            end as normalized_reason,
            count(*) as count
          from signals
          where user_id = @userId
            and timestamp >= @startIso
            and timestamp < @endIso
            and status in ('filtered', 'execution_blocked')
          group by normalized_reason
          order by count desc, normalized_reason asc
          limit 5
          `,
        )
        .all({
          userId,
          startIso: todayRange.startIso,
          endIso: todayRange.endIso,
        }) as Array<{ normalized_reason: string; count: number }>
    ).map((row) => ({
      reason: row.normalized_reason,
      count: Number(row.count ?? 0),
    }));

    const regimeRows = this.sqlite
      .prepare(
        `
        select
          case
            when lower(reason) like '%uncertain%' then 'uncertain'
            when lower(reason) like '%volatile%' then 'volatile'
            when lower(reason) like '%ranging%' then 'ranging'
            when lower(reason) like '%trending%' then 'trending'
            else 'unknown'
          end as regime,
          count(*) as count
        from signals
        where user_id = @userId
          and timestamp >= @sinceIso
        group by regime
        order by count desc, regime asc
        `,
      )
      .all({ userId, sinceIso: last60Iso }) as Array<{ regime: string; count: number }>;

    const dominantRegime = regimeRows[0]?.regime ?? "unknown";
    const uncertainRow = regimeRows.find((row) => row.regime === "uncertain");
    const uncertainRegimePct =
      last60min.total > 0 ? Number(uncertainRow?.count ?? 0) / last60min.total : 0;

    return {
      last5min,
      last60min,
      today,
      topBlockers,
      signalsPerMinute: Math.round(last5min.total / 5),
      lastSignalAt: timestampsRow?.lastSignalAt ?? null,
      lastExecutedAt: timestampsRow?.lastExecutedAt ?? null,
      dominantRegime,
      uncertainRegimePct,
    };
  }

  async getSignalHealthCache(
    userId: number,
  ): Promise<Pick<SignalHealthCacheRow, "payload" | "computedAt"> | null> {
    await this.init();
    const row = this.sqlite
      .prepare(
        `
        select payload, computed_at as computedAt
        from signal_health_cache
        where user_id = @userId
        limit 1
        `,
      )
      .get({ userId }) as Pick<SignalHealthCacheRow, "payload" | "computedAt"> | undefined;
    return row ?? null;
  }

  async setSignalHealthCache(userId: number, payload: string): Promise<void> {
    await this.init();
    const computedAt = new Date().toISOString();
    this.sqlite
      .prepare(
        `
        insert into signal_health_cache (user_id, payload, computed_at)
        values (@userId, @payload, @computedAt)
        on conflict(user_id) do update set
          payload = excluded.payload,
          computed_at = excluded.computed_at
        `,
      )
      .run({ userId, payload, computedAt });
  }

  async pruneOldSignals(userId: number, retentionDays: number): Promise<number> {
    await this.init();
    const safeDays = Math.max(1, Math.min(3650, Math.floor(retentionDays)));
    const cutoffIso = new Date(Date.now() - safeDays * 24 * 60 * 60_000).toISOString();
    const result = this.sqlite
      .prepare(
        `
        delete from signals
        where user_id = @userId
          and timestamp < @cutoffIso
        `,
      )
      .run({ userId, cutoffIso });
    return result.changes;
  }

  async getRecentCandidateSymbols(userId = 1, minutesBack: number): Promise<string[]> {
    await this.init();
    const minutes = Math.max(1, Math.min(24 * 60, Math.floor(minutesBack)));
    const sinceIso = new Date(Date.now() - minutes * 60_000).toISOString();
    const rows = this.sqlite
      .prepare(
        `
        select
          upper(coalesce(nullif(base_symbol, ''), symbol)) as candidate_symbol,
          max(timestamp) as latest_timestamp
        from signals
        where user_id = @userId
          and status = 'candidate'
          and timestamp >= @sinceIso
        group by candidate_symbol
        order by latest_timestamp desc
        `,
      )
      .all({ userId, sinceIso }) as Array<{ candidate_symbol: string | null }>;
    return rows
      .map((row) => row.candidate_symbol?.trim())
      .filter((symbol): symbol is string => Boolean(symbol));
  }

  async getSignalLearningStats(userId = 1): Promise<{
    totalSignals: number;
    resolvedSignals: number;
    correctSignals: number;
    incorrectSignals: number;
    mixedSignals: number;
    neutralSignals: number;
  }> {
    await this.init();
    const row = this.db
      .select({
        totalSignals: sql<number>`count(*)`,
        resolvedSignals: sql<number>`sum(case when ${signals.outcomeResolvedAt} is not null then 1 else 0 end)`,
        correctSignals: sql<number>`sum(case when ${signals.outcomePrimaryLabel} = 'correct' then 1 else 0 end)`,
        incorrectSignals: sql<number>`sum(case when ${signals.outcomePrimaryLabel} = 'incorrect' then 1 else 0 end)`,
        mixedSignals: sql<number>`sum(case when ${signals.outcomePrimaryLabel} = 'mixed' then 1 else 0 end)`,
        neutralSignals: sql<number>`sum(case when ${signals.outcomePrimaryLabel} = 'neutral' then 1 else 0 end)`,
      })
      .from(signals)
      .where(eq(signals.userId, userId))
      .get();

    return {
      totalSignals: Number(row?.totalSignals ?? 0),
      resolvedSignals: Number(row?.resolvedSignals ?? 0),
      correctSignals: Number(row?.correctSignals ?? 0),
      incorrectSignals: Number(row?.incorrectSignals ?? 0),
      mixedSignals: Number(row?.mixedSignals ?? 0),
      neutralSignals: Number(row?.neutralSignals ?? 0),
    };
  }

  async getCanadaPaperTrades(
    userId: number,
    options: { status?: "open" | "closed"; limit?: number } = {},
  ): Promise<CanadaPaperTradeRow[]> {
    await this.init();
    const limit = Math.max(1, Math.min(5000, options.limit ?? 500));
    if (options.status) {
      return this.db
        .select()
        .from(canadaPaperTrades)
        .where(sql`${canadaPaperTrades.userId} = ${userId} and ${canadaPaperTrades.status} = ${options.status}`)
        .orderBy(desc(canadaPaperTrades.openedAt), desc(canadaPaperTrades.id))
        .limit(limit)
        .all();
    }
    return this.db
      .select()
      .from(canadaPaperTrades)
      .where(eq(canadaPaperTrades.userId, userId))
      .orderBy(desc(canadaPaperTrades.openedAt), desc(canadaPaperTrades.id))
      .limit(limit)
      .all();
  }

  async getOpenCanadaPaperTradeBySymbol(userId: number, symbol: string): Promise<CanadaPaperTradeRow | null> {
    await this.init();
    return (
      this.db
        .select()
        .from(canadaPaperTrades)
        .where(
          sql`${canadaPaperTrades.userId} = ${userId}
            and ${canadaPaperTrades.symbol} = ${symbol}
            and ${canadaPaperTrades.status} = 'open'`,
        )
        .orderBy(desc(canadaPaperTrades.openedAt), desc(canadaPaperTrades.id))
        .limit(1)
        .get() ?? null
    );
  }

  async createCanadaPaperTrade(t: InsertCanadaPaperTrade, userId = 1): Promise<CanadaPaperTradeRow> {
    await this.init();
    return this.db
      .insert(canadaPaperTrades)
      .values({
        userId,
        symbol: t.symbol,
        providerSymbol: t.providerSymbol,
        provider: t.provider,
        exchange: t.exchange ?? "TSX",
        currency: t.currency ?? "CAD",
        side: t.side ?? "buy",
        strategy: t.strategy,
        quantity: t.quantity,
        entryPrice: t.entryPrice,
        exitPrice: t.exitPrice ?? null,
        lastPrice: t.lastPrice ?? null,
        pnl: t.pnl ?? null,
        status: t.status ?? "open",
        signalId: t.signalId ?? null,
        confidence: t.confidence,
        reason: t.reason,
        featureSnapshotJson: t.featureSnapshotJson ?? null,
        openedAt: t.openedAt,
        closedAt: t.closedAt ?? null,
        updatedAt: t.updatedAt,
      })
      .returning()
      .get();
  }

  async updateCanadaPaperTrade(
    id: number,
    updates: Partial<CanadaPaperTradeRow>,
    userId = 1,
  ): Promise<CanadaPaperTradeRow | undefined> {
    await this.init();
    const existing = this.db
      .select()
      .from(canadaPaperTrades)
      .where(sql`${canadaPaperTrades.id} = ${id} and ${canadaPaperTrades.userId} = ${userId}`)
      .limit(1)
      .get();
    if (!existing) return undefined;
    const merged = {
      ...existing,
      ...updates,
      id: existing.id,
      userId: existing.userId,
      updatedAt: updates.updatedAt ?? new Date().toISOString(),
    };
    const { id: _rowId, ...data } = merged;
    return this.db
      .update(canadaPaperTrades)
      .set(data)
      .where(sql`${canadaPaperTrades.id} = ${id} and ${canadaPaperTrades.userId} = ${userId}`)
      .returning()
      .get();
  }

  async getPortfolio(userId = 1): Promise<Portfolio> {
    await this.init();
    const row = this.db
      .select()
      .from(portfolio)
      .where(eq(portfolio.userId, userId))
      .orderBy(asc(portfolio.id))
      .limit(1)
      .get();
    if (row) return row;
    return this.ensurePortfolioRowForUser(userId);
  }

  async updatePortfolio(updates: Partial<InsertPortfolio>, userId = 1): Promise<Portfolio> {
    await this.init();
    const current = await this.getPortfolio(userId);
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
      .where(sql`${portfolio.id} = ${current.id} and ${portfolio.userId} = ${userId}`)
      .returning()
      .get();
  }

  async getEquityCurve(userId?: number): Promise<{ timestamp: string; value: number }[]> {
    await this.init();
    const rows = userId != null
      ? this.db
          .select({
            timestamp: equityCurve.timestamp,
            value: equityCurve.value,
          })
          .from(equityCurve)
          .where(eq(equityCurve.userId, userId))
          .orderBy(desc(equityCurve.id))
          .limit(EQUITY_LIMIT)
          .all()
      : this.db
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

  async addEquityPoint(point: { timestamp: string; value: number }, userId = 1): Promise<void> {
    await this.init();
    this.db.insert(equityCurve).values({
      userId,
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

  async getLatestSentiment(symbol: string, userId = 1): Promise<NewsSentiment | undefined> {
    await this.init();
    return this.db
      .select()
      .from(newsSentiment)
      .where(sql`${newsSentiment.symbol} = ${symbol} and ${newsSentiment.userId} = ${userId}`)
      .orderBy(desc(newsSentiment.timestamp))
      .limit(1)
      .get();
  }

  async saveSentiment(sentiment: InsertNewsSentiment, userId = 1): Promise<NewsSentiment> {
    await this.init();
    return this.db
      .insert(newsSentiment)
      .values({
        userId,
        symbol: sentiment.symbol,
        score: sentiment.score,
        confidence: sentiment.confidence,
        articleCount: sentiment.articleCount,
        direction: sentiment.direction ?? null,
        reasoning: sentiment.reasoning ?? null,
        catalysts: sentiment.catalysts ?? null,
        timeHorizon: sentiment.timeHorizon ?? null,
        modelUsed: sentiment.modelUsed ?? null,
        timestamp: sentiment.timestamp,
      })
      .returning()
      .get();
  }

  async getSentimentHistory(
    symbol: string,
    limit: number = 100,
    userId = 1,
  ): Promise<NewsSentiment[]> {
    await this.init();
    return this.db
      .select()
      .from(newsSentiment)
      .where(sql`${newsSentiment.symbol} = ${symbol} and ${newsSentiment.userId} = ${userId}`)
      .orderBy(desc(newsSentiment.timestamp))
      .limit(limit)
      .all();
  }

  async upsertReconciliationStatus(userId: number, entry: InsertReconciliationLog): Promise<void> {
    await this.init();
    this.db
      .insert(reconciliationLog)
      .values({
        userId,
        checkedAt: entry.checkedAt,
        brokerPositionCount: entry.brokerPositionCount,
        dbPositionCount: entry.dbPositionCount,
        divergenceCount: entry.divergenceCount,
        divergenceDetails: entry.divergenceDetails ?? null,
        status: entry.status,
        resolvedCount: entry.resolvedCount ?? 0,
        errorMessage: entry.errorMessage ?? null,
      })
      .run();
  }

  async getLatestReconciliation(userId: number): Promise<ReconciliationLogRow | null> {
    await this.init();
    return (
      this.db
        .select()
        .from(reconciliationLog)
        .where(eq(reconciliationLog.userId, userId))
        .orderBy(desc(reconciliationLog.checkedAt), desc(reconciliationLog.id))
        .limit(1)
        .get() ?? null
    );
  }

  async getReconciliationHistory(userId: number, limit: number): Promise<ReconciliationLogRow[]> {
    await this.init();
    return this.db
      .select()
      .from(reconciliationLog)
      .where(eq(reconciliationLog.userId, userId))
      .orderBy(desc(reconciliationLog.checkedAt), desc(reconciliationLog.id))
      .limit(Math.max(1, limit))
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
        gateMode: "rank",
        mlRole: "logging_only",
        promotedAt: null,
        updatedAt: now,
      }).run();
    }
  }

  async clearExternalApiKeys(): Promise<void> {
    await this.init();
    this.db.delete(externalApiKeys).where(eq(externalApiKeys.id, 1)).run();
  }

  async getLatestMlModel(userId = 1): Promise<MlModelRow | undefined> {
    await this.init();
    return this.db
      .select()
      .from(mlModels)
      .where(eq(mlModels.userId, userId))
      .orderBy(desc(mlModels.trainedAt), desc(mlModels.id))
      .limit(1)
      .get();
  }

  async getMlModel(version: string, userId = 1): Promise<MlModelRow | undefined> {
    await this.init();
    return this.db
      .select()
      .from(mlModels)
      .where(sql`${mlModels.version} = ${version} and ${mlModels.userId} = ${userId}`)
      .orderBy(desc(mlModels.trainedAt), desc(mlModels.id))
      .limit(1)
      .get();
  }

  async saveMlModel(model: InsertMlModel, userId = 1): Promise<MlModelRow> {
    await this.init();
    return this.db
      .insert(mlModels)
      .values({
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
      })
      .returning()
      .get();
  }

  async getLatestSignalMlModel(userId = 1): Promise<SignalMlModelRow | undefined> {
    await this.init();
    return this.db
      .select()
      .from(signalMlModels)
      .where(eq(signalMlModels.userId, userId))
      .orderBy(desc(signalMlModels.trainedAt), desc(signalMlModels.id))
      .limit(1)
      .get();
  }

  async getSignalMlModel(version: string, userId = 1): Promise<SignalMlModelRow | undefined> {
    await this.init();
    return this.db
      .select()
      .from(signalMlModels)
      .where(sql`${signalMlModels.version} = ${version} and ${signalMlModels.userId} = ${userId}`)
      .orderBy(desc(signalMlModels.trainedAt), desc(signalMlModels.id))
      .limit(1)
      .get();
  }

  async saveSignalMlModel(model: InsertSignalMlModel, userId = 1): Promise<SignalMlModelRow> {
    await this.init();
    return this.db
      .insert(signalMlModels)
      .values({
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
      })
      .returning()
      .get();
  }

  async getMlSummaryCache(userId: number): Promise<Pick<MlSummaryCacheRow, "payload" | "computedAt"> | null> {
    await this.init();
    const row = this.sqlite
      .prepare(
        `
        select payload, computed_at as computedAt
        from ml_summary_cache
        where user_id = @userId
        limit 1
        `,
      )
      .get({ userId }) as Pick<MlSummaryCacheRow, "payload" | "computedAt"> | undefined;
    return row ?? null;
  }

  async setMlSummaryCache(userId: number, payload: string): Promise<void> {
    await this.init();
    const computedAt = new Date().toISOString();
    this.sqlite
      .prepare(
        `
        insert into ml_summary_cache (user_id, payload, computed_at)
        values (@userId, @payload, @computedAt)
        on conflict(user_id) do update set
          payload = excluded.payload,
          computed_at = excluded.computed_at
        `,
      )
      .run({ userId, payload, computedAt });
  }

  async getExternalDataCache(
    userId: number,
    kind: string,
    provider: string,
    subjectKey: string,
  ): Promise<ExternalDataCacheRow | null> {
    await this.init();
    const row = this.sqlite
      .prepare(
        `
        select
          id,
          user_id as userId,
          kind,
          provider,
          subject_key as subjectKey,
          payload_json as payloadJson,
          fetched_at as fetchedAt,
          expires_at as expiresAt,
          source_version as sourceVersion,
          error_message as errorMessage
        from external_data_cache
        where user_id = @userId
          and kind = @kind
          and provider = @provider
          and subject_key = @subjectKey
        limit 1
        `,
      )
      .get({ userId, kind, provider, subjectKey }) as ExternalDataCacheRow | undefined;
    return row ?? null;
  }

  async setExternalDataCache(
    entry: InsertExternalDataCache & { userId: number },
  ): Promise<ExternalDataCacheRow> {
    await this.init();
    this.sqlite
      .prepare(
        `
        insert into external_data_cache (
          user_id,
          kind,
          provider,
          subject_key,
          payload_json,
          fetched_at,
          expires_at,
          source_version,
          error_message
        ) values (
          @userId,
          @kind,
          @provider,
          @subjectKey,
          @payloadJson,
          @fetchedAt,
          @expiresAt,
          @sourceVersion,
          @errorMessage
        )
        on conflict(user_id, kind, provider, subject_key) do update set
          payload_json = excluded.payload_json,
          fetched_at = excluded.fetched_at,
          expires_at = excluded.expires_at,
          source_version = excluded.source_version,
          error_message = excluded.error_message
        `,
      )
      .run({
        userId: entry.userId,
        kind: entry.kind,
        provider: entry.provider,
        subjectKey: entry.subjectKey,
        payloadJson: entry.payloadJson,
        fetchedAt: entry.fetchedAt,
        expiresAt: entry.expiresAt,
        sourceVersion: entry.sourceVersion ?? null,
        errorMessage: entry.errorMessage ?? null,
      });

    const row = await this.getExternalDataCache(
      entry.userId,
      entry.kind,
      entry.provider,
      entry.subjectKey,
    );
    if (!row) throw new Error("Failed to upsert external data cache");
    return row;
  }

  async pruneExpiredExternalDataCache(nowIso: string): Promise<number> {
    await this.init();
    const result = this.sqlite
      .prepare(`delete from external_data_cache where expires_at < @nowIso`)
      .run({ nowIso });
    return Number(result.changes ?? 0);
  }

  async getHistoricalBars(
    userId: number,
    symbol: string,
    timeframe: string,
    startIso: string,
    endIso: string,
  ): Promise<HistoricalBarCacheRow[]> {
    await this.init();
    return this.db
      .select()
      .from(historicalBarCache)
      .where(
        sql`${historicalBarCache.userId} = ${userId}
          and ${historicalBarCache.symbol} = ${symbol}
          and ${historicalBarCache.timeframe} = ${timeframe}
          and ${historicalBarCache.timestamp} >= ${startIso}
          and ${historicalBarCache.timestamp} <= ${endIso}`,
      )
      .orderBy(asc(historicalBarCache.timestamp))
      .all();
  }

  async upsertHistoricalBars(
    userId: number,
    rows: Array<InsertHistoricalBarCache>,
  ): Promise<number> {
    await this.init();
    if (rows.length === 0) return 0;

    const statement = this.sqlite.prepare(`
      insert into historical_bar_cache (
        user_id,
        symbol,
        asset_type,
        timeframe,
        timestamp,
        open,
        high,
        low,
        close,
        volume,
        fetched_at
      ) values (
        @userId,
        @symbol,
        @assetType,
        @timeframe,
        @timestamp,
        @open,
        @high,
        @low,
        @close,
        @volume,
        @fetchedAt
      )
      on conflict(user_id, symbol, timeframe, timestamp) do update set
        asset_type = excluded.asset_type,
        open = excluded.open,
        high = excluded.high,
        low = excluded.low,
        close = excluded.close,
        volume = excluded.volume,
        fetched_at = excluded.fetched_at
    `);

    const run = this.sqlite.transaction((entries: Array<InsertHistoricalBarCache>) => {
      for (const row of entries) {
        statement.run({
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
      }
    });
    run(rows);
    return rows.length;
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
    await this.init();
    const sourcePredicate = params.source == null
      ? sql`1 = 1`
      : sql`${researchMarketBars.source} = ${params.source}`;
    return this.db
      .select()
      .from(researchMarketBars)
      .where(
        sql`${researchMarketBars.userId} = ${userId}
          and ${researchMarketBars.symbol} = ${params.symbol}
          and ${researchMarketBars.timeframe} = ${params.timeframe}
          and ${sourcePredicate}
          and ${researchMarketBars.timestamp} >= ${params.startIso}
          and ${researchMarketBars.timestamp} <= ${params.endIso}`,
      )
      .orderBy(asc(researchMarketBars.timestamp))
      .all();
  }

  async upsertResearchMarketBars(
    userId: number,
    rows: Array<InsertResearchMarketBar>,
  ): Promise<number> {
    await this.init();
    if (rows.length === 0) return 0;

    const statement = this.sqlite.prepare(`
      insert into research_market_bars (
        user_id,
        symbol,
        asset_type,
        timeframe,
        source,
        timestamp,
        open,
        high,
        low,
        close,
        volume,
        vwap,
        trade_count,
        available_at,
        fetched_at,
        quality_flags_json
      ) values (
        @userId,
        @symbol,
        @assetType,
        @timeframe,
        @source,
        @timestamp,
        @open,
        @high,
        @low,
        @close,
        @volume,
        @vwap,
        @tradeCount,
        @availableAt,
        @fetchedAt,
        @qualityFlagsJson
      )
      on conflict(user_id, symbol, timeframe, source, timestamp) do update set
        asset_type = excluded.asset_type,
        open = excluded.open,
        high = excluded.high,
        low = excluded.low,
        close = excluded.close,
        volume = excluded.volume,
        vwap = excluded.vwap,
        trade_count = excluded.trade_count,
        available_at = excluded.available_at,
        fetched_at = excluded.fetched_at,
        quality_flags_json = excluded.quality_flags_json
    `);

    const run = this.sqlite.transaction((entries: Array<InsertResearchMarketBar>) => {
      for (const row of entries) {
        statement.run({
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
      }
    });
    await this.runWithBusyRetry("upsertResearchMarketBars", () => run(rows));
    return rows.length;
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
    await this.init();
    const conditions = [eq(researchEvents.userId, userId)];
    if (params.category != null) conditions.push(eq(researchEvents.category, params.category));
    if (params.subjectKey != null) conditions.push(eq(researchEvents.subjectKey, params.subjectKey));
    if (params.provider != null) conditions.push(eq(researchEvents.provider, params.provider));
    if (params.startIso != null) conditions.push(sql`${researchEvents.eventTime} >= ${params.startIso}` as never);
    if (params.endIso != null) conditions.push(sql`${researchEvents.eventTime} <= ${params.endIso}` as never);
    if (params.asOfIso != null) conditions.push(sql`${researchEvents.availableAt} <= ${params.asOfIso}` as never);
    return this.db
      .select()
      .from(researchEvents)
      .where(and(...conditions))
      .orderBy(asc(researchEvents.availableAt), asc(researchEvents.id))
      .all();
  }

  async upsertResearchEvents(
    userId: number,
    rows: Array<InsertResearchEvent>,
  ): Promise<number> {
    await this.init();
    if (rows.length === 0) return 0;

    const statement = this.sqlite.prepare(`
      insert into research_events (
        user_id,
        category,
        provider,
        subject_key,
        source_id,
        event_time,
        available_at,
        fetched_at,
        payload_json,
        quality_flags_json
      ) values (
        @userId,
        @category,
        @provider,
        @subjectKey,
        @sourceId,
        @eventTime,
        @availableAt,
        @fetchedAt,
        @payloadJson,
        @qualityFlagsJson
      )
      on conflict(user_id, category, provider, subject_key, event_time) do update set
        source_id = excluded.source_id,
        available_at = excluded.available_at,
        fetched_at = excluded.fetched_at,
        payload_json = excluded.payload_json,
        quality_flags_json = excluded.quality_flags_json
    `);

    const run = this.sqlite.transaction((entries: Array<InsertResearchEvent>) => {
      for (const row of entries) {
        statement.run({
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
      }
    });
    await this.runWithBusyRetry("upsertResearchEvents", () => run(rows));
    return rows.length;
  }

  async createStrategyExperiment(
    userId: number,
    experiment: Omit<InsertStrategyExperiment, "userId">,
  ): Promise<StrategyExperimentRow> {
    await this.init();
    return this.runWithBusyRetry("createStrategyExperiment", () =>
      this.db
        .insert(strategyExperiments)
        .values({
          userId,
          name: experiment.name,
          strategy: experiment.strategy,
          configJson: experiment.configJson,
          hypothesis: experiment.hypothesis ?? null,
          status: experiment.status ?? "research_candidate",
          createdAt: experiment.createdAt,
          updatedAt: experiment.updatedAt,
        })
        .returning()
        .get(),
    );
  }

  async saveStrategyTournamentRun(
    userId: number,
    run: Omit<InsertStrategyTournamentRun, "userId">,
  ): Promise<StrategyTournamentRunRow> {
    await this.init();
    return this.runWithBusyRetry("saveStrategyTournamentRun", () =>
      this.db
        .insert(strategyTournamentRuns)
        .values({
          userId,
          name: run.name,
          status: run.status,
          configJson: run.configJson,
          reportJson: run.reportJson ?? null,
          failureReasonsJson: run.failureReasonsJson ?? null,
          createdAt: run.createdAt,
          completedAt: run.completedAt ?? null,
        })
        .returning()
        .get(),
    );
  }

  async listStrategyTournamentRuns(
    userId: number,
    options?: { limit?: number; status?: string },
  ): Promise<StrategyTournamentRunRow[]> {
    await this.init();
    const safeLimit = Math.max(1, options?.limit ?? 20);
    if (options?.status) {
      return this.db
        .select()
        .from(strategyTournamentRuns)
        .where(sql`${strategyTournamentRuns.userId} = ${userId} and ${strategyTournamentRuns.status} = ${options.status}`)
        .orderBy(desc(strategyTournamentRuns.createdAt), desc(strategyTournamentRuns.id))
        .limit(safeLimit)
        .all();
    }
    return this.db
      .select()
      .from(strategyTournamentRuns)
      .where(eq(strategyTournamentRuns.userId, userId))
      .orderBy(desc(strategyTournamentRuns.createdAt), desc(strategyTournamentRuns.id))
      .limit(safeLimit)
      .all();
  }

  async getStrategyTournamentRun(id: number, userId: number): Promise<StrategyTournamentRunRow | undefined> {
    await this.init();
    return this.db
      .select()
      .from(strategyTournamentRuns)
      .where(sql`${strategyTournamentRuns.id} = ${id} and ${strategyTournamentRuns.userId} = ${userId}`)
      .limit(1)
      .get();
  }

  async createStrategySweepRun(
    userId: number,
    run: Omit<InsertStrategySweepRun, "userId">,
  ): Promise<StrategySweepRunRow> {
    await this.init();
    return this.db
      .insert(strategySweepRuns)
      .values({ ...run, userId })
      .returning()
      .get();
  }

  async updateStrategySweepRun(
    id: number,
    updates: Partial<StrategySweepRunRow>,
    userId: number,
  ): Promise<StrategySweepRunRow | undefined> {
    await this.init();
    return this.db
      .update(strategySweepRuns)
      .set(updates)
      .where(and(eq(strategySweepRuns.id, id), eq(strategySweepRuns.userId, userId)))
      .returning()
      .get();
  }

  async listStrategySweepRuns(
    userId: number,
    options?: { limit?: number; status?: string },
  ): Promise<StrategySweepRunRow[]> {
    await this.init();
    const conditions = [eq(strategySweepRuns.userId, userId)];
    if (options?.status) conditions.push(eq(strategySweepRuns.status, options.status));
    return this.db
      .select()
      .from(strategySweepRuns)
      .where(and(...conditions))
      .orderBy(desc(strategySweepRuns.createdAt), desc(strategySweepRuns.id))
      .limit(Math.max(1, options?.limit ?? 20))
      .all();
  }

  async listActiveStrategySweepRuns(options?: { statuses?: string[]; limit?: number }): Promise<StrategySweepRunRow[]> {
    await this.init();
    const statuses = options?.statuses?.length ? options.statuses : ["queued", "running", "cancel_requested"];
    return this.db
      .select()
      .from(strategySweepRuns)
      .where(inArray(strategySweepRuns.status, statuses))
      .orderBy(asc(strategySweepRuns.createdAt), asc(strategySweepRuns.id))
      .limit(Math.max(1, options?.limit ?? 500))
      .all();
  }

  async getStrategySweepRun(id: number, userId: number): Promise<StrategySweepRunRow | undefined> {
    await this.init();
    return this.db
      .select()
      .from(strategySweepRuns)
      .where(and(eq(strategySweepRuns.id, id), eq(strategySweepRuns.userId, userId)))
      .limit(1)
      .get();
  }

  async createStrategySweepVariant(
    userId: number,
    variant: Omit<InsertStrategySweepVariant, "userId">,
  ): Promise<StrategySweepVariantRow> {
    await this.init();
    return this.db
      .insert(strategySweepVariants)
      .values({ ...variant, userId })
      .returning()
      .get();
  }

  async updateStrategySweepVariant(
    id: number,
    updates: Partial<StrategySweepVariantRow>,
    userId: number,
  ): Promise<StrategySweepVariantRow | undefined> {
    await this.init();
    return this.db
      .update(strategySweepVariants)
      .set(updates)
      .where(and(eq(strategySweepVariants.id, id), eq(strategySweepVariants.userId, userId)))
      .returning()
      .get();
  }

  async listStrategySweepVariants(userId: number, sweepRunId: number): Promise<StrategySweepVariantRow[]> {
    await this.init();
    return this.db
      .select()
      .from(strategySweepVariants)
      .where(and(eq(strategySweepVariants.userId, userId), eq(strategySweepVariants.sweepRunId, sweepRunId)))
      .orderBy(asc(strategySweepVariants.variantIndex), asc(strategySweepVariants.id))
      .all();
  }

  async saveExecutionCostProfile(
    userId: number,
    profile: Omit<InsertExecutionCostProfile, "userId">,
  ): Promise<ExecutionCostProfileRow> {
    await this.init();
    return this.runWithBusyRetry("saveExecutionCostProfile", () =>
      this.db
        .insert(executionCostProfiles)
        .values({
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
        })
        .returning()
        .get(),
    );
  }

  async listExecutionCostProfiles(
    userId: number,
    options?: { source?: string; scopeType?: string; scopeKey?: string; asOfIso?: string; limit?: number },
  ): Promise<ExecutionCostProfileRow[]> {
    await this.init();
    const conditions = [eq(executionCostProfiles.userId, userId)];
    if (options?.source) conditions.push(eq(executionCostProfiles.source, options.source));
    if (options?.scopeType) conditions.push(eq(executionCostProfiles.scopeType, options.scopeType));
    if (options?.scopeKey) conditions.push(eq(executionCostProfiles.scopeKey, options.scopeKey));
    if (options?.asOfIso) conditions.push(sql`${executionCostProfiles.generatedAt} <= ${options.asOfIso}`);
    return this.db
      .select()
      .from(executionCostProfiles)
      .where(and(...conditions))
      .orderBy(desc(executionCostProfiles.generatedAt), desc(executionCostProfiles.id))
      .limit(Math.max(1, options?.limit ?? 50))
      .all();
  }

  async getLatestExecutionCostProfile(
    userId: number,
    options?: { source?: string; scopeType?: string; scopeKey?: string; asOfIso?: string },
  ): Promise<ExecutionCostProfileRow | null> {
    return (await this.listExecutionCostProfiles(userId, { ...options, limit: 1 }))[0] ?? null;
  }

  async upsertPaperOrderTelemetry(
    userId: number,
    row: Omit<InsertPaperOrderTelemetry, "userId">,
  ): Promise<PaperOrderTelemetryRow> {
    await this.init();
    const existing = row.brokerOrderId
      ? this.db
          .select()
          .from(paperOrderTelemetry)
          .where(and(eq(paperOrderTelemetry.userId, userId), eq(paperOrderTelemetry.brokerOrderId, row.brokerOrderId)))
          .limit(1)
          .get()
      : undefined;
    const values = {
      userId,
      brokerOrderId: row.brokerOrderId ?? null,
      clientOrderId: row.clientOrderId ?? null,
      signalTimestamp: row.signalTimestamp ?? null,
      submittedAt: row.submittedAt ?? null,
      acceptedAt: row.acceptedAt ?? null,
      filledAt: row.filledAt ?? null,
      canceledAt: row.canceledAt ?? null,
      rejectedAt: row.rejectedAt ?? null,
      symbol: row.symbol,
      side: row.side,
      requestedQty: row.requestedQty ?? null,
      filledQty: row.filledQty ?? null,
      requestedPrice: row.requestedPrice ?? null,
      notionalPrice: row.notionalPrice ?? null,
      avgFillPrice: row.avgFillPrice ?? null,
      orderType: row.orderType ?? null,
      timeInForce: row.timeInForce ?? null,
      status: row.status,
      rejectionReason: row.rejectionReason ?? null,
      cancelReason: row.cancelReason ?? null,
      relatedTradeId: row.relatedTradeId ?? null,
      strategy: row.strategy ?? null,
      configJson: row.configJson ?? null,
      activationId: row.activationId ?? null,
      macroRegime: row.macroRegime ?? null,
      eventContextJson: row.eventContextJson ?? null,
      rawBrokerPayloadJson: row.rawBrokerPayloadJson,
      createdAt: existing?.createdAt ?? row.createdAt,
      updatedAt: row.updatedAt,
    };
    if (existing) {
      return this.db
        .update(paperOrderTelemetry)
        .set(values)
        .where(eq(paperOrderTelemetry.id, existing.id))
        .returning()
        .get();
    }
    return this.db.insert(paperOrderTelemetry).values(values).returning().get();
  }

  async listPaperOrderTelemetry(
    userId: number,
    options?: { symbol?: string; status?: string; asOfIso?: string; limit?: number },
  ): Promise<PaperOrderTelemetryRow[]> {
    await this.init();
    const conditions = [eq(paperOrderTelemetry.userId, userId)];
    if (options?.symbol) conditions.push(eq(paperOrderTelemetry.symbol, options.symbol));
    if (options?.status) conditions.push(eq(paperOrderTelemetry.status, options.status));
    if (options?.asOfIso) conditions.push(sql`${paperOrderTelemetry.updatedAt} <= ${options.asOfIso}`);
    return this.db
      .select()
      .from(paperOrderTelemetry)
      .where(and(...conditions))
      .orderBy(desc(paperOrderTelemetry.updatedAt), desc(paperOrderTelemetry.id))
      .limit(Math.max(1, options?.limit ?? 500))
      .all();
  }

  async createBacktestRun(run: InsertBacktestRun, userId = 1): Promise<BacktestRunRow> {
    await this.init();
    return this.runWithBusyRetry("createBacktestRun", () =>
      this.db
        .insert(backtestRuns)
        .values({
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
        })
        .returning()
        .get(),
    );
  }

  async updateBacktestRun(
    id: number,
    updates: Partial<BacktestRunRow>,
    userId = 1,
  ): Promise<BacktestRunRow | undefined> {
    await this.init();
    const existing = await this.getBacktestRun(id, userId);
    if (!existing) return undefined;
    const { id: _rowId, ...data } = { ...existing, ...updates };
    return this.runWithBusyRetry("updateBacktestRun", () =>
      this.db
        .update(backtestRuns)
        .set(data)
        .where(sql`${backtestRuns.id} = ${id} and ${backtestRuns.userId} = ${userId}`)
        .returning()
        .get(),
    );
  }

  async getBacktestRun(id: number, userId = 1): Promise<BacktestRunRow | undefined> {
    await this.init();
    return this.db
      .select()
      .from(backtestRuns)
      .where(sql`${backtestRuns.id} = ${id} and ${backtestRuns.userId} = ${userId}`)
      .limit(1)
      .get();
  }

  async getLatestBacktestRun(kind: BacktestRunKind, userId = 1): Promise<BacktestRunRow | undefined> {
    await this.init();
    return this.db
      .select()
      .from(backtestRuns)
      .where(sql`${backtestRuns.userId} = ${userId} and ${backtestRuns.kind} = ${kind}`)
      .orderBy(desc(backtestRuns.createdAt), desc(backtestRuns.id))
      .limit(1)
      .get();
  }

  async listBacktestRuns(
    userId: number,
    options?: { kind?: BacktestRunKind; limit?: number },
  ): Promise<BacktestRunRow[]> {
    await this.init();
    const safeLimit = Math.max(1, options?.limit ?? 50);
    if (options?.kind) {
      return this.db
        .select()
        .from(backtestRuns)
        .where(sql`${backtestRuns.userId} = ${userId} and ${backtestRuns.kind} = ${options.kind}`)
        .orderBy(desc(backtestRuns.createdAt), desc(backtestRuns.id))
        .limit(safeLimit)
        .all();
    }
    return this.db
      .select()
      .from(backtestRuns)
      .where(eq(backtestRuns.userId, userId))
      .orderBy(desc(backtestRuns.createdAt), desc(backtestRuns.id))
      .limit(safeLimit)
      .all();
  }

  async saveBacktestProgress(
    runId: number,
    progress: BacktestRunProgress,
    userId = 1,
  ): Promise<void> {
    await this.init();
    await this.runWithBusyRetry("saveBacktestProgress", () => {
      this.sqlite
        .prepare(`
          update backtest_runs
          set progress_json = @progressJson
          where id = @runId and user_id = @userId
        `)
        .run({
          runId,
          userId,
          progressJson: JSON.stringify(progress),
        });
    });
  }

  async createBacktestTrainingExamples(
    rows: Array<InsertBacktestTrainingExample>,
    userId = 1,
  ): Promise<number> {
    await this.init();
    if (rows.length === 0) return 0;
    const run = this.sqlite.transaction((entries: Array<InsertBacktestTrainingExample>) => {
      for (const row of entries) {
        this.db.insert(backtestTrainingExamples).values({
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
        }).run();
      }
    });
    await this.runWithBusyRetry("createBacktestTrainingExamples", () => run(rows));
    return rows.length;
  }

  async getBacktestTrainingExamples(
    userId: number,
    options?: { runId?: number; limit?: number },
  ): Promise<BacktestTrainingExampleRow[]> {
    await this.init();
    const safeLimit = Math.max(1, options?.limit ?? 5000);
    if (options?.runId != null) {
      return this.db
        .select()
        .from(backtestTrainingExamples)
        .where(
          sql`${backtestTrainingExamples.userId} = ${userId}
            and ${backtestTrainingExamples.runId} = ${options.runId}`,
        )
        .orderBy(asc(backtestTrainingExamples.entryTime), asc(backtestTrainingExamples.id))
        .limit(safeLimit)
        .all();
    }
    return this.db
      .select()
      .from(backtestTrainingExamples)
      .where(eq(backtestTrainingExamples.userId, userId))
      .orderBy(asc(backtestTrainingExamples.entryTime), asc(backtestTrainingExamples.id))
      .limit(safeLimit)
      .all();
  }

  async getRecentShadowEvaluations(limit = 250, userId = 1): Promise<ShadowEvaluationRow[]> {
    await this.init();
    return this.db
      .select()
      .from(shadowEvaluations)
      .where(eq(shadowEvaluations.userId, userId))
      .orderBy(desc(shadowEvaluations.id))
      .limit(limit)
      .all();
  }

  async getResolvedShadowEvaluations(limit = 200, userId = 1): Promise<ShadowEvaluationRow[]> {
    await this.init();
    return this.db
      .select()
      .from(shadowEvaluations)
      .where(sql`${shadowEvaluations.userId} = ${userId} and ${shadowEvaluations.tradeId} is not null and ${shadowEvaluations.outcome} is not null and ${shadowEvaluations.resolvedAt} is not null`)
      .orderBy(desc(shadowEvaluations.id))
      .limit(limit)
      .all();
  }

  async getShadowEvaluationMaintenanceStats(
    beforeIso: string,
    userId = 1,
  ): Promise<ShadowEvaluationMaintenanceStats> {
    await this.init();
    const row = this.db
      .select({
        total: sql<number>`count(*)`,
        resolved: sql<number>`sum(case when ${shadowEvaluations.outcome} is not null and ${shadowEvaluations.resolvedAt} is not null then 1 else 0 end)`,
        tradeLinked: sql<number>`sum(case when ${shadowEvaluations.tradeId} is not null then 1 else 0 end)`,
        orphaned: sql<number>`sum(case when ${shadowEvaluations.tradeId} is null and ${shadowEvaluations.outcome} is null and ${shadowEvaluations.resolvedAt} is null then 1 else 0 end)`,
        staleOrphaned: sql<number>`sum(case when ${shadowEvaluations.tradeId} is null and ${shadowEvaluations.outcome} is null and ${shadowEvaluations.resolvedAt} is null and ${shadowEvaluations.entryTime} < ${beforeIso} then 1 else 0 end)`,
        oldestStaleOrphanedAt: sql<string | null>`min(case when ${shadowEvaluations.tradeId} is null and ${shadowEvaluations.outcome} is null and ${shadowEvaluations.resolvedAt} is null and ${shadowEvaluations.entryTime} < ${beforeIso} then ${shadowEvaluations.entryTime} else null end)`,
      })
      .from(shadowEvaluations)
      .where(eq(shadowEvaluations.userId, userId))
      .get();
    return {
      total: Number(row?.total ?? 0),
      resolved: Number(row?.resolved ?? 0),
      tradeLinked: Number(row?.tradeLinked ?? 0),
      orphaned: Number(row?.orphaned ?? 0),
      staleOrphaned: Number(row?.staleOrphaned ?? 0),
      oldestStaleOrphanedAt: row?.oldestStaleOrphanedAt ?? null,
    };
  }

  async pruneStaleOrphanedShadowEvaluations(
    beforeIso: string,
    limit: number,
    userId = 1,
  ): Promise<number> {
    await this.init();
    const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
    const ids = this.db
      .select({ id: shadowEvaluations.id })
      .from(shadowEvaluations)
      .where(sql`${shadowEvaluations.userId} = ${userId}
        and ${shadowEvaluations.tradeId} is null
        and ${shadowEvaluations.outcome} is null
        and ${shadowEvaluations.resolvedAt} is null
        and ${shadowEvaluations.entryTime} < ${beforeIso}`)
      .orderBy(asc(shadowEvaluations.id))
      .limit(safeLimit)
      .all()
      .map((row) => row.id);
    if (ids.length === 0) return 0;
    return this.runWithBusyRetry("pruneStaleOrphanedShadowEvaluations", () => {
      const result = this.db
        .delete(shadowEvaluations)
        .where(and(eq(shadowEvaluations.userId, userId), inArray(shadowEvaluations.id, ids)))
        .run();
      return result.changes ?? 0;
    });
  }

  async createShadowEvaluation(evaluation: InsertShadowEvaluation, userId = 1): Promise<ShadowEvaluationRow> {
    await this.init();
    return this.db
      .insert(shadowEvaluations)
      .values({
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
      })
      .returning()
      .get();
  }

  async updateShadowEvaluation(
    id: number,
    updates: Partial<ShadowEvaluationRow>,
    userId = 1,
  ): Promise<ShadowEvaluationRow | undefined> {
    await this.init();
    const existing = this.db
      .select()
      .from(shadowEvaluations)
      .where(sql`${shadowEvaluations.id} = ${id} and ${shadowEvaluations.userId} = ${userId}`)
      .limit(1)
      .get();
    if (!existing) return undefined;
    const merged = { ...existing, ...updates };
    const { id: _rowId, ...data } = merged;
    return this.db
      .update(shadowEvaluations)
      .set(data)
      .where(sql`${shadowEvaluations.id} = ${id} and ${shadowEvaluations.userId} = ${userId}`)
      .returning()
      .get();
  }

  async resolveShadowEvaluationsForTrade(
    tradeId: number,
    resolution: { outcome: "win" | "loss"; pnl: number; resolvedAt: string },
    userId = 1,
  ): Promise<number> {
    await this.init();
    const result = this.db
      .update(shadowEvaluations)
      .set({
        outcome: resolution.outcome,
        pnl: resolution.pnl,
        resolvedAt: resolution.resolvedAt,
      })
      .where(sql`${shadowEvaluations.tradeId} = ${tradeId} and ${shadowEvaluations.userId} = ${userId}`)
      .run();
    return result.changes ?? 0;
  }

  async getMlRuntimeConfig(userId = 1): Promise<MlRuntimeConfigRow> {
    await this.init();
    const row = this.db
      .select()
      .from(mlRuntimeConfig)
      .where(eq(mlRuntimeConfig.userId, userId))
      .limit(1)
      .get();
    if (row) return row;
    const now = new Date().toISOString();
    return this.db
      .insert(mlRuntimeConfig)
      .values({
        userId,
        liveModel: "heuristic-v1",
        shadowModel: "logistic-v1",
        shadowModeEnabled: 1,
        gateMode: "rank",
        mlRole: "sizer",
        promotedAt: null,
        updatedAt: now,
      })
      .returning()
      .get();
  }

  async saveMlRuntimeConfig(config: Partial<InsertMlRuntimeConfig>, userId = 1): Promise<MlRuntimeConfigRow> {
    await this.init();
    const current = await this.getMlRuntimeConfig(userId);
    const merged = {
      ...current,
      ...config,
      userId,
      updatedAt: config.updatedAt ?? new Date().toISOString(),
    };
    return this.db
      .update(mlRuntimeConfig)
      .set({
        liveModel: merged.liveModel,
        shadowModel: merged.shadowModel,
        shadowModeEnabled: merged.shadowModeEnabled,
        gateMode: merged.gateMode,
        mlRole: merged.mlRole,
        promotedAt: merged.promotedAt,
        updatedAt: merged.updatedAt,
      })
      .where(eq(mlRuntimeConfig.userId, userId))
      .returning()
      .get() ?? current;
  }

  async createModelPromotion(promotion: InsertModelPromotion, userId = 1): Promise<ModelPromotionRow> {
    await this.init();
    return this.db
      .insert(modelPromotions)
      .values({
        ...promotion,
        userId,
      })
      .returning()
      .get();
  }

  async getRecentModelPromotions(limit = 20, userId = 1): Promise<ModelPromotionRow[]> {
    await this.init();
    return this.db
      .select()
      .from(modelPromotions)
      .where(eq(modelPromotions.userId, userId))
      .orderBy(desc(modelPromotions.promotedAt), desc(modelPromotions.id))
      .limit(Math.max(1, Math.min(100, Math.floor(limit))))
      .all();
  }

  async getUserTuningConfig(userId = 1): Promise<UserTuningConfigRow | null> {
    await this.init();
    return (
      this.db
        .select()
        .from(userTuningConfig)
        .where(eq(userTuningConfig.userId, userId))
        .limit(1)
        .get() ?? null
    );
  }

  async saveUserTuningConfig(settingsJson: string, userId = 1): Promise<UserTuningConfigRow> {
    await this.init();
    const now = new Date().toISOString();
    return this.db
      .insert(userTuningConfig)
      .values({
        userId,
        settingsJson,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: userTuningConfig.userId,
        set: {
          settingsJson,
          updatedAt: now,
        },
      })
      .returning()
      .get();
  }

  async clearUserTuningConfig(userId = 1): Promise<void> {
    await this.init();
    this.db.delete(userTuningConfig).where(eq(userTuningConfig.userId, userId)).run();
  }

  async getCircuitBreakerState(date: string, userId = 1): Promise<CircuitBreakerStateRow | null> {
    await this.init();
    return (
      this.db
        .select()
        .from(circuitBreakerState)
        .where(sql`${circuitBreakerState.date} = ${date} and ${circuitBreakerState.userId} = ${userId}`)
        .orderBy(desc(circuitBreakerState.updatedAt), desc(circuitBreakerState.id))
        .limit(1)
        .get() ?? null
    );
  }

  async upsertCircuitBreakerState(
    state: Partial<InsertCircuitBreakerState> & { date: string },
    userId = 1,
  ): Promise<CircuitBreakerStateRow> {
    await this.init();
    const existing = await this.getCircuitBreakerState(state.date, userId);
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
        .where(sql`${circuitBreakerState.id} = ${id} and ${circuitBreakerState.userId} = ${userId}`)
        .returning()
        .get();
    }

    return this.db
      .insert(circuitBreakerState)
      .values({
        userId,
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
        manualResetsToday: state.manualResetsToday ?? 0,
        updatedAt: state.updatedAt ?? new Date().toISOString(),
      })
      .returning()
      .get();
  }

  async checkpointWal(): Promise<void> {
    await this.init();
    await this.runWithBusyRetry("checkpointWal", () => {
      this.sqlite.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get();
    });
  }

  async incrementCircuitBreakerBlockedTrades(date: string, userId = 1): Promise<CircuitBreakerStateRow> {
    await this.init();
    const existing = await this.getCircuitBreakerState(date, userId);
    return this.upsertCircuitBreakerState({
      date,
      status: existing?.status ?? "active",
      tradesBlockedToday: (existing?.tradesBlockedToday ?? 0) + 1,
    }, userId);
  }

  async markDeferredLiquidation(symbol: string, reason: string, userId = 1): Promise<DeferredLiquidationRow> {
    await this.init();
    const now = new Date().toISOString();
    const existing = this.db
      .select()
      .from(deferredLiquidations)
      .where(sql`${deferredLiquidations.symbol} = ${symbol} and ${deferredLiquidations.userId} = ${userId}`)
      .limit(1)
      .get();
    if (existing) {
      return this.db
        .update(deferredLiquidations)
        .set({
          reason,
          updatedAt: now,
        })
        .where(sql`${deferredLiquidations.id} = ${existing.id} and ${deferredLiquidations.userId} = ${userId}`)
        .returning()
        .get();
    }

    return this.db
      .insert(deferredLiquidations)
      .values({
        userId,
        symbol,
        reason,
        requestedAt: now,
        updatedAt: now,
      })
      .returning()
      .get();
  }

  async getDeferredLiquidations(userId = 1): Promise<DeferredLiquidationRow[]> {
    await this.init();
    return this.db
      .select()
      .from(deferredLiquidations)
      .where(eq(deferredLiquidations.userId, userId))
      .orderBy(asc(deferredLiquidations.requestedAt), asc(deferredLiquidations.id))
      .all();
  }

  async clearDeferredLiquidation(symbol: string, userId = 1): Promise<void> {
    await this.init();
    this.db.delete(deferredLiquidations).where(sql`${deferredLiquidations.symbol} = ${symbol} and ${deferredLiquidations.userId} = ${userId}`).run();
  }

  async logWeightRecommendationAction(
    entry: InsertWeightRecommendationLog,
    userId = 1,
  ): Promise<WeightRecommendationLogRow> {
    await this.init();
    return this.db
      .insert(weightRecommendationLog)
      .values({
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
      })
      .returning()
      .get();
  }

  async getWeightRecommendationLogSince(sinceIso: string, userId = 1): Promise<WeightRecommendationLogRow[]> {
    await this.init();
    const rows = this.db
      .select()
      .from(weightRecommendationLog)
      .where(eq(weightRecommendationLog.userId, userId))
      .orderBy(desc(weightRecommendationLog.actionAt), desc(weightRecommendationLog.generatedAt), desc(weightRecommendationLog.id))
      .all();
    const sinceMs = new Date(sinceIso).getTime();
    return rows.filter((row) => {
      const rowMs = new Date(row.actionAt ?? row.generatedAt).getTime();
      return Number.isFinite(rowMs) && rowMs >= sinceMs;
    });
  }

  // ============================================================
  // STRATEGY ALLOCATION HISTORY
  // ============================================================

  async saveStrategyAllocationHistory(
    userId: number,
    entry: Omit<InsertStrategyAllocationHistory, "userId">,
  ): Promise<StrategyAllocationHistoryRow> {
    await this.init();
    return this.db
      .insert(strategyAllocationHistory)
      .values({
        userId,
        timestamp: entry.timestamp,
        regime: entry.regime,
        volatility: entry.volatility,
        trend: entry.trend,
        allocationJson: entry.allocationJson,
        rationale: entry.rationale ?? null,
        confidence: entry.confidence,
        sampleSize: entry.sampleSize,
      })
      .returning()
      .get();
  }

  async getLatestStrategyAllocationHistory(userId: number): Promise<StrategyAllocationHistoryRow | null> {
    await this.init();
    const row = this.db
      .select()
      .from(strategyAllocationHistory)
      .where(eq(strategyAllocationHistory.userId, userId))
      .orderBy(desc(strategyAllocationHistory.timestamp), desc(strategyAllocationHistory.id))
      .limit(1)
      .get();
    return row ?? null;
  }

  async getStrategyAllocationHistory(
    userId: number,
    options?: { limit?: number; regime?: string },
  ): Promise<StrategyAllocationHistoryRow[]> {
    await this.init();
    const conditions = [eq(strategyAllocationHistory.userId, userId)];

    if (options?.regime) {
      conditions.push(eq(strategyAllocationHistory.regime, options.regime));
    }

    const query = this.db
      .select()
      .from(strategyAllocationHistory)
      .where(and(...conditions))
      .orderBy(desc(strategyAllocationHistory.timestamp), desc(strategyAllocationHistory.id));

    if (options?.limit) {
      query.limit(options.limit);
    }

    return query.all();
  }

  // ============================================================
  // ENSEMBLE PREDICTIONS
  // ============================================================

  async saveEnsemblePrediction(
    userId: number,
    entry: Omit<InsertEnsemblePrediction, "userId">,
  ): Promise<EnsemblePredictionRow> {
    await this.init();
    return this.db
      .insert(ensemblePredictions)
      .values({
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
      })
      .returning()
      .get();
  }

  async getEnsemblePredictions(
    userId: number,
    options?: { symbol?: string; strategy?: string; direction?: string; limit?: number },
  ): Promise<EnsemblePredictionRow[]> {
    await this.init();
    const conditions = [eq(ensemblePredictions.userId, userId)];

    if (options?.symbol) {
      conditions.push(eq(ensemblePredictions.symbol, options.symbol));
    }
    if (options?.strategy) {
      conditions.push(eq(ensemblePredictions.strategy, options.strategy));
    }
    if (options?.direction) {
      conditions.push(eq(ensemblePredictions.direction, options.direction));
    }

    const query = this.db
      .select()
      .from(ensemblePredictions)
      .where(and(...conditions))
      .orderBy(desc(ensemblePredictions.timestamp), desc(ensemblePredictions.id));

    if (options?.limit) {
      query.limit(options.limit);
    }

    return query.all();
  }

  async updateEnsemblePrediction(
    id: number,
    updates: Partial<Omit<InsertEnsemblePrediction, "userId">>,
    userId = 1,
  ): Promise<void> {
    await this.init();
    this.db
      .update(ensemblePredictions)
      .set(updates)
      .where(sql`${ensemblePredictions.id} = ${id} and ${ensemblePredictions.userId} = ${userId}`)
      .run();
  }

  async resolveEnsemblePrediction(
    id: number,
    resolution: { outcome: "win" | "loss"; pnl: number; resolvedAt: string },
    userId = 1,
  ): Promise<void> {
    await this.init();
    this.db
      .update(ensemblePredictions)
      .set({
        outcome: resolution.outcome,
        pnl: resolution.pnl,
        resolvedAt: resolution.resolvedAt,
      })
      .where(sql`${ensemblePredictions.id} = ${id} and ${ensemblePredictions.userId} = ${userId}`)
      .run();
  }

  // ============================================================
  // MODEL PERFORMANCE HISTORY
  // ============================================================

  async saveModelPerformanceHistory(
    userId: number,
    entry: Omit<InsertModelPerformanceHistory, "userId">,
  ): Promise<ModelPerformanceHistoryRow> {
    await this.init();
    return this.db
      .insert(modelPerformanceHistory)
      .values({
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
      })
      .returning()
      .get();
  }

  async getModelPerformanceHistory(
    userId: number,
    options?: { modelId?: string; regime?: string; limit?: number },
  ): Promise<ModelPerformanceHistoryRow[]> {
    await this.init();
    const conditions = [eq(modelPerformanceHistory.userId, userId)];

    if (options?.modelId) {
      conditions.push(eq(modelPerformanceHistory.modelId, options.modelId));
    }
    if (options?.regime) {
      conditions.push(eq(modelPerformanceHistory.regime, options.regime));
    }

    const query = this.db
      .select()
      .from(modelPerformanceHistory)
      .where(and(...conditions))
      .orderBy(desc(modelPerformanceHistory.timestamp), desc(modelPerformanceHistory.id));

    if (options?.limit) {
      query.limit(options.limit);
    }

    return query.all();
  }

  async getLatestModelPerformanceHistory(
    userId: number,
    modelId: string,
  ): Promise<ModelPerformanceHistoryRow | null> {
    await this.init();
    const row = this.db
      .select()
      .from(modelPerformanceHistory)
      .where(sql`${modelPerformanceHistory.userId} = ${userId} and ${modelPerformanceHistory.modelId} = ${modelId}`)
      .orderBy(desc(modelPerformanceHistory.timestamp), desc(modelPerformanceHistory.id))
      .limit(1)
      .get();
    return row ?? null;
  }

  // ============================================================
  // STRATEGY HEALTH METRICS
  // ============================================================

  async saveStrategyHealthMetrics(
    userId: number,
    entry: Omit<InsertStrategyHealthMetrics, "userId">,
  ): Promise<StrategyHealthMetricsRow> {
    await this.init();
    return this.db
      .insert(strategyHealthMetrics)
      .values({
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
      })
      .returning()
      .get();
  }

  async getStrategyHealthMetrics(
    userId: number,
    options?: { strategy?: string; limit?: number },
  ): Promise<StrategyHealthMetricsRow[]> {
    await this.init();
    const conditions = [eq(strategyHealthMetrics.userId, userId)];

    if (options?.strategy) {
      conditions.push(eq(strategyHealthMetrics.strategy, options.strategy));
    }

    const query = this.db
      .select()
      .from(strategyHealthMetrics)
      .where(and(...conditions))
      .orderBy(desc(strategyHealthMetrics.timestamp), desc(strategyHealthMetrics.id));

    if (options?.limit) {
      query.limit(options.limit);
    }

    return query.all();
  }

  async getLatestStrategyHealthMetrics(
    userId: number,
    strategy: string,
  ): Promise<StrategyHealthMetricsRow | null> {
    await this.init();
    const row = this.db
      .select()
      .from(strategyHealthMetrics)
      .where(sql`${strategyHealthMetrics.userId} = ${userId} and ${strategyHealthMetrics.strategy} = ${strategy}`)
      .orderBy(desc(strategyHealthMetrics.timestamp), desc(strategyHealthMetrics.id))
      .limit(1)
      .get();
    return row ?? null;
  }

  async upsertExternalBrokerPosition(
    userId: number,
    entry: Omit<InsertExternalBrokerPosition, "userId">,
  ): Promise<ExternalBrokerPositionRow> {
    await this.init();
    const existing = this.db
      .select()
      .from(externalBrokerPositions)
      .where(and(
        eq(externalBrokerPositions.userId, userId),
        eq(externalBrokerPositions.symbol, entry.symbol),
        sql`${externalBrokerPositions.resolvedAt} is null`,
      ))
      .orderBy(desc(externalBrokerPositions.id))
      .limit(1)
      .get();
    if (existing) {
      return this.db
        .update(externalBrokerPositions)
        .set({ ...entry, userId, createdAt: existing.createdAt })
        .where(eq(externalBrokerPositions.id, existing.id))
        .returning()
        .get();
    }
    return this.db.insert(externalBrokerPositions).values({ ...entry, userId }).returning().get();
  }

  async getActiveExternalBrokerPositions(userId: number): Promise<ExternalBrokerPositionRow[]> {
    await this.init();
    return this.db
      .select()
      .from(externalBrokerPositions)
      .where(and(eq(externalBrokerPositions.userId, userId), sql`${externalBrokerPositions.resolvedAt} is null`))
      .orderBy(asc(externalBrokerPositions.symbol))
      .all();
  }

  async resolveExternalBrokerPosition(userId: number, symbol: string, resolvedAt: string): Promise<void> {
    await this.init();
    this.db
      .update(externalBrokerPositions)
      .set({ resolvedAt, updatedAt: resolvedAt })
      .where(and(
        eq(externalBrokerPositions.userId, userId),
        eq(externalBrokerPositions.symbol, symbol),
        sql`${externalBrokerPositions.resolvedAt} is null`,
      ))
      .run();
  }

  async saveStrategyEvaluation(
    userId: number,
    entry: Omit<InsertStrategyEvaluation, "userId">,
  ): Promise<StrategyEvaluationRow> {
    await this.init();
    return this.db.insert(strategyEvaluations).values({
      ...entry,
      userId,
      type: entry.type ?? "performance",
    }).returning().get();
  }

  async getStrategyEvaluations(
    userId: number,
    options?: { strategy?: string; type?: string; limit?: number },
  ): Promise<StrategyEvaluationRow[]> {
    await this.init();
    const conditions = [eq(strategyEvaluations.userId, userId)];
    if (options?.strategy) conditions.push(eq(strategyEvaluations.strategy, options.strategy));
    if (options?.type) conditions.push(eq(strategyEvaluations.type, options.type));
    const rows = this.db
      .select()
      .from(strategyEvaluations)
      .where(and(...conditions))
      .orderBy(desc(strategyEvaluations.evaluatedAt), desc(strategyEvaluations.id))
      .all();
    return options?.limit ? rows.slice(0, options.limit) : rows;
  }

  async upsertStrategyResearchStatus(
    userId: number,
    entry: Omit<InsertStrategyResearchStatus, "userId">,
  ): Promise<StrategyResearchStatusRow> {
    await this.init();
    return this.db
      .insert(strategyResearchStatus)
      .values({
        ...entry,
        userId,
        dataRequirements: entry.dataRequirements ?? "[]",
      })
      .onConflictDoUpdate({
        target: [strategyResearchStatus.userId, strategyResearchStatus.strategyName],
        set: {
          status: entry.status,
          lastBacktestId: entry.lastBacktestId ?? null,
          lastWalkforwardId: entry.lastWalkforwardId ?? null,
          lastTournamentId: entry.lastTournamentId ?? null,
          paperActivationId: entry.paperActivationId ?? null,
          blockingReason: entry.blockingReason ?? null,
          dataRequirements: entry.dataRequirements ?? "[]",
          updatedAt: entry.updatedAt,
        },
      })
      .returning()
      .get();
  }

  async getStrategyResearchStatus(
    userId: number,
    strategyName: string,
  ): Promise<StrategyResearchStatusRow | null> {
    await this.init();
    const row = this.db
      .select()
      .from(strategyResearchStatus)
      .where(and(eq(strategyResearchStatus.userId, userId), eq(strategyResearchStatus.strategyName, strategyName)))
      .limit(1)
      .get();
    return row ?? null;
  }

  async listStrategyResearchStatuses(userId: number): Promise<StrategyResearchStatusRow[]> {
    await this.init();
    return this.db
      .select()
      .from(strategyResearchStatus)
      .where(eq(strategyResearchStatus.userId, userId))
      .orderBy(asc(strategyResearchStatus.strategyName))
      .all();
  }

  async logSignalGateRecommendationAction(
    userId: number,
    entry: Omit<InsertSignalGateRecommendationAction, "userId">,
  ): Promise<SignalGateRecommendationActionRow> {
    await this.init();
    return this.db
      .insert(signalGateRecommendationActions)
      .values({
        ...entry,
        userId,
      })
      .returning()
      .get();
  }

  async listSignalGateRecommendationActions(
    userId: number,
    options?: { recommendationId?: string; limit?: number; sinceIso?: string },
  ): Promise<SignalGateRecommendationActionRow[]> {
    await this.init();
    const clauses = [eq(signalGateRecommendationActions.userId, userId)];
    if (options?.recommendationId) {
      clauses.push(eq(signalGateRecommendationActions.recommendationId, options.recommendationId));
    }
    if (options?.sinceIso) {
      clauses.push(sql`${signalGateRecommendationActions.actionAt} >= ${options.sinceIso}`);
    }
    const rows = this.db
      .select()
      .from(signalGateRecommendationActions)
      .where(and(...clauses))
      .orderBy(desc(signalGateRecommendationActions.actionAt), desc(signalGateRecommendationActions.id))
      .all();
    return options?.limit ? rows.slice(0, options.limit) : rows;
  }

  // ============================================================
  // PORTFOLIO OPTIMIZATION HISTORY
  // ============================================================

  async savePortfolioOptimizationHistory(
    userId: number,
    entry: Omit<InsertPortfolioOptimizationHistory, "userId">,
  ): Promise<PortfolioOptimizationHistoryRow> {
    await this.init();
    return this.db
      .insert(portfolioOptimizationHistory)
      .values({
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
      })
      .returning()
      .get();
  }

  async getPortfolioOptimizationHistory(
    userId: number,
    options?: { method?: string; limit?: number },
  ): Promise<PortfolioOptimizationHistoryRow[]> {
    await this.init();
    const conditions = [eq(portfolioOptimizationHistory.userId, userId)];

    if (options?.method) {
      conditions.push(eq(portfolioOptimizationHistory.method, options.method));
    }

    const query = this.db
      .select()
      .from(portfolioOptimizationHistory)
      .where(and(...conditions))
      .orderBy(desc(portfolioOptimizationHistory.timestamp), desc(portfolioOptimizationHistory.id));

    if (options?.limit) {
      query.limit(options.limit);
    }

    return query.all();
  }

  async getLatestPortfolioOptimizationHistory(
    userId: number,
  ): Promise<PortfolioOptimizationHistoryRow | null> {
    await this.init();
    const row = this.db
      .select()
      .from(portfolioOptimizationHistory)
      .where(eq(portfolioOptimizationHistory.userId, userId))
      .orderBy(desc(portfolioOptimizationHistory.timestamp), desc(portfolioOptimizationHistory.id))
      .limit(1)
      .get();
    return row ?? null;
  }

  // ============================================================
  // TRADE RATIONALE
  // ============================================================

  async saveTradeRationale(
    userId: number,
    entry: Omit<InsertTradeRationale, "userId">,
  ): Promise<TradeRationaleRow> {
    await this.init();
    return this.db
      .insert(tradeRationale)
      .values({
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
      })
      .returning()
      .get();
  }

  async getTradeRationale(
    userId: number,
    options?: { tradeId?: number; symbol?: string; limit?: number },
  ): Promise<TradeRationaleRow[]> {
    await this.init();
    const conditions = [eq(tradeRationale.userId, userId)];

    if (options?.tradeId) {
      conditions.push(eq(tradeRationale.tradeId, options.tradeId));
    }
    if (options?.symbol) {
      conditions.push(eq(tradeRationale.symbol, options.symbol));
    }

    const query = this.db
      .select()
      .from(tradeRationale)
      .where(and(...conditions))
      .orderBy(desc(tradeRationale.timestamp), desc(tradeRationale.id));

    if (options?.limit) {
      query.limit(options.limit);
    }

    return query.all();
  }

  async getTradeRationaleByTradeId(userId: number, tradeId: number): Promise<TradeRationaleRow | null> {
    await this.init();
    const row = this.db
      .select()
      .from(tradeRationale)
      .where(sql`${tradeRationale.userId} = ${userId} and ${tradeRationale.tradeId} = ${tradeId}`)
      .limit(1)
      .get();
    return row ?? null;
  }

  // ============================================================
  // REGIME TRANSITION EVENTS
  // ============================================================

  async saveRegimeTransitionEvent(
    userId: number,
    entry: Omit<InsertRegimeTransitionEvent, "userId">,
  ): Promise<RegimeTransitionEventRow> {
    await this.init();
    return this.db
      .insert(regimeTransitionEvents)
      .values({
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
      })
      .returning()
      .get();
  }

  async getRegimeTransitionEvents(
    userId: number,
    options?: { limit?: number },
  ): Promise<RegimeTransitionEventRow[]> {
    await this.init();
    const query = this.db
      .select()
      .from(regimeTransitionEvents)
      .where(eq(regimeTransitionEvents.userId, userId))
      .orderBy(desc(regimeTransitionEvents.timestamp), desc(regimeTransitionEvents.id));

    if (options?.limit) {
      query.limit(options.limit);
    }

    return query.all();
  }

  async getLatestRegimeTransitionEvent(userId: number): Promise<RegimeTransitionEventRow | null> {
    await this.init();
    const row = this.db
      .select()
      .from(regimeTransitionEvents)
      .where(eq(regimeTransitionEvents.userId, userId))
      .orderBy(desc(regimeTransitionEvents.timestamp), desc(regimeTransitionEvents.id))
      .limit(1)
      .get();
    return row ?? null;
  }

  // ============================================================
  // PAPER STRATEGY ACTIVATIONS
  // ============================================================

  async savePaperStrategyActivation(
    userId: number,
    entry: Omit<InsertPaperStrategyActivation, "userId">,
  ): Promise<PaperStrategyActivationRow> {
    await this.init();
    return this.db
      .insert(paperStrategyActivations)
      .values({
        userId,
        sourceTournamentRunId: entry.sourceTournamentRunId,
        sourceBacktestRunId: entry.sourceBacktestRunId,
        strategy: entry.strategy,
        status: entry.status,
        activatedAt: entry.activatedAt,
        updatedAt: entry.updatedAt,
        pausedAt: entry.pausedAt ?? null,
        stoppedAt: entry.stoppedAt ?? null,
        activationRationale: entry.activationRationale,
        configSnapshotJson: entry.configSnapshotJson,
        promotionGateSnapshotJson: entry.promotionGateSnapshotJson,
        latestValidationStatus: entry.latestValidationStatus,
        notes: entry.notes ?? null,
      })
      .returning()
      .get();
  }

  async getPaperStrategyActivations(
    userId: number,
    options?: { status?: string; limit?: number },
  ): Promise<PaperStrategyActivationRow[]> {
    await this.init();
    const conditions = [eq(paperStrategyActivations.userId, userId)];
    if (options?.status) {
      conditions.push(eq(paperStrategyActivations.status, options.status));
    }

    const limit = Math.max(1, options?.limit ?? 50);
    return this.db
      .select()
      .from(paperStrategyActivations)
      .where(and(...conditions))
      .orderBy(
        desc(paperStrategyActivations.activatedAt),
        desc(paperStrategyActivations.id),
      )
      .limit(limit)
      .all();
  }

  async getPaperStrategyActivation(
    userId: number,
    strategy: string,
  ): Promise<PaperStrategyActivationRow | null> {
    await this.init();
    const row = this.db
      .select()
      .from(paperStrategyActivations)
      .where(
        and(
          eq(paperStrategyActivations.userId, userId),
          eq(paperStrategyActivations.strategy, strategy),
        ),
      )
      .orderBy(desc(paperStrategyActivations.activatedAt), desc(paperStrategyActivations.id))
      .limit(1)
      .get();
    return row ?? null;
  }

  async updatePaperStrategyActivation(
    id: number,
    updates: Partial<PaperStrategyActivationRow>,
    userId: number,
  ): Promise<PaperStrategyActivationRow | undefined> {
    await this.init();
    const row = this.db
      .update(paperStrategyActivations)
      .set(updates)
      .where(
        and(
          eq(paperStrategyActivations.id, id),
          eq(paperStrategyActivations.userId, userId),
        ),
      )
      .returning()
      .get();
    return row;
  }

  async deletePaperStrategyActivation(id: number, userId: number): Promise<boolean> {
    await this.init();
    const result = this.sqlite
      .prepare("DELETE FROM paper_strategy_activations WHERE id = ? AND user_id = ?")
      .run(id, userId);
    return result.changes > 0;
  }

  async savePaperValidationReport(
    userId: number,
    report: Omit<InsertPaperValidationReport, "userId">,
  ): Promise<PaperValidationReportRow> {
    await this.init();
    return this.db
      .insert(paperValidationReports)
      .values({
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
      })
      .returning()
      .get();
  }

  async listPaperValidationReports(
    userId: number,
    options?: { activationId?: number; status?: string; limit?: number },
  ): Promise<PaperValidationReportRow[]> {
    await this.init();
    const conditions = [eq(paperValidationReports.userId, userId)];
    if (options?.activationId != null) {
      conditions.push(eq(paperValidationReports.activationId, options.activationId));
    }
    if (options?.status) {
      conditions.push(eq(paperValidationReports.status, options.status));
    }
    return this.db
      .select()
      .from(paperValidationReports)
      .where(and(...conditions))
      .orderBy(desc(paperValidationReports.generatedAt), desc(paperValidationReports.id))
      .limit(Math.max(1, options?.limit ?? 50))
      .all();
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
    await this.init();
    const uniqueIds = (values?: number[]) => Array.from(new Set(values ?? [])).filter((id) => Number.isInteger(id));
    const deleteByIds = (tableName: string, values?: number[]): number => {
      const selected = uniqueIds(values);
      if (selected.length === 0) return 0;
      const placeholders = selected.map(() => "?").join(",");
      const result = this.sqlite
        .prepare(`DELETE FROM ${tableName} WHERE user_id = ? AND id IN (${placeholders})`)
        .run(userId, ...selected);
      return result.changes;
    };

    const sweepRunIds = uniqueIds(ids.strategySweepRunIds);
    const explicitVariantIds = uniqueIds(ids.strategySweepVariantIds);
    const variantIdsForRuns =
      sweepRunIds.length === 0
        ? []
        : this.sqlite
            .prepare(
              `SELECT id FROM strategy_sweep_variants WHERE user_id = ? AND sweep_run_id IN (${sweepRunIds.map(() => "?").join(",")})`,
            )
            .all(userId, ...sweepRunIds)
            .map((row: any) => Number(row.id))
            .filter((id: number) => Number.isInteger(id));

    const strategySweepVariants = deleteByIds("strategy_sweep_variants", [
      ...explicitVariantIds,
      ...variantIdsForRuns,
    ]);

    return {
      portfolioOptimizationHistory: deleteByIds("portfolio_optimization_history", ids.portfolioOptimizationHistoryIds),
      paperValidationReports: deleteByIds("paper_validation_reports", ids.paperValidationReportIds),
      executionCostProfiles: deleteByIds("execution_cost_profiles", ids.executionCostProfileIds),
      paperOrderTelemetry: deleteByIds("paper_order_telemetry", ids.paperOrderTelemetryIds),
      strategySweepRuns: deleteByIds("strategy_sweep_runs", sweepRunIds),
      strategySweepVariants,
      strategyTournamentRuns: deleteByIds("strategy_tournament_runs", ids.strategyTournamentRunIds),
    };
  }

  // ============================================================
  // HELPER METHODS
  // ============================================================

  async getTradesByUser(userId: number, days?: number): Promise<Trade[]> {
    await this.init();
    const conditions = [eq(trades.userId, userId)];

    if (days) {
      const cutoffDate = new Date();
      cutoffDate.setDate(cutoffDate.getDate() - days);
      const cutoffIso = cutoffDate.toISOString();
      conditions.push(sql`${trades.timestamp} >= ${cutoffIso}`);
    }

    const query = this.db
      .select()
      .from(trades)
      .where(and(...conditions))
      .orderBy(desc(trades.timestamp), desc(trades.id));

    return query.all();
  }
}
