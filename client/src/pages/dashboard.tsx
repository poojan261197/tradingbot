import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  formatTorontoDateTime,
  formatTorontoTime,
  torontoTodayYmd,
} from "@shared/toronto-time";
import { apiRequest } from "@/lib/queryClient";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TopNav } from "@/components/top-nav";
import { DataStatusPanel } from "@/components/DataStatusPanel";
import { DisabledStrategiesPanel } from "@/components/DisabledStrategiesPanel";
import { MarketRegimePanel } from "@/components/MarketRegimePanel";
import { PaperTradeActivityPanel } from "@/components/PaperTradeActivityPanel";
import { ResearchPipelinePanel } from "@/components/ResearchPipelinePanel";
import {
  Tooltip as UiTooltip,
  TooltipContent as UiTooltipContent,
  TooltipProvider as UiTooltipProvider,
  TooltipTrigger as UiTooltipTrigger,
} from "@/components/ui/tooltip";
import { toast } from "@/hooks/use-toast";
import { PerplexityAttribution } from "@/components/PerplexityAttribution";
import {
  TrendingUp, TrendingDown, Activity, DollarSign, Target,
  Brain, Zap, BarChart3, Clock, ArrowUpRight, ArrowDownRight,
  Minus, CircleDot, Wallet, Award, AlertTriangle, Shield, Banknote, KeyRound, Info, SlidersHorizontal
} from "lucide-react";
import {
  LineChart, Line, AreaChart, Area, BarChart, Bar,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  PieChart, Pie, Cell, RadarChart, Radar, PolarGrid,
  PolarAngleAxis, PolarRadiusAxis
} from "recharts";

interface DashboardData {
  /** Toronto calendar day used for signals (YYYY-MM-DD). */
  resolvedCalendarDay: string;
  portfolio: {
    cash: number;
    totalValue: number;
    dailyPnl: number;
    totalPnl: number;
    updatedAt: string;
  };
  accountData: {
    cash: number;
    equity: number;
    lastEquity: number;
    buyingPower: number;
    portfolioValue: number;
    longMarketValue: number;
    optionsBuyingPower: number;
    patternDayTrader: boolean;
    tradingBlocked: boolean;
  } | null;
  agentReward: {
    totalReward: number;
    winRate: number;
    totalTrades: number;
    wins: number;
    losses: number;
    strategyWeights: string;
  };
  positions: Array<{
    id: number;
    symbol: string;
    sector: string;
    source: string;
    side: string;
    type: string;
    strategy: string;
    quantity: number;
    entryPrice: number;
    currentPrice: number;
    unrealizedPnl: number;
    unrealizedPnlPct: number;
    confidence: number;
    timestamp: string;
    signal: string;
    marketValue: number;
    costBasis: number;
    dynamicStopLossPct: number | null;
    dynamicTakeProfitPct: number | null;
    atrPct: number | null;
  }>;
  riskSummary: {
    openPositionCount: number;
    grossExposure: number;
    grossExposurePct: number;
    largestPositionValue: number;
    largestPositionPct: number;
    estimatedPortfolioRiskPct: number;
    avgDynamicStopLossPct: number;
    avgDynamicTakeProfitPct: number;
    maxPairCorrelation: number;
    averagePairCorrelation: number;
    highCorrelationPairs: Array<{
      pair: string;
      correlation: number;
    }>;
    sectorExposure: Array<{
      sector: string;
      marketValue: number;
      weight: number;
    }>;
    topSector: {
      sector: string;
      marketValue: number;
      weight: number;
    } | null;
    kellyMultiplier: number;
    kellyRecommendedMaxPositionPct: number;
    kellyEnoughHistory: boolean;
    legacyPositionsWindingDown: {
      active: boolean;
      count: number;
      unrealizedPnl: number;
      disabledStrategies: string[];
      strategies: string[];
    };
  };
  circuitBreaker: {
    id: number;
    date: string;
    status: "active" | "tripped" | "cooldown" | "warming_up";
    tripReason: "daily_loss" | "consecutive_losses" | "manual" | null;
    tripTime: string | null;
    resumeTime: string | null;
    lastResetTime?: string | null;
    dailyStartEquity: number | null;
    currentEquity: number | null;
    dailyLossPct: number | null;
    consecutiveLosses: number;
    tradesBlockedToday: number;
    manualResetsToday: number;
    updatedAt: string;
    displayReason: string;
    config: {
      dailyLossPct: number;
      dailyLossAmount: number;
      consecutiveLossMinDailyLoss: number;
      consecutiveLosses: number;
      maxManualResetsPerDay: number;
      cooldownMinutes: number;
      resetCooldownMinutes: number;
      enabled: boolean;
    };
    warmup: {
      active: boolean;
      remainingSeconds: number;
      startupSync: {
        positionsSynced: boolean;
        ordersSynced: boolean;
        breakerReconciled: boolean;
        staleTradesClosed: number;
        untrackedBrokerPositions: number;
        openOrderCount: number;
      };
    };
    resetCooldown: {
      active: boolean;
      remainingSeconds: number;
      resumeTime: string | null;
    };
  };
  mlSummary: {
    model: string;
    generatedAt: string;
    sampleSize: number;
    tradesWithMl: number;
    tradesWithFeatures: number;
    enoughData: boolean;
    averageProbability: number | null;
    averageConfidence: number | null;
    averageThreshold: number | null;
    realizedWinRate: number | null;
    brierScore: number | null;
    calibration: Array<{
      label: string;
      minProbability: number;
      maxProbability: number;
      tradeCount: number;
      winRate: number | null;
      avgPnl: number | null;
      avgProbability: number | null;
    }>;
    strategyBreakdown: Array<{
      strategy: string;
      tradeCount: number;
      winRate: number | null;
      avgPnl: number | null;
      avgProbability: number | null;
    }>;
    featureInsights: Array<{
      feature: string;
      label: string;
      winnerAverage: number | null;
      loserAverage: number | null;
      delta: number | null;
    }>;
    readiness: {
      targetTrades: number;
      collectedTrades: number;
      explorationTrades: number;
      remainingTrades: number;
      progressRatio: number;
      status: "not_ready" | "ready_to_train";
      featureTradeWinRate: number | null;
      recentTradeRatePerDay: number | null;
      estimatedDaysToTarget: number | null;
    };
    featureQuality: {
      completeFeatureTrades: number;
      missingFeatureTrades: number;
      nullFeatureCounts: Array<{
        feature: string;
        label: string;
        count: number;
      }>;
      lowVarianceFeatures: Array<{
        feature: string;
        label: string;
        stdDev: number;
      }>;
      highCorrelationPairs: Array<{
        pair: string;
        correlation: number;
      }>;
    };
    signalLabelQuality: {
      totalResolved: number;
      clearLabelRate: number;
      neutralRate: number;
      neutralBand: number;
      labelHorizon: number;
      recommendation: "label_rate_too_low" | "healthy" | "overtrained";
    };
  };
  mlTrainingReport: {
    status: "not_ready" | "trained";
    baselineModel: string;
    candidateModel: string | null;
    sampleSize: number;
    trainSampleCount: number;
    holdoutSampleCount: number;
    heuristic: {
      model: string;
      auc: number | null;
      brier: number | null;
      buckets: Array<{
        label: string;
        minProbability: number;
        maxProbability: number;
        tradeCount: number;
        winRate: number | null;
        predictedRate: number | null;
        avgPnl: number | null;
      }>;
    };
    candidate: {
      model: string;
      auc: number | null;
      brier: number | null;
      buckets: Array<{
        label: string;
        minProbability: number;
        maxProbability: number;
        tradeCount: number;
        winRate: number | null;
        predictedRate: number | null;
        avgPnl: number | null;
      }>;
    } | null;
    featureCoefficients: Array<{
      feature: string;
      label: string;
      coefficient: number | null;
      status: "used" | "dropped";
      note?: string;
    }>;
    droppedFeatures: string[];
    deploymentReady: boolean;
    trainedAt: string | null;
    note?: string;
  };
  shadowSummary: {
    liveModel: string;
    shadowModel: string | null;
    shadowModeEnabled: boolean;
    promotedAt: string | null;
    resolvedTrades: {
      total: number;
      agreements: number;
      disagreements: number;
      disagreementEdge: number | null;
      skipDecisionCount: number;
      skipAccuracy: number | null;
      heuristicWinRate: number | null;
      logisticWinRate: number | null;
      heuristicOnlyWins: number;
      logisticOnlyWins: number;
    };
    signalAgreement: {
      total: number;
      agreementRate: number | null;
      disagreementRate: number | null;
    };
    totalEvaluations: number;
    resolvedEvaluations: number;
    agreementRate: number | null;
    disagreementCount: number;
    disagreementResolvedCount: number;
    disagreementWinRate: number | null;
    heuristicRealizedWinRate: number | null;
    logisticRealizedWinRate: number | null;
    heuristicOnlyWins: number;
    logisticOnlyWins: number;
    promotionGate: {
      sufficientResolved: boolean;
      logisticWinsDisagreements: boolean;
      logisticSkipAccuracyMet: boolean;
      canPromote: boolean;
      blockerReason: string | null;
    };
  };
  signals: Array<{
    id: number;
    symbol: string;
    assetType: "stock" | "crypto" | "ca_stock" | null;
    strategy: string;
    direction: string;
    strength: number;
    rawDirection: string;
    rawStrength: number;
    status: "candidate" | "filtered" | "executed" | "execution_blocked";
    reason: string;
    timestamp: string;
    mlProbability: number | null;
    mlConfidence: number | null;
    mlDecision: "allow" | "block" | "unknown";
    mlThreshold: number | null;
    mlModel: string | null;
    kronos: {
      status?: "agree" | "disagree" | "neutral" | "unavailable" | "insufficient_context" | "disabled";
      gateAction?: "allow" | "block" | "rank_boost" | "rank_penalty" | "execution_blocked";
      model?: string | null;
      timeframe?: "5Min" | "1Day" | null;
      predLen?: number | null;
      forecastReturnPct?: number | null;
      directionalReturnPct?: number | null;
      edgeAtr?: number | null;
      confidence?: "low" | "medium" | "high" | null;
      reason?: string;
      latencyMs?: number | null;
    } | null;
    relativeStrengthTier: "leader" | "neutral" | "laggard";
    relativeStrengthDelta: number | null;
  }>;
  equityCurve: Array<{ timestamp: string; value: number }>;
  marketData: {
    stocks: Array<{
      symbol: string;
      price: number;
      change: number;
      changePct: number;
      volume: number;
      rsi: number;
      macd: number;
      bid: number;
      ask: number;
    }>;
    crypto: Array<{
      symbol: string;
      price: number;
      change: number;
      changePct: number;
      volume: number;
      rsi: number;
    }>;
  };
  marketRegime: {
    symbol: string;
    regime: "trending" | "ranging" | "uncertain";
    volatility: "high" | "normal" | "low";
    trend: "bullish" | "bearish" | "sideways";
    adx: number;
    atrPercent: number;
    confidence: number;
    positionSizeMultiplier: number;
    summary: string;
    updatedAt: string;
  } | null;
  watchlistConfig: {
    stocks: string[];
    crypto: string[];
    optionsEnabled: boolean;
    optionsExecutionSuspended?: boolean;
    optionsExecutionSuspendedReason?: string;
    disabledStrategies?: string[];
    preferListedOptions: boolean;
    maxOptionContracts: number;
    symbolSource: "environment" | "defaults";
    cryptoSource: "environment" | "defaults";
  };
  isMarketOpen: boolean;
  nextOpen: string | null;
  nextClose: string | null;
}

type DashboardCoreData = Pick<
  DashboardData,
  | "resolvedCalendarDay"
  | "portfolio"
  | "accountData"
  | "agentReward"
  | "circuitBreaker"
  | "marketRegime"
  | "watchlistConfig"
  | "isMarketOpen"
  | "nextOpen"
  | "nextClose"
>;

type DashboardPositionsData = Pick<DashboardData, "positions" | "riskSummary" | "marketData">;
type DashboardSignalsData = Pick<DashboardData, "signals">;
type DashboardSignalRow = DashboardSignalsData["signals"][number];
type DashboardMlData = Pick<DashboardData, "mlSummary" | "mlTrainingReport" | "shadowSummary">;
type DashboardAnalyticsData = Pick<DashboardData, "equityCurve">;

interface CurrentResearchRegime {
  trend: "bull" | "bear" | "sideways" | "unknown";
  volatility?: "low" | "normal" | "elevated" | "crisis";
  breadth?: "expanding" | "contracting" | "neutral";
  vix: number;
  spyAbove20MA?: boolean | null;
  spyAbove50MA?: boolean | null;
  breadthPct?: number | null;
  recommendedStrategies?: string[];
  avoidStrategies?: string[];
  computedAt: string;
  dataQuality: "full" | "partial" | "insufficient";
  missingData: string[];
  message?: string;
  reasons?: string[];
}

const EMPTY_CURRENT_RESEARCH_REGIME: CurrentResearchRegime = {
  trend: "unknown",
  vix: 0,
  computedAt: new Date(0).toISOString(),
  dataQuality: "insufficient",
  missingData: [],
  message: "Loading regime inputs",
};

type ResearchPipelineStatus =
  | "waiting"
  | "ready"
  | "queued"
  | "running"
  | "backtest_ok"
  | "backtest_fail"
  | "wf_ok"
  | "wf_fail"
  | "tournament"
  | "paper_queue"
  | "paper_active"
  | "suspended"
  | "blocked";

interface ResearchPipelineStrategy {
  strategyName: string;
  label: string;
  status: ResearchPipelineStatus;
  missingData: string[];
  blockingReason: string | null;
  nextActionRequired: string;
}

interface ResearchPipelineStatusResponse {
  ok: true;
  generatedAt: string;
  strategies: ResearchPipelineStrategy[];
}

interface ResearchDataStatusResponse {
  ok: true;
  generatedAt: string;
  dataAvailability: {
    dailyBars: { rows: number; symbols: number; ready: boolean };
    thirtyMinuteBars: { rows: number; symbols: number; ready: boolean };
    fiveMinuteBars: { rows: number; symbols: number; ready: boolean };
    vixBars: { rows: number; ready: boolean };
    earningsEvents: { rows: number; ready: boolean };
  };
}

interface ResearchBackfillJob {
  id: string;
  type: "30min" | "vix" | "earnings";
  status: "running" | "completed" | "failed";
  startedAt: string;
  completedAt: string | null;
  lastMessage: string | null;
  logs: string[];
}

interface ResearchBackfillStatusResponse {
  ok: true;
  jobs: {
    "30min": ResearchBackfillJob | null;
    vix: ResearchBackfillJob | null;
    earnings: ResearchBackfillJob | null;
  };
}

const EMPTY_ML_SUMMARY: DashboardData["mlSummary"] = {
  model: "heuristic-v1",
  generatedAt: new Date(0).toISOString(),
  sampleSize: 0,
  tradesWithMl: 0,
  tradesWithFeatures: 0,
  enoughData: false,
  averageProbability: null,
  averageConfidence: null,
  averageThreshold: null,
  realizedWinRate: null,
  brierScore: null,
  calibration: [],
  strategyBreakdown: [],
  featureInsights: [],
  readiness: {
    targetTrades: 100,
    collectedTrades: 0,
    explorationTrades: 0,
    remainingTrades: 100,
    progressRatio: 0,
    status: "not_ready",
    featureTradeWinRate: null,
    recentTradeRatePerDay: null,
    estimatedDaysToTarget: null,
  },
  featureQuality: {
    completeFeatureTrades: 0,
    missingFeatureTrades: 0,
    nullFeatureCounts: [],
    lowVarianceFeatures: [],
    highCorrelationPairs: [],
  },
  signalLabelQuality: {
    totalResolved: 0,
    clearLabelRate: 0,
    neutralRate: 0,
    neutralBand: 0,
    labelHorizon: 0,
    recommendation: "label_rate_too_low",
  },
};

const EMPTY_ML_TRAINING_REPORT: DashboardData["mlTrainingReport"] = {
  status: "not_ready",
  baselineModel: "heuristic-v1",
  candidateModel: null,
  sampleSize: 0,
  trainSampleCount: 0,
  holdoutSampleCount: 0,
  heuristic: {
    model: "heuristic-v1",
    auc: null,
    brier: null,
    buckets: [],
  },
  candidate: null,
  featureCoefficients: [],
  droppedFeatures: [],
  deploymentReady: false,
  trainedAt: null,
  note: "Waiting for ML payload",
};

const EMPTY_SHADOW_SUMMARY: DashboardData["shadowSummary"] = {
  liveModel: "heuristic-v1",
  shadowModel: null,
  shadowModeEnabled: false,
  promotedAt: null,
  resolvedTrades: {
    total: 0,
    agreements: 0,
    disagreements: 0,
    disagreementEdge: null,
    skipDecisionCount: 0,
    skipAccuracy: null,
    heuristicWinRate: null,
    logisticWinRate: null,
    heuristicOnlyWins: 0,
    logisticOnlyWins: 0,
  },
  signalAgreement: {
    total: 0,
    agreementRate: null,
    disagreementRate: null,
  },
  totalEvaluations: 0,
  resolvedEvaluations: 0,
  agreementRate: null,
  disagreementCount: 0,
  disagreementResolvedCount: 0,
  disagreementWinRate: null,
  heuristicRealizedWinRate: null,
  logisticRealizedWinRate: null,
  heuristicOnlyWins: 0,
  logisticOnlyWins: 0,
  promotionGate: {
    sufficientResolved: false,
    logisticWinsDisagreements: false,
    logisticSkipAccuracyMet: false,
    canPromote: false,
    blockerReason: null,
  },
};

interface AlpacaAdminStatus {
  configured: boolean;
  source: "user" | "environment" | "none";
  keyIdPreview: string | null;
  updatedAt: string | null;
}

interface UserTuningSettings {
  tradeWatchlistStocks: string;
  tradeCryptoSymbols: string;
  disabledStrategies: string[];
  alpacaStockStreamMaxSymbols: number;
  tradeMaxPositionFraction: number;
  tradeStopLossPct: number;
  tradeTakeProfitPct: number;
  tradeMaxOpenTrades: number;
  tradeBudgetConfidenceMultiplier: number;
  tradeMinSignalStrength: number;
  tradeMinExpectedValuePct: number;
  tradeEntryProbability: number;
  tradeMinEffectiveConfidence: number;
  tradeMinDailyTarget: number;
  tradeTargetEntryProbability: number;
  tradeTargetMinEffectiveConfidence: number;
  tradeTargetMlExplorationRate: number;
  tradeTargetMlUncertainExplorationRate: number;
  tradeCorrelationLookback: number;
  tradeMaxOrderFractionOfBuyingPower: number;
  tradeCorrelationReduceAt: number;
  tradeMaxCorrelation: number;
  tradeAtrStopMultiplier: number;
  tradeTakeProfitRr: number;
  mlPredictionThreshold: number;
  mlExplorationRate: number;
  mlUncertainExplorationRate: number;
  momentumOverrideThreshold: number;
  momentumTvVetoEnabled: boolean;
  momentumTvVetoThreshold: number;
  momentumMessyRegimeHourlyCap: number;
  momentumMinMlProbability: number;
  cryptoMomentumMinMlProbability: number;
  stockEntryCutoffHour: number;
  stockEntryCutoffMinute: number;
  raynerRsiPullbackEnabled: boolean;
  raynerRsiPullbackSymbols: string;
  raynerRsiPullbackEntryRsi: number;
  raynerRsiPullbackExitRsi: number;
  raynerRsiPullbackMaxHoldDays: number;
  raynerRsiPullbackMaxOpen: number;
  raynerRsiPullbackMaxEntriesPerDay: number;
  raynerRsiPullbackEntryWindowMinutes: number;
  raynerRsiPullbackAllowOvernight: boolean;
  raynerRsiPullbackHardStopPct: number;
  symbolCooldownMinutes: number;
  optionsTradingEnabled: boolean;
  preferListedOptions: boolean;
  optionsMaxContracts: number;
  optionsMinDte: number;
  optionsMaxDte: number;
  contractDailyMax: number;
  underlyingCooldownMinutes: number;
  minHoldBeforeCloseSeconds: number;
  recoveryCloseGraceSeconds: number;
  recoveryImportAllowSameDaySymbol: boolean;
  optionsCutoffHour: number;
  regimeLookbackDays: number;
  volatilityThreshold: number;
  optionsUncertainMinSignalStrength: number;
  blockMeanReversionInUncertain: boolean;
  blockMeanReversionOptionsUncertain: boolean;
  circuitBreakerEnabled: boolean;
  circuitBreakerDailyLossPct: number;
  circuitBreakerDailyLossAmount: number;
  circuitBreakerConsecutiveLossMinDailyLoss: number;
  circuitBreakerConsecutiveLosses: number;
  circuitBreakerMaxManualResetsPerDay: number;
  circuitBreakerCooldownMinutes: number;
  breakerResetCooldownMinutes: number;
  startupWarmupSeconds: number;
  restartEntryBlockMinutes: number;
  kellyFraction: number;
  maxSectorExposure: number;
  signalNeutralBand: number;
  signalLabelHorizonMinutes: number;
  signalLabelHorizonMomentumMinutes: number;
  signalLabelHorizonMeanReversionMinutes: number;
  signalLabelHorizonSentimentMinutes: number;
  signalLabelHorizonOptionsMinutes: number;
  signalRetentionDays: number;
  signalRetentionEnabled: boolean;
}

interface TuningConfigResponse {
  settings: UserTuningSettings;
  defaults: UserTuningSettings;
  updatedAt: string | null;
  source: "user" | "environment";
  engine: {
    userId: number;
    running: boolean;
    active: boolean;
    pid: number | null;
    lastSnapshotAt: string | null;
  };
}

interface ReconciliationDivergence {
  symbol: string;
  brokerQty: number;
  dbQty: number;
}

interface ReconciliationHealth {
  checkedAt: string;
  status: "clean" | "diverged" | "error";
  brokerPositions: number;
  dbPositions: number;
  divergenceCount: number;
  divergenceDetails: ReconciliationDivergence[];
  resolvedCount: number;
  errorMessage?: string;
  minutesAgo: number;
}

interface HealthResponse {
  userId: number;
  username: string;
  serverUptime: number;
  processUptime?: number;
  processRestarts?: number;
  memoryMb?: {
    heapUsed: number;
    heapTotal: number;
    rss: number;
  };
  engineStatus: "running" | "stopped" | "warming_up" | "error";
  lastReconciliation: ReconciliationHealth | null;
  circuitBreakerStatus: string;
  wsStatus?: {
    stockStreamConnected: boolean;
    disconnectsToday: number;
    lastDisconnectAt: string | null;
  };
  openTradeCount: number;
  todayTradeCount: number;
  marketStatus?: "open" | "closed" | "unknown";
  isMarketOpen?: boolean | null;
  nextOpen?: string | null;
  nextClose?: string | null;
}

interface SignalHealthWindow {
  total: number;
  filtered: number;
  executionBlocked: number;
  candidates: number;
  executed: number;
  filterRate?: number;
}

interface SignalHealthResponse {
  last5min: SignalHealthWindow;
  last60min: SignalHealthWindow;
  today: SignalHealthWindow;
  topBlockers: Array<{ reason: string; count: number }>;
  signalsPerMinute: number;
  lastSignalAt: string | null;
  lastExecutedAt: string | null;
  dominantRegime: string;
  uncertainRegimePct: number;
}

interface DashboardSentimentRow {
  symbol: string;
  score: number;
  confidence: number;
  articleCount: number;
  scoredAt: string;
  lastUpdated: string;
  direction: "bullish" | "bearish" | "neutral";
  reasoning: string;
  catalysts: string[];
  timeHorizon: "intraday" | "swing" | "unclear";
  modelUsed: "claude" | "keyword" | "finbert" | "ensemble";
  fallbackReason?: string;
}

interface CanadaPaperSummary {
  enabled: {
    signals: boolean;
    paperTrading: boolean;
    providerConfigured: boolean;
  };
  provider: string;
  watchlist: string[];
  startingCashCad: number;
  cashCad: number;
  openCostCad: number;
  openMarketValueCad: number;
  realizedPnlCad: number;
  unrealizedPnlCad: number;
  equityCad: number;
  totalPnlCad: number;
  openTrades: Array<{
    id: number;
    symbol: string;
    providerSymbol: string;
    provider: string;
    strategy: string;
    quantity: number;
    entryPrice: number;
    exitPrice: number | null;
    lastPrice: number | null;
    pnl: number | null;
    status: string;
    confidence: number;
    reason: string;
    openedAt: string;
    closedAt: string | null;
    updatedAt: string;
  }>;
  recentClosedTrades: Array<{
    id: number;
    symbol: string;
    providerSymbol: string;
    provider: string;
    strategy: string;
    quantity: number;
    entryPrice: number;
    exitPrice: number | null;
    lastPrice: number | null;
    pnl: number | null;
    status: string;
    confidence: number;
    reason: string;
    openedAt: string;
    closedAt: string | null;
    updatedAt: string;
  }>;
  latestSignals: Array<{
    id: number;
    symbol: string;
    strategy: string;
    direction: string;
    strength: number;
    status: string;
    reason: string;
    timestamp: string;
  }>;
  marketRows: Array<{
    symbol: string;
    displaySymbol: string;
    providerSymbol: string | null;
    price: number | null;
    changePct: number | null;
    rsi: number | null;
    volume: number | null;
    latestDate: string | null;
    provider: string;
    fromCache: boolean;
    warning: string | null;
  }>;
  lastRunAt: string | null;
  warnings: string[];
  scanned?: number;
  signalsCreated?: number;
  openedTrades?: number;
  closedTrades?: number;
}

type TuningFieldKey = keyof UserTuningSettings;
type TuningFieldKind = "number" | "integer" | "boolean" | "text" | "strategy-list";
type TuningFormState = Record<TuningFieldKey, string | boolean>;

interface TuningFieldDefinition {
  key: TuningFieldKey;
  label: string;
  description: string;
  kind: TuningFieldKind;
  step?: string;
  min?: number;
  max?: number;
}

const TUNING_SECTIONS: Array<{
  title: string;
  description: string;
  fields: TuningFieldDefinition[];
}> = [
  {
    title: "Universe & Streams",
    description: "Per-user watchlists and stream sizing for this engine worker.",
    fields: [
      { key: "tradeWatchlistStocks", label: "Stock watchlist", description: "Comma-separated stock and ETF symbols.", kind: "text" },
      { key: "tradeCryptoSymbols", label: "Crypto watchlist", description: "Comma-separated crypto pairs like BTC/USD.", kind: "text" },
      { key: "disabledStrategies", label: "Disabled strategies", description: "Comma-separated strategies blocked from new entries.", kind: "strategy-list" },
      { key: "alpacaStockStreamMaxSymbols", label: "Max streamed stock symbols", description: "Caps live stock stream subscriptions for this user.", kind: "integer", step: "1", min: 1, max: 500 },
    ],
  },
  {
    title: "Rayner RSI Pullback",
    description: "Daily ETF swing setup from the 70% backtest candidate.",
    fields: [
      { key: "raynerRsiPullbackEnabled", label: "Enable Rayner RSI", description: "Allow the daily RSI pullback strategy to create paper entries.", kind: "boolean" },
      { key: "raynerRsiPullbackSymbols", label: "Rayner symbols", description: "Comma-separated ETF/stock symbols scanned by the daily pullback strategy.", kind: "text" },
      { key: "raynerRsiPullbackEntryRsi", label: "Entry RSI", description: "Enter when RSI closes below this threshold while SPY and the symbol are above SMA200.", kind: "number", step: "0.5", min: 1, max: 99 },
      { key: "raynerRsiPullbackExitRsi", label: "Exit RSI", description: "Exit when RSI closes above this threshold.", kind: "number", step: "0.5", min: 1, max: 99 },
      { key: "raynerRsiPullbackMaxHoldDays", label: "Max hold days", description: "Exit after this many completed trading days if RSI exit has not fired.", kind: "integer", step: "1", min: 1, max: 60 },
      { key: "raynerRsiPullbackMaxOpen", label: "Max open Rayner trades", description: "Cap simultaneous open trades from this strategy.", kind: "integer", step: "1", min: 1, max: 50 },
      { key: "raynerRsiPullbackMaxEntriesPerDay", label: "Max Rayner entries/day", description: "Cap new entries from this strategy in one Toronto trading day.", kind: "integer", step: "1", min: 1, max: 50 },
      { key: "raynerRsiPullbackEntryWindowMinutes", label: "Entry window minutes", description: "Only enter during this many minutes after the US market open.", kind: "integer", step: "1", min: 1, max: 390 },
      { key: "raynerRsiPullbackAllowOvernight", label: "Allow overnight holds", description: "Skip normal end-of-day flattening for Rayner RSI swing trades.", kind: "boolean" },
      { key: "raynerRsiPullbackHardStopPct", label: "Hard stop %", description: "Emergency strategy stop used in addition to RSI and max-hold exits.", kind: "number", step: "0.01", min: 0.01, max: 0.8 },
    ],
  },
  {
    title: "Entry & Sizing",
    description: "Position sizing, entry gates, and correlation limits for this user's engine.",
    fields: [
      { key: "tradeMaxPositionFraction", label: "Max position fraction", description: "Max portfolio fraction per trade.", kind: "number", step: "0.005", min: 0.0001, max: 1 },
      { key: "tradeMaxOpenTrades", label: "Max open trades", description: "Hard cap on simultaneous open trades.", kind: "integer", step: "1", min: 1, max: 500 },
      { key: "tradeBudgetConfidenceMultiplier", label: "Budget confidence multiplier", description: "Scales notional allocation by confidence.", kind: "number", step: "0.05", min: 0.01, max: 100 },
      { key: "tradeMinSignalStrength", label: "Min signal strength", description: "Base signal-strength gate before execution.", kind: "number", step: "0.01", min: 0, max: 1 },
      { key: "tradeMinExpectedValuePct", label: "Min expected value %", description: "Blocks trades whose model probability does not clear the configured reward/risk edge.", kind: "number", step: "0.0005", min: -0.05, max: 0.25 },
      { key: "tradeEntryProbability", label: "Entry probability", description: "Randomized entry throttle after all checks pass.", kind: "number", step: "0.01", min: 0, max: 1 },
      { key: "tradeMinEffectiveConfidence", label: "Min effective confidence", description: "Final effective-confidence gate.", kind: "number", step: "0.005", min: 0, max: 1 },
      { key: "stockEntryCutoffHour", label: "Stock cutoff hour ET", description: "No new stock entries at or after this Toronto hour; signals are still logged as filtered.", kind: "integer", step: "1", min: 0, max: 23 },
      { key: "stockEntryCutoffMinute", label: "Stock cutoff minute ET", description: "Minute component for the late-day stock entry cutoff.", kind: "integer", step: "1", min: 0, max: 59 },
      { key: "tradeCorrelationLookback", label: "Correlation lookback", description: "Historical bars used for correlation checks.", kind: "integer", step: "1", min: 10, max: 60 },
      { key: "tradeMaxOrderFractionOfBuyingPower", label: "Max order / buying power", description: "Cap order notional as a fraction of buying power.", kind: "number", step: "0.01", min: 0.01, max: 1 },
      { key: "tradeCorrelationReduceAt", label: "Reduce-at correlation", description: "Begin scaling down size above this pair correlation.", kind: "number", step: "0.01", min: 0.1, max: 0.99 },
      { key: "tradeMaxCorrelation", label: "Max correlation", description: "Block new trades above this pair correlation.", kind: "number", step: "0.01", min: 0.2, max: 0.99 },
      { key: "kellyFraction", label: "Kelly fraction", description: "Fraction of Kelly sizing allowed in live sizing.", kind: "number", step: "0.01", min: 0, max: 1 },
      { key: "maxSectorExposure", label: "Max sector exposure", description: "Max portfolio weight per sector.", kind: "number", step: "0.01", min: 0.05, max: 1 },
    ],
  },
  {
    title: "Daily Trade Floor",
    description: "Temporarily loosen the engine until it reaches a minimum number of entries for the Toronto trading day.",
    fields: [
      { key: "tradeMinDailyTarget", label: "Min daily trades", description: "Target number of trades to reach before normal throttles fully resume.", kind: "integer", step: "1", min: 0, max: 100 },
      { key: "tradeTargetEntryProbability", label: "Target entry probability", description: "Temporary entry throttle used while still below the daily target.", kind: "number", step: "0.01", min: 0, max: 1 },
      { key: "tradeTargetMinEffectiveConfidence", label: "Target min effective confidence", description: "Temporary effective-confidence gate used while below the daily target.", kind: "number", step: "0.005", min: 0, max: 1 },
      { key: "tradeTargetMlExplorationRate", label: "Target ML exploration rate", description: "Temporary normal-regime exploration rate while below the daily target.", kind: "number", step: "0.01", min: 0, max: 0.5 },
      { key: "tradeTargetMlUncertainExplorationRate", label: "Target uncertain exploration rate", description: "Temporary uncertain-regime exploration rate while below the daily target.", kind: "number", step: "0.01", min: 0, max: 0.5 },
    ],
  },
  {
    title: "Exits & Cooldowns",
    description: "Stop/target shaping and symbol re-entry behavior.",
    fields: [
      { key: "tradeStopLossPct", label: "Stop loss %", description: "Base stop loss percentage.", kind: "number", step: "0.005", min: 0.0001, max: 0.99 },
      { key: "tradeTakeProfitPct", label: "Take profit %", description: "Base take-profit percentage.", kind: "number", step: "0.005", min: 0.0001, max: 0.99 },
      { key: "tradeAtrStopMultiplier", label: "ATR stop multiplier", description: "ATR-driven stop width multiplier.", kind: "number", step: "0.05", min: 0.25, max: 5 },
      { key: "tradeTakeProfitRr", label: "Take-profit R/R", description: "Reward-to-risk ratio target.", kind: "number", step: "0.1", min: 0.5, max: 5 },
      { key: "symbolCooldownMinutes", label: "Symbol cooldown (min)", description: "Minutes before re-entering the same underlying.", kind: "integer", step: "1", min: 0, max: 1440 },
      { key: "contractDailyMax", label: "Contract daily max", description: "Max times the same exact symbol or option contract can trade in one Toronto day.", kind: "integer", step: "1", min: 1, max: 20 },
      { key: "underlyingCooldownMinutes", label: "Underlying cooldown (min)", description: "Minimum minutes before any new trade on the same underlying after a close.", kind: "integer", step: "1", min: 0, max: 1440 },
      { key: "minHoldBeforeCloseSeconds", label: "Min hold before close (sec)", description: "Minimum seconds an auto-managed position must be held before stop/take-profit exits can fire.", kind: "integer", step: "1", min: 0, max: 600 },
      { key: "recoveryCloseGraceSeconds", label: "Recovery close grace (sec)", description: "Broker-position recovery will not re-import a symbol recently closed within this window.", kind: "integer", step: "1", min: 0, max: 3600 },
      { key: "recoveryImportAllowSameDaySymbol", label: "Allow same-day recovery import", description: "If disabled, reconciliation will not import broker positions for underlyings already traded today.", kind: "boolean" },
    ],
  },
  {
    title: "ML & Exploration",
    description: "Model thresholds and exploration behavior for this user's live engine.",
    fields: [
      { key: "mlPredictionThreshold", label: "ML prediction threshold", description: "Allow/block threshold used by ML predictor.", kind: "number", step: "0.01", min: 0, max: 1 },
      { key: "mlExplorationRate", label: "ML exploration rate", description: "Normal-regime exploration fraction.", kind: "number", step: "0.01", min: 0, max: 0.5 },
      { key: "mlUncertainExplorationRate", label: "Uncertain exploration rate", description: "Exploration fraction while regime is uncertain.", kind: "number", step: "0.01", min: 0, max: 0.5 },
      { key: "momentumOverrideThreshold", label: "Momentum override threshold", description: "Strong momentum override in uncertain regime.", kind: "number", step: "0.01", min: 0, max: 1 },
      { key: "momentumTvVetoEnabled", label: "Momentum TV veto", description: "Block momentum entries when QQE/SSL confluence clearly opposes the trade direction.", kind: "boolean" },
      { key: "momentumTvVetoThreshold", label: "Momentum TV veto threshold", description: "Absolute TV confluence score needed before the veto blocks a momentum setup.", kind: "number", step: "0.01", min: 0, max: 1 },
      { key: "momentumMessyRegimeHourlyCap", label: "Momentum messy-regime hourly cap", description: "Max momentum entries per Toronto hour while regime is uncertain or ranging with high volatility.", kind: "integer", step: "1", min: 1, max: 60 },
      { key: "momentumMinMlProbability", label: "Stock momentum ML floor", description: "Minimum model probability required before stock momentum entries can execute.", kind: "number", step: "0.01", min: 0, max: 1 },
      { key: "cryptoMomentumMinMlProbability", label: "Crypto momentum ML floor", description: "Minimum model probability required before crypto momentum entries can execute.", kind: "number", step: "0.01", min: 0, max: 1 },
      { key: "signalNeutralBand", label: "Signal neutral band", description: "Directional return band treated as neutral during signal labeling.", kind: "number", step: "0.0005", min: 0.0001, max: 0.05 },
      { key: "signalLabelHorizonMinutes", label: "Signal label horizon fallback", description: "Default fallback horizon for unlabeled strategies and summaries.", kind: "integer", step: "1", min: 5, max: 60 },
      { key: "signalLabelHorizonMomentumMinutes", label: "Momentum label horizon", description: "Forward horizon for momentum signal labeling.", kind: "integer", step: "1", min: 5, max: 60 },
      { key: "signalLabelHorizonMeanReversionMinutes", label: "Mean reversion label horizon", description: "Forward horizon for mean-reversion signal labeling.", kind: "integer", step: "1", min: 5, max: 60 },
      { key: "signalLabelHorizonSentimentMinutes", label: "Sentiment label horizon", description: "Forward horizon for sentiment signal labeling.", kind: "integer", step: "1", min: 5, max: 60 },
      { key: "signalLabelHorizonOptionsMinutes", label: "Options label horizon", description: "Forward horizon for dedicated options-strategy signal labeling.", kind: "integer", step: "1", min: 5, max: 60 },
      { key: "signalRetentionDays", label: "Signal retention days", description: "When retention is enabled, prune signal rows older than this many days after the market close.", kind: "integer", step: "1", min: 1, max: 3650 },
      { key: "signalRetentionEnabled", label: "Enable signal pruning", description: "Keep off until you are ready to delete old signal rows; the job is wired but disabled by default.", kind: "boolean" },
    ],
  },
  {
    title: "Options & Regime",
    description: "Options enablement and uncertain-regime behavior.",
    fields: [
      { key: "optionsTradingEnabled", label: "Enable options trading", description: "Allow this user's engine to enter options trades.", kind: "boolean" },
      { key: "preferListedOptions", label: "Prefer listed options", description: "Prefer listed options over stock orders when available.", kind: "boolean" },
      { key: "optionsMaxContracts", label: "Max option contracts", description: "Per-trade cap on option contracts.", kind: "integer", step: "1", min: 1, max: 10 },
      { key: "optionsMinDte", label: "Min option DTE", description: "Minimum days-to-expiry for new option entries.", kind: "integer", step: "1", min: 0, max: 30 },
      { key: "optionsMaxDte", label: "Max option DTE", description: "Maximum days-to-expiry for new option entries.", kind: "integer", step: "1", min: 1, max: 365 },
      { key: "optionsCutoffHour", label: "Options cutoff hour", description: "No new dedicated options-strategy entries at or after this Toronto hour.", kind: "integer", step: "1", min: 0, max: 23 },
      { key: "regimeLookbackDays", label: "Regime lookback days", description: "Bars used when classifying market regime.", kind: "integer", step: "1", min: 10, max: 50 },
      { key: "volatilityThreshold", label: "Volatility threshold", description: "ATR percent threshold for high-vol regime handling.", kind: "number", step: "0.001", min: 0.005, max: 0.2 },
      { key: "optionsUncertainMinSignalStrength", label: "Options min strength in uncertain regime", description: "Minimum strength required for options in uncertain regime.", kind: "number", step: "0.01", min: 0.3, max: 1 },
      { key: "blockMeanReversionInUncertain", label: "Block mean reversion in uncertain regime", description: "Disable mean reversion when market regime is uncertain.", kind: "boolean" },
      { key: "blockMeanReversionOptionsUncertain", label: "Block mean reversion options in uncertain regime", description: "Disable mean-reversion signals that would route into listed options when regime is uncertain or seeded as insufficient.", kind: "boolean" },
    ],
  },
  {
    title: "Circuit Breaker",
    description: "Per-user live risk controls and cooldown behavior.",
    fields: [
      { key: "circuitBreakerEnabled", label: "Enable circuit breaker", description: "Allow automatic breaker trips for this user's engine.", kind: "boolean" },
      { key: "circuitBreakerDailyLossPct", label: "Daily loss %", description: "Trip the breaker when daily loss exceeds this percentage.", kind: "number", step: "0.001", min: 0.001, max: 0.25 },
      { key: "circuitBreakerDailyLossAmount", label: "Daily loss $ floor", description: "Automatic daily-loss trips wait until this dollar loss is reached. Set 0 to use percentage-only behavior.", kind: "number", step: "50", min: 0, max: 1000000000 },
      { key: "circuitBreakerConsecutiveLosses", label: "Consecutive losses", description: "Trip after this many consecutive non-exploration losses.", kind: "integer", step: "1", min: 1, max: 20 },
      { key: "circuitBreakerConsecutiveLossMinDailyLoss", label: "Consecutive-loss $ floor", description: "Consecutive losses only trip after the day is down at least this many dollars.", kind: "number", step: "50", min: 0, max: 1000000000 },
      { key: "circuitBreakerMaxManualResetsPerDay", label: "Max manual resets/day", description: "Reject additional manual resets after this many resets in one Toronto day.", kind: "integer", step: "1", min: 0, max: 20 },
      { key: "circuitBreakerCooldownMinutes", label: "Breaker cooldown (min)", description: "Minutes to wait after a breaker trip.", kind: "integer", step: "1", min: 1, max: 1440 },
      { key: "startupWarmupSeconds", label: "Startup warmup (sec)", description: "Delay new entries after worker start or restart.", kind: "integer", step: "1", min: 0, max: 1800 },
      { key: "restartEntryBlockMinutes", label: "Restart entry block (min)", description: "Longer entry block after a restart for sync safety.", kind: "integer", step: "1", min: 0, max: 240 },
    ],
  },
];

const TUNING_FIELDS = TUNING_SECTIONS.flatMap((section) => section.fields);

function tuningSettingsToFormState(settings: UserTuningSettings): TuningFormState {
  return Object.fromEntries(
    TUNING_FIELDS.map((field) => [
      field.key,
      field.kind === "boolean"
        ? settings[field.key]
        : field.kind === "strategy-list"
          ? (settings[field.key] as string[]).join(",")
          : String(settings[field.key]),
    ]),
  ) as TuningFormState;
}

function tuningFormStateToSettings(form: TuningFormState): UserTuningSettings {
  const next: Partial<UserTuningSettings> = {};
  for (const field of TUNING_FIELDS) {
    const raw = form[field.key];
    if (field.kind === "boolean") {
      next[field.key] = Boolean(raw) as never;
      continue;
    }
    if (field.kind === "text") {
      next[field.key] = String(raw).trim() as never;
      continue;
    }
    if (field.kind === "strategy-list") {
      next[field.key] = String(raw)
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean) as never;
      continue;
    }
    const parsed = field.kind === "integer" ? parseInt(String(raw), 10) : Number(raw);
    if (!Number.isFinite(parsed)) {
      throw new Error(`${field.label} must be a valid number.`);
    }
    next[field.key] = parsed as never;
  }
  return next as UserTuningSettings;
}

interface MlBackfillReport {
  totalEligible: number;
  results: Array<{
    tradeId: number;
    symbol: string;
    assetType: "stock" | "crypto" | "option";
    strategy: string;
    entryTime: string;
    reconstructable: boolean;
    failureReason?: string;
    expectedQuality?: "high" | "medium" | "low";
    featurePreview?: Record<string, number>;
  }>;
  summary: {
    reconstructable: number;
    notReconstructable: number;
    qualityBreakdown: {
      high: number;
      medium: number;
      low: number;
    };
    failureReasons: Record<string, number>;
  };
}

interface BotTradeRecord {
  id: number;
  symbol: string;
  side: string;
  type: string;
  strategy: string;
  quantity: number;
  entryPrice: number;
  exitPrice: number | null;
  pnl: number | null;
  status: string;
  signal: string;
  confidence: number;
  timestamp: string;
  closedAt: string | null;
}

interface PaperTradeActivityResponse {
  ok: true;
  calendarDay: string;
  generatedAt: string;
  events: Array<{
    id: string;
    tradeId: number;
    timestamp: string;
    symbol: string;
    action: string;
    quantity: number;
    price: number;
    strategy: string;
    status: string;
    pnl: number | null;
  }>;
  summary: {
    todayPnl: number;
    openPositions: number;
    openPaperPositions: number;
    activeStrategies: string[];
    activeStrategyPnl: number;
    closedTradesToday: number;
    expectation: {
      status: "no_active_paper_strategy" | "collecting" | "on_track" | "watch" | "behind";
      label: string;
      detail: string;
    };
  };
}

interface AttributionBucket {
  strategy: string;
  regime: "trending" | "ranging" | "volatile" | "unknown";
  tradeCount: number;
  winRate: number;
  avgProfitLoss: number;
  avgHoldMinutes: number;
  totalProfitLoss: number;
  expectancy: number;
}

interface AttributionInsight {
  type: "strong_edge" | "weak_edge" | "regime_mismatch" | "insufficient_data";
  strategy: string;
  regime: string;
  message: string;
}

interface AttributionReport {
  generatedAt: string;
  totalTrades: number;
  buckets: AttributionBucket[];
  insights: AttributionInsight[];
  filters: {
    days: number | null;
    strategy: string | null;
    minTrades: number;
  };
}

interface WeightRecommendation {
  strategy: string;
  currentWeight: number;
  recommendedWeight: number;
  delta: number;
  reason: string;
  winRateInRegime: number;
  sampleSize: number;
  confidence: "high" | "medium" | "low";
  regime: string;
  autoApplyEligible: boolean;
  recommendationId: string;
}

interface RecommendationSet {
  generatedAt: string;
  currentRegime: string;
  recommendations: WeightRecommendation[];
  hasAutoApplyEligible: boolean;
  projectedWeights: Record<string, number>;
  sourceDays: number;
}

function formatCurrency(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

function formatCadCurrency(value: number): string {
  return new Intl.NumberFormat("en-CA", {
    style: "currency",
    currency: "CAD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

function formatCompact(value: number): string {
  if (Math.abs(value) >= 1000000) return `$${(value / 1000000).toFixed(2)}M`;
  if (Math.abs(value) >= 1000) return `$${(value / 1000).toFixed(1)}k`;
  return formatCurrency(value);
}

function formatPct(value: number): string {
  return `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
}

function formatTradeQuantity(quantity: number): string {
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: quantity < 1 ? 5 : 2,
  }).format(quantity);
}

function getTradePriceMultiplier(type: string): number {
  return type === "option" ? 100 : 1;
}

function getTradeInvestedAmount(trade: BotTradeRecord): number {
  return trade.quantity * trade.entryPrice * getTradePriceMultiplier(trade.type);
}

function getTradeExitAmount(trade: BotTradeRecord): number | null {
  if (trade.exitPrice == null) return null;
  return trade.quantity * trade.exitPrice * getTradePriceMultiplier(trade.type);
}

function getTradeOutcomeBadge(trade: BotTradeRecord): {
  label: string;
  className: string;
} {
  if (trade.status === "open") {
    return {
      label: "OPEN",
      className: "bg-amber-500/15 text-amber-600 border-amber-500/30",
    };
  }
  if (trade.pnl == null) {
    return {
      label: "CLOSED",
      className: "border-border/50 text-muted-foreground",
    };
  }
  if (Math.abs(trade.pnl) < 0.005) {
    return {
      label: "FLAT",
      className: "border-border/50 bg-muted/20 text-muted-foreground",
    };
  }
  return trade.pnl > 0
    ? {
        label: "WIN",
        className: "bg-green-500/15 text-green-500 border-green-500/30",
      }
    : {
        label: "LOSS",
        className: "bg-red-500/15 text-red-500 border-red-500/30",
      };
}

function formatRatioPct(value: number): string {
  return `${(value * 100).toFixed(2)}%`;
}

function formatRatioPctCompact(value: number | null): string {
  return value == null ? "—" : `${(value * 100).toFixed(1)}%`;
}

function formatSignedNumber(value: number | null, digits = 2): string {
  if (value == null) return "—";
  return `${value >= 0 ? "+" : ""}${value.toFixed(digits)}`;
}

function formatDaysEstimate(value: number | null): string {
  if (value == null) return "—";
  if (value === 0) return "Ready now";
  if (value < 1) return "<1 day";
  return `${value.toFixed(1)} days`;
}

function formatHoldMinutes(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "—";
  if (value >= 60) {
    return `${(value / 60).toFixed(1)}h`;
  }
  return `${value.toFixed(0)}m`;
}

function formatMinutesUntil(ts: string | null): string {
  if (!ts) return "—";
  const diffMs = new Date(ts).getTime() - Date.now();
  if (!Number.isFinite(diffMs)) return "—";
  if (diffMs <= 0) return "Ready now";
  return `${Math.ceil(diffMs / 60000)} min`;
}

function formatReconciliationAge(minutesAgo: number): string {
  if (!Number.isFinite(minutesAgo) || minutesAgo < 0) return "unknown";
  if (minutesAgo < 1) {
    return `${Math.max(1, Math.round(minutesAgo * 60))}s ago`;
  }
  return `${Math.round(minutesAgo)}m ago`;
}

function formatTimestampAge(timestamp: string | null): string {
  if (!timestamp) return "never";
  const diffMs = Date.now() - new Date(timestamp).getTime();
  if (!Number.isFinite(diffMs) || diffMs < 0) return "unknown";
  if (diffMs < 60_000) {
    return `${Math.max(1, Math.round(diffMs / 1000))}s ago`;
  }
  return `${Math.round(diffMs / 60_000)}m ago`;
}

function getSignalFilterRateClass(filterRate: number): string {
  if (filterRate > 0.95) return "text-red-500";
  if (filterRate >= 0.8) return "text-amber-600 dark:text-amber-500";
  return "text-green-500";
}

function getSignalFlowState(health: SignalHealthResponse | undefined): {
  label: string;
  className: string;
} {
  if (!health?.lastSignalAt) {
    return {
      label: "SIGNALS STOPPED",
      className: "border-red-500/30 bg-red-500/10 text-red-500",
    };
  }
  const minutesSinceLastSignal = (Date.now() - new Date(health.lastSignalAt).getTime()) / 60_000;
  if (!Number.isFinite(minutesSinceLastSignal) || minutesSinceLastSignal > 5 || health.signalsPerMinute <= 0) {
    return {
      label: "SIGNALS STOPPED",
      className: "border-red-500/30 bg-red-500/10 text-red-500",
    };
  }
  if ((health.last5min.filterRate ?? 0) > 0.95) {
    return {
      label: "HIGH FILTERING",
      className: "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-500",
    };
  }
  return {
    label: "SIGNAL FLOW NORMAL",
    className: "border-green-500/30 bg-green-500/10 text-green-500",
  };
}

const SIGNAL_STATUS_SORT_PRIORITY: Record<DashboardSignalRow["status"], number> = {
  executed: 0,
  candidate: 1,
  execution_blocked: 2,
  filtered: 3,
};

function resolveSignalAssetType(signal: DashboardSignalRow): "stock" | "crypto" | "ca_stock" {
  if (signal.assetType === "stock" || signal.assetType === "crypto" || signal.assetType === "ca_stock") {
    return signal.assetType;
  }
  return signal.symbol.includes("/") ? "crypto" : "stock";
}

function getSignalAssetSortPriority(assetType: string | null | undefined): number {
  if (assetType === "stock" || assetType === "ca_stock") return 0;
  if (assetType === "crypto") return 1;
  return 2;
}

function getSignalAssetBadgeClass(assetType: "stock" | "crypto" | "ca_stock"): string {
  if (assetType === "crypto") {
    return "border-violet-500/30 bg-violet-500/10 text-violet-500";
  }
  if (assetType === "ca_stock") {
    return "border-sky-500/30 bg-sky-500/10 text-sky-500";
  }
  return "border-emerald-500/30 bg-emerald-500/10 text-emerald-500";
}

function getSignalAssetLabel(assetType: "stock" | "crypto" | "ca_stock"): string {
  if (assetType === "crypto") return "CRYPTO";
  if (assetType === "ca_stock") return "CA STOCK";
  return "STOCK";
}

function getSignalTimestampSecondBucket(timestamp: string): string {
  return timestamp.slice(0, 19);
}

function sortSignalsForDisplay(left: DashboardSignalRow, right: DashboardSignalRow): number {
  const leftBucket = getSignalTimestampSecondBucket(left.timestamp);
  const rightBucket = getSignalTimestampSecondBucket(right.timestamp);
  if (leftBucket !== rightBucket) {
    return rightBucket.localeCompare(leftBucket);
  }

  const statusDelta =
    (SIGNAL_STATUS_SORT_PRIORITY[left.status] ?? 99) -
    (SIGNAL_STATUS_SORT_PRIORITY[right.status] ?? 99);
  if (statusDelta !== 0) return statusDelta;

  const assetDelta =
    getSignalAssetSortPriority(left.assetType) -
    getSignalAssetSortPriority(right.assetType);
  if (assetDelta !== 0) return assetDelta;

  const exactTimeDelta = new Date(right.timestamp).getTime() - new Date(left.timestamp).getTime();
  if (exactTimeDelta !== 0) return exactTimeDelta;

  return right.id - left.id;
}

function getSignalLabelRateClass(clearLabelRate: number): string {
  if (clearLabelRate < 0.1) return "text-red-500";
  if (clearLabelRate < 0.2) return "text-amber-600 dark:text-amber-500";
  return "text-green-500";
}

function describeSignalLabelRecommendation(
  recommendation: DashboardData["mlSummary"]["signalLabelQuality"]["recommendation"],
): string {
  if (recommendation === "label_rate_too_low") {
    return "Label rate too low - tighten the neutral band or shorten the horizon.";
  }
  if (recommendation === "overtrained") {
    return "Clear labels are very dense - check for horizon drift or overfitting risk.";
  }
  return "Label rate looks healthy for continued signal-model training.";
}

function getReconciliationPillState(health: HealthResponse | undefined): {
  label: string;
  detail: string | null;
  className: string;
} {
  const latest = health?.lastReconciliation;
  if (!latest || !health || health.engineStatus === "stopped" || latest.minutesAgo > 5) {
    return {
      label: "SYNC UNKNOWN",
      detail: null,
      className: "border-border/50 text-muted-foreground",
    };
  }
  if (latest.status === "error") {
    return {
      label: "SYNC ERROR",
      detail: null,
      className: "border-red-500/30 text-red-500",
    };
  }
  if (latest.status === "diverged") {
    return {
      label: "SYNC DIVERGED",
      detail: `${latest.divergenceCount} ${latest.divergenceCount === 1 ? "position" : "positions"}`,
      className: "border-amber-500/30 text-amber-500",
    };
  }
  return {
    label: "SYNC CLEAN",
    detail: formatReconciliationAge(latest.minutesAgo),
    className: latest.minutesAgo < 2 ? "border-green-500/30 text-green-500" : "border-border/50 text-muted-foreground",
  };
}

function getCircuitBreakerTone(circuitBreaker: DashboardData["circuitBreaker"]): string {
  if (circuitBreaker.status === "tripped") return "border-red-500/40 bg-red-500/10";
  if (circuitBreaker.status === "warming_up" || circuitBreaker.status === "cooldown") {
    return "border-amber-500/40 bg-amber-500/10";
  }
  const dailyRatio =
    circuitBreaker.config.dailyLossPct > 0
      ? Math.abs(circuitBreaker.dailyLossPct ?? 0) / circuitBreaker.config.dailyLossPct
      : 0;
  const lossRatio =
    circuitBreaker.config.consecutiveLosses > 0
      ? circuitBreaker.consecutiveLosses / circuitBreaker.config.consecutiveLosses
      : 0;
  return Math.max(dailyRatio, lossRatio) >= 0.66
    ? "border-amber-500/40 bg-amber-500/10"
    : "border-green-500/40 bg-green-500/10";
}

function formatTime(ts: string): string {
  if (!ts) return "—";
  return formatTorontoTime(ts, { seconds: true });
}

function formatShortTime(ts: string): string {
  if (!ts) return "";
  return formatTorontoTime(ts);
}

function formatShortDate(ts: string): string {
  if (!ts) return "";
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Toronto",
    month: "short",
    day: "numeric",
  }).format(date);
}

function formatTuningValuePreview(
  field: TuningFieldDefinition,
  settings: UserTuningSettings,
): string {
  const value = settings[field.key];
  if (field.kind === "boolean") {
    return value ? "On" : "Off";
  }
  if (field.kind === "text") {
    const text = String(value);
    return text.length > 72 ? `${text.slice(0, 72)}...` : text;
  }
  if (field.kind === "strategy-list") {
    const text = Array.isArray(value) ? value.join(", ") : String(value);
    return text.length > 72 ? `${text.slice(0, 72)}...` : text;
  }
  return String(value);
}

const STRATEGY_COLORS: Record<string, string> = {
  momentum: "#3b82f6",
  sentiment: "#8b5cf6",
  mean_reversion: "#f59e0b",
  options: "#06b6d4",
  existing: "#6b7280",
  relative_strength_rotation: "#22c55e",
  opening_range_breakout: "#0ea5e9",
  earnings_drift: "#a855f7",
  vix_mean_reversion: "#f59e0b",
  statistical_pairs_trading: "#14b8a6",
};

const STRATEGY_LABELS: Record<string, string> = {
  momentum: "Momentum",
  sentiment: "Sentiment",
  mean_reversion: "Mean Rev.",
  options: "Options",
  existing: "Not from bot",
  relative_strength_rotation: "Relative Strength Rotation",
  opening_range_breakout: "Opening Range Breakout",
  earnings_drift: "Earnings Drift",
  vix_mean_reversion: "VIX Mean Reversion",
  statistical_pairs_trading: "Statistical Pairs Trading",
};

const DISABLED_STRATEGY_AUDIT = [
  { strategy: "mean_reversion", label: "mean_reversion", trades: 337, winRate: 0.251, pnl: -12314, status: "DISABLED" },
  { strategy: "momentum", label: "momentum", trades: 739, winRate: 0.337, pnl: -2254, status: "DISABLED" },
  { strategy: "options", label: "options", trades: 226, winRate: 0.195, pnl: -2871, status: "SUSPENDED" },
  { strategy: "sentiment", label: "sentiment", trades: 284, winRate: 0.13, pnl: -2049, status: "DISABLED" },
];

const POSITION_SOURCE_COLORS: Record<string, string> = {
  bot: "#22c55e",
  recovered: "#f59e0b",
  external: "#6b7280",
};

const POSITION_SOURCE_LABELS: Record<string, string> = {
  bot: "Bot tracked",
  recovered: "Recovered",
  external: "External",
};

const SECTOR_BADGE_STYLES: Record<string, string> = {
  Technology: "border-blue-500/30 bg-blue-500/10 text-blue-500",
  Communication: "border-cyan-500/30 bg-cyan-500/10 text-cyan-500",
  Consumer: "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-500",
  "Index ETF": "border-violet-500/30 bg-violet-500/10 text-violet-500",
  Crypto: "border-orange-500/30 bg-orange-500/10 text-orange-500",
  Other: "border-slate-500/30 bg-slate-500/10 text-slate-500",
};

function formatRegimeLabel(
  regime: NonNullable<DashboardData["marketRegime"]>,
): string {
  if (regime.regime === "trending") {
    return `${regime.trend === "sideways" ? "Trend" : regime.trend} trend`;
  }
  return regime.regime;
}

function getRegimeBadgeClass(
  regime: NonNullable<DashboardData["marketRegime"]> | null,
): string {
  if (!regime) return "border-border/50 text-muted-foreground";
  if (regime.regime === "trending") {
    return regime.trend === "bearish"
      ? "border-red-500/30 bg-red-500/10 text-red-500"
      : "border-green-500/30 bg-green-500/10 text-green-500";
  }
  if (regime.regime === "ranging") {
    return "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-500";
  }
  return "border-slate-500/30 bg-slate-500/10 text-slate-500";
}

function getResearchTrendTone(trend: CurrentResearchRegime["trend"]): string {
  if (trend === "bull") return "border-green-500/30 bg-green-500/10 text-green-500";
  if (trend === "bear") return "border-red-500/30 bg-red-500/10 text-red-500";
  if (trend === "sideways") return "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-500";
  return "border-border/50 bg-muted/20 text-muted-foreground";
}

function getResearchVolatilityTone(volatility: CurrentResearchRegime["volatility"]): string {
  if (volatility === "crisis") return "border-red-500/40 bg-red-500/10 text-red-500";
  if (volatility === "elevated") return "border-orange-500/30 bg-orange-500/10 text-orange-500";
  if (volatility === "normal") return "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-500";
  if (volatility === "low") return "border-sky-500/30 bg-sky-500/10 text-sky-500";
  return "border-border/50 bg-muted/20 text-muted-foreground";
}

function getResearchBreadthTone(breadth: CurrentResearchRegime["breadth"]): string {
  if (breadth === "expanding") return "border-green-500/30 bg-green-500/10 text-green-500";
  if (breadth === "contracting") return "border-red-500/30 bg-red-500/10 text-red-500";
  if (breadth === "neutral") return "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-500";
  return "border-border/50 bg-muted/20 text-muted-foreground";
}

function getResearchPanelClass(regime: CurrentResearchRegime | undefined): string {
  if (regime?.volatility === "crisis") return "border-red-500/60 bg-red-500/5 animate-pulse";
  if (regime?.trend === "unknown" || regime?.dataQuality === "insufficient") return "border-border/50 bg-muted/10";
  return "border-border/50";
}

function formatResearchPct(value: number | null | undefined): string {
  if (value == null) return "—";
  return `${Math.round(value * 100)}%`;
}

function formatResearchStrategy(strategy: string): string {
  return STRATEGY_LABELS[strategy] ?? strategy;
}

function getPipelineStatusMeta(status: ResearchPipelineStatus): { label: string; className: string } {
  if (status === "queued") return { label: "QUEUED", className: "border-blue-500/30 bg-blue-500/10 text-blue-500" };
  if (status === "blocked") return { label: "BLOCKED", className: "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-500" };
  if (status === "waiting") return { label: "⏳ WAITING", className: "border-slate-500/30 bg-slate-500/10 text-slate-500" };
  if (status === "ready") return { label: "🔵 READY", className: "border-blue-500/30 bg-blue-500/10 text-blue-500" };
  if (status === "running") return { label: "🔄 RUNNING", className: "border-blue-500/30 bg-blue-500/10 text-blue-500" };
  if (status === "backtest_ok") return { label: "✅ BACKTEST OK", className: "border-green-500/30 bg-green-500/10 text-green-500" };
  if (status === "backtest_fail") return { label: "❌ BACKTEST FAIL", className: "border-red-500/30 bg-red-500/10 text-red-500" };
  if (status === "wf_ok") return { label: "✅ WF OK", className: "border-green-500/30 bg-green-500/10 text-green-500" };
  if (status === "wf_fail") return { label: "❌ WF FAIL", className: "border-red-500/30 bg-red-500/10 text-red-500" };
  if (status === "tournament") return { label: "🏆 TOURNAMENT", className: "border-purple-500/30 bg-purple-500/10 text-purple-500" };
  if (status === "paper_queue") return { label: "📋 PAPER QUEUE", className: "border-cyan-500/30 bg-cyan-500/10 text-cyan-500" };
  if (status === "paper_active") return { label: "🟢 PAPER ACTIVE", className: "border-green-500/30 bg-green-500/10 text-green-500" };
  return { label: "⛔ SUSPENDED", className: "border-red-500/30 bg-red-500/10 text-red-500" };
}

function getPaperExpectationClass(status: PaperTradeActivityResponse["summary"]["expectation"]["status"]): string {
  if (status === "on_track") return "border-green-500/30 bg-green-500/10 text-green-500";
  if (status === "watch" || status === "collecting") return "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-500";
  if (status === "behind") return "border-red-500/30 bg-red-500/10 text-red-500";
  return "border-border/50 bg-muted/20 text-muted-foreground";
}

function getResearchDataStatusClass(ready: boolean): string {
  return ready
    ? "border-green-500/30 bg-green-500/10 text-green-500"
    : "border-red-500/30 bg-red-500/10 text-red-500";
}

function getBackfillJobLabel(job: ResearchBackfillJob | null): string {
  if (!job) return "Idle";
  if (job.status === "running") return "Running";
  if (job.status === "completed") return "Complete";
  return "Failed";
}

function getSignalStatusBadgeClass(status: DashboardData["signals"][number]["status"]): string {
  if (status === "executed") return "border-green-500/30 bg-green-500/10 text-green-500";
  if (status === "filtered") return "border-red-500/30 bg-red-500/10 text-red-500";
  if (status === "execution_blocked") {
    return "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-500";
  }
  return "border-blue-500/30 bg-blue-500/10 text-blue-500";
}

function getSignalStatusLabel(status: DashboardData["signals"][number]["status"]): string {
  if (status === "executed") return "Executed";
  if (status === "filtered") return "Filtered";
  if (status === "execution_blocked") return "Execution Blocked";
  return "Candidate";
}

function getKronosBadgeClass(kronos: DashboardData["signals"][number]["kronos"]): string {
  if (!kronos || kronos.status === "disabled") return "border-border/50 bg-muted/20 text-muted-foreground";
  if (kronos.gateAction === "block" || kronos.status === "disagree") return "border-red-500/30 bg-red-500/10 text-red-500";
  if (kronos.gateAction === "execution_blocked" || kronos.status === "unavailable" || kronos.status === "insufficient_context") {
    return "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-500";
  }
  if (kronos.status === "agree") return "border-green-500/30 bg-green-500/10 text-green-500";
  return "border-blue-500/30 bg-blue-500/10 text-blue-500";
}

function getKronosLabel(kronos: DashboardData["signals"][number]["kronos"]): string {
  if (!kronos) return "None";
  if (kronos.status === "insufficient_context") return "Context";
  if (kronos.status === "unavailable") return "Down";
  return kronos.status ? kronos.status.replace("_", " ") : "None";
}

function getKronosTitle(kronos: DashboardData["signals"][number]["kronos"]): string {
  if (!kronos) return "No Kronos snapshot";
  const directional = kronos.directionalReturnPct == null ? "n/a" : `${(kronos.directionalReturnPct * 100).toFixed(2)}%`;
  const edge = kronos.edgeAtr == null ? "n/a" : kronos.edgeAtr.toFixed(2);
  return `${kronos.model ?? "Kronos"} ${kronos.timeframe ?? ""} ${kronos.gateAction ?? ""} | directional ${directional} | edge ${edge} ATR | ${kronos.reason ?? ""}`;
}

function getRelativeStrengthBadgeClass(tier: DashboardData["signals"][number]["relativeStrengthTier"]): string {
  if (tier === "leader") return "border-green-500/30 bg-green-500/10 text-green-500";
  if (tier === "laggard") return "border-red-500/30 bg-red-500/10 text-red-500";
  return "border-border/50 bg-muted/20 text-muted-foreground";
}

function getAttributionCellClass(winRate: number | null, tradeCount: number): string {
  if (tradeCount < 5 || winRate == null) {
    return "border-border/50 bg-muted/20 text-muted-foreground";
  }
  if (winRate > 0.6) {
    return "border-green-500/30 bg-green-500/10 text-green-500";
  }
  if (winRate < 0.45) {
    return "border-red-500/30 bg-red-500/10 text-red-500";
  }
  return "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-500";
}

function formatAttributionRegime(regime: AttributionBucket["regime"]): string {
  if (regime === "volatile") return "Volatile";
  if (regime === "ranging") return "Ranging";
  if (regime === "trending") return "Trending";
  return "Unknown";
}

function getInsightBadgeClass(type: AttributionInsight["type"]): string {
  if (type === "strong_edge") return "border-green-500/30 bg-green-500/10 text-green-500";
  if (type === "weak_edge") return "border-red-500/30 bg-red-500/10 text-red-500";
  if (type === "regime_mismatch") return "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-500";
  return "border-border/50 bg-muted/20 text-muted-foreground";
}

function getRecommendationConfidenceClass(confidence: WeightRecommendation["confidence"]): string {
  if (confidence === "high") return "border-green-500/30 bg-green-500/10 text-green-500";
  if (confidence === "medium") return "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-500";
  return "border-border/50 bg-muted/20 text-muted-foreground";
}

function KpiCard({ title, value, subtitle, icon: Icon, trend }: {
  title: string;
  value: string;
  subtitle?: string;
  icon: any;
  trend?: "up" | "down" | "neutral";
}) {
  return (
    <Card className="border-border/50" data-testid={`kpi-${title.toLowerCase().replace(/\s+/g, '-')}`}>
      <CardContent className="p-4">
        <div className="flex items-center justify-between mb-2">
          <span className="text-[10px] text-muted-foreground uppercase tracking-wider font-medium">{title}</span>
          <div className="p-1.5 rounded-md bg-muted/50">
            <Icon className="h-3.5 w-3.5 text-muted-foreground" />
          </div>
        </div>
        <div className={`text-lg font-semibold tabular-nums ${
          trend === "up" ? "text-profit" : trend === "down" ? "text-loss" : ""
        }`}>
          {value}
        </div>
        {subtitle && (
          <p className="text-[10px] text-muted-foreground mt-1">{subtitle}</p>
        )}
      </CardContent>
    </Card>
  );
}

export default function Dashboard() {
  const queryClient = useQueryClient();
  const [apiKeyId, setApiKeyId] = useState("");
  const [apiSecretKey, setApiSecretKey] = useState("");
  const [reconciliationOpen, setReconciliationOpen] = useState(false);
  const [tuningForm, setTuningForm] = useState<TuningFormState | null>(null);
  const [activeTab, setActiveTab] = useState("positions");
  const [signalsTradesDay, setSignalsTradesDay] = useState(() => torontoTodayYmd());
  const [signalStatusFilter, setSignalStatusFilter] = useState<"all" | "executed" | "filtered" | "candidate" | "execution_blocked">("all");
  const [attributionDays, setAttributionDays] = useState<30 | 90 | 0>(30);
  const [mlBackfillReport, setMlBackfillReport] = useState<MlBackfillReport | null>(null);

  const { data: coreData, isLoading: coreLoading } = useQuery<DashboardCoreData>({
    queryKey: ["/api/dashboard/core", signalsTradesDay],
    queryFn: async () => {
      const q = `?day=${encodeURIComponent(signalsTradesDay)}`;
      const res = await apiRequest("GET", `/api/dashboard/core${q}`);
      return res.json();
    },
    placeholderData: (previousData) => previousData,
    staleTime: 5_000,
    refetchInterval: 5_000,
    refetchIntervalInBackground: false,
  });

  const { data: positionsData, isLoading: positionsLoading } = useQuery<DashboardPositionsData>({
    queryKey: ["/api/dashboard/positions"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/dashboard/positions");
      return res.json();
    },
    placeholderData: (previousData) => previousData,
    staleTime: 15_000,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });

  const { data: analyticsData, isLoading: analyticsLoading } = useQuery<DashboardAnalyticsData>({
    queryKey: ["/api/dashboard/analytics"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/dashboard/analytics");
      return res.json();
    },
    placeholderData: (previousData) => previousData,
    staleTime: 30_000,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });

  const { data: signalsData } = useQuery<DashboardSignalsData>({
    queryKey: ["/api/dashboard/signals", signalsTradesDay],
    queryFn: async () => {
      const q = `?day=${encodeURIComponent(signalsTradesDay)}`;
      const res = await apiRequest("GET", `/api/dashboard/signals${q}`);
      return res.json();
    },
    enabled: activeTab === "signals",
    placeholderData: (previousData) => previousData,
    staleTime: 15_000,
    refetchInterval: activeTab === "signals" ? 15_000 : false,
    refetchIntervalInBackground: false,
  });

  const { data: mlData } = useQuery<DashboardMlData>({
    queryKey: ["/api/dashboard/ml"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/dashboard/ml");
      return res.json();
    },
    enabled: activeTab === "signals" || activeTab === "admin",
    placeholderData: (previousData) => previousData,
    staleTime: 60_000,
    refetchInterval: activeTab === "signals" || activeTab === "admin" ? 60_000 : false,
    refetchIntervalInBackground: false,
  });

  const { data: currentResearchRegime = EMPTY_CURRENT_RESEARCH_REGIME } = useQuery<CurrentResearchRegime>({
    queryKey: ["/api/research/current-regime"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/research/current-regime");
      return res.json();
    },
    placeholderData: (previousData) => previousData,
    staleTime: 60_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });

  const { data: researchPipeline } = useQuery<ResearchPipelineStatusResponse>({
    queryKey: ["/api/research/strategy-pipeline"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/research/strategy-pipeline");
      return res.json();
    },
    placeholderData: (previousData) => previousData,
    staleTime: 60_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });

  const { data: researchDataStatus } = useQuery<ResearchDataStatusResponse>({
    queryKey: ["/api/research/pipeline-status"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/research/pipeline-status");
      return res.json();
    },
    placeholderData: (previousData) => previousData,
    staleTime: 30_000,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });

  const { data: researchBackfillStatus } = useQuery<ResearchBackfillStatusResponse>({
    queryKey: ["/api/research/backfill/status"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/research/backfill/status");
      return res.json();
    },
    placeholderData: (previousData) => previousData,
    staleTime: 5_000,
    refetchInterval: 5_000,
    refetchIntervalInBackground: false,
  });

  const startResearchBackfill = useMutation({
    mutationFn: async (type: "30min" | "vix" | "earnings") => {
      const res = await apiRequest("POST", `/api/research/backfill/${type}`);
      return res.json();
    },
    onSuccess: async (_payload, type) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["/api/research/backfill/status"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/research/pipeline-status"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/research/strategy-pipeline"] }),
      ]);
      toast({
        title: "Backfill started",
        description: `${type === "30min" ? "30Min bars" : type === "vix" ? "VIX history" : "Earnings events"} job is running in the background.`,
      });
    },
    onError: (error: Error) => {
      toast({
        title: "Backfill failed to start",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const runStrategyBacktest = useMutation({
    mutationFn: async (strategyName: string) => {
      const res = await apiRequest("POST", `/api/research/strategy-pipeline/${encodeURIComponent(strategyName)}/run-backtest`, {
        strategy: strategyName,
      });
      return res.json();
    },
    onSuccess: async (payload: { runId?: number; jobId?: number }, strategyName) => {
      await queryClient.invalidateQueries({ queryKey: ["/api/research/strategy-pipeline"] });
      toast({
        title: "Backtest queued",
        description: `${formatResearchStrategy(strategyName)} job ${payload.runId ?? payload.jobId ?? ""}`.trim(),
      });
    },
    onError: async (error: Error) => {
      await queryClient.invalidateQueries({ queryKey: ["/api/research/strategy-pipeline"] });
      toast({
        title: "Backtest not queued",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  // Bot trades opened on the selected Toronto calendar day
  const { data: botTrades } = useQuery<BotTradeRecord[]>({
    queryKey: ["/api/trades", signalsTradesDay],
    queryFn: async () => {
      const q = `?day=${encodeURIComponent(signalsTradesDay)}`;
      const res = await apiRequest("GET", `/api/trades${q}`);
      return res.json();
    },
    placeholderData: (previousData) => previousData,
    staleTime: 30_000,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });

  const emptyPaperTradeActivity: PaperTradeActivityResponse = {
    ok: true,
    calendarDay: signalsTradesDay,
    generatedAt: new Date(0).toISOString(),
    events: [],
    summary: {
      todayPnl: 0,
      openPositions: 0,
      openPaperPositions: 0,
      activeStrategies: [],
      activeStrategyPnl: 0,
      closedTradesToday: 0,
      expectation: {
        status: "no_active_paper_strategy",
        label: "LOADING",
        detail: "",
      },
    },
  };

  const { data: paperTradeActivity = emptyPaperTradeActivity } = useQuery<PaperTradeActivityResponse>({
    queryKey: ["/api/research/paper-trade-activity", signalsTradesDay],
    queryFn: async () => {
      const q = `?day=${encodeURIComponent(signalsTradesDay)}&limit=8`;
      const res = await apiRequest("GET", `/api/research/paper-trade-activity${q}`);
      return res.json();
    },
    placeholderData: (previousData) => previousData,
    staleTime: 15_000,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });

  const { data: alpacaAdmin } = useQuery<AlpacaAdminStatus>({
    queryKey: ["/api/admin/alpaca-credentials"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/admin/alpaca-credentials");
      return res.json();
    },
  });

  const { data: tuningConfig, isLoading: tuningLoading } = useQuery<TuningConfigResponse>({
    queryKey: ["/api/admin/tuning-config"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/admin/tuning-config");
      return res.json();
    },
    enabled: activeTab === "admin",
  });

  const { data: health } = useQuery<HealthResponse>({
    queryKey: ["/api/health"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/health");
      return res.json();
    },
    placeholderData: (previousData) => previousData,
    staleTime: 15_000,
    refetchInterval: 15000,
    refetchIntervalInBackground: false,
  });

  const { data: signalHealth } = useQuery<SignalHealthResponse>({
    queryKey: ["/api/signals/health"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/signals/health");
      return res.json();
    },
    enabled: activeTab === "signals",
    placeholderData: (previousData) => previousData,
    staleTime: 15_000,
    refetchInterval: activeTab === "signals" ? 15000 : false,
    refetchIntervalInBackground: false,
  });

  const { data: reconciliationHistory } = useQuery<ReconciliationHealth[]>({
    queryKey: ["/api/reconciliation/history", 20],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/reconciliation/history?limit=20");
      return res.json();
    },
    enabled: reconciliationOpen,
    placeholderData: (previousData) => previousData,
    staleTime: 30_000,
    refetchInterval: reconciliationOpen ? 30000 : false,
    refetchIntervalInBackground: false,
  });

  const { data: watchlistSentiment } = useQuery<Record<string, DashboardSentimentRow>>({
    queryKey: ["/api/sentiment"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/sentiment");
      return res.json();
    },
    enabled: activeTab === "signals",
    retry: false,
    placeholderData: (previousData) => previousData,
    staleTime: 300_000,
    refetchInterval: activeTab === "signals" ? 300000 : false,
    refetchIntervalInBackground: false,
  });

  const { data: canadaSummary, isFetching: canadaSummaryFetching } = useQuery<CanadaPaperSummary>({
    queryKey: ["/api/canada/summary"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/canada/summary");
      return res.json();
    },
    enabled: activeTab === "market",
    placeholderData: (previousData) => previousData,
    staleTime: 60_000,
    refetchInterval: activeTab === "market" ? 60_000 : false,
    refetchIntervalInBackground: false,
  });

  useEffect(() => {
    if (!tuningConfig?.settings) return;
    setTuningForm(tuningSettingsToFormState(tuningConfig.settings));
  }, [tuningConfig]);

  const invalidateDashboardSlices = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["/api/dashboard/core"] }),
      queryClient.invalidateQueries({ queryKey: ["/api/dashboard/positions"] }),
      queryClient.invalidateQueries({ queryKey: ["/api/dashboard/analytics"] }),
      queryClient.invalidateQueries({ queryKey: ["/api/dashboard/ml"] }),
      queryClient.invalidateQueries({ queryKey: ["/api/dashboard/signals"] }),
      queryClient.invalidateQueries({ queryKey: ["/api/market"] }),
      queryClient.invalidateQueries({ queryKey: ["/api/health"] }),
      queryClient.invalidateQueries({ queryKey: ["/api/canada/summary"] }),
    ]);
  };

  const runCanadaCycle = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/canada/run", { forceRefresh: true });
      return res.json() as Promise<CanadaPaperSummary>;
    },
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: ["/api/canada/summary"] });
      await queryClient.invalidateQueries({ queryKey: ["/api/dashboard/signals"] });
      toast({
        title: "Canada scan complete",
        description: `Scanned ${result.scanned ?? 0}, signals ${result.signalsCreated ?? 0}, opened ${result.openedTrades ?? 0}.`,
      });
    },
    onError: (e: Error) => {
      toast({
        title: "Canada scan failed",
        description: e.message,
        variant: "destructive",
      });
    },
  });

  const { data: attributionReport, isFetching: attributionLoading } = useQuery<AttributionReport>({
    queryKey: ["/api/analytics/attribution", attributionDays],
    queryFn: async () => {
      const params = new URLSearchParams({
        minTrades: "1",
      });
      if (attributionDays > 0) {
        params.set("days", String(attributionDays));
      }
      const res = await apiRequest("GET", `/api/analytics/attribution?${params.toString()}`);
      return res.json();
    },
    enabled: activeTab === "agent",
    refetchInterval: activeTab === "agent" ? 60_000 : false,
  });

  const { data: recommendationSet, isFetching: recommendationLoading } = useQuery<RecommendationSet>({
    queryKey: ["/api/analytics/recommendations", attributionDays],
    queryFn: async () => {
      const params = new URLSearchParams({
        days: String(attributionDays === 0 ? 90 : attributionDays),
      });
      const res = await apiRequest("GET", `/api/analytics/recommendations?${params.toString()}`);
      return res.json();
    },
    enabled: activeTab === "agent",
    refetchInterval: activeTab === "agent" ? 60_000 : false,
  });

  const saveAlpacaCreds = useMutation({
    mutationFn: () =>
      apiRequest("PUT", "/api/admin/alpaca-credentials", {
        apiKeyId,
        apiSecretKey,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["/api/admin/alpaca-credentials"] });
      await invalidateDashboardSlices();
      setApiSecretKey("");
      toast({ title: "Saved", description: "Alpaca keys stored in the database and applied." });
    },
    onError: (e: Error) => {
      toast({
        title: "Save failed",
        description: e.message,
        variant: "destructive",
      });
    },
  });

  const clearAlpacaCreds = useMutation({
    mutationFn: () => apiRequest("DELETE", "/api/admin/alpaca-credentials"),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["/api/admin/alpaca-credentials"] });
      await invalidateDashboardSlices();
      setApiKeyId("");
      setApiSecretKey("");
      toast({
        title: "Cleared",
        description: "Keys removed from the database. Environment variables apply if set.",
      });
    },
    onError: (e: Error) => {
      toast({
        title: "Clear failed",
        description: e.message,
        variant: "destructive",
      });
    },
  });

  const saveTuningConfig = useMutation({
    mutationFn: async () => {
      if (!tuningForm) {
        throw new Error("Tuning settings are not loaded yet.");
      }
      const payload = tuningFormStateToSettings(tuningForm);
      const res = await apiRequest("PUT", "/api/admin/tuning-config", payload);
      return res.json() as Promise<TuningConfigResponse & { ok: true; restarted: boolean }>;
    },
    onSuccess: async (result) => {
      setTuningForm(tuningSettingsToFormState(result.settings));
      await queryClient.invalidateQueries({ queryKey: ["/api/admin/tuning-config"] });
      await invalidateDashboardSlices();
      await queryClient.invalidateQueries({ queryKey: ["/api/circuit-breaker"] });
      toast({
        title: "Tuning saved",
        description: result.restarted
          ? "Per-user tuning saved and your engine worker restarted."
          : "Per-user tuning saved. It will apply the next time your engine starts.",
      });
    },
    onError: (e: Error) => {
      toast({
        title: "Save failed",
        description: e.message,
        variant: "destructive",
      });
    },
  });

  const resetTuningConfig = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("DELETE", "/api/admin/tuning-config");
      return res.json() as Promise<TuningConfigResponse & { ok: true; restarted: boolean }>;
    },
    onSuccess: async (result) => {
      setTuningForm(tuningSettingsToFormState(result.settings));
      await queryClient.invalidateQueries({ queryKey: ["/api/admin/tuning-config"] });
      await invalidateDashboardSlices();
      await queryClient.invalidateQueries({ queryKey: ["/api/circuit-breaker"] });
      toast({
        title: "Defaults restored",
        description: result.restarted
          ? "Environment defaults restored and your engine worker restarted."
          : "Environment defaults restored for this user.",
      });
    },
    onError: (e: Error) => {
      toast({
        title: "Reset failed",
        description: e.message,
        variant: "destructive",
      });
    },
  });

  const runMlBackfillDryRun = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/admin/ml/backfill", {
        dryRun: true,
      });
      return res.json() as Promise<MlBackfillReport>;
    },
    onSuccess: (report) => {
      setMlBackfillReport(report);
      toast({
        title: "Dry run complete",
        description: `${report.summary.reconstructable} of ${report.totalEligible} trades look reconstructable.`,
      });
    },
    onError: (e: Error) => {
      toast({
        title: "Dry run failed",
        description: e.message,
        variant: "destructive",
      });
    },
  });

  const trainMlModel = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/admin/ml/train", {
        persist: true,
      });
      return res.json() as Promise<DashboardData["mlTrainingReport"]>;
    },
    onSuccess: async (report) => {
      await invalidateDashboardSlices();
      toast({
        title: "Training complete",
        description: report.deploymentReady
          ? "Logistic candidate beat the heuristic on the holdout gate."
          : "Logistic candidate trained. Review holdout metrics before deploying.",
      });
    },
    onError: (e: Error) => {
      toast({
        title: "Training failed",
        description: e.message,
        variant: "destructive",
      });
    },
  });

  const promoteMlModel = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/admin/ml/promote", {
        modelVersion: shadowSummary.shadowModel ?? undefined,
      });
      return res.json();
    },
    onSuccess: async () => {
      await invalidateDashboardSlices();
      toast({
        title: "Model promoted",
        description: "The shadow logistic model is now live, with heuristic fallback in uncertain regimes.",
      });
    },
    onError: (e: Error) => {
      toast({
        title: "Promotion blocked",
        description: e.message,
        variant: "destructive",
      });
    },
  });

  const tripCircuitBreaker = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/admin/circuit-breaker/trip", {
        reason: "Manual trip from dashboard",
      });
      return res.json();
    },
    onSuccess: async () => {
      await invalidateDashboardSlices();
      toast({ title: "Circuit breaker tripped", description: "Trading has been paused and positions are flattening." });
    },
    onError: (e: Error) => {
      toast({ title: "Trip failed", description: e.message, variant: "destructive" });
    },
  });

  const resetCircuitBreaker = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/admin/circuit-breaker/reset", {});
      return res.json();
    },
    onSuccess: async () => {
      await invalidateDashboardSlices();
      toast({ title: "Circuit breaker reset", description: "Trading is active again." });
    },
    onError: (e: Error) => {
      toast({ title: "Reset failed", description: e.message, variant: "destructive" });
    },
  });

  const applyWeightRecommendation = useMutation({
    mutationFn: async (recommendation: WeightRecommendation) => {
      const res = await apiRequest("POST", "/api/admin/weights/apply", {
        strategy: recommendation.strategy,
        recommendedWeight: recommendation.recommendedWeight,
        recommendationId: recommendation.recommendationId,
        days: attributionDays === 0 ? 90 : attributionDays,
      });
      return res.json();
    },
    onSuccess: async () => {
      await invalidateDashboardSlices();
      await queryClient.invalidateQueries({ queryKey: ["/api/analytics/recommendations"] });
      toast({
        title: "Weight applied",
        description: "Strategy weights were updated and normalized.",
      });
    },
    onError: (e: Error) => {
      toast({
        title: "Apply failed",
        description: e.message,
        variant: "destructive",
      });
    },
  });

  const dismissWeightRecommendation = useMutation({
    mutationFn: async (recommendation: WeightRecommendation) => {
      const res = await apiRequest("POST", "/api/admin/weights/dismiss", {
        strategy: recommendation.strategy,
        recommendationId: recommendation.recommendationId,
        days: attributionDays === 0 ? 90 : attributionDays,
      });
      return res.json();
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["/api/analytics/recommendations"] });
      toast({
        title: "Recommendation dismissed",
        description: "It will stay suppressed for the next 24 hours.",
      });
    },
    onError: (e: Error) => {
      toast({
        title: "Dismiss failed",
        description: e.message,
        variant: "destructive",
      });
    },
  });

  const applyAllEligibleRecommendations = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/admin/weights/apply-all-eligible", {
        days: attributionDays === 0 ? 90 : attributionDays,
      });
      return res.json();
    },
    onSuccess: async () => {
      await invalidateDashboardSlices();
      await queryClient.invalidateQueries({ queryKey: ["/api/analytics/recommendations"] });
      toast({
        title: "Eligible weights applied",
        description: "High-confidence recommendations were applied together.",
      });
    },
    onError: (e: Error) => {
      toast({
        title: "Apply all failed",
        description: e.message,
        variant: "destructive",
      });
    },
  });

  const setTuningField = (key: TuningFieldKey, value: string | boolean) => {
    setTuningForm((current) => {
      if (!current) return current;
      return {
        ...current,
        [key]: value,
      };
    });
  };

  if (coreLoading || positionsLoading || analyticsLoading || !coreData || !positionsData || !analyticsData) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <Activity className="h-8 w-8 text-primary animate-spin" />
          <p className="text-sm text-muted-foreground">Connecting to Alpaca...</p>
        </div>
      </div>
    );
  }

  const {
    portfolio,
    accountData,
    agentReward,
    circuitBreaker,
    marketRegime,
    watchlistConfig,
    isMarketOpen,
    nextOpen,
  } = coreData;
  const {
    positions,
    riskSummary,
    marketData,
  } = positionsData;
  const { equityCurve } = analyticsData;
  const signals = signalsData?.signals ?? [];
  const mlSummary = mlData?.mlSummary ?? EMPTY_ML_SUMMARY;
  const mlTrainingReport = mlData?.mlTrainingReport ?? EMPTY_ML_TRAINING_REPORT;
  const shadowSummary = mlData?.shadowSummary ?? EMPTY_SHADOW_SUMMARY;
  const strategyWeights = agentReward ? JSON.parse(agentReward.strategyWeights) : {};

  const equityData = equityCurve.map((point) => ({
    time: formatShortTime(point.timestamp),
    value: point.value,
  }));

  const weightData = Object.entries(strategyWeights).map(([key, value]) => ({
    name: STRATEGY_LABELS[key] || key,
    value: Math.round(Number(value) * 1000) / 10,
    color: STRATEGY_COLORS[key] || "#666",
  }));

  const radarData = Object.entries(strategyWeights).map(([key, value]) => ({
    strategy: STRATEGY_LABELS[key] || key,
    weight: Math.round(Number(value) * 100),
    performance: Math.round(Number(value) * 100 + (Math.random() * 20 - 10)),
  }));

  const signalStatusCounts = {
    all: signals.length,
    executed: signals.filter((sig) => sig.status === "executed").length,
    filtered: signals.filter((sig) => sig.status === "filtered").length,
    candidate: signals.filter((sig) => sig.status === "candidate").length,
    execution_blocked: signals.filter((sig) => sig.status === "execution_blocked").length,
  };
  const signalDisplayLimit =
    signalStatusFilter === "candidate" || signalStatusFilter === "execution_blocked" ? 2000 : 200;
  const recentSignals = [...(
    signalStatusFilter === "all"
      ? signals
      : signals.filter((sig) => sig.status === signalStatusFilter)
  )]
    .sort(sortSignalsForDisplay)
    .slice(0, signalDisplayLimit);
  const recentSignalAssetCounts = recentSignals.reduce(
    (counts, signal) => {
      const assetType = resolveSignalAssetType(signal);
      counts[assetType] += 1;
      return counts;
    },
    { stock: 0, crypto: 0, ca_stock: 0 },
  );
  const runtimeBypassActive =
    shadowSummary.liveModel === "logistic-v1" &&
    marketRegime?.regime === "uncertain";
  const runtimeModelToneClass =
    shadowSummary.liveModel === "logistic-v1"
      ? runtimeBypassActive
        ? "text-amber-500"
        : "text-green-500"
      : "text-muted-foreground";
  const attributionStrategies = Array.from(
    new Set((attributionReport?.buckets ?? []).map((bucket) => bucket.strategy)),
  ).sort((a, b) => {
    const aLabel = STRATEGY_LABELS[a] ?? a;
    const bLabel = STRATEGY_LABELS[b] ?? b;
    return aLabel.localeCompare(bLabel);
  });
  const attributionRegimes: AttributionBucket["regime"][] = ["trending", "ranging", "volatile"];
  const attributionBucketMap = new Map(
    (attributionReport?.buckets ?? []).map((bucket) => [`${bucket.strategy}:${bucket.regime}`, bucket] as const),
  );
  const attributionOverallByStrategy = new Map(
    attributionStrategies.map((strategy) => {
      const strategyBuckets = (attributionReport?.buckets ?? []).filter((bucket) => bucket.strategy === strategy);
      const tradeCount = strategyBuckets.reduce((sum, bucket) => sum + bucket.tradeCount, 0);
      const totalProfitLoss = strategyBuckets.reduce((sum, bucket) => sum + bucket.totalProfitLoss, 0);
      const weightedHold = strategyBuckets.reduce((sum, bucket) => sum + bucket.avgHoldMinutes * bucket.tradeCount, 0);
      const winsEstimate = strategyBuckets.reduce((sum, bucket) => sum + bucket.winRate * bucket.tradeCount, 0);
      const winRate = tradeCount > 0 ? winsEstimate / tradeCount : null;
      return [strategy, {
        tradeCount,
        winRate,
        totalProfitLoss,
        avgHoldMinutes: tradeCount > 0 ? weightedHold / tradeCount : 0,
      }] as const;
    }),
  );
  const attributionUnknownTrades = (attributionReport?.buckets ?? [])
    .filter((bucket) => bucket.regime === "unknown")
    .reduce((sum, bucket) => sum + bucket.tradeCount, 0);
  const dailyPnl = portfolio.dailyPnl;
  const dailyPnlPct = accountData && accountData.lastEquity > 0
    ? (dailyPnl / accountData.lastEquity) * 100
    : 0;

  // Only Alpaca `us_option` (and matching bot rows) — not the "options" *strategy* on stocks.
  const optionPositions = positions.filter((p) => p.type === "option");

  const totalUnrealizedPnl = positions.reduce((sum, p) => sum + p.unrealizedPnl, 0);
  const reconciliationPill = getReconciliationPillState(health);
  const latestReconciliation = health?.lastReconciliation ?? null;
  const signalFlowState = getSignalFlowState(signalHealth);
  const last5SignalHealth = signalHealth?.last5min;
  const signalFilterRate = last5SignalHealth?.filterRate ?? 0;
  const topBlockerMax = Math.max(...(signalHealth?.topBlockers.map((blocker) => blocker.count) ?? [1]));
  const displayIsMarketOpen = health?.isMarketOpen ?? isMarketOpen;
  const displayNextOpen = health?.nextOpen ?? nextOpen;
  const displayMarketStatus = health?.marketStatus ?? (displayIsMarketOpen ? "open" : "closed");
  const sentimentHighlights = Object.values(watchlistSentiment ?? {})
    .sort((a, b) => Math.abs(b.score) - Math.abs(a.score))
    .slice(0, 6);
  const researchPipelineStrategies = researchPipeline?.strategies ?? [
    {
      strategyName: "relative_strength_rotation",
      label: "Relative Strength Rotation",
      status: currentResearchRegime?.dataQuality === "insufficient" ? "waiting" : "ready",
      nextActionRequired: currentResearchRegime?.dataQuality === "insufficient" ? "Need daily bars" : "Run backtest",
      missingData: currentResearchRegime?.dataQuality === "insufficient" ? ["daily_bars"] : [],
      blockingReason: null,
    },
    {
      strategyName: "opening_range_breakout",
      label: "Opening Range Breakout",
      status: "waiting",
      nextActionRequired: "Need 30min bars",
      missingData: ["30min_bars"],
      blockingReason: null,
    },
    {
      strategyName: "earnings_drift",
      label: "Earnings Drift",
      status: "waiting",
      nextActionRequired: "Need earnings events",
      missingData: ["earnings_events"],
      blockingReason: null,
    },
    {
      strategyName: "vix_mean_reversion",
      label: "VIX Mean Reversion",
      status: currentResearchRegime?.missingData?.includes("vix_bars") ? "waiting" : "ready",
      nextActionRequired: currentResearchRegime?.missingData?.includes("vix_bars") ? "Need VIX" : "Run backtest",
      missingData: currentResearchRegime?.missingData?.includes("vix_bars") ? ["vix_bars"] : [],
      blockingReason: null,
    },
    {
      strategyName: "statistical_pairs_trading",
      label: "Statistical Pairs Trading",
      status: currentResearchRegime?.dataQuality === "insufficient" ? "waiting" : "ready",
      nextActionRequired: currentResearchRegime?.dataQuality === "insufficient" ? "Need daily bars" : "Run backtest",
      missingData: currentResearchRegime?.dataQuality === "insufficient" ? ["daily_bars"] : [],
      blockingReason: null,
    },
  ] satisfies ResearchPipelineStrategy[];
  const researchPipelineMissingData = Array.from(
    new Set(researchPipelineStrategies.flatMap((strategy) => strategy.missingData)),
  );
  const dataAvailability = researchDataStatus?.dataAvailability;
  const researchDataRows = [
    {
      label: "Daily bars",
      rows: dataAvailability?.dailyBars.rows ?? 0,
      symbols: dataAvailability?.dailyBars.symbols ?? null,
      ready: dataAvailability?.dailyBars.ready ?? false,
    },
    {
      label: "30Min bars",
      rows: dataAvailability?.thirtyMinuteBars.rows ?? 0,
      symbols: dataAvailability?.thirtyMinuteBars.symbols ?? null,
      ready: dataAvailability?.thirtyMinuteBars.ready ?? false,
    },
    {
      label: "5Min bars",
      rows: dataAvailability?.fiveMinuteBars.rows ?? 0,
      symbols: dataAvailability?.fiveMinuteBars.symbols ?? null,
      ready: dataAvailability?.fiveMinuteBars.ready ?? false,
    },
    {
      label: "VIX history",
      rows: dataAvailability?.vixBars.rows ?? 0,
      symbols: null,
      ready: dataAvailability?.vixBars.ready ?? false,
    },
    {
      label: "Earnings events",
      rows: dataAvailability?.earningsEvents.rows ?? 0,
      symbols: null,
      ready: dataAvailability?.earningsEvents.ready ?? false,
    },
  ];
  const backfill30MinJob = researchBackfillStatus?.jobs["30min"] ?? null;
  const backfillVixJob = researchBackfillStatus?.jobs.vix ?? null;
  const backfillEarningsJob = researchBackfillStatus?.jobs.earnings ?? null;

  return (
    <div className="min-h-screen bg-background">
      <TopNav title="TradeBot AI" subtitle="Alpaca Paper Trading">
        <div className="flex items-center gap-1.5">
          <CircleDot className={`h-2.5 w-2.5 ${
            displayMarketStatus === "open"
              ? "text-green-500 animate-pulse-dot"
              : displayMarketStatus === "closed"
                ? "text-amber-500"
                : "text-muted-foreground"
          }`} />
          <span className="text-xs text-muted-foreground">
            {displayMarketStatus === "open"
              ? "Market Open"
              : displayMarketStatus === "closed"
                ? "Market Closed"
                : "Market Status Unknown"}
          </span>
        </div>
        <Popover open={reconciliationOpen} onOpenChange={setReconciliationOpen}>
          <PopoverTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className={`h-7 gap-1.5 px-2 text-[10px] font-mono ${reconciliationPill.className}`}
            >
              <CircleDot className="h-2.5 w-2.5 fill-current" />
              <span>{reconciliationPill.label}</span>
              {reconciliationPill.detail ? <span className="text-muted-foreground">{reconciliationPill.detail}</span> : null}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-[360px] border-border/50 bg-background/95 p-3 text-xs backdrop-blur">
            <div className="space-y-3">
              <div className="space-y-1">
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Reconciliation Health</p>
                <p className="font-medium text-foreground">
                  {health?.engineStatus === "stopped"
                    ? "Engine stopped"
                    : latestReconciliation
                      ? `${reconciliationPill.label} · ${reconciliationPill.detail ?? "active"}`
                      : "No reconciliation data yet"}
                </p>
                <p className="text-muted-foreground">
                  {health
                    ? `Open trades ${health.openTradeCount} · Today ${health.todayTradeCount} · Breaker ${health.circuitBreakerStatus}`
                    : "Waiting for health data"}
                </p>
                {health?.memoryMb ? (
                  <p className="text-muted-foreground">
                    Memory heap {health.memoryMb.heapUsed}/{health.memoryMb.heapTotal} MB · RSS {health.memoryMb.rss} MB
                  </p>
                ) : null}
                {health ? (
                  <p className="text-muted-foreground">
                    Process uptime {Math.floor((health.processUptime ?? health.serverUptime) / 60)}m · PM2 restarts {health.processRestarts ?? 0}
                  </p>
                ) : null}
              </div>

              {latestReconciliation ? (
                <div className="rounded-lg border border-border/50 bg-muted/20 p-3 space-y-1.5">
                  <p>
                    <span className="text-muted-foreground">Last check:</span>{" "}
                    {formatTorontoDateTime(latestReconciliation.checkedAt)}
                  </p>
                  <p>
                    <span className="text-muted-foreground">Counts:</span>{" "}
                    broker {latestReconciliation.brokerPositions} vs DB {latestReconciliation.dbPositions}
                  </p>
                  <p>
                    <span className="text-muted-foreground">Resolved this pass:</span>{" "}
                    {latestReconciliation.resolvedCount}
                  </p>
                  {latestReconciliation.status === "diverged" ? (
                    <div className="space-y-1 pt-1">
                      <p className="text-amber-500">Outstanding divergence:</p>
                      {latestReconciliation.divergenceDetails.map((detail) => (
                        <div key={`${detail.symbol}-${detail.brokerQty}-${detail.dbQty}`} className="flex items-center justify-between gap-3 text-[11px]">
                          <span className="font-medium text-foreground">{detail.symbol}</span>
                          <span className="text-muted-foreground">
                            broker {detail.brokerQty} / DB {detail.dbQty}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                  {latestReconciliation.status === "error" && latestReconciliation.errorMessage ? (
                    <p className="text-red-500">{latestReconciliation.errorMessage}</p>
                  ) : null}
                </div>
              ) : (
                <div className="rounded-lg border border-border/50 bg-muted/20 p-3 text-muted-foreground">
                  No reconciliation history is available for this user yet.
                </div>
              )}

              <div className="space-y-1">
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Recent Checks</p>
                <div className="space-y-1.5">
                  {(reconciliationHistory ?? []).slice(0, 5).map((entry) => (
                    <div key={`${entry.checkedAt}-${entry.status}`} className="flex items-center justify-between gap-3 rounded border border-border/40 px-2 py-1.5">
                      <span className="font-mono text-[10px] text-muted-foreground">{formatShortTime(entry.checkedAt)}</span>
                      <span className={entry.status === "clean" ? "text-green-500" : entry.status === "diverged" ? "text-amber-500" : "text-red-500"}>
                        {entry.status.toUpperCase()}
                      </span>
                      <span className="text-muted-foreground">{entry.divergenceCount} diff</span>
                    </div>
                  ))}
                </div>
                <a
                  href="/api/reconciliation/history?limit=20"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex text-[10px] text-muted-foreground underline-offset-4 hover:underline"
                >
                  Open reconciliation history JSON
                </a>
              </div>
            </div>
          </PopoverContent>
        </Popover>
        <Badge variant="outline" className="text-[10px] font-mono py-0.5 border-green-500/30 text-green-500">
          LIVE PAPER
        </Badge>
      </TopNav>

      <main className="max-w-[1600px] mx-auto p-4 space-y-4">
        {/* KPI Row */}
        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-8 gap-3" data-testid="kpi-row">
          <KpiCard
            title="Portfolio"
            value={formatCompact(portfolio.totalValue)}
            subtitle={`Cash: ${formatCompact(portfolio.cash)}`}
            icon={Wallet}
          />
          <KpiCard
            title="Day P&L"
            value={formatCurrency(dailyPnl)}
            subtitle={formatPct(dailyPnlPct)}
            icon={dailyPnl >= 0 ? TrendingUp : TrendingDown}
            trend={dailyPnl >= 0 ? "up" : "down"}
          />
          <KpiCard
            title="Unrealized"
            value={formatCurrency(totalUnrealizedPnl)}
            subtitle={`${positions.length} positions`}
            icon={Activity}
            trend={totalUnrealizedPnl >= 0 ? "up" : "down"}
          />
          <KpiCard
            title="Buying Power"
            value={formatCompact(accountData?.buyingPower || 0)}
            subtitle={`Opts: ${formatCompact(accountData?.optionsBuyingPower || 0)}`}
            icon={Banknote}
          />
          <KpiCard
            title="Win Rate"
            value={agentReward ? `${(agentReward.winRate * 100).toFixed(1)}%` : "—"}
            subtitle={agentReward ? `${agentReward.wins}W / ${agentReward.losses}L` : "Waiting..."}
            icon={Target}
          />
          <KpiCard
            title="Bot Trades"
            value={agentReward ? String(agentReward.totalTrades) : "0"}
            icon={BarChart3}
          />
          <KpiCard
            title="AI Reward"
            value={agentReward ? agentReward.totalReward.toFixed(1) : "0"}
            subtitle="Cumulative"
            icon={Brain}
            trend={agentReward && agentReward.totalReward >= 0 ? "up" : "down"}
          />
          <Card className="border-border/50" data-testid="kpi-market-regime">
            <CardContent className="p-4">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[10px] text-muted-foreground uppercase tracking-wider font-medium">
                  Market Regime
                </span>
                <div className="p-1.5 rounded-md bg-muted/50">
                  <AlertTriangle className="h-3.5 w-3.5 text-muted-foreground" />
                </div>
              </div>
              {marketRegime ? (
                <>
                  <Badge variant="outline" className={`text-[10px] ${getRegimeBadgeClass(marketRegime)}`}>
                    {formatRegimeLabel(marketRegime)}
                  </Badge>
                  <p className="text-[10px] text-muted-foreground mt-2">
                    {marketRegime.symbol} · ADX {marketRegime.adx.toFixed(1)} · Size {Math.round(marketRegime.positionSizeMultiplier * 100)}%
                  </p>
                </>
              ) : (
                <>
                  <div className="text-lg font-semibold tabular-nums">Waiting...</div>
                  <p className="text-[10px] text-muted-foreground mt-1">
                    Regime model warming up
                  </p>
                </>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <DisabledStrategiesPanel />
          <DataStatusPanel
            generatedAt={researchDataStatus?.generatedAt ?? null}
            rows={researchDataRows}
            jobs={{
              "30min": backfill30MinJob,
              vix: backfillVixJob,
              earnings: backfillEarningsJob,
            }}
            isBackfillPending={startResearchBackfill.isPending}
            onBackfill={(type) => startResearchBackfill.mutate(type)}
            formatTimestampAge={formatTimestampAge}
          />
        </div>

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(320px,0.9fr)_minmax(420px,1.1fr)]">
          <MarketRegimePanel
            regime={currentResearchRegime}
            formatTimestampAge={formatTimestampAge}
            formatStrategy={formatResearchStrategy}
          />
          <ResearchPipelinePanel
            generatedAt={researchPipeline?.generatedAt ?? null}
            strategies={researchPipelineStrategies}
            missingData={researchPipelineMissingData}
            strategyColors={STRATEGY_COLORS}
            isRunPending={runStrategyBacktest.isPending}
            onRunBacktest={(strategyName) => runStrategyBacktest.mutate(strategyName)}
            formatTimestampAge={formatTimestampAge}
          />
        </div>

        <PaperTradeActivityPanel
          activity={paperTradeActivity}
          calendarDay={signalsTradesDay}
          strategyColors={STRATEGY_COLORS}
          strategyLabels={STRATEGY_LABELS}
          formatTime={formatTime}
          formatQuantity={formatTradeQuantity}
          formatCurrency={formatCurrency}
        />

        {false && currentResearchRegime && paperTradeActivity && (
        <>
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <Card className="border-border/50" data-testid="disabled-strategies-audit-panel">
            <CardHeader className="py-3 px-4">
              <CardTitle className="text-sm font-medium">Disabled Strategies</CardTitle>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Historical evidence behind the current kill switches.
              </p>
            </CardHeader>
            <CardContent className="px-4 pb-4">
              <div className="overflow-x-auto rounded-lg border border-border/50">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-border/50 bg-muted/20">
                      <th className="p-3 text-left font-medium text-muted-foreground">Strategy</th>
                      <th className="p-3 text-right font-medium text-muted-foreground">Trades</th>
                      <th className="p-3 text-right font-medium text-muted-foreground">Win%</th>
                      <th className="p-3 text-right font-medium text-muted-foreground">P&amp;L</th>
                      <th className="p-3 text-left font-medium text-muted-foreground">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {DISABLED_STRATEGY_AUDIT.map((row) => (
                      <tr key={row.strategy} className="border-b border-border/30 last:border-b-0">
                        <td className="p-3 font-medium">{row.label}</td>
                        <td className="p-3 text-right tabular-nums">{row.trades.toLocaleString()}</td>
                        <td className="p-3 text-right tabular-nums">{formatRatioPctCompact(row.winRate)}</td>
                        <td className="p-3 text-right tabular-nums text-loss">{formatCurrency(row.pnl)}</td>
                        <td className="p-3">
                          <Badge
                            variant="outline"
                            className={`text-[10px] ${row.status === "SUSPENDED" ? "border-amber-500/30 text-amber-600 dark:text-amber-500" : "border-red-500/30 text-red-500"}`}
                          >
                            {row.status}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-3 rounded-lg border border-border/50 bg-muted/10 p-3 text-xs">
                <p className="font-medium text-foreground">Options: Suspended - no validated native strategy</p>
                <p className="mt-1 text-muted-foreground">Re-enable: only via validated walk-forward result and paper activation gate.</p>
              </div>
            </CardContent>
          </Card>

          <Card className="border-border/50" data-testid="research-data-status-panel">
            <CardHeader className="py-3 px-4">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <CardTitle className="text-sm font-medium">Research Data Status</CardTitle>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    Data readiness for candidate strategy research.
                  </p>
                </div>
                <span className="text-[10px] text-muted-foreground">
                  Updated {formatTimestampAge(researchDataStatus?.generatedAt ?? null)}
                </span>
              </div>
            </CardHeader>
            <CardContent className="px-4 pb-4">
              <div className="space-y-2">
                {researchDataRows.map((row) => (
                  <div key={row.label} className="grid grid-cols-[120px_1fr_auto] items-center gap-3 rounded-lg border border-border/50 bg-muted/10 px-3 py-2 text-xs">
                    <span className="font-medium">{row.label}</span>
                    <span className="text-muted-foreground tabular-nums">
                      {row.rows.toLocaleString()} rows{row.symbols == null ? "" : ` · ${row.symbols.toLocaleString()} symbols`}
                    </span>
                    <Badge variant="outline" className={`text-[10px] ${getResearchDataStatusClass(row.ready)}`}>
                      {row.ready ? "READY" : "MISSING"}
                    </Badge>
                  </div>
                ))}
              </div>

              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={startResearchBackfill.isPending || backfill30MinJob?.status === "running"}
                  onClick={() => startResearchBackfill.mutate("30min")}
                >
                  Backfill 30Min
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={startResearchBackfill.isPending || backfillVixJob?.status === "running"}
                  onClick={() => startResearchBackfill.mutate("vix")}
                >
                  Backfill VIX
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={startResearchBackfill.isPending || backfillEarningsJob?.status === "running"}
                  onClick={() => startResearchBackfill.mutate("earnings")}
                >
                  Backfill Earnings
                </Button>
              </div>

              <div className="mt-3 grid gap-2 text-[11px] md:grid-cols-3">
                {[
                  { label: "30Min", strategy: "Opening Range Breakout", job: backfill30MinJob },
                  { label: "VIX", strategy: "VIX Mean Reversion", job: backfillVixJob },
                  { label: "Earnings", strategy: "Earnings Drift (PEAD)", job: backfillEarningsJob },
                ].map((item) => (
                  <div key={item.label} className="rounded-lg border border-border/50 bg-background/40 p-3">
                    <p className="font-medium">{item.label}</p>
                    <p className="mt-1 text-muted-foreground">{item.strategy}</p>
                    <p className="mt-2 text-[10px] text-muted-foreground">
                      Job: {getBackfillJobLabel(item.job)}
                      {item.job?.lastMessage ? ` · ${item.job.lastMessage}` : ""}
                    </p>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(320px,0.9fr)_minmax(420px,1.1fr)]">
          <Card className={getResearchPanelClass(currentResearchRegime)} data-testid="market-regime-panel">
            <CardHeader className="py-3 px-4">
              <div className="flex items-center justify-between gap-3">
                <CardTitle className="text-sm font-medium">Market Regime</CardTitle>
                <Badge variant="outline" className="text-[10px] uppercase">
                  {currentResearchRegime?.dataQuality ?? "loading"}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="px-4 pb-4">
              {!currentResearchRegime ? (
                <div className="rounded-lg border border-border/50 bg-muted/20 p-4 text-sm text-muted-foreground">
                  Loading regime inputs...
                </div>
              ) : currentResearchRegime.dataQuality === "insufficient" || currentResearchRegime.trend === "unknown" ? (
                <div className="space-y-3">
                  <div className="rounded-lg border border-border/50 bg-muted/20 p-4">
                    <div className="flex items-center gap-2">
                      <Badge variant="outline" className={getResearchTrendTone("unknown")}>
                        DATA NEEDED
                      </Badge>
                      <span className="text-sm font-medium">Regime unknown</span>
                    </div>
                    <p className="mt-2 text-xs text-muted-foreground">
                      {currentResearchRegime.message ?? "Run backfill scripts before regime detection is reliable"}
                    </p>
                  </div>
                  {currentResearchRegime.missingData && currentResearchRegime.missingData.length > 0 ? (
                    <div className="flex flex-wrap gap-2">
                      {currentResearchRegime.missingData.map((item) => (
                        <Badge key={item} variant="outline" className="text-[10px] text-muted-foreground">
                          {item.replace(/_/g, " ")}
                        </Badge>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="rounded-lg border border-border/50 bg-muted/10 p-3">
                      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Trend</p>
                      <Badge variant="outline" className={`mt-2 text-[10px] ${getResearchTrendTone(currentResearchRegime.trend)}`}>
                        {currentResearchRegime.trend === "bull" ? "BULL" : currentResearchRegime.trend === "bear" ? "BEAR" : "SIDEWAYS"}
                      </Badge>
                      <p className="mt-2 text-[10px] text-muted-foreground">
                        20MA {currentResearchRegime.spyAbove20MA ? "above" : "below"} / 50MA {currentResearchRegime.spyAbove50MA ? "above" : "below"}
                      </p>
                    </div>
                    <div className="rounded-lg border border-border/50 bg-muted/10 p-3">
                      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Volatility</p>
                      <Badge variant="outline" className={`mt-2 text-[10px] ${getResearchVolatilityTone(currentResearchRegime.volatility)}`}>
                        {(currentResearchRegime.volatility ?? "unknown").toUpperCase()}
                      </Badge>
                      <p className="mt-2 text-[10px] text-muted-foreground">
                        VIX {currentResearchRegime.vix == null ? "—" : currentResearchRegime.vix.toFixed(1)}
                      </p>
                    </div>
                    <div className="rounded-lg border border-border/50 bg-muted/10 p-3">
                      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Breadth</p>
                      <Badge variant="outline" className={`mt-2 text-[10px] ${getResearchBreadthTone(currentResearchRegime.breadth)}`}>
                        {(currentResearchRegime.breadth ?? "unknown").toUpperCase()}
                      </Badge>
                      <p className="mt-2 text-[10px] text-muted-foreground">
                        {formatResearchPct(currentResearchRegime.breadthPct)} above MA
                      </p>
                    </div>
                  </div>

                  <div className="grid gap-3 md:grid-cols-2">
                    <div className="rounded-lg border border-border/50 bg-background/40 p-3">
                      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Active For</p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {(currentResearchRegime.recommendedStrategies ?? []).length === 0 ? (
                          <span className="text-xs text-muted-foreground">Cash only</span>
                        ) : (
                          (currentResearchRegime.recommendedStrategies ?? []).map((strategy) => (
                            <Badge key={strategy} variant="outline" className="text-[10px] border-green-500/30 bg-green-500/10 text-green-500">
                              {formatResearchStrategy(strategy)}
                            </Badge>
                          ))
                        )}
                      </div>
                    </div>
                    <div className="rounded-lg border border-border/50 bg-background/40 p-3">
                      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Avoid</p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {(currentResearchRegime.avoidStrategies ?? []).length === 0 ? (
                          <span className="text-xs text-muted-foreground">No explicit avoids</span>
                        ) : (
                          (currentResearchRegime.avoidStrategies ?? []).map((strategy) => (
                            <Badge key={strategy} variant="outline" className="text-[10px] border-red-500/30 bg-red-500/10 text-red-500">
                              {formatResearchStrategy(strategy)}
                            </Badge>
                          ))
                        )}
                      </div>
                    </div>
                  </div>

                  <p className="text-[10px] text-muted-foreground">
                    Updated {formatTimestampAge(currentResearchRegime.computedAt)}
                  </p>
                </div>
              )}
            </CardContent>
          </Card>

          <Card className="border-border/50" data-testid="research-pipeline-panel">
            <CardHeader className="py-3 px-4">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <CardTitle className="text-sm font-medium">Strategy Research Pipeline</CardTitle>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    Data readiness and next validation step for candidate strategies.
                  </p>
                </div>
                <span className="text-[10px] text-muted-foreground">
                  Updated {formatTimestampAge(researchPipeline?.generatedAt ?? null)}
                </span>
              </div>
            </CardHeader>
            <CardContent className="px-4 pb-4">
              <div className="overflow-x-auto rounded-lg border border-border/50">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-border/50 bg-muted/20">
                      <th className="p-3 text-left font-medium text-muted-foreground">Strategy</th>
                      <th className="p-3 text-left font-medium text-muted-foreground">Status</th>
                      <th className="p-3 text-left font-medium text-muted-foreground">Next Step</th>
                      <th className="p-3 text-right font-medium text-muted-foreground">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {researchPipelineStrategies.map((row) => {
                      const status = getPipelineStatusMeta(row.status);
                      return (
                        <tr key={row.strategyName} className="border-b border-border/30 last:border-b-0">
                          <td className="p-3">
                            <div className="flex items-center gap-2">
                              <span
                                className="h-2.5 w-2.5 rounded-full"
                                style={{ backgroundColor: STRATEGY_COLORS[row.strategyName] ?? "#6b7280" }}
                              />
                              <span className="font-medium">{row.label}</span>
                            </div>
                          </td>
                          <td className="p-3">
                            <Badge variant="outline" className={`text-[10px] ${status.className}`}>
                              {status.label}
                            </Badge>
                          </td>
                          <td className="p-3 text-muted-foreground">
                            <div className="flex flex-col gap-1">
                              <span>{row.nextActionRequired}</span>
                              {row.blockingReason ? (
                                <span className="text-[10px] text-amber-600 dark:text-amber-500">{row.blockingReason}</span>
                              ) : null}
                            </div>
                          </td>
                          <td className="p-3 text-right">
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={runStrategyBacktest.isPending || row.status === "queued" || row.status === "running"}
                              onClick={() => runStrategyBacktest.mutate(row.strategyName)}
                            >
                              {runStrategyBacktest.isPending ? "Starting" : "Run"}
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => { window.location.href = "/backtest"; }}>
                  Run Backtest
                </Button>
                <Button size="sm" variant="outline" onClick={() => { window.location.href = "/backtest"; }}>
                  Run Walk-Forward
                </Button>
                <Button size="sm" variant="outline" onClick={() => { window.location.href = "/backtest"; }}>
                  View Results
                </Button>
              </div>
              {researchPipeline ? (
                <div className="mt-3 flex flex-wrap gap-2 text-[10px] text-muted-foreground">
                  {researchPipelineMissingData.length > 0 ? (
                    <span>Missing data: {researchPipelineMissingData.join(", ")}</span>
                  ) : (
                    <span>All tracked candidate data requirements are currently satisfied.</span>
                  )}
                </div>
              ) : null}
            </CardContent>
          </Card>
        </div>

        <Card className="border-border/50" data-testid="paper-trade-activity-panel">
          <CardHeader className="py-3 px-4">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle className="text-sm font-medium">Paper Trade Activity</CardTitle>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Entries and exits from the paper trade ledger for {signalsTradesDay}.
                </p>
              </div>
              <Badge
                variant="outline"
                className={`text-[10px] ${getPaperExpectationClass(paperTradeActivity?.summary.expectation.status ?? "no_active_paper_strategy")}`}
              >
                {paperTradeActivity?.summary.expectation.label ?? "LOADING"}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="px-4 pb-4">
            {!paperTradeActivity ? (
              <div className="rounded-lg border border-border/50 bg-muted/20 p-6 text-sm text-muted-foreground">
                Loading paper trade activity...
              </div>
            ) : paperTradeActivity.events.length === 0 ? (
              <div className="rounded-lg border border-border/50 bg-muted/20 p-6 text-sm text-muted-foreground">
                No paper trade activity for this day yet. Once a validated strategy is activated, entries and exits will appear here.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-border/50">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-border/50 bg-muted/20">
                      <th className="p-3 text-left font-medium text-muted-foreground">Time</th>
                      <th className="p-3 text-left font-medium text-muted-foreground">Symbol</th>
                      <th className="p-3 text-left font-medium text-muted-foreground">Action</th>
                      <th className="p-3 text-right font-medium text-muted-foreground">Qty</th>
                      <th className="p-3 text-right font-medium text-muted-foreground">Price</th>
                      <th className="p-3 text-left font-medium text-muted-foreground">Strategy</th>
                      <th className="p-3 text-right font-medium text-muted-foreground">P&amp;L</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paperTradeActivity.events.map((event) => (
                      <tr key={event.id} className="border-b border-border/30 last:border-b-0">
                        <td className="p-3 text-muted-foreground tabular-nums">{formatTime(event.timestamp)}</td>
                        <td className="p-3 font-medium">{event.symbol}</td>
                        <td className="p-3">
                          <Badge
                            variant="outline"
                            className={`text-[10px] ${event.action.startsWith("BUY") ? "border-green-500/30 text-green-500" : "border-red-500/30 text-red-500"}`}
                          >
                            {event.action}
                          </Badge>
                        </td>
                        <td className="p-3 text-right tabular-nums">{formatTradeQuantity(event.quantity)}</td>
                        <td className="p-3 text-right tabular-nums">{formatCurrency(event.price)}</td>
                        <td className="p-3">
                          <Badge variant="secondary" className="text-[10px]" style={{ color: STRATEGY_COLORS[event.strategy] }}>
                            {STRATEGY_LABELS[event.strategy] ?? event.strategy}
                          </Badge>
                        </td>
                        <td className={`p-3 text-right tabular-nums ${event.pnl == null ? "text-muted-foreground" : event.pnl >= 0 ? "text-profit" : "text-loss"}`}>
                          {event.pnl == null ? "-" : formatCurrency(event.pnl)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="mt-3 grid gap-3 md:grid-cols-3">
              <div className="rounded-lg border border-border/50 bg-muted/10 p-3 text-[11px]">
                <p className="text-muted-foreground">Today</p>
                <p className={`mt-1 text-lg font-semibold tabular-nums ${(paperTradeActivity?.summary.todayPnl ?? 0) >= 0 ? "text-profit" : "text-loss"}`}>
                  {formatCurrency(paperTradeActivity?.summary.todayPnl ?? 0)}
                </p>
              </div>
              <div className="rounded-lg border border-border/50 bg-muted/10 p-3 text-[11px]">
                <p className="text-muted-foreground">Open Positions</p>
                <p className="mt-1 text-lg font-semibold tabular-nums">{paperTradeActivity?.summary.openPaperPositions ?? 0}</p>
              </div>
              <div className="rounded-lg border border-border/50 bg-muted/10 p-3 text-[11px]">
                <p className="text-muted-foreground">Strategy P&amp;L vs Walk-Forward</p>
                <p className="mt-1 text-sm font-medium">{paperTradeActivity?.summary.expectation.label ?? "Loading"}</p>
                <p className="mt-1 text-[10px] text-muted-foreground">{paperTradeActivity?.summary.expectation.detail ?? ""}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        </>
        )}

        {/* Charts Row */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Card className="lg:col-span-2 border-border/50" data-testid="equity-chart">
            <CardHeader className="py-3 px-4">
              <div className="flex items-center justify-between">
                <CardTitle className="text-sm font-medium">Equity Curve</CardTitle>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {formatCurrency(portfolio.totalValue)}
                </span>
              </div>
            </CardHeader>
            <CardContent className="p-2 pt-0">
              <ResponsiveContainer width="100%" height={220}>
                <AreaChart data={equityData}>
                  <defs>
                    <linearGradient id="equityGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={dailyPnl >= 0 ? "#22c55e" : "#ef4444"} stopOpacity={0.2} />
                      <stop offset="100%" stopColor={dailyPnl >= 0 ? "#22c55e" : "#ef4444"} stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                  <XAxis dataKey="time" tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} interval="preserveStartEnd" />
                  <YAxis tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} tickFormatter={(v: number) => formatCompact(v)} domain={["dataMin - 500", "dataMax + 500"]} />
                  <Tooltip contentStyle={{ backgroundColor: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: "6px", fontSize: "12px" }} formatter={(value: number) => [formatCurrency(value), "Equity"]} />
                  <Area type="monotone" dataKey="value" stroke={dailyPnl >= 0 ? "#22c55e" : "#ef4444"} strokeWidth={2} fill="url(#equityGrad)" dot={false} animationDuration={500} />
                </AreaChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>

          <Card className="border-border/50" data-testid="strategy-weights">
            <CardHeader className="py-3 px-4">
              <div className="flex items-center gap-2">
                <Brain className="h-4 w-4 text-primary" />
                <CardTitle className="text-sm font-medium">Strategy Weights</CardTitle>
              </div>
              <p className="text-[11px] text-muted-foreground mt-0.5">Self-adjusting via reward</p>
            </CardHeader>
            <CardContent className="p-2 pt-0">
              <ResponsiveContainer width="100%" height={160}>
                <PieChart>
                  <Pie data={weightData} cx="50%" cy="50%" innerRadius={40} outerRadius={65} paddingAngle={3} dataKey="value" animationDuration={600}>
                    {weightData.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip contentStyle={{ backgroundColor: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: "6px", fontSize: "11px" }} formatter={(value: number) => [`${value}%`, "Weight"]} />
                </PieChart>
              </ResponsiveContainer>
              <div className="grid grid-cols-2 gap-1.5 mt-1 px-2">
                {weightData.map((w) => (
                  <div key={w.name} className="flex items-center gap-1.5">
                    <div className="w-2 h-2 rounded-full" style={{ backgroundColor: w.color }} />
                    <span className="text-[11px] text-muted-foreground">{w.name}</span>
                    <span className="text-[11px] font-medium tabular-nums ml-auto">{w.value}%</span>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>

        <Card className={`border-border/50 ${getCircuitBreakerTone(circuitBreaker)}`} data-testid="circuit-breaker-card">
          <CardHeader className="py-3 px-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <CardTitle className="text-sm font-medium">Circuit Breaker</CardTitle>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {circuitBreaker.status === "active" ? "Trading allowed" : circuitBreaker.displayReason}
                </p>
              </div>
              <Badge
                variant="outline"
                className={
                  circuitBreaker.status === "active"
                    ? "border-green-500/30 text-green-500"
                    : circuitBreaker.status === "warming_up" || circuitBreaker.status === "cooldown"
                      ? "border-amber-500/30 text-amber-500"
                      : "border-red-500/30 text-red-500"
                }
              >
                {circuitBreaker.status.toUpperCase()}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="px-4 pb-4 pt-0">
            <div className="grid gap-3 md:grid-cols-3">
              <div className="rounded-lg border border-border/50 bg-background/40 p-3 text-[11px]">
                {circuitBreaker.warmup.active ? (
                  <>
                    <p className="text-foreground">Startup safe mode active</p>
                    <p className="mt-1 text-muted-foreground">
                      New entries blocked for {circuitBreaker.warmup.remainingSeconds}s more.
                    </p>
                  </>
                ) : (
                  <>
                    <p className="text-foreground">
                  Daily P&amp;L: {formatRatioPctCompact(circuitBreaker.dailyLossPct)}
                  {" / "}
                  -{(circuitBreaker.config.dailyLossPct * 100).toFixed(1)}% limit
                </p>
                <p className="mt-1 text-muted-foreground">
                  Dollar floor {formatCurrency(circuitBreaker.config.dailyLossAmount)} · Start equity {circuitBreaker.dailyStartEquity == null ? "—" : formatCurrency(circuitBreaker.dailyStartEquity)}
                </p>
                  </>
                )}
              </div>
              <div className="rounded-lg border border-border/50 bg-background/40 p-3 text-[11px]">
                {circuitBreaker.warmup.active ? (
                  <>
                    <p className="text-foreground">
                      Position sync: {circuitBreaker.warmup.startupSync.positionsSynced ? "✓ complete" : "pending"}
                    </p>
                    <p className="mt-1 text-muted-foreground">
                      Order sync: {circuitBreaker.warmup.startupSync.ordersSynced ? "✓ complete" : "pending"}
                    </p>
                  </>
                ) : (
                  <>
                    <p className="text-foreground">
                  Consecutive losses: {circuitBreaker.consecutiveLosses} / {circuitBreaker.config.consecutiveLosses}
                </p>
                <p className="mt-1 text-muted-foreground">
                  Loss floor {formatCurrency(circuitBreaker.config.consecutiveLossMinDailyLoss)} · Blocked {circuitBreaker.tradesBlockedToday}
                </p>
                  </>
                )}
              </div>
              <div className="rounded-lg border border-border/50 bg-background/40 p-3 text-[11px]">
                {circuitBreaker.warmup.active ? (
                  <>
                    <p className="text-foreground">
                      Breaker state: {circuitBreaker.warmup.startupSync.breakerReconciled ? "✓ reconciled" : "pending"}
                    </p>
                    <p className="mt-1 text-muted-foreground">
                      {circuitBreaker.warmup.startupSync.staleTradesClosed > 0
                        ? `${circuitBreaker.warmup.startupSync.staleTradesClosed} stale DB trades closed during sync`
                        : `${circuitBreaker.warmup.startupSync.untrackedBrokerPositions} broker positions not managed by this bot`}
                    </p>
                  </>
                ) : (
                  <>
                    <p className="text-foreground">
                  Resume: {circuitBreaker.resumeTime ? formatTime(circuitBreaker.resumeTime) : "Active now"}
                </p>
                <p className="mt-1 text-muted-foreground">
                  {circuitBreaker.resumeTime ? `In ${formatMinutesUntil(circuitBreaker.resumeTime)}` : "No cooldown pending"}
                </p>
                  </>
                )}
              </div>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={tripCircuitBreaker.isPending || circuitBreaker.status !== "active"}
                onClick={() => tripCircuitBreaker.mutate()}
              >
                {tripCircuitBreaker.isPending ? "Tripping…" : "Trip Manually"}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={resetCircuitBreaker.isPending}
                onClick={() => resetCircuitBreaker.mutate()}
              >
                {resetCircuitBreaker.isPending ? "Resetting…" : "Reset"}
              </Button>
              <span className="text-[10px] text-muted-foreground">
                Reset resumes entries immediately. Trip cooldown remains {circuitBreaker.config.cooldownMinutes} minutes.
              </span>
            </div>
          </CardContent>
        </Card>

        {/* Tabs */}
        <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
          <div className="flex flex-wrap items-center gap-3 mb-3 px-1">
            <Label htmlFor="signals-trades-day" className="text-xs text-muted-foreground whitespace-nowrap shrink-0">
              Signals &amp; trades day
            </Label>
            <Input
              id="signals-trades-day"
              type="date"
              className="h-8 w-[155px] text-xs font-mono"
              value={signalsTradesDay}
              onChange={(e) => setSignalsTradesDay(e.target.value)}
            />
            <span className="text-[11px] text-muted-foreground">
              America/Toronto — filters Signals and Bot Trades (opened-at time).
            </span>
          </div>
          <TabsList className="w-full justify-start bg-muted/30 border border-border/50 overflow-x-auto">
            <TabsTrigger value="positions" className="text-xs" data-testid="tab-positions">
              Positions ({positions.length})
            </TabsTrigger>
            <TabsTrigger value="options" className="text-xs" data-testid="tab-options">
              Options ({optionPositions.length})
            </TabsTrigger>
            <TabsTrigger value="history" className="text-xs" data-testid="tab-history">
              Bot Trades ({botTrades?.length ?? 0})
            </TabsTrigger>
            <TabsTrigger value="market" className="text-xs" data-testid="tab-market">
              Market Data
            </TabsTrigger>
            <TabsTrigger value="signals" className="text-xs" data-testid="tab-signals">
              Signals ({signals.length})
            </TabsTrigger>
            <TabsTrigger value="agent" className="text-xs" data-testid="tab-agent">
              Agent Brain
            </TabsTrigger>
            <TabsTrigger value="admin" className="text-xs" data-testid="tab-admin">
              Admin
            </TabsTrigger>
          </TabsList>

          {/* Stock Positions */}
          <TabsContent value="positions" className="mt-3">
            <div className="space-y-4">
            {riskSummary.legacyPositionsWindingDown.active ? (
              <div className="flex flex-col gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                  <div>
                    <p className="font-medium text-foreground">Legacy positions winding down</p>
                    <p className="text-muted-foreground">
                      {riskSummary.legacyPositionsWindingDown.count} open from disabled strategies
                      {riskSummary.legacyPositionsWindingDown.strategies.length > 0
                        ? ` (${riskSummary.legacyPositionsWindingDown.strategies.join(", ")})`
                        : ""}
                    </p>
                  </div>
                </div>
                <div className={`tabular-nums font-semibold ${riskSummary.legacyPositionsWindingDown.unrealizedPnl >= 0 ? "text-profit" : "text-loss"}`}>
                  {formatCurrency(riskSummary.legacyPositionsWindingDown.unrealizedPnl)}
                </div>
              </div>
            ) : null}
            <div className="grid grid-cols-2 xl:grid-cols-7 gap-3">
              <Card className="border-border/50">
                <CardContent className="p-4">
                  <p className="text-[10px] text-muted-foreground uppercase tracking-wider font-medium">Gross Exposure</p>
                  <p className="text-lg font-semibold tabular-nums mt-1">{formatCurrency(riskSummary.grossExposure)}</p>
                  <p className="text-[10px] text-muted-foreground mt-1">{formatRatioPct(riskSummary.grossExposurePct)} of portfolio</p>
                </CardContent>
              </Card>
              <Card className="border-border/50">
                <CardContent className="p-4">
                  <p className="text-[10px] text-muted-foreground uppercase tracking-wider font-medium">Largest Position</p>
                  <p className="text-lg font-semibold tabular-nums mt-1">{formatCurrency(riskSummary.largestPositionValue)}</p>
                  <p className="text-[10px] text-muted-foreground mt-1">{formatRatioPct(riskSummary.largestPositionPct)} concentration</p>
                </CardContent>
              </Card>
              <Card className="border-border/50">
                <CardContent className="p-4">
                  <p className="text-[10px] text-muted-foreground uppercase tracking-wider font-medium">Portfolio Risk</p>
                  <p className="text-lg font-semibold tabular-nums mt-1">{formatRatioPct(riskSummary.estimatedPortfolioRiskPct)}</p>
                  <p className="text-[10px] text-muted-foreground mt-1">Est. loss to dynamic stops</p>
                </CardContent>
              </Card>
              <Card className="border-border/50">
                <CardContent className="p-4">
                  <p className="text-[10px] text-muted-foreground uppercase tracking-wider font-medium">Avg Exit Bands</p>
                  <p className="text-lg font-semibold tabular-nums mt-1">
                    {formatRatioPct(riskSummary.avgDynamicStopLossPct)} / {formatRatioPct(riskSummary.avgDynamicTakeProfitPct)}
                  </p>
                  <p className="text-[10px] text-muted-foreground mt-1">Stop / target</p>
                </CardContent>
              </Card>
              <Card className="border-border/50">
                <CardContent className="p-4">
                  <p className="text-[10px] text-muted-foreground uppercase tracking-wider font-medium">Correlation</p>
                  <p className="text-lg font-semibold tabular-nums mt-1">{riskSummary.maxPairCorrelation.toFixed(2)}</p>
                  <p className="text-[10px] text-muted-foreground mt-1">
                    {riskSummary.highCorrelationPairs.length > 0
                      ? riskSummary.highCorrelationPairs.map((pair) => `${pair.pair} ${pair.correlation.toFixed(2)}`).join(" · ")
                      : "No elevated pairs"}
                  </p>
                </CardContent>
              </Card>
              <Card className="border-border/50">
                <CardContent className="p-4">
                  <p className="text-[10px] text-muted-foreground uppercase tracking-wider font-medium">Top Sector</p>
                  <p className="text-lg font-semibold tabular-nums mt-1">
                    {riskSummary.topSector ? riskSummary.topSector.sector : "—"}
                  </p>
                  <p className="text-[10px] text-muted-foreground mt-1">
                    {riskSummary.topSector
                      ? `${formatRatioPct(riskSummary.topSector.weight)} · ${formatCurrency(riskSummary.topSector.marketValue)}`
                      : "No sector exposure"}
                  </p>
                </CardContent>
              </Card>
              <Card className="border-border/50">
                <CardContent className="p-4">
                  <p className="text-[10px] text-muted-foreground uppercase tracking-wider font-medium">Kelly Size</p>
                  <p className="text-lg font-semibold tabular-nums mt-1">{riskSummary.kellyMultiplier.toFixed(2)}x</p>
                  <p className="text-[10px] text-muted-foreground mt-1">
                    {riskSummary.kellyEnoughHistory
                      ? `${formatRatioPct(riskSummary.kellyRecommendedMaxPositionPct)} max position`
                      : "Waiting for more trade history"}
                  </p>
                </CardContent>
              </Card>
            </div>
            <Card className="border-border/50">
              <CardHeader className="py-3 px-4">
                <CardTitle className="text-sm font-medium">All Alpaca Positions</CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                {positions.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-12 text-muted-foreground">
                    <Clock className="h-8 w-8 mb-2 opacity-50" />
                    <p className="text-sm">No positions</p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-border/50">
                          <th className="text-left p-3 text-muted-foreground font-medium">Symbol</th>
                          <th className="text-left p-3 text-muted-foreground font-medium">Side</th>
                          <th className="text-left p-3 text-muted-foreground font-medium">Source</th>
                          <th className="text-right p-3 text-muted-foreground font-medium">Qty</th>
                          <th className="text-right p-3 text-muted-foreground font-medium">Entry</th>
                          <th className="text-right p-3 text-muted-foreground font-medium">Current</th>
                          <th className="text-right p-3 text-muted-foreground font-medium">Mkt Value</th>
                          <th className="text-right p-3 text-muted-foreground font-medium">Risk Bands</th>
                          <th className="text-right p-3 text-muted-foreground font-medium">P&L</th>
                          <th className="text-right p-3 text-muted-foreground font-medium">P&L %</th>
                        </tr>
                      </thead>
                      <tbody>
                        {positions.map((pos, i) => (
                          <tr key={`${pos.symbol}-${i}`} className="border-b border-border/30 hover:bg-muted/20 transition-colors">
                            <td className="p-3">
                              <div className="flex items-center gap-2">
                                <span className="font-medium">
                                  {pos.symbol.length > 12 ? pos.symbol.slice(0, 6) + "..." + pos.symbol.slice(-6) : pos.symbol}
                                </span>
                                <Badge
                                  variant="outline"
                                  className={`text-[10px] ${SECTOR_BADGE_STYLES[pos.sector] || SECTOR_BADGE_STYLES.Other}`}
                                >
                                  {pos.sector}
                                </Badge>
                              </div>
                            </td>
                            <td className="p-3">
                              <Badge variant="outline" className={`text-[10px] ${pos.side === "long" || pos.side === "buy" ? "text-green-500 border-green-500/30" : "text-red-500 border-red-500/30"}`}>
                                {pos.side.toUpperCase()}
                              </Badge>
                            </td>
                            <td className="p-3">
                              <Badge
                                variant="secondary"
                                className="text-[10px]"
                                style={{ color: POSITION_SOURCE_COLORS[pos.source] || "#6b7280" }}
                              >
                                {POSITION_SOURCE_LABELS[pos.source] || pos.source || "Unknown"}
                              </Badge>
                            </td>
                            <td className="p-3 text-right tabular-nums">{pos.quantity}</td>
                            <td className="p-3 text-right tabular-nums">{formatCurrency(pos.entryPrice)}</td>
                            <td className="p-3 text-right tabular-nums">{formatCurrency(pos.currentPrice)}</td>
                            <td className="p-3 text-right tabular-nums">{formatCurrency(pos.marketValue)}</td>
                            <td className="p-3 text-right tabular-nums text-muted-foreground">
                              {pos.dynamicStopLossPct != null && pos.dynamicTakeProfitPct != null
                                ? `${formatRatioPct(pos.dynamicStopLossPct)} / ${formatRatioPct(pos.dynamicTakeProfitPct)}`
                                : "—"}
                            </td>
                            <td className={`p-3 text-right tabular-nums font-medium ${pos.unrealizedPnl >= 0 ? "text-profit" : "text-loss"}`}>
                              {formatCurrency(pos.unrealizedPnl)}
                            </td>
                            <td className={`p-3 text-right tabular-nums ${pos.unrealizedPnlPct >= 0 ? "text-profit" : "text-loss"}`}>
                              {formatPct(pos.unrealizedPnlPct)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="border-t border-border/50 bg-muted/10">
                          <td colSpan={7} className="p-3 font-medium text-muted-foreground">Total</td>
                          <td className="p-3 text-right tabular-nums font-medium">{formatCurrency(positions.reduce((s, p) => s + p.marketValue, 0))}</td>
                          <td className={`p-3 text-right tabular-nums font-semibold ${totalUnrealizedPnl >= 0 ? "text-profit" : "text-loss"}`}>
                            {formatCurrency(totalUnrealizedPnl)}
                          </td>
                          <td></td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
            </div>
          </TabsContent>

          {/* Options Tab */}
          <TabsContent value="options" className="mt-3">
            <Card className="border-border/50">
              <CardHeader className="py-3 px-4">
                <CardTitle className="text-sm font-medium">Options Positions</CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                {optionPositions.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-12 text-muted-foreground">
                    <p className="text-sm">No options positions</p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-border/50">
                          <th className="text-left p-3 text-muted-foreground font-medium">Contract</th>
                          <th className="text-left p-3 text-muted-foreground font-medium">Side</th>
                          <th className="text-right p-3 text-muted-foreground font-medium">Qty</th>
                          <th className="text-right p-3 text-muted-foreground font-medium">Avg Cost</th>
                          <th className="text-right p-3 text-muted-foreground font-medium">Current</th>
                          <th className="text-right p-3 text-muted-foreground font-medium">Mkt Value</th>
                          <th className="text-right p-3 text-muted-foreground font-medium">P&L</th>
                          <th className="text-right p-3 text-muted-foreground font-medium">P&L %</th>
                        </tr>
                      </thead>
                      <tbody>
                        {optionPositions.map((pos, i) => (
                          <tr key={`${pos.symbol}-${i}`} className="border-b border-border/30 hover:bg-muted/20 transition-colors">
                            <td className="p-3">
                              <div className="flex items-center gap-2">
                                <span className="font-medium font-mono text-[11px]">{pos.symbol}</span>
                                <Badge
                                  variant="outline"
                                  className={`text-[10px] ${SECTOR_BADGE_STYLES[pos.sector] || SECTOR_BADGE_STYLES.Other}`}
                                >
                                  {pos.sector}
                                </Badge>
                              </div>
                            </td>
                            <td className="p-3">
                              <Badge variant="outline" className="text-[10px] text-green-500 border-green-500/30">
                                {pos.side.toUpperCase()}
                              </Badge>
                            </td>
                            <td className="p-3 text-right tabular-nums">{pos.quantity}</td>
                            <td className="p-3 text-right tabular-nums">{formatCurrency(pos.entryPrice)}</td>
                            <td className="p-3 text-right tabular-nums">{formatCurrency(pos.currentPrice)}</td>
                            <td className="p-3 text-right tabular-nums">{formatCurrency(pos.marketValue)}</td>
                            <td className={`p-3 text-right tabular-nums font-medium ${pos.unrealizedPnl >= 0 ? "text-profit" : "text-loss"}`}>
                              {formatCurrency(pos.unrealizedPnl)}
                            </td>
                            <td className={`p-3 text-right tabular-nums ${pos.unrealizedPnlPct >= 0 ? "text-profit" : "text-loss"}`}>
                              {formatPct(pos.unrealizedPnlPct)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="border-t border-border/50 bg-muted/10">
                          <td colSpan={5} className="p-3 font-medium text-muted-foreground">Total Options</td>
                          <td className="p-3 text-right tabular-nums font-medium">{formatCurrency(optionPositions.reduce((s, p) => s + p.marketValue, 0))}</td>
                          <td className={`p-3 text-right tabular-nums font-semibold ${optionPositions.reduce((s, p) => s + p.unrealizedPnl, 0) >= 0 ? "text-profit" : "text-loss"}`}>
                            {formatCurrency(optionPositions.reduce((s, p) => s + p.unrealizedPnl, 0))}
                          </td>
                          <td></td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* Bot trades: open (in app memory) + closed */}
          <TabsContent value="history" className="mt-3">
            <Card className="border-border/50">
              <CardHeader className="py-3 px-4">
                <CardTitle className="text-sm font-medium">Bot Trades</CardTitle>
                <p className="text-[11px] text-muted-foreground font-normal">
                  Opened on {signalsTradesDay} (Toronto date). Alpaca fills also appear under Positions.
                </p>
              </CardHeader>
              <CardContent className="p-0">
                {!botTrades || botTrades.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-12 text-muted-foreground">
                    <BarChart3 className="h-8 w-8 mb-2 opacity-50" />
                    <p className="text-sm">No bot trades yet</p>
                    <p className="text-xs opacity-60 text-center max-w-sm px-4">
                      No bot-opened trades on this calendar day, or SQLite not configured (use{" "}
                      <code className="text-[10px]">npm run db:push</code>).
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-border/50">
                          <th className="text-left p-3 text-muted-foreground font-medium">Opened</th>
                          <th className="text-left p-3 text-muted-foreground font-medium">Symbol</th>
                          <th className="text-left p-3 text-muted-foreground font-medium">Side</th>
                          <th className="text-left p-3 text-muted-foreground font-medium">Strategy</th>
                          <th className="text-right p-3 text-muted-foreground font-medium">Qty</th>
                          <th className="text-right p-3 text-muted-foreground font-medium">Entry Px</th>
                          <th className="text-right p-3 text-muted-foreground font-medium">Invested</th>
                          <th className="text-right p-3 text-muted-foreground font-medium">Exit Px</th>
                          <th className="text-right p-3 text-muted-foreground font-medium">Returned</th>
                          <th className="text-right p-3 text-muted-foreground font-medium">P&L</th>
                          <th className="text-right p-3 text-muted-foreground font-medium">State</th>
                        </tr>
                      </thead>
                      <tbody>
                        {botTrades.map((trade) => {
                          const investedAmount = getTradeInvestedAmount(trade);
                          const returnedAmount = getTradeExitAmount(trade);
                          const outcome = getTradeOutcomeBadge(trade);
                          return (
                            <tr key={trade.id} className="border-b border-border/30 hover:bg-muted/20 transition-colors">
                            <td className="p-3 text-muted-foreground tabular-nums">{formatTime(trade.timestamp)}</td>
                            <td className="p-3 font-medium">{trade.symbol}</td>
                            <td className="p-3">
                              <Badge variant="outline" className={`text-[10px] ${trade.side === "buy" ? "text-green-500 border-green-500/30" : "text-red-500 border-red-500/30"}`}>
                                {trade.side.toUpperCase()}
                              </Badge>
                            </td>
                            <td className="p-3">
                              <Badge variant="secondary" className="text-[10px]" style={{ color: STRATEGY_COLORS[trade.strategy] }}>
                                {STRATEGY_LABELS[trade.strategy] ?? trade.strategy}
                              </Badge>
                            </td>
                            <td className="p-3 text-right tabular-nums">{formatTradeQuantity(trade.quantity)}</td>
                            <td className="p-3 text-right tabular-nums">
                              <div>{formatCurrency(trade.entryPrice)}</div>
                              <div className="text-[10px] text-muted-foreground">
                                {trade.type === "option" ? "per contract share" : "per unit"}
                              </div>
                            </td>
                            <td className="p-3 text-right tabular-nums">
                              <div className="font-medium">{formatCurrency(investedAmount)}</div>
                              <div className="text-[10px] text-muted-foreground">capital in</div>
                            </td>
                            <td className="p-3 text-right tabular-nums">{trade.exitPrice != null ? formatCurrency(trade.exitPrice) : "—"}</td>
                            <td className="p-3 text-right tabular-nums">
                              {returnedAmount != null ? (
                                <>
                                  <div className="font-medium">{formatCurrency(returnedAmount)}</div>
                                  <div className="text-[10px] text-muted-foreground">after exit</div>
                                </>
                              ) : "—"}
                            </td>
                            <td className={`p-3 text-right tabular-nums font-medium ${trade.pnl == null ? "" : trade.pnl >= 0 ? "text-profit" : "text-loss"}`}>
                              {trade.pnl != null ? formatCurrency(trade.pnl) : "—"}
                            </td>
                            <td className="p-3 text-right">
                              <div className="flex flex-col items-end gap-1">
                                <Badge className={`text-[10px] ${outcome.className}`} variant="outline">
                                  {outcome.label}
                                </Badge>
                                <span className="text-[10px] text-muted-foreground tabular-nums">
                                  {trade.closedAt ? `Exited ${formatTime(trade.closedAt)}` : "Still open"}
                                </span>
                              </div>
                            </td>
                          </tr>
                        );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* Market Data */}
          <TabsContent value="market" className="mt-3">
            <div className="space-y-4">
              <Card className="border-border/50">
                <CardHeader className="py-3 px-4">
                  <CardTitle className="text-sm font-medium">Active Universe</CardTitle>
                </CardHeader>
                <CardContent className="p-4 pt-0 space-y-4">
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
                    <div className="space-y-2">
                      <p className="text-muted-foreground">
                        Stocks ({watchlistConfig.stocks.length}) · {watchlistConfig.symbolSource}
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {watchlistConfig.stocks.map((symbol) => (
                          <Badge key={symbol} variant="secondary" className="text-[10px]">
                            {symbol}
                          </Badge>
                        ))}
                      </div>
                    </div>
                    <div className="space-y-2">
                      <p className="text-muted-foreground">
                        Crypto ({watchlistConfig.crypto.length}) · {watchlistConfig.cryptoSource}
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {watchlistConfig.crypto.map((symbol) => (
                          <Badge key={symbol} variant="secondary" className="text-[10px]">
                            {symbol}
                          </Badge>
                        ))}
                      </div>
                    </div>
                    <div className="space-y-2">
                      <p className="text-muted-foreground">Options routing</p>
                      <div className="flex flex-wrap gap-1.5">
                        <Badge
                          variant="outline"
                          className={`text-[10px] ${watchlistConfig.optionsEnabled ? "border-green-500/30 text-green-500" : "border-border/50 text-muted-foreground"}`}
                        >
                          {watchlistConfig.optionsEnabled ? "Enabled" : "Disabled"}
                        </Badge>
                        <Badge
                          variant="outline"
                          className={`text-[10px] ${watchlistConfig.preferListedOptions ? "border-blue-500/30 text-blue-500" : "border-border/50 text-muted-foreground"}`}
                        >
                          {watchlistConfig.preferListedOptions ? "Prefer listed options" : "Strategy-only options"}
                        </Badge>
                        <Badge variant="secondary" className="text-[10px]">
                          Max contracts: {watchlistConfig.maxOptionContracts}
                        </Badge>
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card className="border-border/50">
                <CardHeader className="py-3 px-4">
                  <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
                    <div>
                      <CardTitle className="text-sm font-medium">Canada Paper Lane</CardTitle>
                      <p className="text-[11px] text-muted-foreground font-normal">
                        TSX/TSXV data is paper-only in CAD. It creates Canadian signals without touching Alpaca orders.
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 text-xs"
                      disabled={runCanadaCycle.isPending || canadaSummaryFetching}
                      onClick={() => runCanadaCycle.mutate()}
                    >
                      {runCanadaCycle.isPending ? "Scanning..." : "Run Canada scan"}
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="p-4 pt-0 space-y-4">
                  {!canadaSummary ? (
                    <p className="text-xs text-muted-foreground">Canada paper lane is loading...</p>
                  ) : (
                    <>
                      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3 text-xs">
                        <div className="rounded-lg border border-border/50 bg-muted/20 p-3">
                          <p className="text-muted-foreground">Provider</p>
                          <p className="mt-1 font-medium uppercase">{canadaSummary.provider}</p>
                        </div>
                        <div className="rounded-lg border border-border/50 bg-muted/20 p-3">
                          <p className="text-muted-foreground">Signals</p>
                          <p className={canadaSummary.enabled.signals ? "mt-1 font-medium text-profit" : "mt-1 font-medium text-muted-foreground"}>
                            {canadaSummary.enabled.signals ? "Enabled" : "Disabled"}
                          </p>
                        </div>
                        <div className="rounded-lg border border-border/50 bg-muted/20 p-3">
                          <p className="text-muted-foreground">API Key</p>
                          <p className={canadaSummary.enabled.providerConfigured ? "mt-1 font-medium text-profit" : "mt-1 font-medium text-loss"}>
                            {canadaSummary.enabled.providerConfigured ? "Ready" : "Missing"}
                          </p>
                        </div>
                        <div className="rounded-lg border border-border/50 bg-muted/20 p-3">
                          <p className="text-muted-foreground">Equity CAD</p>
                          <p className="mt-1 font-medium tabular-nums">{formatCadCurrency(canadaSummary.equityCad)}</p>
                        </div>
                        <div className="rounded-lg border border-border/50 bg-muted/20 p-3">
                          <p className="text-muted-foreground">Total P&L</p>
                          <p className={`mt-1 font-medium tabular-nums ${canadaSummary.totalPnlCad >= 0 ? "text-profit" : "text-loss"}`}>
                            {formatCadCurrency(canadaSummary.totalPnlCad)}
                          </p>
                        </div>
                        <div className="rounded-lg border border-border/50 bg-muted/20 p-3">
                          <p className="text-muted-foreground">Open</p>
                          <p className="mt-1 font-medium tabular-nums">{canadaSummary.openTrades.length} trades</p>
                        </div>
                      </div>

                      {canadaSummary.warnings.length > 0 ? (
                        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-600">
                          {canadaSummary.warnings.slice(0, 3).join(" | ")}
                        </div>
                      ) : null}

                      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                        <div className="rounded-lg border border-border/50 overflow-hidden">
                          <div className="border-b border-border/50 px-3 py-2 text-xs font-medium">Canadian Watchlist</div>
                          <div className="max-h-72 overflow-auto">
                            <table className="w-full text-xs">
                              <thead>
                                <tr className="border-b border-border/40">
                                  <th className="text-left p-2 text-muted-foreground font-medium">Symbol</th>
                                  <th className="text-right p-2 text-muted-foreground font-medium">Price</th>
                                  <th className="text-right p-2 text-muted-foreground font-medium">Change</th>
                                  <th className="text-right p-2 text-muted-foreground font-medium">RSI</th>
                                  <th className="text-right p-2 text-muted-foreground font-medium">Data</th>
                                </tr>
                              </thead>
                              <tbody>
                                {canadaSummary.marketRows.slice(0, 20).map((row) => (
                                  <tr key={row.symbol} className="border-b border-border/20">
                                    <td className="p-2 font-medium">{row.displaySymbol}</td>
                                    <td className="p-2 text-right tabular-nums">{row.price == null ? "-" : formatCadCurrency(row.price)}</td>
                                    <td className={`p-2 text-right tabular-nums ${(row.changePct ?? 0) >= 0 ? "text-profit" : "text-loss"}`}>
                                      {row.changePct == null ? "-" : formatPct(row.changePct)}
                                    </td>
                                    <td className="p-2 text-right tabular-nums text-muted-foreground">{row.rsi == null ? "-" : row.rsi.toFixed(0)}</td>
                                    <td className="p-2 text-right text-muted-foreground">{row.warning ? "warn" : row.fromCache ? "cache" : "fresh"}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>

                        <div className="rounded-lg border border-border/50 overflow-hidden">
                          <div className="border-b border-border/50 px-3 py-2 text-xs font-medium">Open Canada Paper Trades</div>
                          <div className="max-h-72 overflow-auto">
                            <table className="w-full text-xs">
                              <thead>
                                <tr className="border-b border-border/40">
                                  <th className="text-left p-2 text-muted-foreground font-medium">Symbol</th>
                                  <th className="text-right p-2 text-muted-foreground font-medium">Qty</th>
                                  <th className="text-right p-2 text-muted-foreground font-medium">Entry</th>
                                  <th className="text-right p-2 text-muted-foreground font-medium">Last</th>
                                  <th className="text-right p-2 text-muted-foreground font-medium">Unrealized</th>
                                </tr>
                              </thead>
                              <tbody>
                                {canadaSummary.openTrades.length === 0 ? (
                                  <tr>
                                    <td colSpan={5} className="p-4 text-center text-muted-foreground">
                                      No Canada paper positions yet
                                    </td>
                                  </tr>
                                ) : (
                                  canadaSummary.openTrades.map((trade) => {
                                    const last = trade.lastPrice ?? trade.entryPrice;
                                    const unrealized = (last - trade.entryPrice) * trade.quantity;
                                    return (
                                      <tr key={trade.id} className="border-b border-border/20">
                                        <td className="p-2 font-medium">{trade.symbol.replace(/^TSX:/, "").replace(/^TSXV:/, "")}</td>
                                        <td className="p-2 text-right tabular-nums">{formatTradeQuantity(trade.quantity)}</td>
                                        <td className="p-2 text-right tabular-nums">{formatCadCurrency(trade.entryPrice)}</td>
                                        <td className="p-2 text-right tabular-nums">{formatCadCurrency(last)}</td>
                                        <td className={`p-2 text-right tabular-nums ${unrealized >= 0 ? "text-profit" : "text-loss"}`}>
                                          {formatCadCurrency(unrealized)}
                                        </td>
                                      </tr>
                                    );
                                  })
                                )}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      </div>
                    </>
                  )}
                </CardContent>
              </Card>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Card className="border-border/50">
                <CardHeader className="py-3 px-4">
                  <CardTitle className="text-sm font-medium">US Stocks (Live)</CardTitle>
                </CardHeader>
                <CardContent className="p-0">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-border/50">
                        <th className="text-left p-3 text-muted-foreground font-medium">Symbol</th>
                        <th className="text-right p-3 text-muted-foreground font-medium">Price</th>
                        <th className="text-right p-3 text-muted-foreground font-medium">Change</th>
                        <th className="text-right p-3 text-muted-foreground font-medium">RSI</th>
                        <th className="text-right p-3 text-muted-foreground font-medium">Vol</th>
                      </tr>
                    </thead>
                    <tbody>
                      {marketData.stocks.map((stock) => (
                        <tr key={stock.symbol} className="border-b border-border/30 hover:bg-muted/20 transition-colors">
                          <td className="p-3 font-medium">{stock.symbol}</td>
                          <td className="p-3 text-right tabular-nums">{formatCurrency(stock.price)}</td>
                          <td className={`p-3 text-right tabular-nums ${stock.changePct >= 0 ? "text-profit" : "text-loss"}`}>
                            <span className="flex items-center justify-end gap-0.5">
                              {stock.changePct >= 0 ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}
                              {formatPct(stock.changePct)}
                            </span>
                          </td>
                          <td className="p-3 text-right">
                            <span className={`tabular-nums ${stock.rsi > 70 ? "text-loss" : stock.rsi < 30 ? "text-profit" : "text-muted-foreground"}`}>
                              {stock.rsi.toFixed(0)}
                            </span>
                          </td>
                          <td className="p-3 text-right tabular-nums text-muted-foreground">{(stock.volume / 1000000).toFixed(1)}M</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </CardContent>
              </Card>

              <Card className="border-border/50">
                <CardHeader className="py-3 px-4">
                  <CardTitle className="text-sm font-medium">Crypto (24/7)</CardTitle>
                </CardHeader>
                <CardContent className="p-0">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-border/50">
                        <th className="text-left p-3 text-muted-foreground font-medium">Symbol</th>
                        <th className="text-right p-3 text-muted-foreground font-medium">Price</th>
                        <th className="text-right p-3 text-muted-foreground font-medium">Change</th>
                        <th className="text-right p-3 text-muted-foreground font-medium">RSI</th>
                      </tr>
                    </thead>
                    <tbody>
                      {marketData.crypto.map((coin) => (
                        <tr key={coin.symbol} className="border-b border-border/30 hover:bg-muted/20 transition-colors">
                          <td className="p-3 font-medium">{coin.symbol}</td>
                          <td className="p-3 text-right tabular-nums">{formatCurrency(coin.price)}</td>
                          <td className={`p-3 text-right tabular-nums ${coin.changePct >= 0 ? "text-profit" : "text-loss"}`}>
                            <span className="flex items-center justify-end gap-0.5">
                              {coin.changePct >= 0 ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}
                              {formatPct(coin.changePct)}
                            </span>
                          </td>
                          <td className="p-3 text-right tabular-nums text-muted-foreground">{coin.rsi.toFixed(0)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </CardContent>
              </Card>
            </div>
            </div>
          </TabsContent>

          {/* Signals */}
          <TabsContent value="signals" className="mt-3">
            <Card className="border-border/50">
              <CardHeader className="py-3 px-4 pb-0">
                <CardTitle className="text-sm font-medium">Strategy signals</CardTitle>
                <p className="text-[11px] text-muted-foreground font-normal">
                  Logged on {signalsTradesDay} (Toronto). Engine writes every tick while running.
                </p>
              </CardHeader>
              <CardContent className="p-0 pt-2">
                <div className="px-4 pb-4">
                  <div className="rounded-lg border border-border/50 bg-muted/20 p-3">
                    <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                      <div>
                        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                          Signal Health
                        </p>
                        <p className="mt-1 text-sm font-medium">
                          Live aggregate DB counts with a 15s refresh.
                        </p>
                      </div>
                      <div className={`inline-flex items-center gap-2 rounded-full border px-2.5 py-1 text-[10px] font-medium ${signalFlowState.className}`}>
                        <CircleDot className="h-2.5 w-2.5 fill-current" />
                        <span>{signalFlowState.label}</span>
                      </div>
                    </div>

                    {signalHealth ? (
                      <div className="mt-3 space-y-3">
                        <div className="grid gap-3 md:grid-cols-6">
                          <div className="rounded-lg border border-border/50 bg-background/40 p-3">
                            <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Signals / Min</p>
                            <p className="mt-1 text-sm font-medium">{signalHealth.signalsPerMinute}</p>
                            <p className="text-[10px] text-muted-foreground">Based on last 5 minutes</p>
                          </div>
                          <div className="rounded-lg border border-border/50 bg-background/40 p-3">
                            <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Candidates</p>
                            <p className="mt-1 text-sm font-medium">{signalHealth.last5min.candidates}</p>
                            <p className="text-[10px] text-muted-foreground">Last 5 minutes</p>
                          </div>
                          <div className="rounded-lg border border-border/50 bg-background/40 p-3">
                            <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Executed</p>
                            <p className="mt-1 text-sm font-medium">{signalHealth.last5min.executed}</p>
                            <p className="text-[10px] text-muted-foreground">Last 5 minutes</p>
                          </div>
                          <div className="rounded-lg border border-border/50 bg-background/40 p-3">
                            <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Filter Rate</p>
                            <p className={`mt-1 text-sm font-medium ${getSignalFilterRateClass(signalFilterRate)}`}>
                              {formatRatioPctCompact(signalFilterRate)}
                            </p>
                            <p className="text-[10px] text-muted-foreground">Filtered / total, last 5 minutes</p>
                          </div>
                          <div className="rounded-lg border border-border/50 bg-background/40 p-3">
                            <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Last Signal</p>
                            <p className="mt-1 text-sm font-medium">{formatTimestampAge(signalHealth.lastSignalAt)}</p>
                            <p className="text-[10px] text-muted-foreground">
                              {signalHealth.lastSignalAt ? formatTorontoDateTime(signalHealth.lastSignalAt) : "No signals yet"}
                            </p>
                          </div>
                          <div className="rounded-lg border border-border/50 bg-background/40 p-3">
                            <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Last Executed</p>
                            <p className="mt-1 text-sm font-medium">{formatTimestampAge(signalHealth.lastExecutedAt)}</p>
                            <p className="text-[10px] text-muted-foreground">
                              {signalHealth.lastExecutedAt ? formatTorontoDateTime(signalHealth.lastExecutedAt) : "No executed signals yet"}
                            </p>
                          </div>
                        </div>

                        <div className="grid gap-3 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
                          <div className="rounded-lg border border-border/50 bg-background/40 p-3">
                            <div className="flex items-center justify-between gap-3">
                              <div>
                                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Top Blockers Today</p>
                                <p className="mt-1 text-[11px] text-muted-foreground">Most common filter and execution-block reasons.</p>
                              </div>
                              <p className="text-[10px] text-muted-foreground">Today total {signalHealth.today.total}</p>
                            </div>
                            <div className="mt-3 space-y-2">
                              {signalHealth.topBlockers.length === 0 ? (
                                <p className="text-[11px] text-muted-foreground">No blockers recorded yet.</p>
                              ) : (
                                signalHealth.topBlockers.map((blocker) => (
                                  <div key={blocker.reason} className="space-y-1">
                                    <div className="flex items-center justify-between gap-3 text-[11px]">
                                      <span className="truncate text-foreground">{blocker.reason}</span>
                                      <span className="tabular-nums text-muted-foreground">{blocker.count.toLocaleString()}</span>
                                    </div>
                                    <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                                      <div
                                        className="h-full rounded-full bg-primary/70"
                                        style={{ width: `${Math.max(6, (blocker.count / topBlockerMax) * 100)}%` }}
                                      />
                                    </div>
                                  </div>
                                ))
                              )}
                            </div>
                          </div>

                          <div className="rounded-lg border border-border/50 bg-background/40 p-3 space-y-2 text-[11px]">
                            <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Flow Context</p>
                            <div className="flex items-center justify-between gap-3">
                              <span className="text-muted-foreground">Last 60m</span>
                              <span className="tabular-nums text-foreground">
                                {signalHealth.last60min.total} total / {signalHealth.last60min.candidates} candidates / {signalHealth.last60min.executed} executed
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-3">
                              <span className="text-muted-foreground">Today</span>
                              <span className="tabular-nums text-foreground">
                                {signalHealth.today.total} total / {signalHealth.today.executionBlocked} blocked / {signalHealth.today.executed} executed
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-3">
                              <span className="text-muted-foreground">Dominant regime</span>
                              <span className="text-foreground">{signalHealth.dominantRegime}</span>
                            </div>
                            <div className="flex items-center justify-between gap-3">
                              <span className="text-muted-foreground">Uncertain regime</span>
                              <span className="tabular-nums text-foreground">{formatRatioPctCompact(signalHealth.uncertainRegimePct)}</span>
                            </div>
                            {signalHealth.lastSignalAt && Date.now() - new Date(signalHealth.lastSignalAt).getTime() > 5 * 60_000 ? (
                              <div className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-amber-700 dark:text-amber-400">
                                <div className="flex items-center gap-2">
                                  <AlertTriangle className="h-3.5 w-3.5" />
                                  <span>No signals in 5+ minutes - engine may be paused.</span>
                                </div>
                              </div>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-3 rounded-lg border border-border/50 bg-background/40 p-3 text-[11px] text-muted-foreground">
                        Loading aggregate signal health...
                      </div>
                    )}
                  </div>
                </div>
                <div className="px-4 pb-4">
                  <div className="rounded-lg border border-border/50 bg-muted/20 p-3">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                          ML Readiness
                        </p>
                        <p className="mt-1 text-sm font-medium">
                          {mlSummary.readiness.collectedTrades}/{mlSummary.readiness.targetTrades} feature-rich trades
                        </p>
                      </div>
                      <span
                        className={`text-[10px] font-medium ${
                          mlSummary.readiness.status === "ready_to_train"
                            ? "text-green-500"
                            : "text-amber-600 dark:text-amber-500"
                        }`}
                      >
                        {mlSummary.readiness.status === "ready_to_train"
                          ? "READY TO TRAIN"
                          : "NOT READY"}
                      </span>
                    </div>
                    <div className="mt-3 grid gap-3 md:grid-cols-4">
                      <div className="rounded-lg border border-border/50 bg-background/40 p-3">
                        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                          Progress
                        </p>
                        <p className="mt-1 text-sm font-medium">
                          {formatRatioPctCompact(mlSummary.readiness.progressRatio)}
                        </p>
                        <p className="text-[10px] text-muted-foreground">
                          {mlSummary.readiness.remainingTrades} trades remaining
                        </p>
                      </div>
                      <div className="rounded-lg border border-border/50 bg-background/40 p-3">
                        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                          Feature Win Rate
                        </p>
                        <p className="mt-1 text-sm font-medium">
                          {formatRatioPctCompact(mlSummary.readiness.featureTradeWinRate)}
                        </p>
                        <p className="text-[10px] text-muted-foreground">
                          Based on saved feature snapshots
                        </p>
                      </div>
                      <div className="rounded-lg border border-border/50 bg-background/40 p-3">
                        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                          Trade Rate
                        </p>
                        <p className="mt-1 text-sm font-medium">
                          {mlSummary.readiness.recentTradeRatePerDay == null
                            ? "—"
                            : `${mlSummary.readiness.recentTradeRatePerDay.toFixed(2)}/day`}
                        </p>
                        <p className="text-[10px] text-muted-foreground">
                          Recent closed-trade pace · {mlSummary.readiness.explorationTrades} exploration trades
                        </p>
                      </div>
                      <div className="rounded-lg border border-border/50 bg-background/40 p-3">
                        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                          ETA To Target
                        </p>
                        <p className="mt-1 text-sm font-medium">
                          {formatDaysEstimate(mlSummary.readiness.estimatedDaysToTarget)}
                        </p>
                        <p className="text-[10px] text-muted-foreground">
                          At the current collection pace
                        </p>
                      </div>
                    </div>
                    <div className="mt-3 h-2 overflow-hidden rounded-full bg-muted">
                      <div
                        className={`h-full rounded-full ${
                          mlSummary.readiness.status === "ready_to_train" ? "bg-green-500" : "bg-amber-500"
                        }`}
                        style={{ width: `${Math.min(100, mlSummary.readiness.progressRatio * 100)}%` }}
                      />
                    </div>
                    <div className="mt-3 rounded-lg border border-border/50 bg-background/40 p-3">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                            Signal Label Quality
                          </p>
                          <p className="mt-1 text-sm font-medium">
                            {mlSummary.signalLabelQuality.totalResolved.toLocaleString()} resolved signals
                          </p>
                        </div>
                        <span className={`text-[10px] font-medium ${getSignalLabelRateClass(mlSummary.signalLabelQuality.clearLabelRate)}`}>
                          {mlSummary.signalLabelQuality.clearLabelRate < 0.1
                            ? "LOW LABEL RATE"
                            : mlSummary.signalLabelQuality.clearLabelRate < 0.2
                              ? "NEEDS TUNING"
                              : "HEALTHY"}
                        </span>
                      </div>
                      <div className="mt-3 grid gap-3 md:grid-cols-4">
                        <div className="rounded-lg border border-border/50 bg-muted/20 p-3">
                          <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Clear label rate</p>
                          <p className={`mt-1 text-sm font-medium ${getSignalLabelRateClass(mlSummary.signalLabelQuality.clearLabelRate)}`}>
                            {formatRatioPctCompact(mlSummary.signalLabelQuality.clearLabelRate)}
                          </p>
                        </div>
                        <div className="rounded-lg border border-border/50 bg-muted/20 p-3">
                          <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Neutral rate</p>
                          <p className="mt-1 text-sm font-medium">{formatRatioPctCompact(mlSummary.signalLabelQuality.neutralRate)}</p>
                        </div>
                        <div className="rounded-lg border border-border/50 bg-muted/20 p-3">
                          <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Neutral band</p>
                          <p className="mt-1 text-sm font-medium">{mlSummary.signalLabelQuality.neutralBand.toFixed(4)}</p>
                        </div>
                        <div className="rounded-lg border border-border/50 bg-muted/20 p-3">
                          <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Label horizon</p>
                          <p className="mt-1 text-sm font-medium">{mlSummary.signalLabelQuality.labelHorizon}m</p>
                        </div>
                      </div>
                      <p className="mt-3 text-[11px] text-muted-foreground">
                        {describeSignalLabelRecommendation(mlSummary.signalLabelQuality.recommendation)}
                      </p>
                    </div>
                    <div className="mt-3 flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={runMlBackfillDryRun.isPending}
                        onClick={() => runMlBackfillDryRun.mutate()}
                      >
                        {runMlBackfillDryRun.isPending ? "Running…" : "Run Dry Run"}
                      </Button>
                      <span className="text-[10px] text-muted-foreground">
                        Reconstruct older closed trades without writing to the database.
                      </span>
                    </div>
                  </div>
                </div>
                {mlBackfillReport && (
                  <div className="px-4 pb-4">
                    <div className="rounded-lg border border-border/50 bg-muted/20 p-3">
                      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                        Backfill Dry Run
                      </p>
                      <div className="mt-2 grid gap-3 md:grid-cols-4">
                        <div className="rounded-lg border border-border/50 bg-background/40 p-3">
                          <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                            Eligible
                          </p>
                          <p className="mt-1 text-sm font-medium">{mlBackfillReport.totalEligible}</p>
                        </div>
                        <div className="rounded-lg border border-border/50 bg-background/40 p-3">
                          <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                            Reconstructable
                          </p>
                          <p className="mt-1 text-sm font-medium">{mlBackfillReport.summary.reconstructable}</p>
                        </div>
                        <div className="rounded-lg border border-border/50 bg-background/40 p-3">
                          <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                            High Quality
                          </p>
                          <p className="mt-1 text-sm font-medium">{mlBackfillReport.summary.qualityBreakdown.high}</p>
                        </div>
                        <div className="rounded-lg border border-border/50 bg-background/40 p-3">
                          <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                            Low Quality
                          </p>
                          <p className="mt-1 text-sm font-medium">{mlBackfillReport.summary.qualityBreakdown.low}</p>
                        </div>
                      </div>
                      <div className="mt-3 grid gap-3 md:grid-cols-2">
                        <div className="rounded-lg border border-border/50 bg-background/40 p-3 text-[11px]">
                          <p className="text-foreground">Quality breakdown</p>
                          <p className="mt-1 text-muted-foreground">high: {mlBackfillReport.summary.qualityBreakdown.high}</p>
                          <p className="text-muted-foreground">medium: {mlBackfillReport.summary.qualityBreakdown.medium}</p>
                          <p className="text-muted-foreground">low: {mlBackfillReport.summary.qualityBreakdown.low}</p>
                        </div>
                        <div className="rounded-lg border border-border/50 bg-background/40 p-3 text-[11px]">
                          <p className="text-foreground">Failure reasons</p>
                          {Object.keys(mlBackfillReport.summary.failureReasons).length === 0 ? (
                            <p className="mt-1 text-muted-foreground">No failures in this dry run.</p>
                          ) : (
                            Object.entries(mlBackfillReport.summary.failureReasons).map(([reason, count]) => (
                              <p key={reason} className="mt-1 text-muted-foreground">
                                {reason}: {count}
                              </p>
                            ))
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
                <div className="px-4 pb-4">
                  <div className="rounded-lg border border-border/50 bg-muted/20 p-3">
                    <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                      Feature Quality Monitor
                    </p>
                    <div className="mt-2 grid gap-3 md:grid-cols-3">
                      <div className="space-y-1.5 text-[11px]">
                        <p className="text-foreground">
                          Complete snapshots: {mlSummary.featureQuality.completeFeatureTrades}
                        </p>
                        <p className="text-muted-foreground">
                          Missing fields: {mlSummary.featureQuality.missingFeatureTrades}
                        </p>
                        {mlSummary.featureQuality.nullFeatureCounts.length === 0 ? (
                          <p className="text-muted-foreground">No null-heavy features flagged yet.</p>
                        ) : (
                          mlSummary.featureQuality.nullFeatureCounts.map((item) => (
                            <p key={item.feature} className="text-muted-foreground">
                              {item.label}: {item.count} missing
                            </p>
                          ))
                        )}
                      </div>
                      <div className="space-y-1.5 text-[11px]">
                        <p className="text-foreground">Low-variance features</p>
                        {mlSummary.featureQuality.lowVarianceFeatures.length === 0 ? (
                          <p className="text-muted-foreground">No low-variance features flagged yet.</p>
                        ) : (
                          mlSummary.featureQuality.lowVarianceFeatures.map((item) => (
                            <p key={item.feature} className="text-muted-foreground">
                              {item.label}: stdev {item.stdDev.toFixed(3)}
                            </p>
                          ))
                        )}
                      </div>
                      <div className="space-y-1.5 text-[11px]">
                        <p className="text-foreground">Highly correlated pairs</p>
                        {mlSummary.featureQuality.highCorrelationPairs.length === 0 ? (
                          <p className="text-muted-foreground">No redundant feature pairs flagged yet.</p>
                        ) : (
                          mlSummary.featureQuality.highCorrelationPairs.map((item) => (
                            <p key={item.pair} className="text-muted-foreground">
                              {item.pair}: {item.correlation.toFixed(2)}
                            </p>
                          ))
                        )}
                      </div>
                    </div>
                  </div>
                </div>
                <div className="px-4 pb-4">
                  <div className="rounded-lg border border-border/50 bg-muted/20 p-3">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                          Calibration Report
                        </p>
                        <p className="mt-1 text-sm font-medium">
                          {mlTrainingReport.baselineModel}
                          {mlTrainingReport.candidateModel ? ` → ${mlTrainingReport.candidateModel}` : " → candidate pending"}
                        </p>
                        <p className="text-[10px] text-muted-foreground">
                          {mlTrainingReport.sampleSize} samples · {mlTrainingReport.trainSampleCount} train / {mlTrainingReport.holdoutSampleCount} holdout
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-[10px] font-medium ${
                            mlTrainingReport.deploymentReady
                              ? "text-green-500"
                              : mlTrainingReport.status === "trained"
                                ? "text-amber-600 dark:text-amber-500"
                                : "text-muted-foreground"
                          }`}
                        >
                          {mlTrainingReport.deploymentReady
                            ? "DEPLOYMENT GATE PASSED"
                            : mlTrainingReport.status === "trained"
                              ? "REVIEW HOLDOUT"
                              : "NOT TRAINED"}
                        </span>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={trainMlModel.isPending || mlSummary.readiness.status !== "ready_to_train"}
                          onClick={() => trainMlModel.mutate()}
                        >
                          {trainMlModel.isPending ? "Training…" : "Train Logistic Model"}
                        </Button>
                      </div>
                    </div>
                    <div className="mt-3 grid gap-3 md:grid-cols-4">
                      <div className="rounded-lg border border-border/50 bg-background/40 p-3">
                        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Heuristic AUC</p>
                        <p className="mt-1 text-sm font-medium">
                          {mlTrainingReport.heuristic.auc == null ? "—" : mlTrainingReport.heuristic.auc.toFixed(3)}
                        </p>
                        <p className="text-[10px] text-muted-foreground">
                          Brier {mlTrainingReport.heuristic.brier == null ? "—" : mlTrainingReport.heuristic.brier.toFixed(3)}
                        </p>
                      </div>
                      <div className="rounded-lg border border-border/50 bg-background/40 p-3">
                        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Candidate AUC</p>
                        <p className="mt-1 text-sm font-medium">
                          {mlTrainingReport.candidate?.auc == null ? "—" : mlTrainingReport.candidate.auc.toFixed(3)}
                        </p>
                        <p className="text-[10px] text-muted-foreground">
                          Brier {mlTrainingReport.candidate?.brier == null ? "—" : mlTrainingReport.candidate.brier.toFixed(3)}
                        </p>
                      </div>
                      <div className="rounded-lg border border-border/50 bg-background/40 p-3">
                        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Dropped Features</p>
                        <p className="mt-1 text-sm font-medium">
                          {mlTrainingReport.droppedFeatures.length}
                        </p>
                        <p className="text-[10px] text-muted-foreground">
                          {mlTrainingReport.droppedFeatures.length === 0
                            ? "Training used all persisted features"
                            : mlTrainingReport.droppedFeatures.join(", ")}
                        </p>
                      </div>
                      <div className="rounded-lg border border-border/50 bg-background/40 p-3">
                        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Last Training</p>
                        <p className="mt-1 text-sm font-medium">
                          {mlTrainingReport.trainedAt ? formatTime(mlTrainingReport.trainedAt) : "—"}
                        </p>
                        <p className="text-[10px] text-muted-foreground">
                          {mlTrainingReport.trainedAt ? formatShortDate(mlTrainingReport.trainedAt) : "No saved model yet"}
                        </p>
                      </div>
                    </div>
                    <p className="mt-3 text-[10px] text-muted-foreground">
                      {mlTrainingReport.note}
                    </p>
                    <div className="mt-3 grid gap-3 lg:grid-cols-2">
                      <div className="rounded-lg border border-border/50 bg-background/40 p-3">
                        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                          Holdout Buckets
                        </p>
                        <div className="mt-2 space-y-1.5 text-[11px]">
                          {mlTrainingReport.heuristic.buckets.map((bucket, index) => {
                            const candidateBucket = mlTrainingReport.candidate?.buckets[index];
                            return (
                              <div key={bucket.label} className="flex items-start justify-between gap-4">
                                <span className="text-foreground">{bucket.label}</span>
                                <span className="text-right text-muted-foreground">
                                  H {bucket.tradeCount} · {formatRatioPctCompact(bucket.winRate)} vs {formatRatioPctCompact(bucket.predictedRate)}
                                  {candidateBucket
                                    ? ` | C ${candidateBucket.tradeCount} · ${formatRatioPctCompact(candidateBucket.winRate)} vs ${formatRatioPctCompact(candidateBucket.predictedRate)}`
                                    : ""}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                      <div className="rounded-lg border border-border/50 bg-background/40 p-3">
                        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                          Feature Coefficients
                        </p>
                        <div className="mt-2 space-y-1.5 text-[11px]">
                          {mlTrainingReport.featureCoefficients.length === 0 ? (
                            <p className="text-muted-foreground">Train the candidate model to inspect coefficients.</p>
                          ) : (
                            mlTrainingReport.featureCoefficients.slice(0, 8).map((item) => (
                              <div key={item.feature} className="flex items-start justify-between gap-4">
                                <span className="text-foreground">{item.label}</span>
                                <span className="text-right text-muted-foreground">
                                  {item.status === "dropped"
                                    ? "dropped"
                                    : formatSignedNumber(item.coefficient)}
                                </span>
                              </div>
                            ))
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
                <div className="px-4 pb-4">
                  <div className="rounded-lg border border-border/50 bg-muted/20 p-3">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                          Shadow Mode
                        </p>
                        <p className="mt-1 text-sm font-medium">
                          Live {shadowSummary.liveModel}
                          {shadowSummary.shadowModel ? ` · Shadow ${shadowSummary.shadowModel}` : ""}
                        </p>
                        <p className="text-[10px] text-muted-foreground">
                          Logs both models on every signal while only the live model controls execution.
                        </p>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={
                          promoteMlModel.isPending ||
                          !shadowSummary.promotionGate.canPromote ||
                          shadowSummary.liveModel === "logistic-v1"
                        }
                        onClick={() => promoteMlModel.mutate()}
                      >
                        {promoteMlModel.isPending
                          ? "Promoting…"
                          : shadowSummary.liveModel === "logistic-v1"
                            ? "Logistic Live"
                            : "Promote To Live"}
                      </Button>
                    </div>
                    <div className="mt-3 grid gap-3 md:grid-cols-4">
                      <div className="rounded-lg border border-border/50 bg-background/40 p-3">
                        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Signal Agreement Rate</p>
                        <p className="mt-1 text-sm font-medium">{formatRatioPctCompact(shadowSummary.signalAgreement.agreementRate)}</p>
                        <p className="text-[10px] text-muted-foreground">
                          {shadowSummary.signalAgreement.total} signal evaluations
                        </p>
                      </div>
                      <div className="rounded-lg border border-border/50 bg-background/40 p-3">
                        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Disagreement Edge</p>
                        <p className="mt-1 text-sm font-medium">{formatRatioPctCompact(shadowSummary.resolvedTrades.disagreementEdge)}</p>
                        <p className="text-[10px] text-muted-foreground">
                          Resolved trade disagreements only
                        </p>
                      </div>
                      <div className="rounded-lg border border-border/50 bg-background/40 p-3">
                        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Heuristic Win Rate</p>
                        <p className="mt-1 text-sm font-medium">{formatRatioPctCompact(shadowSummary.resolvedTrades.heuristicWinRate)}</p>
                        <p className="text-[10px] text-muted-foreground">
                          Outcome-resolved trade pool
                        </p>
                      </div>
                      <div className="rounded-lg border border-border/50 bg-background/40 p-3">
                        <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Skip Accuracy</p>
                        <p className="mt-1 text-sm font-medium">{formatRatioPctCompact(shadowSummary.resolvedTrades.skipAccuracy)}</p>
                        <p className="text-[10px] text-muted-foreground">
                          Logistic skip calls on resolved disagreements
                        </p>
                      </div>
                    </div>
                    <div className="mt-3 grid gap-3 lg:grid-cols-2">
                      <div className="rounded-lg border border-border/50 bg-background/40 p-3 text-[11px]">
                        <p className="text-foreground">Outcome-resolved trades</p>
                        <p className="mt-1 text-muted-foreground">Resolved trade evaluations: {shadowSummary.resolvedTrades.total}</p>
                        <p className="text-muted-foreground">Resolved agreements: {shadowSummary.resolvedTrades.agreements}</p>
                        <p className="text-muted-foreground">Resolved disagreements: {shadowSummary.resolvedTrades.disagreements}</p>
                        <p className="text-muted-foreground">Disagreement edge: {formatRatioPctCompact(shadowSummary.resolvedTrades.disagreementEdge)}</p>
                        <p className="text-muted-foreground">Skip decisions: {shadowSummary.resolvedTrades.skipDecisionCount}</p>
                        <p className="text-muted-foreground">Skip accuracy: {formatRatioPctCompact(shadowSummary.resolvedTrades.skipAccuracy)}</p>
                        <p className="text-muted-foreground">
                          Heuristic-only wins: {shadowSummary.resolvedTrades.heuristicOnlyWins} · Logistic-only wins: {shadowSummary.resolvedTrades.logisticOnlyWins}
                        </p>
                      </div>
                      <div className="rounded-lg border border-border/50 bg-background/40 p-3 text-[11px]">
                        <p className="text-foreground">Promotion gate</p>
                        <p className={shadowSummary.promotionGate.sufficientResolved ? "mt-1 text-green-500" : "mt-1 text-muted-foreground"}>
                          {shadowSummary.promotionGate.sufficientResolved ? "Passed" : "Waiting"}: 20+ resolved disagreements
                        </p>
                        <p className={shadowSummary.promotionGate.logisticWinsDisagreements ? "text-green-500" : "text-muted-foreground"}>
                          {shadowSummary.promotionGate.logisticWinsDisagreements ? "Passed" : "Waiting"}: disagreement win rate &gt; 55%
                        </p>
                        <p className={shadowSummary.promotionGate.logisticSkipAccuracyMet ? "text-green-500" : "text-muted-foreground"}>
                          {shadowSummary.promotionGate.logisticSkipAccuracyMet ? "Passed" : "Waiting"}: skip accuracy &ge; 60%
                        </p>
                        <p className="mt-1 text-muted-foreground">
                          Heuristic-only wins: {shadowSummary.heuristicOnlyWins} · Logistic-only wins: {shadowSummary.logisticOnlyWins}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3 px-4 pb-4 md:grid-cols-4">
                  <div className="rounded-lg border border-border/50 bg-muted/20 p-3">
                    <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                      Live Runtime Model
                    </p>
                    <p className={`mt-1 text-sm font-medium ${runtimeModelToneClass}`}>
                      {shadowSummary.liveModel}
                    </p>
                    <p className="text-[10px] text-muted-foreground">
                      {runtimeBypassActive
                        ? `Uncertain regime → ${shadowSummary.shadowModel ?? "heuristic-v1"} fallback active`
                        : shadowSummary.liveModel === "logistic-v1"
                          ? "logistic-v1 active"
                          : "heuristic-v1 active"}
                    </p>
                    <p className="text-[10px] text-muted-foreground">
                      {shadowSummary.promotedAt
                        ? `Promoted ${formatShortDate(shadowSummary.promotedAt)} ${formatTime(shadowSummary.promotedAt)}`
                        : "Using default runtime model"}
                    </p>
                  </div>
                  <div className="rounded-lg border border-border/50 bg-muted/20 p-3">
                    <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-muted-foreground">
                      <span>ML Calibration Summary</span>
                      <UiTooltipProvider delayDuration={100}>
                        <UiTooltip>
                          <UiTooltipTrigger asChild>
                            <button
                              type="button"
                              className="inline-flex items-center text-muted-foreground/80 hover:text-foreground"
                              aria-label="Historical calibration summary info"
                            >
                              <Info className="h-3 w-3" />
                            </button>
                          </UiTooltipTrigger>
                          <UiTooltipContent className="max-w-[220px] text-[11px]">
                            Historical calibration metrics and feature coverage. This card does not indicate the active live filter.
                          </UiTooltipContent>
                        </UiTooltip>
                      </UiTooltipProvider>
                    </div>
                    <p className="mt-1 text-sm font-medium">{mlSummary.model} baseline</p>
                    <p className="text-[10px] text-muted-foreground">
                      Coverage {mlSummary.tradesWithFeatures}/{mlSummary.tradesWithMl} feature-rich trades
                    </p>
                  </div>
                  <div className="rounded-lg border border-border/50 bg-muted/20 p-3">
                    <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                      Avg Probability
                    </p>
                    <p className="mt-1 text-sm font-medium">
                      {formatRatioPctCompact(mlSummary.averageProbability)}
                    </p>
                    <p className="text-[10px] text-muted-foreground">
                      Threshold {formatRatioPctCompact(mlSummary.averageThreshold)}
                    </p>
                  </div>
                  <div className="rounded-lg border border-border/50 bg-muted/20 p-3">
                    <p className="text-[10px] uppercase tracking-wider text-muted-foreground">Realized Win Rate</p>
                    <p className="mt-1 text-sm font-medium">
                      {formatRatioPctCompact(mlSummary.realizedWinRate)}
                    </p>
                    <p className="text-[10px] text-muted-foreground">
                      {mlSummary.enoughData ? "Enough data for calibration" : "Still warming up"}
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-3 px-4 pb-4 md:grid-cols-1">
                  <div className="rounded-lg border border-border/50 bg-muted/20 p-3">
                    <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                      Brier Score
                    </p>
                    <p className="mt-1 text-sm font-medium">
                      {mlSummary.brierScore == null ? "—" : mlSummary.brierScore.toFixed(3)}
                    </p>
                    <p className="text-[10px] text-muted-foreground">Lower is better</p>
                  </div>
                </div>
                {mlSummary.featureInsights.length > 0 && (
                  <div className="px-4 pb-4">
                    <div className="rounded-lg border border-border/50 bg-muted/20 p-3">
                      <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                        Feature Readiness
                      </p>
                      <div className="mt-2 space-y-1.5">
                        {mlSummary.featureInsights.map((insight) => (
                          <div
                            key={insight.feature}
                            className="flex items-center justify-between gap-4 text-[11px]"
                          >
                            <span className="text-foreground">{insight.label}</span>
                            <span className="text-muted-foreground">
                              winners {formatSignedNumber(insight.winnerAverage)} · losers {formatSignedNumber(insight.loserAverage)} · delta {formatSignedNumber(insight.delta)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
                {sentimentHighlights.length > 0 && (
                  <div className="px-4 pb-4">
                    <div className="rounded-lg border border-border/50 bg-muted/20 p-3">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                            News Sentiment Snapshot
                          </p>
                          <p className="mt-1 text-sm font-medium">
                            Top watchlist names by absolute sentiment score
                          </p>
                        </div>
                        <span className="text-[10px] text-muted-foreground">
                          {sentimentHighlights.length} symbols
                        </span>
                      </div>
                      <div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                        {sentimentHighlights.map((sentiment) => (
                          <div key={sentiment.symbol} className="rounded-lg border border-border/50 bg-background/40 p-3">
                            <div className="flex items-center justify-between gap-2">
                              <p className="font-medium text-foreground">{sentiment.symbol}</p>
                              <div className="flex items-center gap-1.5">
                                <Badge
                                  variant="outline"
                                  className={`text-[10px] ${
                                    sentiment.direction === "bullish"
                                      ? "border-green-500/30 bg-green-500/10 text-green-500"
                                      : sentiment.direction === "bearish"
                                        ? "border-red-500/30 bg-red-500/10 text-red-500"
                                        : "border-border/50 bg-muted/20 text-muted-foreground"
                                  }`}
                                >
                                  {sentiment.direction.toUpperCase()}
                                </Badge>
                                <Badge variant="secondary" className="text-[10px] uppercase">
                                  {sentiment.modelUsed}
                                </Badge>
                              </div>
                            </div>
                            <p className="mt-2 text-[11px] text-muted-foreground">{sentiment.reasoning}</p>
                            <div className="mt-2 flex items-center justify-between gap-3 text-[10px] text-muted-foreground">
                              <span>Score {sentiment.score >= 0 ? "+" : ""}{sentiment.score.toFixed(2)}</span>
                              <span>Conf {(sentiment.confidence * 100).toFixed(0)}%</span>
                              <span>{sentiment.timeHorizon}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
                <div className="px-4 pb-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {([
                      { key: "all", label: "All", count: signalStatusCounts.all },
                      { key: "executed", label: "Executed", count: signalStatusCounts.executed },
                      { key: "filtered", label: "Filtered", count: signalStatusCounts.filtered },
                      { key: "execution_blocked", label: "Execution Blocked", count: signalStatusCounts.execution_blocked },
                      { key: "candidate", label: "Candidates", count: signalStatusCounts.candidate },
                    ] as const).map((option) => (
                      <Button
                        key={option.key}
                        size="sm"
                        variant={signalStatusFilter === option.key ? "default" : "outline"}
                        className="h-8 text-[11px]"
                        onClick={() => setSignalStatusFilter(option.key)}
                      >
                        {option.label} ({option.count})
                      </Button>
                    ))}
                    <span className="text-[10px] text-muted-foreground">
                      Showing {recentSignals.length} of {signalStatusCounts[signalStatusFilter]} rows
                    </span>
                    <span className="text-[10px] text-muted-foreground">
                      Stock {recentSignalAssetCounts.stock}
                      {recentSignalAssetCounts.ca_stock > 0 ? ` + CA ${recentSignalAssetCounts.ca_stock}` : ""}
                      {" · "}
                      Crypto {recentSignalAssetCounts.crypto}
                    </span>
                  </div>
                </div>
                {recentSignals.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-12 text-muted-foreground">
                    <Zap className="h-8 w-8 mb-2 opacity-50" />
                    <p className="text-sm">
                      {signalStatusFilter === "all"
                        ? "No signals for this day"
                        : `No ${signalStatusFilter.replace("_", " ")} signals for this day`}
                    </p>
                    <p className="text-xs opacity-60 text-center max-w-sm px-4">
                      Pick another date or confirm the engine is running and SQLite is set up.
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-border/50">
                          <th className="text-left p-3 text-muted-foreground font-medium">Time</th>
                          <th className="text-left p-3 text-muted-foreground font-medium">Symbol</th>
                          <th className="text-left p-3 text-muted-foreground font-medium">Strategy</th>
                          <th className="text-left p-3 text-muted-foreground font-medium">Signal</th>
                          <th className="text-left p-3 text-muted-foreground font-medium">Strength</th>
                          <th className="text-left p-3 text-muted-foreground font-medium">Status</th>
                          <th className="text-left p-3 text-muted-foreground font-medium">ML</th>
                          <th className="text-left p-3 text-muted-foreground font-medium">Kronos</th>
                          <th className="text-left p-3 text-muted-foreground font-medium">Reason</th>
                        </tr>
                      </thead>
                      <tbody>
                        {recentSignals.map((sig) => (
                          <tr key={sig.id} className="border-b border-border/30 hover:bg-muted/20 transition-colors">
                            <td className="p-3 text-muted-foreground tabular-nums whitespace-nowrap">{formatTime(sig.timestamp)}</td>
                            <td className="p-3">
                              <div className="space-y-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <p className="font-medium">{sig.symbol}</p>
                                  <Badge
                                    variant="outline"
                                    className={`text-[10px] ${getSignalAssetBadgeClass(resolveSignalAssetType(sig))}`}
                                  >
                                    {getSignalAssetLabel(resolveSignalAssetType(sig))}
                                  </Badge>
                                </div>
                                <Badge
                                  variant="outline"
                                  className={`text-[10px] ${getRelativeStrengthBadgeClass(sig.relativeStrengthTier)}`}
                                >
                                  {sig.relativeStrengthTier === "leader"
                                    ? "↑ LEADER"
                                    : sig.relativeStrengthTier === "laggard"
                                      ? "↓ LAGGARD"
                                      : "→ NEUTRAL"}
                                  {sig.relativeStrengthDelta != null
                                    ? ` ${sig.relativeStrengthDelta >= 0 ? "+" : ""}${sig.relativeStrengthDelta.toFixed(2)}%`
                                    : ""}
                                </Badge>
                              </div>
                            </td>
                            <td className="p-3">
                              <Badge variant="secondary" className="text-[10px]" style={{ color: STRATEGY_COLORS[sig.strategy] }}>
                                {STRATEGY_LABELS[sig.strategy]}
                              </Badge>
                            </td>
                            <td className="p-3">
                              <span className={`flex items-center gap-1 ${sig.rawDirection === "bullish" ? "text-profit" : sig.rawDirection === "bearish" ? "text-loss" : "text-muted-foreground"}`}>
                                {sig.rawDirection === "bullish" ? <TrendingUp className="h-3 w-3" /> : sig.rawDirection === "bearish" ? <TrendingDown className="h-3 w-3" /> : <Minus className="h-3 w-3" />}
                                {sig.rawDirection}
                              </span>
                            </td>
                            <td className="p-3">
                              <div className="flex items-center gap-1.5">
                                <div className="w-10 h-1.5 bg-muted rounded-full overflow-hidden">
                                  <div className={`h-full rounded-full ${sig.rawDirection === "bullish" ? "bg-green-500" : sig.rawDirection === "bearish" ? "bg-red-500" : "bg-yellow-500"}`} style={{ width: `${sig.rawStrength * 100}%` }} />
                                </div>
                                <span className="tabular-nums text-muted-foreground">{(sig.rawStrength * 100).toFixed(0)}%</span>
                              </div>
                            </td>
                            <td className="p-3">
                              <Badge
                                variant="outline"
                                className={`text-[10px] ${getSignalStatusBadgeClass(sig.status)}`}
                              >
                                {getSignalStatusLabel(sig.status)}
                              </Badge>
                            </td>
                            <td className="p-3">
                              {sig.mlProbability == null ? (
                                <span className="text-muted-foreground">—</span>
                              ) : (
                                <Badge
                                  variant="outline"
                                  title={
                                    sig.mlModel
                                      ? `${sig.mlModel} · probability ${(sig.mlProbability * 100).toFixed(0)}% · confidence ${sig.mlConfidence == null ? "—" : `${(sig.mlConfidence * 100).toFixed(0)}%`}`
                                      : undefined
                                  }
                                  className={`text-[10px] ${
                                    sig.mlDecision === "allow"
                                      ? "border-green-500/30 text-green-500"
                                      : sig.mlDecision === "block"
                                        ? "border-red-500/30 text-red-500"
                                        : "border-border/50 text-muted-foreground"
                                  }`}
                                >
                                  {(sig.mlProbability * 100).toFixed(0)}%
                                </Badge>
                              )}
                            </td>
                            <td className="p-3">
                              <Badge
                                variant="outline"
                                title={getKronosTitle(sig.kronos)}
                                className={`text-[10px] uppercase ${getKronosBadgeClass(sig.kronos)}`}
                              >
                                {getKronosLabel(sig.kronos)}
                              </Badge>
                            </td>
                            <td
                              className="p-3 text-muted-foreground max-w-[420px] truncate"
                              title={sig.reason}
                            >
                              {sig.reason}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* Agent Brain */}
          <TabsContent value="agent" className="mt-3">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Card className="border-border/50">
                <CardHeader className="py-3 px-4">
                  <div className="flex items-center gap-2">
                    <Award className="h-4 w-4 text-primary" />
                    <CardTitle className="text-sm font-medium">Reward System</CardTitle>
                  </div>
                </CardHeader>
                <CardContent className="p-4 pt-0 space-y-4">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="p-3 rounded-lg bg-muted/30 border border-border/50">
                      <p className="text-[11px] text-muted-foreground uppercase tracking-wider">Total Reward</p>
                      <p className={`text-lg font-semibold tabular-nums mt-1 ${(agentReward?.totalReward || 0) >= 0 ? "text-profit" : "text-loss"}`}>
                        {agentReward?.totalReward.toFixed(2) || "0.00"}
                      </p>
                    </div>
                    <div className="p-3 rounded-lg bg-muted/30 border border-border/50">
                      <p className="text-[11px] text-muted-foreground uppercase tracking-wider">Win Rate</p>
                      <p className="text-lg font-semibold tabular-nums mt-1">{agentReward ? (agentReward.winRate * 100).toFixed(1) : "0.0"}%</p>
                    </div>
                    <div className="p-3 rounded-lg bg-muted/30 border border-border/50">
                      <p className="text-[11px] text-muted-foreground uppercase tracking-wider">Wins</p>
                      <p className="text-lg font-semibold tabular-nums mt-1 text-profit">{agentReward?.wins || 0}</p>
                    </div>
                    <div className="p-3 rounded-lg bg-muted/30 border border-border/50">
                      <p className="text-[11px] text-muted-foreground uppercase tracking-wider">Losses</p>
                      <p className="text-lg font-semibold tabular-nums mt-1 text-loss">{agentReward?.losses || 0}</p>
                    </div>
                  </div>
                  <div className="space-y-2">
                    <h4 className="text-xs font-medium text-muted-foreground">How the reward system works</h4>
                    <div className="space-y-1.5 text-[11px] text-muted-foreground">
                      <p className="flex items-start gap-2"><span className="text-profit mt-0.5">+</span><span>Winning trades earn +1 to +3 points</span></p>
                      <p className="flex items-start gap-2"><span className="text-loss mt-0.5">-</span><span>Losing trades cost -1 to -3 points</span></p>
                      <p className="flex items-start gap-2"><span className="text-profit mt-0.5">+</span><span>Bonus for cutting losses early</span></p>
                      <p className="flex items-start gap-2"><span className="text-loss mt-0.5">-</span><span>Penalty for overconfident wrong trades</span></p>
                      <p className="flex items-start gap-2"><span className="text-primary mt-0.5">~</span><span>Strategy weights shift toward winners</span></p>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card className="border-border/50">
                <CardHeader className="py-3 px-4">
                  <div className="flex items-center gap-2">
                    <Brain className="h-4 w-4 text-primary" />
                    <CardTitle className="text-sm font-medium">Strategy Radar</CardTitle>
                  </div>
                </CardHeader>
                <CardContent className="p-2 pt-0">
                  <ResponsiveContainer width="100%" height={250}>
                    <RadarChart data={radarData}>
                      <PolarGrid stroke="hsl(var(--border))" />
                      <PolarAngleAxis dataKey="strategy" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} />
                      <PolarRadiusAxis tick={{ fontSize: 9, fill: "hsl(var(--muted-foreground))" }} domain={[0, 60]} />
                      <Radar name="Weight" dataKey="weight" stroke="#3b82f6" fill="#3b82f6" fillOpacity={0.2} strokeWidth={2} />
                      <Radar name="Performance" dataKey="performance" stroke="#22c55e" fill="#22c55e" fillOpacity={0.1} strokeWidth={2} />
                    </RadarChart>
                  </ResponsiveContainer>
                  <div className="flex items-center justify-center gap-4 mt-2">
                    <div className="flex items-center gap-1.5"><div className="w-2 h-2 rounded-full bg-blue-500" /><span className="text-[11px] text-muted-foreground">Weight</span></div>
                    <div className="flex items-center gap-1.5"><div className="w-2 h-2 rounded-full bg-green-500" /><span className="text-[11px] text-muted-foreground">Performance</span></div>
                  </div>
                </CardContent>
              </Card>
            </div>

            <div className="mt-4 space-y-4">
              <Card className="border-border/50">
                <CardHeader className="py-3 px-4">
                  <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                    <div>
                      <CardTitle className="text-sm font-medium">Strategy × Regime Attribution</CardTitle>
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        Closed-trade performance by strategy and entry regime.
                        {attributionReport?.filters.days
                          ? ` Last ${attributionReport.filters.days} days.`
                          : " All available closed trades."}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {[30, 90, 0].map((days) => (
                        <Button
                          key={days}
                          size="sm"
                          variant={attributionDays === days ? "default" : "outline"}
                          className="h-7 text-[11px]"
                          onClick={() => setAttributionDays(days as 30 | 90 | 0)}
                        >
                          {days === 0 ? "All" : `${days}d`}
                        </Button>
                      ))}
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="p-4 pt-0">
                  {attributionLoading && !attributionReport ? (
                    <div className="rounded-lg border border-border/50 bg-muted/20 p-6 text-sm text-muted-foreground">
                      Building attribution report…
                    </div>
                  ) : !attributionReport || attributionStrategies.length === 0 ? (
                    <div className="rounded-lg border border-border/50 bg-muted/20 p-6 text-sm text-muted-foreground">
                      No closed trades match the current attribution filter yet.
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="border-b border-border/50">
                              <th className="p-3 text-left font-medium text-muted-foreground">Strategy</th>
                              {attributionRegimes.map((regime) => (
                                <th key={regime} className="p-3 text-left font-medium text-muted-foreground">
                                  {formatAttributionRegime(regime)}
                                </th>
                              ))}
                              <th className="p-3 text-left font-medium text-muted-foreground">All</th>
                            </tr>
                          </thead>
                          <tbody>
                            {attributionStrategies.map((strategy) => {
                              const overall = attributionOverallByStrategy.get(strategy);
                              return (
                                <tr key={strategy} className="border-b border-border/30">
                                  <td className="p-3">
                                    <div className="flex items-center gap-2">
                                      <div
                                        className="h-2.5 w-2.5 rounded-full"
                                        style={{ backgroundColor: STRATEGY_COLORS[strategy] || "#6b7280" }}
                                      />
                                      <span className="font-medium">{STRATEGY_LABELS[strategy] ?? strategy}</span>
                                    </div>
                                  </td>
                                  {attributionRegimes.map((regime) => {
                                    const bucket = attributionBucketMap.get(`${strategy}:${regime}`);
                                    const tradeCount = bucket?.tradeCount ?? 0;
                                    const winRate = bucket?.winRate ?? null;
                                    return (
                                      <td key={`${strategy}-${regime}`} className="p-3">
                                        <div className={`rounded-lg border px-3 py-2 ${getAttributionCellClass(winRate, tradeCount)}`}>
                                          <div className="text-sm font-semibold tabular-nums">
                                            {tradeCount === 0 || winRate == null ? "—" : formatRatioPctCompact(winRate)}
                                          </div>
                                          <div className="mt-1 text-[10px] opacity-80">
                                            n={tradeCount}
                                            {bucket && bucket.tradeCount > 0 ? ` · ${formatCurrency(bucket.avgProfitLoss)}` : ""}
                                          </div>
                                        </div>
                                      </td>
                                    );
                                  })}
                                  <td className="p-3">
                                    <div className={`rounded-lg border px-3 py-2 ${getAttributionCellClass(overall?.winRate ?? null, overall?.tradeCount ?? 0)}`}>
                                      <div className="text-sm font-semibold tabular-nums">
                                        {overall?.tradeCount ? formatRatioPctCompact(overall.winRate) : "—"}
                                      </div>
                                      <div className="mt-1 text-[10px] opacity-80">
                                        n={overall?.tradeCount ?? 0}
                                        {overall?.tradeCount ? ` · ${formatCurrency(overall.totalProfitLoss)}` : ""}
                                      </div>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>

                      <div className="grid gap-3 lg:grid-cols-3">
                        <div className="rounded-lg border border-border/50 bg-muted/20 p-3 text-[11px]">
                          <p className="text-muted-foreground">Trades analyzed</p>
                          <p className="mt-1 text-lg font-semibold tabular-nums">{attributionReport.totalTrades}</p>
                        </div>
                        <div className="rounded-lg border border-border/50 bg-muted/20 p-3 text-[11px]">
                          <p className="text-muted-foreground">Unknown regime trades</p>
                          <p className="mt-1 text-lg font-semibold tabular-nums">{attributionUnknownTrades}</p>
                        </div>
                        <div className="rounded-lg border border-border/50 bg-muted/20 p-3 text-[11px]">
                          <p className="text-muted-foreground">Generated</p>
                          <p className="mt-1 text-sm font-medium">{formatTorontoDateTime(attributionReport.generatedAt)}</p>
                        </div>
                      </div>

                      <div className="rounded-lg border border-border/50 bg-muted/10 p-4">
                        <div className="flex items-center justify-between gap-3">
                          <h4 className="text-xs font-medium text-muted-foreground">Insights</h4>
                          <span className="text-[10px] text-muted-foreground">
                            Cells with fewer than 5 trades are muted.
                          </span>
                        </div>
                        {attributionReport.insights.length === 0 ? (
                          <p className="mt-3 text-[11px] text-muted-foreground">
                            No strong attribution signals yet. More closed trades will sharpen these comparisons.
                          </p>
                        ) : (
                          <div className="mt-3 space-y-2">
                            {attributionReport.insights.map((insight, index) => (
                              <div
                                key={`${insight.type}-${insight.strategy}-${insight.regime}-${index}`}
                                className="flex items-start gap-2 rounded-lg border border-border/40 bg-background/50 px-3 py-2"
                              >
                                <Badge variant="outline" className={`mt-0.5 text-[10px] ${getInsightBadgeClass(insight.type)}`}>
                                  {insight.type.replace("_", " ")}
                                </Badge>
                                <span className="text-[11px] text-foreground">{insight.message}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="border-b border-border/50">
                              <th className="p-3 text-left font-medium text-muted-foreground">Bucket</th>
                              <th className="p-3 text-right font-medium text-muted-foreground">Trades</th>
                              <th className="p-3 text-right font-medium text-muted-foreground">Avg P&amp;L</th>
                              <th className="p-3 text-right font-medium text-muted-foreground">Expectancy</th>
                              <th className="p-3 text-right font-medium text-muted-foreground">Avg Hold</th>
                            </tr>
                          </thead>
                          <tbody>
                            {attributionReport.buckets.map((bucket) => (
                              <tr key={`${bucket.strategy}-${bucket.regime}`} className="border-b border-border/30">
                                <td className="p-3">
                                  <span className="font-medium">{STRATEGY_LABELS[bucket.strategy] ?? bucket.strategy}</span>
                                  <span className="text-muted-foreground"> · {formatAttributionRegime(bucket.regime)}</span>
                                </td>
                                <td className="p-3 text-right tabular-nums">{bucket.tradeCount}</td>
                                <td className={`p-3 text-right tabular-nums ${bucket.avgProfitLoss >= 0 ? "text-profit" : "text-loss"}`}>
                                  {formatCurrency(bucket.avgProfitLoss)}
                                </td>
                                <td className={`p-3 text-right tabular-nums ${bucket.expectancy >= 0 ? "text-profit" : "text-loss"}`}>
                                  {formatCurrency(bucket.expectancy)}
                                </td>
                                <td className="p-3 text-right tabular-nums text-muted-foreground">
                                  {formatHoldMinutes(bucket.avgHoldMinutes)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card className="border-border/50">
                <CardHeader className="py-3 px-4">
                  <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
                    <div>
                      <CardTitle className="text-sm font-medium">Weight Recommendations</CardTitle>
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        Based on {recommendationSet?.currentRegime ?? "current"} regime · {recommendationSet?.sourceDays ?? (attributionDays === 0 ? 90 : attributionDays)}d attribution window
                      </p>
                    </div>
                    {recommendationSet?.hasAutoApplyEligible && (
                      <Button
                        size="sm"
                        disabled={applyAllEligibleRecommendations.isPending}
                        onClick={() => applyAllEligibleRecommendations.mutate()}
                      >
                        {applyAllEligibleRecommendations.isPending ? "Applying…" : "Apply All Eligible"}
                      </Button>
                    )}
                  </div>
                </CardHeader>
                <CardContent className="p-4 pt-0">
                  {recommendationLoading && !recommendationSet ? (
                    <div className="rounded-lg border border-border/50 bg-muted/20 p-6 text-sm text-muted-foreground">
                      Scanning for current-regime weight recommendations…
                    </div>
                  ) : !recommendationSet || recommendationSet.recommendations.length === 0 ? (
                    <div className="rounded-lg border border-border/50 bg-muted/20 p-6 text-sm text-muted-foreground">
                      No actionable recommendations for the current regime yet.
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <div className="space-y-3">
                        {recommendationSet.recommendations.map((recommendation) => (
                          <div
                            key={recommendation.recommendationId}
                            className="rounded-lg border border-border/50 bg-background/40 p-3"
                          >
                            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                              <div className="space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-medium">{STRATEGY_LABELS[recommendation.strategy] ?? recommendation.strategy}</span>
                                  <span className="text-muted-foreground tabular-nums">
                                    {recommendation.currentWeight.toFixed(2)} → {recommendation.recommendedWeight.toFixed(2)}
                                  </span>
                                  <span className={`tabular-nums text-[11px] font-medium ${recommendation.delta >= 0 ? "text-profit" : "text-loss"}`}>
                                    {recommendation.delta >= 0 ? "+" : ""}{recommendation.delta.toFixed(2)}
                                  </span>
                                  <Badge variant="outline" className={`text-[10px] ${getRecommendationConfidenceClass(recommendation.confidence)}`}>
                                    {recommendation.confidence}
                                  </Badge>
                                </div>
                                <p className="text-[11px] text-muted-foreground">{recommendation.reason}</p>
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={applyWeightRecommendation.isPending}
                                  onClick={() => applyWeightRecommendation.mutate(recommendation)}
                                >
                                  {applyWeightRecommendation.isPending ? "Applying…" : "Apply"}
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={dismissWeightRecommendation.isPending}
                                  onClick={() => dismissWeightRecommendation.mutate(recommendation)}
                                >
                                  {dismissWeightRecommendation.isPending ? "Dismissing…" : "Dismiss"}
                                </Button>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>

                      <div className="rounded-lg border border-border/50 bg-muted/10 p-4">
                        <h4 className="text-xs font-medium text-muted-foreground">Projected weights if all shown recommendations are applied</h4>
                        <div className="mt-3 flex flex-wrap gap-2">
                          {Object.entries(recommendationSet.projectedWeights).map(([strategy, weight]) => (
                            <Badge key={strategy} variant="outline" className="text-[10px]">
                              {STRATEGY_LABELS[strategy] ?? strategy} {weight.toFixed(2)}
                            </Badge>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>

            {/* Account Info Card */}
            {accountData && (
              <Card className="mt-4 border-border/50 border-primary/20 bg-primary/5">
                <CardContent className="p-4">
                  <div className="flex items-start gap-3">
                    <Shield className="h-4 w-4 text-primary mt-0.5 flex-shrink-0" />
                    <div className="space-y-2 w-full">
                      <h4 className="text-sm font-medium">
                        Alpaca Account
                        {alpacaAdmin?.keyIdPreview ? (
                          <span className="text-muted-foreground font-normal"> ({alpacaAdmin.keyIdPreview})</span>
                        ) : null}
                      </h4>
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                        <div><span className="text-muted-foreground">Equity:</span> <span className="tabular-nums font-medium">{formatCurrency(accountData.equity)}</span></div>
                        <div><span className="text-muted-foreground">Cash:</span> <span className="tabular-nums font-medium">{formatCurrency(accountData.cash)}</span></div>
                        <div><span className="text-muted-foreground">Buying Power:</span> <span className="tabular-nums font-medium">{formatCurrency(accountData.buyingPower)}</span></div>
                        <div><span className="text-muted-foreground">Long Mkt Val:</span> <span className="tabular-nums font-medium">{formatCurrency(accountData.longMarketValue)}</span></div>
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        Options Level 3 · Crypto Active · {accountData.patternDayTrader ? "PDT" : "Non-PDT"}
                        {accountData.tradingBlocked && <span className="text-red-500 ml-2">TRADING BLOCKED</span>}
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>
            )}
          </TabsContent>

          <TabsContent value="admin" className="mt-3">
            <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,28rem)_minmax(0,1fr)]">
            <Card className="border-border/50">
              <CardHeader className="py-3 px-4">
                <div className="flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-primary" />
                  <CardTitle className="text-sm font-medium">Alpaca API keys</CardTitle>
                </div>
                <p className="text-[11px] text-muted-foreground font-normal pt-1">
                  Paper trading keys are stored per user in SQLite. If nothing is saved here, the engine uses{" "}
                  <code className="text-[10px] bg-muted px-1 rounded">APCA_API_KEY_ID</code> /{" "}
                  <code className="text-[10px] bg-muted px-1 rounded">APCA_API_SECRET_KEY</code> from the environment.
                  User-level values take priority when present.
                </p>
              </CardHeader>
              <CardContent className="px-4 pb-4 space-y-4">
                <div className="rounded-lg border border-border/50 bg-muted/20 p-3 text-xs space-y-1">
                  <p>
                    <span className="text-muted-foreground">Status:</span>{" "}
                    {!alpacaAdmin ? (
                      <span className="text-muted-foreground">Loading…</span>
                    ) : !alpacaAdmin.configured ? (
                      <span className="text-amber-600 dark:text-amber-500">Not configured</span>
                    ) : (
                      <span className="text-profit">Active</span>
                    )}
                  </p>
                  {alpacaAdmin?.configured && (
                    <p>
                      <span className="text-muted-foreground">Source:</span>{" "}
                      {alpacaAdmin.source === "user" ? "User profile" : "Environment"}
                      {alpacaAdmin.source === "user" && alpacaAdmin.updatedAt && (
                        <span className="text-muted-foreground">
                          {" "}
                          · updated {formatTorontoDateTime(alpacaAdmin.updatedAt)}
                        </span>
                      )}
                    </p>
                  )}
                  {alpacaAdmin?.keyIdPreview && (
                    <p>
                      <span className="text-muted-foreground">Key ID hint:</span>{" "}
                      <span className="font-mono">{alpacaAdmin.keyIdPreview}</span>
                    </p>
                  )}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="alpaca-key-id">API Key ID</Label>
                  <Input
                    id="alpaca-key-id"
                    name="alpaca-key-id"
                    autoComplete="off"
                    className="font-mono text-xs"
                    value={apiKeyId}
                    onChange={(e) => setApiKeyId(e.target.value)}
                    placeholder="PKxxxxxxxx…"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="alpaca-secret">Secret key</Label>
                  <Input
                    id="alpaca-secret"
                    name="alpaca-secret"
                    type="password"
                    autoComplete="new-password"
                    className="font-mono text-xs"
                    value={apiSecretKey}
                    onChange={(e) => setApiSecretKey(e.target.value)}
                    placeholder="Enter secret (not shown after save)"
                  />
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button
                    size="sm"
                    disabled={saveAlpacaCreds.isPending || !apiKeyId.trim() || !apiSecretKey.trim()}
                    onClick={() => saveAlpacaCreds.mutate()}
                  >
                    {saveAlpacaCreds.isPending ? "Saving…" : "Save to database"}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={clearAlpacaCreds.isPending || alpacaAdmin?.source !== "user"}
                    onClick={() => clearAlpacaCreds.mutate()}
                  >
                    {clearAlpacaCreds.isPending ? "Clearing…" : "Remove from database"}
                  </Button>
                </div>
                <p className="text-[10px] text-muted-foreground">
                  This page is authenticated, but secrets are still stored in plaintext in SQLite on this host.
                </p>
              </CardContent>
            </Card>
              <Card className="border-border/50">
                <CardHeader className="py-3 px-4">
                  <div className="flex items-center gap-2">
                    <SlidersHorizontal className="h-4 w-4 text-primary" />
                    <CardTitle className="text-sm font-medium">Trading tuning</CardTitle>
                  </div>
                  <p className="text-[11px] text-muted-foreground font-normal pt-1">
                    These thresholds are stored per user. Saving restarts only this user's engine worker so the new
                    settings apply immediately without changing shared server defaults.
                  </p>
                </CardHeader>
                <CardContent className="px-4 pb-4 space-y-4">
                  <div className="grid gap-3 rounded-lg border border-border/50 bg-muted/20 p-3 text-xs md:grid-cols-2">
                    <div>
                      <span className="text-muted-foreground">Source:</span>{" "}
                      {tuningConfig?.source === "user" ? "User profile" : "Environment defaults"}
                    </div>
                    <div>
                      <span className="text-muted-foreground">Engine:</span>{" "}
                      {tuningConfig?.engine.running ? "Running" : "Stopped"}
                      {tuningConfig?.engine.pid ? (
                        <span className="text-muted-foreground"> · pid {tuningConfig.engine.pid}</span>
                      ) : null}
                    </div>
                    <div>
                      <span className="text-muted-foreground">Last saved:</span>{" "}
                      {tuningConfig?.updatedAt ? formatTorontoDateTime(tuningConfig.updatedAt) : "Using defaults"}
                    </div>
                    <div>
                      <span className="text-muted-foreground">Last worker snapshot:</span>{" "}
                      {tuningConfig?.engine.lastSnapshotAt ? formatTorontoDateTime(tuningConfig.engine.lastSnapshotAt) : "Waiting"}
                    </div>
                  </div>

                  {tuningLoading || !tuningConfig || !tuningForm ? (
                    <div className="rounded-lg border border-border/50 bg-muted/20 p-6 text-sm text-muted-foreground">
                      Loading per-user tuning...
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {TUNING_SECTIONS.map((section) => (
                        <div key={section.title} className="rounded-lg border border-border/50 bg-background/40 p-4">
                          <div className="mb-3">
                            <h4 className="text-sm font-medium">{section.title}</h4>
                            <p className="mt-1 text-[11px] text-muted-foreground">{section.description}</p>
                          </div>
                          <div className="grid gap-4 md:grid-cols-2">
                            {section.fields.map((field) => (
                              <div key={field.key} className="space-y-2">
                                {field.kind === "boolean" ? (
                                  <label className="flex items-start gap-3 rounded-lg border border-border/50 bg-muted/10 px-3 py-3">
                                    <input
                                      type="checkbox"
                                      className="mt-0.5 h-4 w-4 rounded border-border"
                                      checked={Boolean(tuningForm[field.key])}
                                      onChange={(e) => setTuningField(field.key, e.target.checked)}
                                    />
                                    <div className="space-y-1">
                                      <div className="text-xs font-medium">{field.label}</div>
                                      <p className="text-[11px] text-muted-foreground">{field.description}</p>
                                      <p className="text-[10px] text-muted-foreground">
                                        Default: {formatTuningValuePreview(field, tuningConfig.defaults)}
                                      </p>
                                    </div>
                                  </label>
                                ) : field.kind === "text" ? (
                                  <>
                                    <Label htmlFor={`tuning-${field.key}`}>{field.label}</Label>
                                    <Input
                                      id={`tuning-${field.key}`}
                                      type="text"
                                      value={String(tuningForm[field.key])}
                                      onChange={(e) => setTuningField(field.key, e.target.value)}
                                      placeholder={
                                        field.key === "tradeWatchlistStocks"
                                          ? "AAPL,MSFT,NVDA,SPY"
                                          : field.key === "raynerRsiPullbackSymbols"
                                            ? "SPY,QQQ,IWM,DIA,XLK"
                                            : "BTC/USD,ETH/USD,SOL/USD"
                                      }
                                    />
                                    <p className="text-[11px] text-muted-foreground">{field.description}</p>
                                    <p className="text-[10px] text-muted-foreground">
                                      Default: {formatTuningValuePreview(field, tuningConfig.defaults)}
                                    </p>
                                  </>
                                ) : (
                                  <>
                                    <Label htmlFor={`tuning-${field.key}`}>{field.label}</Label>
                                    <Input
                                      id={`tuning-${field.key}`}
                                      type="number"
                                      inputMode="decimal"
                                      min={field.min}
                                      max={field.max}
                                      step={field.step}
                                      value={String(tuningForm[field.key])}
                                      onChange={(e) => setTuningField(field.key, e.target.value)}
                                    />
                                    <p className="text-[11px] text-muted-foreground">{field.description}</p>
                                    <p className="text-[10px] text-muted-foreground">
                                      Default: {formatTuningValuePreview(field, tuningConfig.defaults)}
                                    </p>
                                  </>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}

                      <div className="flex flex-wrap gap-2 pt-1">
                        <Button
                          size="sm"
                          disabled={saveTuningConfig.isPending || !tuningForm}
                          onClick={() => saveTuningConfig.mutate()}
                        >
                          {saveTuningConfig.isPending ? "Saving..." : "Save tuning"}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={resetTuningConfig.isPending}
                          onClick={() => resetTuningConfig.mutate()}
                        >
                          {resetTuningConfig.isPending ? "Resetting..." : "Reset to defaults"}
                        </Button>
                      </div>
                      <p className="text-[10px] text-muted-foreground">
                        Reset removes the per-user profile and falls back to environment defaults for future worker
                        starts.
                      </p>
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          </TabsContent>
        </Tabs>
      </main>

      <footer className="border-t border-border/30 mt-8 py-4 px-4">
        <div className="max-w-[1600px] mx-auto flex items-center justify-between">
          <p className="text-[10px] text-muted-foreground">
            Paper trading. Not financial advice.{displayMarketStatus === "closed" && displayNextOpen ? ` Market opens ${formatTorontoDateTime(displayNextOpen)}.` : ""}
          </p>
          <PerplexityAttribution />
        </div>
      </footer>
    </div>
  );
}
