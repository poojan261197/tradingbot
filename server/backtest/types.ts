export type BacktestStrategy =
  | "momentum"
  | "mean_reversion"
  | "mean_reversion_long"
  | "sentiment"
  | "options"
  | "rayner_rsi_pullback"
  | "relative_strength_rotation"
  | "opening_range_breakout"
  | "vix_mean_reversion"
  | "trend_following_pullback"
  | "qqe_ssl_hybrid"
  | "ibs_mean_reversion"
  | "rsi2_mean_reversion"
  | "cumulative_rsi2_mean_reversion"
  | "connors_3day_low"
  | "month_turn_spy";
export type BacktestRegimeType = "trending" | "ranging" | "uncertain";
export type BacktestRegimeTrend = "bullish" | "bearish" | "sideways";
export type BacktestRegimeVolatility = "high" | "normal" | "low";
export type BacktestRunKind = "backtest" | "walk_forward";
export type BacktestRunStatus = "queued" | "running" | "completed" | "failed";
export type BacktestTradeSide = "long" | "short";
export type BacktestTradeOutcome = "win" | "loss";
export type BacktestTrainingQuality = "high" | "medium" | "low";

export interface HistoricalDataset {
  symbol: string;
  assetType: "stock" | "crypto";
  bars: HistoricalBar[];
  intradayBars: HistoricalBar[];
  fetchedAt: string;
}

export interface HistoricalBar {
  t: string;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  n: number;
  vw: number;
}

export interface BacktestConfig {
  symbols: string[];
  startDate: string;
  endDate: string;
  strategies: BacktestStrategy[];
  useLatestModel?: boolean;
  mlThreshold?: number;
  strategyMlThresholds?: Partial<Record<BacktestStrategy, number>>;
  minSignalStrength?: number;
  slippagePct: number;
  commissionPerTrade: number;
  executionCostModel?: "static" | "paper_calibrated" | "static_fallback";
  executionCostModelRequested?: "static" | "paper_calibrated";
  executionCostModelSource?: "static" | "paper" | "paper_order_telemetry" | "paper_trade_inference";
  executionCostSlippageBps?: number;
  executionCostProfileId?: number | null;
  executionCostSampleSize?: number;
  executionCostFallbackReason?: string | null;
  initialCapital: number;
  maxOpenTrades: number;
  stopLossPct: number;
  takeProfitPct: number;
  marketHoursOnly?: boolean;
  avoidOpenCloseMinutes?: number;
  stockEntryCutoffHourEt?: number;
  stockEntryCutoffMinuteEt?: number;
  minBarDollarVolume?: number;
  minAverageDailyDollarVolume?: number;
  maxParticipationPct?: number;
  volumeSlippageFactor?: number;
  excludeHighVolatilityRegimes?: boolean;
  excludeBearishRegimes?: boolean;
  allowedRegimeTypes?: BacktestRegimeType[];
  allowedRegimeTrends?: BacktestRegimeTrend[];
  allowedRegimeVolatilities?: BacktestRegimeVolatility[];
  meanReversionOnlyRanging?: boolean;
  raynerEntryRsi?: number;
  raynerExitRsi?: number;
  raynerMaxHoldDays?: number;
  relativeStrengthLookbackDays?: number;
  relativeStrengthRankPercentile?: number;
  relativeStrengthMaxFiveDayRunupPct?: number;
  relativeStrengthMarketFilter?: "spy_above_20ma" | "spy_above_50ma";
  relativeStrengthMaxHoldDays?: number;
  openingRangeVolumeMultiplier?: number;
  openingRangeMaxWidthPct?: number;
  openingRangeTargetMultiple?: number;
  openingRangeRiskPerTradePct?: number;
  vixRise3dPctMin?: number;
  vixLevelMin?: number;
  vixStopRisePct?: number;
  vixMaxHoldDays?: number;
  vixMaxAccountPct?: number;
  trendAdxMin?: number;
  trendPullbackLookbackDays?: number;
  trendMaxHoldDays?: number;
  trendRiskPerTradePct?: number;
  trendRewardRisk?: number;
  hybridAtrStopMultiple?: number;
  hybridMaxHoldDays?: number;
  hybridRiskPerTradePct?: number;
  hybridTimeframe?: "1Day" | "5Min" | "1Min";
  hybridEntryOnSignalEdge?: boolean;
  meanReversionEmergencyStopPct?: number;
  meanReversionMaxHoldDays?: number;
  meanReversionRiskPerTradePct?: number;
  ibsEntryThreshold?: number;
  ibsExitThreshold?: number;
  trendExitOnIbs?: boolean;
  /** Use ATR-based dynamic exits instead of fixed pct stop/take. Default false. */
  useAtrExits?: boolean;
  /** ATR lookback in daily bars for stop/take sizing. Default 14. */
  atrLookback?: number;
  /** Stop = atrStopMultiplier × ATR below entry. Default 1.5. */
  atrStopMultiplier?: number;
  /** Take = atrTpMultiplier × ATR above entry. Default 3.0. */
  atrTpMultiplier?: number;
  /** Minimum stop distance as fraction of price when ATR is unavailable. Default = stopLossPct. */
  atrMinStopPct?: number;
  /** data_collection: loosens gates to generate training rows; production: normal gating. */
  purpose?: "production" | "data_collection";
}

export interface WalkForwardFoldModelSummary {
  status: "trained" | "not_ready";
  sampleSize: number;
  trainSampleCount: number;
  holdoutSampleCount: number;
  holdoutAuc: number | null;
  holdoutBrier: number | null;
  deploymentReady: boolean;
  note?: string;
}

export interface StrategyBacktestSummary {
  tradeCount: number;
  winRate: number;
  totalNetPnL: number;
  expectancy: number;
  profitFactor: number;
}

export interface RegimeBacktestSummary extends StrategyBacktestSummary {}

export interface SymbolBacktestSummary extends StrategyBacktestSummary {}

export interface ExitReasonBacktestSummary {
  tradeCount: number;
  totalNetPnL: number;
  winRate: number;
  expectancy: number;
  avgHoldBars: number;
}

export interface HourBacktestSummary {
  hour: number;
  tradeCount: number;
  totalNetPnL: number;
  winRate: number;
  expectancy: number;
}

export interface MonthlyBacktestSummary {
  month: string;
  tradeCount: number;
  totalNetPnL: number;
  winRate: number;
  expectancy: number;
}

export interface BacktestTrade {
  symbol: string;
  assetType: "stock" | "crypto";
  strategy: BacktestStrategy;
  entryDate: string;
  exitDate: string;
  entryPrice: number;
  exitPrice: number;
  side: BacktestTradeSide;
  quantity: number;
  grossPnL: number;
  slippage: number;
  commission: number;
  netPnL: number;
  holdBars: number;
  regime: string;
  mlFeatures: Record<string, number>;
  mlProbability: number;
  outcome: BacktestTradeOutcome;
  exitReason: "stop_loss" | "take_profit" | "end_of_day" | "end_of_range";
}

export interface BacktestResultSummary {
  totalTrades: number;
  winRate: number;
  totalNetPnL: number;
  expectancy: number;
  profitFactor: number;
  maxDrawdown: number;
  maxDrawdownPct: number;
  sharpeRatio: number;
  byStrategy: Record<string, StrategyBacktestSummary>;
  byRegime: Record<string, RegimeBacktestSummary>;
  byMonth: Record<string, MonthlyBacktestSummary>;
  bySymbol: Record<string, SymbolBacktestSummary>;
  byExitReason: Record<string, ExitReasonBacktestSummary>;
  byHour: Record<string, HourBacktestSummary>;
}

export interface BacktestResult {
  kind: "backtest";
  generatedAt: string;
  config: BacktestConfig;
  trades: BacktestTrade[];
  summary: BacktestResultSummary;
  equityCurve: Array<{
    timestamp: string;
    equity: number;
    drawdownPct: number;
  }>;
  /**
   * Optional per-strategy daily marked-to-market NAV. Every curve must include
   * idle cash and open-position marks on the same session calendar used by the
   * declared benchmark. Tournament promotion fails closed when this evidence
   * is absent; realized trade returns are not a comparable Sharpe input.
   */
  strategyEquityCurves?: Record<string, Array<{
    timestamp: string;
    equity: number;
  }>>;
  notes: string[];
}

export interface WalkForwardConfig {
  totalStartDate: string;
  totalEndDate: string;
  trainWindowDays: number;
  testWindowDays: number;
  stepDays: number;
}

export interface WalkForwardFold {
  foldNumber: number;
  trainStart: string;
  trainEnd: string;
  testStart: string;
  testEnd: string;
  trainTrades: BacktestTrade[];
  testTrades: BacktestTrade[];
  testResult: BacktestResult;
  modelTrainedOn: number;
  foldModel: WalkForwardFoldModelSummary;
}

export interface WalkForwardReport {
  kind: "walk_forward";
  generatedAt: string;
  config: BacktestConfig;
  walkForwardConfig: WalkForwardConfig;
  folds: WalkForwardFold[];
  aggregateTestResult: BacktestResult;
  consistency: {
    positiveFolds: number;
    totalFolds: number;
    avgTestExpectancy: number;
    worstFoldPnL: number;
    bestFoldPnL: number;
    stdDevExpectancy: number;
  };
  notes: string[];
}

export interface BacktestRunProgress {
  phase: "fetching_history" | "replaying" | "saving" | "completed" | "failed";
  currentSymbol?: string | null;
  currentDate?: string | null;
  symbolsProcessed: number;
  totalSymbols: number;
  tradesGenerated: number;
  progressPct: number;
  message?: string;
}

export interface LiveReadinessReport {
  ready: boolean;
  gates: Array<{
    name: string;
    passed: boolean;
    current: number | string;
    required: number | string;
    description: string;
  }>;
  blockers: string[];
  recommendations: string[];
  weeksSinceLastProfitableWalkForward: number | null;
  lastProfitableWalkForwardAt: string | null;
}

export interface GenerateTrainingDataOptions {
  source: "backtest";
  markAsBackfill: boolean;
  minHoldBars: number;
  qualityThreshold: BacktestTrainingQuality;
}
