export type BacktestStrategy = "momentum" | "mean_reversion" | "sentiment" | "options";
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
}

export interface GenerateTrainingDataOptions {
  source: "backtest";
  markAsBackfill: boolean;
  minHoldBars: number;
  qualityThreshold: BacktestTrainingQuality;
}
