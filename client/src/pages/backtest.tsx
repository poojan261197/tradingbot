import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { TopNav } from "@/components/top-nav";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { apiRequest } from "@/lib/queryClient";
import { toast } from "@/hooks/use-toast";
import { NimCouncilReviewPanel } from "@/components/nim-council-review-panel";
import { PaperSandboxPanel } from "@/components/paper-sandbox-panel";
import { AlpacaPaperBenchmarkPanel } from "@/components/alpaca-paper-benchmark-panel";
import { ResponsiveContainer, LineChart, Line, CartesianGrid, XAxis, YAxis, Tooltip, BarChart, Bar } from "recharts";

type StrategyKey = "momentum" | "mean_reversion" | "mean_reversion_long" | "sentiment" | "options" | "rayner_rsi_pullback";

// Add PaperActivation interface
interface PaperActivation {
  id: number;
  sourceTournamentRunId: number;
  sourceBacktestRunId: number | null;
  strategy: string;
  status: "paper_active" | "paused" | "stopped" | "failed_validation";
  activatedAt: string;
  updatedAt: string;
  pausedAt: string | null;
  stoppedAt: string | null;
  activationRationale: string;
  latestValidationStatus: string;
}

interface PaperValidationReportRow {
  id: number;
  activationId: number | null;
  strategy: string;
  status: "pending" | "passed" | "failed" | "quarantined";
  paperTradeCount: number;
  expectedExpectancy: number | null;
  paperExpectancy: number | null;
  driftPct: number | null;
  generatedAt: string;
  failureReasons: string[];
  report: {
    paper: {
      tradeCount: number;
      winRate: number;
      profitFactor: number;
      expectancy: number;
      maxDrawdownPct: number;
    };
    drift: {
      expectancyDriftPct: number | null;
      byMacroRegime: Record<string, { paperTradeCount: number; expectedExpectancy: number; paperExpectancy: number; driftPct: number | null }>;
      byEventContext: Record<string, { paperTradeCount: number; expectedExpectancy: number; paperExpectancy: number; driftPct: number | null }>;
    };
    decision: string;
  } | null;
}

interface PaperValidationActiveSnapshot {
  activations: PaperActivation[];
  latestReports: PaperValidationReportRow[];
}

interface BacktestStatusPayload {
  runId: number;
  kind: "backtest" | "walk_forward";
  status: "queued" | "running" | "completed" | "failed";
  progress?: {
    phase: string;
    currentSymbol?: string | null;
    currentDate?: string | null;
    symbolsProcessed: number;
    totalSymbols: number;
    tradesGenerated: number;
    progressPct: number;
    message?: string;
  } | null;
  startedAt: string;
  completedAt: string | null;
  errorMessage: string | null;
}

interface BacktestTrade {
  symbol: string;
  strategy: StrategyKey;
  regime: string;
  netPnL: number;
  outcome: "win" | "loss";
  exitDate: string;
}

interface BacktestResultPayload {
  generatedAt: string;
  notes: string[];
  trades: BacktestTrade[];
  equityCurve: Array<{ timestamp: string; equity: number; drawdownPct: number }>;
  summary: {
    totalTrades: number;
    winRate: number;
    totalNetPnL: number;
    expectancy: number;
    profitFactor: number;
    maxDrawdown: number;
    maxDrawdownPct: number;
    sharpeRatio: number;
    byStrategy: Record<string, { tradeCount: number; winRate: number; totalNetPnL: number; expectancy: number; profitFactor: number }>;
    byRegime: Record<string, { tradeCount: number; winRate: number; totalNetPnL: number; expectancy: number; profitFactor: number }>;
    byMonth: Record<string, { month: string; tradeCount: number; totalNetPnL: number; winRate: number; expectancy: number }>;
    bySymbol: Record<string, { tradeCount: number; winRate: number; totalNetPnL: number; expectancy: number; profitFactor: number }>;
    byExitReason: Record<string, { tradeCount: number; totalNetPnL: number; winRate: number; expectancy: number; avgHoldBars: number }>;
    byHour: Record<string, { hour: number; tradeCount: number; totalNetPnL: number; winRate: number; expectancy: number }>;
  };
}

interface BacktestRunEnvelope {
  run: {
    id: number;
    status: string;
    trainingGeneratedAt: string | null;
    createdAt: string;
  } | null;
  summary: any;
  result: BacktestResultPayload | null;
}

interface WalkForwardResultPayload {
  generatedAt: string;
  consistency: {
    positiveFolds: number;
    totalFolds: number;
    avgTestExpectancy: number;
    worstFoldPnL: number;
    bestFoldPnL: number;
    stdDevExpectancy: number;
  };
  folds: Array<{
    foldNumber: number;
    trainStart: string;
    trainEnd: string;
    testStart: string;
    testEnd: string;
    modelTrainedOn: number;
    testResult: {
      summary: {
        totalTrades: number;
        totalNetPnL: number;
        expectancy: number;
        winRate: number;
        profitFactor: number;
      };
    };
    foldModel: {
      status: "trained" | "not_ready";
      sampleSize: number;
      trainSampleCount: number;
      holdoutSampleCount: number;
      holdoutAuc: number | null;
      holdoutBrier: number | null;
      deploymentReady: boolean;
      note?: string;
    };
  }>;
  notes: string[];
}

interface WalkForwardEnvelope {
  run: {
    id: number;
    status: string;
    createdAt: string;
  } | null;
  summary: any;
  result: WalkForwardResultPayload | null;
}

interface HistoryRow {
  id: number;
  kind: "backtest" | "walk_forward";
  status: string;
  createdAt: string;
  completedAt: string | null;
  trainingGeneratedAt: string | null;
  summary: any;
}

interface LiveReadinessReport {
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

interface AutoBacktestStatus {
  enabled: boolean;
  running: boolean;
  status: "idle" | "running" | "completed" | "failed" | "skipped";
  currentStep: string | null;
  message: string | null;
  lastStartedAt: string | null;
  lastCompletedAt: string | null;
  lastError: string | null;
  backtestRunId: number | null;
  walkForwardRunId: number | null;
  progress: BacktestStatusPayload["progress"] | null;
  config: {
    symbols: string[];
    startDate: string;
    endDate: string;
    strategies: StrategyKey[];
  } | null;
  training: { inserted: number; skipped: number } | null;
  nimPrefetch: { prefetched: number; skipped: number; errors: number; totalSymbols: number } | null;
  retrain: { sampleSize: number; holdoutAuc: number | null; deploymentReady: boolean; note: string | null } | null;
  promote: { promoted: boolean; reason: string; previousShadowAuc: number | null; newAuc: number | null } | null;
}

type PromotionStatus =
  | "rejected"
  | "research_candidate"
  | "paper_candidate"
  | "paper_active"
  | "live_candidate"
  | "quarantined";

type TournamentBucketMetrics = {
  tradeCount: number;
  totalNetPnL: number;
  winRate: number;
  profitFactor: number;
  expectancy: number;
  profitContributionPct: number;
};

interface TournamentEntry {
  strategy: string;
  promotionStatus: PromotionStatus;
  rankScore: number;
  totalTrades: number;
  winRate: number;
  profitFactor: number;
  expectancy: number;
  maxDrawdownPct: number;
  positiveWalkForwardFolds: number;
  totalWalkForwardFolds: number;
  paperVsBacktestDriftPct: number | null;
  executionCostModel?: ExecutionCostSnapshot;
  byMacroRegime?: Record<"risk_on" | "neutral" | "risk_off" | "unknown", TournamentBucketMetrics>;
  allowedMacroRegimes?: Array<"risk_on" | "neutral" | "risk_off" | "unknown">;
  byEventContext?: Record<
    | "earnings_window"
    | "non_earnings_window"
    | "pre_earnings"
    | "post_earnings"
    | "none"
    | "macro_event_day"
    | "normal_day"
    | "risk_low"
    | "risk_medium"
    | "risk_high"
    | "risk_none",
    TournamentBucketMetrics
  >;
  failureReasons: string[];
  decision: string;
}

interface TournamentReport {
  generatedAt: string;
  executionCostModel?: ExecutionCostSnapshot;
  entries: TournamentEntry[];
  winner: TournamentEntry | null;
  notes: string[];
}

interface ExecutionCostProfile {
  id: number;
  source: string;
  scopeType: string;
  scopeKey: string;
  sampleSize: number;
  avgSlippageBps: number;
  p50SlippageBps: number | null;
  p90SlippageBps: number | null;
  p95SlippageBps: number | null;
  estimatedSpreadBps: number | null;
  rejectRate: number | null;
  missedRate: number | null;
  generatedAt: string;
}

interface ExecutionCostSnapshot {
  requestedMode: string;
  mode: string;
  source: string;
  slippageBps: number | null;
  profileId: number | null;
  sampleSize: number | null;
  fallbackReason: string | null;
}

interface ExecutionCostLatestResponse {
  ok: boolean;
  model: {
    model: "static" | "paper_calibrated";
    defaultSlippageBps: number;
    maxAllowedSlippageBps: number;
    requireMinCostSamples: number;
    usingFallbackStaticCosts: boolean;
    fallbackReason: string | null;
    latestProfile: ExecutionCostProfile | null;
  };
  latestProfile: ExecutionCostProfile | null;
  profiles: ExecutionCostProfile[];
}

interface OrderTelemetrySnapshot {
  ok: boolean;
  metrics: {
    sampleSize: number;
    fillRate: number;
    rejectRate: number;
    cancelRate: number;
    partialFillRate: number;
    avgSubmitToFillMs: number | null;
    p95SubmitToFillMs: number | null;
    avgSlippageBps: number | null;
    p95SlippageBps: number | null;
  };
}

interface PortfolioAllocationLatestResponse {
  ok: boolean;
  latest: {
    id: number;
    timestamp: string;
    method: string;
    rationale: string | null;
    report: {
      generatedAt: string;
      mode: "equal_weight" | "expectancy_weighted" | "inverse_drawdown_weighted" | "capped_kelly";
      decision: "approved" | "blocked" | "empty";
      weights: Array<{
        activationId: number;
        strategy: string;
        weight: number;
        expectedExpectancy: number;
        paperExpectancy: number | null;
        maxDrawdownPct: number;
        executionCostAdjustedExpectancy: number;
      }>;
      candidates: Array<{ activationId: number; strategy: string; paperTradeCount: number; realizedPaperReturn: number }>;
      excludedCandidates: Array<{ activationId: number; strategy: string; status: string; reason: string }>;
      simulation: {
        expectedExpectancy: number;
        paperExpectancy: number | null;
        realizedPaperReturn: number;
        maxDrawdownPct: number;
        sharpeLikeScore: number;
      };
      exposure: {
        bySymbol: Record<string, number>;
        bySector: Record<string, number>;
        byMacroRegime: Record<string, number>;
        byEventContext: Record<string, number>;
      };
      correlation: {
        maxCorrelation: number;
        averageCorrelation: number;
        highCorrelationPairs: Array<{ pair: string; correlation: number; combinedWeight: number }>;
      };
      executionCosts: {
        sampleSize: number;
        avgSlippageBps: number | null;
        p95SlippageBps: number | null;
        includedInExpectancy: boolean;
      };
      failureReasons: string[];
    } | null;
  } | null;
}

interface ResearchLiveReadinessLatestResponse {
  ok: boolean;
  latest: {
    id: number;
    timestamp: string;
    rationale: string | null;
    report: {
      generatedAt: string;
      status: "not_ready" | "needs_more_paper_data" | "ready_for_review" | "blocked";
      decision: string;
      candidates: Array<{
        activationId: number;
        strategy: string;
        status: "not_ready" | "needs_more_paper_data" | "ready_for_review" | "blocked";
        evidence: {
          tournamentRunId: number | null;
          sweepRunId: number | null;
          sweepVariantId: number | null;
          paperValidationReportId: number | null;
          executionCostProfileId: number | null;
          orderTelemetrySampleSize: number;
          portfolioAllocationReportId: number | null;
        };
        metrics: {
          paperTrades: number;
          expectedExpectancy: number | null;
          paperExpectancy: number | null;
          telemetrySamples: number;
          executionCostSamples: number;
          portfolioDecision: string | null;
        };
        missingEvidence: string[];
        blockingReasons: string[];
        warningReasons: string[];
      }>;
      evidenceBundle: {
        paperActivationIds: number[];
        tournamentRunIds: number[];
        sweepRunIds: number[];
        sweepVariantIds: number[];
        paperValidationReportIds: number[];
        executionCostProfileId: number | null;
        orderTelemetrySampleSize: number;
        portfolioAllocationReportId: number | null;
      };
      portfolio: {
        rowId: number | null;
        decision: string | null;
        failureReasons: string[];
      };
      missingEvidence: string[];
      blockingReasons: string[];
      warningReasons: string[];
    } | null;
  } | null;
}

interface ResearchDailyReportLatestResponse {
  ok: boolean;
  latest: {
    id: number;
    timestamp: string;
    report: {
      generatedAt: string;
      health: "healthy" | "needs_attention" | "blocked" | "idle";
      steps: Array<{ name: string; status: "run" | "skipped" | "failed"; message: string }>;
      activePaperCandidates: Array<{ activationId: number; strategy: string; latestValidationStatus: string }>;
      failedOrQuarantinedCandidates: Array<{ activationId: number; strategy: string; status: string; latestValidationStatus: string }>;
      executionCost: { source: string; sampleSize: number; avgSlippageBps: number | null; p95SlippageBps: number | null; profileId: number | null };
      telemetry: { sampleSize: number; fillRate: number; rejectRate: number; partialFillRate: number };
      portfolioAllocation: { rowId: number | null; status: string | null; failureReasons: string[] };
      liveReadiness: { rowId: number | null; status: string | null; blockingReasons: string[]; missingEvidence: string[] };
      dataQuality: { rowId: number | null; status: "pass" | "warn" | "fail" | null; staleSources: string[]; blockingReasons: string[]; warningReasons: string[] };
      signalShadow: {
        totalResolved: number;
        clearResolved: number;
        correctRate: number | null;
        missedOpportunityCount: number;
        topBlockReasons: Array<{ reason: string; total: number; correctRate: number | null }>;
        topMissedOpportunities: Array<{
          signalId: number;
          symbol: string;
          strategy: string;
          status: string;
          direction: string;
          directionalReturnPct: number | null;
          normalizedReason: string;
        }>;
      };
      gateRecommendations: {
        createSweep: number;
        testRelaxation: number;
        keepGate: number;
        collectMoreData: number;
        topRecommendations: Array<{
          id: string;
          strategy: string;
          blockReason: string;
          action: string;
          confidence: string;
          clearSamples: number;
          correctRate: number | null;
          rationale: string;
        }>;
      };
      signalShadowFreshness: {
        latestResolvedAt: string | null;
        minutesSinceLatestResolved: number | null;
        stale: boolean;
        pendingEligibleSample: number;
        recommendation: "fresh" | "stale" | "no_labels" | "disabled" | "running";
        schedulerEnabled: boolean;
        schedulerRunning: boolean;
        lastSuccessAt: string | null;
        lastError: string | null;
      };
      blockers: string[];
      missingEvidence: string[];
      candidatesNeedingMorePaperData: Array<{ activationId: number; strategy: string; reason: string }>;
      candidatesBlockedOrFailed: Array<{ activationId: number; strategy: string; reason: string }>;
    } | null;
  } | null;
}

interface SignalShadowReportResponse {
  generatedAt: string;
  totalResolved: number;
  actionableResolved: number;
  clearResolved: number;
  neutralResolved: number;
  overall: {
    total: number;
    correct: number;
    incorrect: number;
    mixed: number;
    neutral: number;
    clear: number;
    correctRate: number | null;
    avgDirectionalReturnPct: number | null;
    avgMfePct: number | null;
    avgMaePct: number | null;
  };
  byStatus: Array<{ key: string; total: number; clear: number; correctRate: number | null; avgDirectionalReturnPct: number | null }>;
  byStrategy: Array<{ key: string; total: number; clear: number; correctRate: number | null; avgDirectionalReturnPct: number | null }>;
  byStrategyStatus: Array<{ key: string; total: number; clear: number; correctRate: number | null; avgDirectionalReturnPct: number | null }>;
  topMissedOpportunities: Array<{
    signalId: number;
    symbol: string;
    strategy: string;
    status: string;
    direction: string;
    timestamp: string;
    verdict: string | null;
    directionalReturnPct: number | null;
    mfePct: number | null;
    maePct: number | null;
    normalizedReason: string;
  }>;
  topBadSignals: Array<{
    signalId: number;
    symbol: string;
    strategy: string;
    status: string;
    direction: string;
    timestamp: string;
    verdict: string | null;
    directionalReturnPct: number | null;
    normalizedReason: string;
  }>;
  topBlockReasons: Array<{ reason: string; total: number; correct: number; incorrect: number; mixed: number; neutral: number; correctRate: number | null }>;
}

interface SignalShadowRunResponse {
  backfill: { scanned: number; resolved: number } | null;
  report: SignalShadowReportResponse;
}

interface SignalGateRecommendationReportResponse {
  generatedAt: string;
  totalGroups: number;
  recommendations: Array<{
    id: string;
    strategy: StrategyKey | string;
    status: string;
    blockReason: string;
    action: "create_research_sweep" | "test_gate_relaxation" | "keep_gate" | "collect_more_data";
    confidence: "low" | "medium" | "high";
    clearSamples: number;
    totalSamples: number;
    correctRate: number | null;
    avgDirectionalReturnPct: number | null;
    rationale: string;
    suggestedSweep: {
      strategy: StrategyKey | string;
      preset?: string;
      grid: Record<string, unknown[]>;
      maxVariants: number;
      name: string;
    } | null;
  }>;
  summary: {
    createSweep: number;
    testRelaxation: number;
    keepGate: number;
    collectMoreData: number;
  };
  notes: string[];
}

interface SignalShadowSchedulerStatusResponse {
  scheduler: {
    enabled: boolean;
    running: boolean;
    lastStartedAt: string | null;
    lastCompletedAt: string | null;
    lastSuccessAt: string | null;
    lastError: string | null;
    lastScanned: number;
    lastResolved: number;
    nextRunAt: string | null;
    intervalMinutes: number;
    batchLimit: number;
    staleAfterMinutes: number;
  };
  latestResolvedAt: string | null;
  minutesSinceLatestResolved: number | null;
  stale: boolean;
  pendingEligibleSample: number;
  recommendation: "fresh" | "stale" | "no_labels" | "disabled" | "running";
}

interface SignalShadowSchedulerRunResponse {
  state: SignalShadowSchedulerStatusResponse["scheduler"];
  freshness: SignalShadowSchedulerStatusResponse;
}

interface ResearchDataQualityLatestResponse {
  ok: boolean;
  latest: {
    id: number;
    timestamp: string;
    report: {
      generatedAt: string;
      status: "pass" | "warn" | "fail";
      staleSources: string[];
      blockingReasons: string[];
      warningReasons: string[];
      missingDateRanges: Array<{ symbol: string; start: string; end: string }>;
      perSymbol: Array<{ symbol: string; status: "pass" | "warn" | "fail"; issues: Array<{ code: string; message: string; severity: "pass" | "warn" | "fail" }> }>;
      payload: {
        checkedSymbols: string[];
        checkedTimeframe: string;
        checkedSource: string;
      };
    } | null;
  } | null;
}

interface ResearchEvidenceDiffResponse {
  ok: boolean;
  diff: {
    generatedAt: string;
    trendStatus: "improving" | "stable" | "degrading" | "blocked" | "needs_more_data";
    summary: string[];
    changes: {
      readinessStatus: { previous: string | null; current: string | null; changed: boolean };
      blockersAdded: string[];
      blockersRemoved: string[];
      missingEvidenceAdded: string[];
      missingEvidenceRemoved: string[];
      paperValidation: Array<{
        activationId: number;
        strategy: string;
        statusPrevious: string | null;
        statusCurrent: string | null;
        paperTradeCountDelta: number;
        expectancyDriftDelta: number | null;
      }>;
      executionCost: {
        sourcePrevious: string | null;
        sourceCurrent: string | null;
        sampleSizeDelta: number;
        p95SlippageBpsDelta: number | null;
      };
      telemetry: {
        sampleSizeDelta: number;
        fillRateDelta: number;
        rejectRateDelta: number;
        partialFillRateDelta: number;
      };
      dataQualityStatus: { previous: string | null; current: string | null; changed: boolean };
      portfolioDecision: { previous: string | null; current: string | null; changed: boolean };
      candidateStatusChanges: Array<{
        activationId: number;
        strategy: string;
        previous: string | null;
        current: string;
      }>;
    };
  };
}

interface CandidateLeaderboardResponse {
  ok: boolean;
  leaderboard: {
    generatedAt: string;
    entries: Array<{
      rank: number;
      activationId: number;
      strategy: string;
      trendStatus: "improving" | "stable" | "degrading" | "blocked" | "needs_more_data";
      score: number;
      readinessStatus: string | null;
      paperValidationStatus: string | null;
      paperTradeCount: number;
      expectancyAfterCosts: number | null;
      drawdownPct: number | null;
      driftPct: number | null;
      telemetryQuality: number;
      dataQualityStatus: "pass" | "warn" | "fail" | null;
      portfolioIncluded: boolean;
      topBlockers: string[];
    }>;
  };
}

interface ResearchCleanupResponse {
  ok: boolean;
  report: {
    generatedAt: string;
    dryRun: boolean;
    applied: boolean;
    archivePath: string | null;
    candidates: Record<string, Array<{ type: string; id?: number; path?: string; timestamp: string; reason: string }>>;
    preserved: Record<string, Array<{ type: string; id?: number; timestamp: string; reason: string }>>;
    deleted: Record<string, number>;
    estimatedRowsRemoved: number;
    estimatedFilesRemoved: number;
    notes: string[];
  };
}

interface TournamentRunEnvelope {
  tournamentRunId: number;
  sourceRun: {
    id: number;
    kind: "backtest" | "walk_forward";
    status: string;
    createdAt: string;
    completedAt: string | null;
  };
  report: TournamentReport;
}

interface TournamentHistoryRow {
  id: number;
  name: string;
  status: string;
  createdAt: string;
  completedAt: string | null;
  config: { sourceRunId?: number; sourceRunKind?: string } | null;
  report: TournamentReport | null;
  failureReasons: Record<string, string[]> | null;
}

interface SweepVariantRow {
  id: number;
  variantIndex: number;
  strategy: string;
  promotionDecision: PromotionStatus;
  rank: number | null;
  status: string;
  failureReasons: string[];
  aggregateMetrics: {
    totalTrades: number;
    winRate: number;
    profitFactor: number;
    expectancy: number;
    maxDrawdownPct: number;
  } | null;
  macroRegimeMetrics: TournamentEntry["byMacroRegime"] | null;
}

interface SweepJobRow {
  jobId: string;
  sweepRunId: number | null;
  status: "queued" | "running" | "cancel_requested" | "canceled" | "completed" | "failed";
  completedVariants: number;
  totalVariants: number;
  currentVariantIndex: number | null;
  currentPhase: string;
  cancelRequested: boolean;
  failureReason: string | null;
}

interface SweepHistoryRow {
  id: number;
  name: string;
  status: string;
  strategy: string;
  startDate: string;
  endDate: string;
  totalVariants: number;
  completedVariants: number;
  createdAt: string;
  symbols: string[];
  configGrid: Record<string, unknown[]>;
  variants?: SweepVariantRow[];
  topVariants?: SweepVariantRow[];
  job?: SweepJobRow;
}

const STRATEGY_OPTIONS: StrategyKey[] = ["momentum", "mean_reversion", "mean_reversion_long", "sentiment", "options", "rayner_rsi_pullback"];

function formatPct(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return "--";
  return `${(value * 100).toFixed(2)}%`;
}

function formatCurrency(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return "--";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  }).format(value);
}

function formatNumber(value: number | null | undefined, digits = 2): string {
  if (value == null || Number.isNaN(value)) return "--";
  return value.toFixed(digits);
}

export default function BacktestPage() {
  const queryClient = useQueryClient();
  const [symbols, setSymbols] = useState("AAPL,MSFT,NVDA,SPY,QQQ");
  const [startDate, setStartDate] = useState("2026-01-01");
  const [endDate, setEndDate] = useState("2026-04-24");
  const [slippagePct, setSlippagePct] = useState("0.001");
  const [mlThreshold, setMlThreshold] = useState("0.75");
  const [minSignalStrength, setMinSignalStrength] = useState("0.5");
  const [commissionPerTrade, setCommissionPerTrade] = useState("0");
  const [initialCapital, setInitialCapital] = useState("100000");
  const [maxOpenTrades, setMaxOpenTrades] = useState("3");
  const [stopLossPct, setStopLossPct] = useState("0.02");
  const [takeProfitPct, setTakeProfitPct] = useState("0.03");
  const [marketHoursOnly, setMarketHoursOnly] = useState(true);
  const [avoidOpenCloseMinutes, setAvoidOpenCloseMinutes] = useState("5");
  const [minBarDollarVolume, setMinBarDollarVolume] = useState("100000");
  const [minAverageDailyDollarVolume, setMinAverageDailyDollarVolume] = useState("5000000");
  const [maxParticipationPct, setMaxParticipationPct] = useState("0.02");
  const [volumeSlippageFactor, setVolumeSlippageFactor] = useState("0.002");
  const [excludeHighVolatilityRegimes, setExcludeHighVolatilityRegimes] = useState(true);
  const [excludeBearishRegimes, setExcludeBearishRegimes] = useState(true);
  const [requireBullishNormalRegime, setRequireBullishNormalRegime] = useState(true);
  const [strategies, setStrategies] = useState<Record<StrategyKey, boolean>>({
    momentum: true,
    mean_reversion: false,
    mean_reversion_long: false,
    sentiment: false,
    options: false,
    rayner_rsi_pullback: false,
  });
  const [meanReversionOnlyRanging, setMeanReversionOnlyRanging] = useState(false);
  const [useAtrExits, setUseAtrExits] = useState(false);
  const [atrLookback, setAtrLookback] = useState("14");
  const [atrStopMultiplier, setAtrStopMultiplier] = useState("1.5");
  const [atrTpMultiplier, setAtrTpMultiplier] = useState("3.0");
  const [purposeDataCollection, setPurposeDataCollection] = useState(false);
  const [lgbmDataset, setLgbmDataset] = useState("run37_42_unique");
  const [selectedTournamentRunId, setSelectedTournamentRunId] = useState("");
  const [sweepStrategy, setSweepStrategy] = useState<StrategyKey>("momentum");
  const [sweepSymbols, setSweepSymbols] = useState("AAPL,MSFT");
  const [sweepStart, setSweepStart] = useState("2022-01-01");
  const [sweepEnd, setSweepEnd] = useState("2026-05-17");
  const [sweepGrid, setSweepGrid] = useState('{"minSignalStrength":[0.45,0.55],"takeProfitPct":[0.03,0.05],"stopLossPct":[0.02]}');
  const [sweepMaxVariants, setSweepMaxVariants] = useState("12");
  const [selectedSweepId, setSelectedSweepId] = useState<number | null>(null);
  const [cleanupConfirmation, setCleanupConfirmation] = useState("");
  const [cleanupReport, setCleanupReport] = useState<ResearchCleanupResponse["report"] | null>(null);

  // Add paper activation state and functions
  const paperActivationsQuery = useQuery<PaperActivation[]>({
    queryKey: ["/api/research/paper-activations"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/research/paper-activations");
      const data = await res.json();
      return data.activations;
    },
  });

  const paperValidationQuery = useQuery<PaperValidationActiveSnapshot>({
    queryKey: ["/api/research/paper-validation/active"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/research/paper-validation/active");
      return res.json();
    },
  });

  const executionCostsQuery = useQuery<ExecutionCostLatestResponse>({
    queryKey: ["/api/research/execution-costs/latest"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/research/execution-costs/latest");
      return res.json();
    },
  });

  const orderTelemetryQuery = useQuery<OrderTelemetrySnapshot>({
    queryKey: ["/api/research/order-telemetry/latest"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/research/order-telemetry/latest?limit=500");
      return res.json();
    },
  });

  const portfolioAllocationQuery = useQuery<PortfolioAllocationLatestResponse>({
    queryKey: ["/api/research/portfolio-allocation/latest"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/research/portfolio-allocation/latest");
      return res.json();
    },
  });

  const researchLiveReadinessQuery = useQuery<ResearchLiveReadinessLatestResponse>({
    queryKey: ["/api/research/live-readiness/latest"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/research/live-readiness/latest");
      return res.json();
    },
  });

  const researchDailyReportQuery = useQuery<ResearchDailyReportLatestResponse>({
    queryKey: ["/api/research/daily-report/latest"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/research/daily-report/latest");
      return res.json();
    },
  });

  const signalShadowQuery = useQuery<SignalShadowReportResponse>({
    queryKey: ["/api/research/signal-shadow/latest"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/research/signal-shadow/latest?limit=2500");
      return res.json();
    },
  });

  const signalShadowSchedulerQuery = useQuery<SignalShadowSchedulerStatusResponse>({
    queryKey: ["/api/research/signal-shadow/scheduler"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/research/signal-shadow/scheduler");
      return res.json();
    },
    refetchInterval: (query) => query.state.data?.scheduler.running ? 5000 : 30000,
  });

  const signalGateRecommendationsQuery = useQuery<SignalGateRecommendationReportResponse>({
    queryKey: ["/api/research/signal-gate-recommendations/latest"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/research/signal-gate-recommendations/latest?limit=5000");
      return res.json();
    },
  });

  const researchDataQualityQuery = useQuery<ResearchDataQualityLatestResponse>({
    queryKey: ["/api/research/data-quality/latest"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/research/data-quality/latest");
      return res.json();
    },
  });

  const evidenceDiffQuery = useQuery<ResearchEvidenceDiffResponse>({
    queryKey: ["/api/research/evidence-diff/latest"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/research/evidence-diff/latest");
      return res.json();
    },
  });

  const candidateLeaderboardQuery = useQuery<CandidateLeaderboardResponse>({
    queryKey: ["/api/research/candidate-leaderboard"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/research/candidate-leaderboard");
      return res.json();
    },
  });

  const activatePaperStrategy = useMutation({
    mutationFn: async (params: { tournamentRunId: number; strategy: string }) => {
      const res = await apiRequest("POST", "/api/research/paper-activations", {
        tournamentRunId: params.tournamentRunId,
        strategy: params.strategy,
      });
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Strategy activated", description: "Strategy has been activated for paper trading." });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/paper-activations"] });
    },
    onError: (error: Error) => {
      toast({ title: "Activation failed", description: error.message, variant: "destructive" });
    },
  });

  const pausePaperStrategy = useMutation({
    mutationFn: async (activationId: number) => {
      const res = await apiRequest("POST", `/api/research/paper-activations/${activationId}/pause`);
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Strategy paused", description: "Strategy has been paused." });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/paper-activations"] });
    },
    onError: (error: Error) => {
      toast({ title: "Pause failed", description: error.message, variant: "destructive" });
    },
  });

  const stopPaperStrategy = useMutation({
    mutationFn: async (activationId: number) => {
      const res = await apiRequest("POST", `/api/research/paper-activations/${activationId}/stop`);
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Strategy stopped", description: "Strategy has been stopped." });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/paper-activations"] });
    },
    onError: (error: Error) => {
      toast({ title: "Stop failed", description: error.message, variant: "destructive" });
    },
  });

  const runPaperValidation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/research/paper-validation/run", {});
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Paper validation complete", description: "Paper outcomes were compared against research expectations." });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/paper-validation/active"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/paper-activations"] });
    },
    onError: (error: Error) => {
      toast({ title: "Paper validation failed", description: error.message, variant: "destructive" });
    },
  });

  const rebuildExecutionCosts = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/research/execution-costs/rebuild", {});
      return res.json();
    },
    onSuccess: (data: { report?: { observations?: unknown[] } }) => {
      toast({
        title: "Execution costs rebuilt",
        description: `${data.report?.observations?.length ?? 0} paper fill observations processed.`,
      });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/execution-costs/latest"] });
    },
    onError: (error: Error) => {
      toast({ title: "Cost rebuild failed", description: error.message, variant: "destructive" });
    },
  });

  const rebuildOrderTelemetry = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/research/order-telemetry/rebuild", { limit: 100 });
      return res.json();
    },
    onSuccess: (data: { report?: { fetchedOrders?: number; metrics?: { sampleSize?: number } } }) => {
      toast({
        title: "Order telemetry rebuilt",
        description: `${data.report?.fetchedOrders ?? 0} broker orders fetched; ${data.report?.metrics?.sampleSize ?? 0} telemetry rows available.`,
      });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/order-telemetry/latest"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/execution-costs/latest"] });
    },
    onError: (error: Error) => {
      toast({ title: "Telemetry rebuild failed", description: error.message, variant: "destructive" });
    },
  });

  const runPortfolioAllocation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/research/portfolio-allocation/run", {
        mode: "expectancy_weighted",
      });
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Portfolio allocation updated", description: "Active paper candidates were evaluated as a basket." });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/portfolio-allocation/latest"] });
    },
    onError: (error: Error) => {
      toast({ title: "Allocation failed", description: error.message, variant: "destructive" });
    },
  });

  const runResearchLiveReadiness = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/research/live-readiness/run", {});
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Readiness report generated", description: "Governance evidence was checked for live-review readiness." });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/live-readiness/latest"] });
    },
    onError: (error: Error) => {
      toast({ title: "Readiness failed", description: error.message, variant: "destructive" });
    },
  });

  const runResearchDailyReport = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/research/daily-report/run", {});
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Daily research report complete", description: "Evidence refresh and digest finished." });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/daily-report/latest"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/order-telemetry/latest"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/execution-costs/latest"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/paper-validation/active"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/portfolio-allocation/latest"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/live-readiness/latest"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/data-quality/latest"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/evidence-diff/latest"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/candidate-leaderboard"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/signal-shadow/latest"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/signal-gate-recommendations/latest"] });
    },
    onError: (error: Error) => {
      toast({ title: "Daily report failed", description: error.message, variant: "destructive" });
    },
  });

  const runSignalShadowReport = useMutation<SignalShadowRunResponse, Error>({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/research/signal-shadow/run", {
        backfillLimit: 500,
        limit: 2500,
        actionableOnly: true,
        statuses: ["execution_blocked", "candidate", "executed"],
      });
      return res.json();
    },
    onSuccess: (data) => {
      toast({
        title: "Signal shadow refreshed",
        description: `Resolved ${data.backfill?.resolved ?? 0} signals; ${data.report.topMissedOpportunities.length} missed opportunities surfaced.`,
      });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/signal-shadow/latest"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/signal-gate-recommendations/latest"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/daily-report/latest"] });
    },
    onError: (error: Error) => {
      toast({ title: "Signal shadow failed", description: error.message, variant: "destructive" });
    },
  });

  const runSignalShadowSchedulerNow = useMutation<SignalShadowSchedulerRunResponse, Error>({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/research/signal-shadow/scheduler/run", {});
      return res.json();
    },
    onSuccess: (data) => {
      toast({
        title: "Shadow label batch finished",
        description: `Scanned ${data.state.lastScanned}; resolved ${data.state.lastResolved}.`,
      });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/signal-shadow/scheduler"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/signal-shadow/latest"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/signal-gate-recommendations/latest"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/daily-report/latest"] });
    },
    onError: (error: Error) => {
      toast({ title: "Shadow label batch failed", description: error.message, variant: "destructive" });
    },
  });

  const runResearchDataQuality = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/research/data-quality/run", {
        symbols: symbols.split(/[,\n]/).map((value) => value.trim()).filter(Boolean).slice(0, 12),
        timeframe: "5Min",
        source: "alpaca",
      });
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Data quality checked", description: "Research data freshness and integrity gates were evaluated." });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/data-quality/latest"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/evidence-diff/latest"] });
    },
    onError: (error: Error) => {
      toast({ title: "Data quality failed", description: error.message, variant: "destructive" });
    },
  });

  const runResearchCleanup = useMutation<ResearchCleanupResponse, Error, { apply: boolean }>({
    mutationFn: async ({ apply }) => {
      const res = await apiRequest("POST", "/api/research/cleanup/run", {
        dryRun: !apply,
        apply,
        archive: true,
        confirmationText: apply ? cleanupConfirmation : undefined,
      });
      return res.json();
    },
    onSuccess: (data) => {
      setCleanupReport(data.report);
      toast({
        title: data.report.applied ? "Cleanup applied" : "Cleanup dry run complete",
        description: `${data.report.estimatedRowsRemoved} rows and ${data.report.estimatedFilesRemoved} files matched retention policy.`,
      });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/evidence-diff/latest"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/candidate-leaderboard"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/daily-report/latest"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/data-quality/latest"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/live-readiness/latest"] });
    },
    onError: (error: Error) => {
      toast({ title: "Cleanup failed", description: error.message, variant: "destructive" });
    },
  });

  const backtestStatusQuery = useQuery<BacktestStatusPayload | null>({
    queryKey: ["/api/backtest/status?kind=backtest"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/backtest/status?kind=backtest");
      return res.json();
    },
    refetchInterval: (query) => {
      const data = query.state.data;
      return data?.status === "queued" || data?.status === "running" ? 3000 : false;
    },
  });

  const walkForwardStatusQuery = useQuery<BacktestStatusPayload | null>({
    queryKey: ["/api/backtest/status?kind=walk_forward"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/backtest/status?kind=walk_forward");
      return res.json();
    },
    refetchInterval: (query) => {
      const data = query.state.data;
      return data?.status === "queued" || data?.status === "running" ? 3000 : false;
    },
  });

  const latestBacktestQuery = useQuery<BacktestRunEnvelope>({
    queryKey: ["/api/backtest/results"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/backtest/results");
      return res.json();
    },
  });

  const latestWalkForwardQuery = useQuery<WalkForwardEnvelope>({
    queryKey: ["/api/backtest/walk-forward/results"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/backtest/walk-forward/results");
      return res.json();
    },
  });

  const historyQuery = useQuery<HistoryRow[]>({
    queryKey: ["/api/backtest/history"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/backtest/history?limit=30");
      return res.json();
    },
  });

  const tournamentHistoryQuery = useQuery<TournamentHistoryRow[]>({
    queryKey: ["/api/research/tournament/history"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/research/tournament/history?limit=12");
      return res.json();
    },
  });

  const sweepHistoryQuery = useQuery<SweepHistoryRow[]>({
    queryKey: ["/api/research/sweeps/history"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/research/sweeps/history?limit=8");
      return res.json();
    },
  });

  const sweepDetailQuery = useQuery<SweepHistoryRow>({
    queryKey: ["/api/research/sweeps", selectedSweepId],
    queryFn: async () => {
      const res = await apiRequest("GET", `/api/research/sweeps/${selectedSweepId}`);
      return res.json();
    },
    enabled: selectedSweepId != null,
    refetchInterval: (query) => {
      const status = query.state.data?.job?.status ?? query.state.data?.status;
      return status === "queued" || status === "running" || status === "cancel_requested" ? 2000 : false;
    },
  });

  const readinessQuery = useQuery<LiveReadinessReport>({
    queryKey: ["/api/backtest/readiness"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/backtest/readiness");
      return res.json();
    },
  });

  const autoStatusQuery = useQuery<AutoBacktestStatus>({
    queryKey: ["/api/backtest/auto/status"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/backtest/auto/status");
      return res.json();
    },
    refetchInterval: (query) => (query.state.data?.running ? 3000 : false),
  });

  const lgbmQuery = useQuery<{ ok: boolean; dataset: string; report: Record<string, unknown> } | null>({
    queryKey: ["/api/admin/ml/lightgbm-evaluate", lgbmDataset],
    queryFn: async () => {
      const res = await apiRequest("GET", `/api/admin/ml/lightgbm-evaluate?dataset=${lgbmDataset}`);
      if (!res.ok) return null;
      return res.json();
    },
    enabled: false,
  });

  const kronosHealthQuery = useQuery<Record<string, unknown> | null>({
    queryKey: ["/api/ml/kronos/health"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/ml/kronos/health");
      if (!res.ok) return null;
      return res.json();
    },
    refetchInterval: 30_000,
  });

  const buildBacktestPayload = () => ({
    symbols: symbols
      .split(/[,\n]/)
      .map((value) => value.trim().toUpperCase())
      .filter(Boolean),
    startDate,
    endDate,
    strategies: STRATEGY_OPTIONS.filter((strategy) => strategies[strategy]),
    mlThreshold: Number(mlThreshold),
    minSignalStrength: Number(minSignalStrength),
    slippagePct: Number(slippagePct),
    commissionPerTrade: Number(commissionPerTrade),
    initialCapital: Number(initialCapital),
    maxOpenTrades: Number(maxOpenTrades),
    stopLossPct: Number(stopLossPct),
    takeProfitPct: Number(takeProfitPct),
    marketHoursOnly,
    avoidOpenCloseMinutes: Number(avoidOpenCloseMinutes),
    minBarDollarVolume: Number(minBarDollarVolume),
    minAverageDailyDollarVolume: Number(minAverageDailyDollarVolume),
    maxParticipationPct: Number(maxParticipationPct),
    volumeSlippageFactor: Number(volumeSlippageFactor),
    excludeHighVolatilityRegimes,
    excludeBearishRegimes,
    allowedRegimeTrends: requireBullishNormalRegime ? ["bullish"] : undefined,
    allowedRegimeVolatilities: requireBullishNormalRegime ? ["normal"] : undefined,
    meanReversionOnlyRanging,
    useAtrExits,
    atrLookback: Number(atrLookback),
    atrStopMultiplier: Number(atrStopMultiplier),
    atrTpMultiplier: Number(atrTpMultiplier),
    purpose: purposeDataCollection ? "data_collection" : "production",
  });

  const runBacktest = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/backtest/run", buildBacktestPayload());
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Backtest queued", description: "History fetch and replay are running in the background." });
      void queryClient.invalidateQueries({ queryKey: ["/api/backtest/status?kind=backtest"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/backtest/history"] });
    },
    onError: (error: Error) => {
      toast({ title: "Backtest failed to start", description: error.message, variant: "destructive" });
    },
  });

  const runWalkForward = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/backtest/walk-forward", {
        backtestConfig: buildBacktestPayload(),
        walkForwardConfig: {
          totalStartDate: startDate,
          totalEndDate: endDate,
          trainWindowDays: 60,
          testWindowDays: 20,
          stepDays: 20,
        },
      });
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Walk-forward queued", description: "Fold analysis is running in the background." });
      void queryClient.invalidateQueries({ queryKey: ["/api/backtest/status?kind=walk_forward"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/backtest/history"] });
    },
    onError: (error: Error) => {
      toast({ title: "Walk-forward failed to start", description: error.message, variant: "destructive" });
    },
  });

  const generateTrainingData = useMutation({
    mutationFn: async () => {
      const runId = latestBacktestQuery.data?.run?.id;
      if (!runId) {
        throw new Error("Run a backtest first.");
      }
      const res = await apiRequest("POST", "/api/backtest/generate-training-data", {
        runId,
        opts: {
          source: "backtest",
          markAsBackfill: true,
          minHoldBars: 5,
          qualityThreshold: "medium",
        },
      });
      return res.json();
    },
    onSuccess: (data: { inserted: number; skipped: number }) => {
      toast({
        title: "Training examples generated",
        description: `${data.inserted} inserted, ${data.skipped} skipped.`,
      });
      void queryClient.invalidateQueries({ queryKey: ["/api/backtest/results"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/backtest/history"] });
    },
    onError: (error: Error) => {
      toast({ title: "Training generation failed", description: error.message, variant: "destructive" });
    },
  });

  const runTournament = useMutation<TournamentRunEnvelope>({
    mutationFn: async () => {
      const runId = Number(selectedTournamentRunId);
      if (!Number.isInteger(runId) || runId <= 0) {
        throw new Error("Select a completed backtest or walk-forward run first.");
      }
      const res = await apiRequest("POST", "/api/research/tournament", { runId });
      return res.json();
    },
    onSuccess: (data) => {
      const paperCandidates = data.report.entries.filter((entry) => entry.promotionStatus === "paper_candidate").length;
      toast({
        title: "Tournament complete",
        description: `${data.report.entries.length} strategies ranked; ${paperCandidates} paper candidate${paperCandidates === 1 ? "" : "s"}.`,
      });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/tournament/history"] });
    },
    onError: (error: Error) => {
      toast({ title: "Tournament failed", description: error.message, variant: "destructive" });
    },
  });

  const runSweep = useMutation<{ sweepRunId: number; jobId: string; status: string; job: SweepJobRow }>({
    mutationFn: async () => {
      let grid: Record<string, unknown[]>;
      try {
        grid = JSON.parse(sweepGrid) as Record<string, unknown[]>;
      } catch {
        throw new Error("Sweep grid must be valid JSON.");
      }
      const res = await apiRequest("POST", "/api/research/sweeps", {
        strategy: sweepStrategy,
        symbols: sweepSymbols,
        start: sweepStart,
        end: sweepEnd,
        grid,
        maxVariants: Number(sweepMaxVariants),
      });
      return res.json();
    },
    onSuccess: (data) => {
      setSelectedSweepId(data.sweepRunId);
      toast({
        title: "Sweep started",
        description: `Job ${data.jobId} is ${data.status}.`,
      });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/sweeps/history"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/sweeps", data.sweepRunId] });
    },
    onError: (error: Error) => {
      toast({ title: "Sweep failed", description: error.message, variant: "destructive" });
    },
  });

  const cancelSweep = useMutation<{ sweep: SweepHistoryRow }, Error, number>({
    mutationFn: async (sweepId) => {
      const res = await apiRequest("POST", `/api/research/sweeps/${sweepId}/cancel`);
      return res.json();
    },
    onSuccess: (data) => {
      toast({ title: "Sweep cancellation requested", description: data.sweep.job?.currentPhase ?? data.sweep.status });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/sweeps", data.sweep.id] });
      void queryClient.invalidateQueries({ queryKey: ["/api/research/sweeps/history"] });
    },
    onError: (error: Error) => {
      toast({ title: "Cancel failed", description: error.message, variant: "destructive" });
    },
  });

  const startAutoPipeline = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/backtest/auto/start", { force: true });
      return res.json();
    },
    onSuccess: () => {
      toast({ title: "Auto pipeline queued", description: "Backtest, training examples, and walk-forward will run in sequence." });
      void queryClient.invalidateQueries({ queryKey: ["/api/backtest/auto/status"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/backtest/status?kind=backtest"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/backtest/status?kind=walk_forward"] });
      void queryClient.invalidateQueries({ queryKey: ["/api/backtest/history"] });
    },
    onError: (error: Error) => {
      toast({ title: "Auto pipeline failed to start", description: error.message, variant: "destructive" });
    },
  });

  const latestBacktest = latestBacktestQuery.data?.result;
  const latestWalkForward = latestWalkForwardQuery.data?.result;
  const autoStatus = autoStatusQuery.data;
  const completedResearchRuns = (historyQuery.data ?? []).filter(
    (row) => row.status === "completed" && (row.kind === "backtest" || row.kind === "walk_forward"),
  );
  const latestTournament = tournamentHistoryQuery.data?.[0] ?? null;
  const executionCostModel = executionCostsQuery.data?.model ?? null;
  const latestExecutionCostProfile = executionCostsQuery.data?.latestProfile ?? executionCostModel?.latestProfile ?? null;
  const orderTelemetryMetrics = orderTelemetryQuery.data?.metrics ?? null;
  const portfolioAllocation = portfolioAllocationQuery.data?.latest?.report ?? null;
  const researchLiveReadiness = researchLiveReadinessQuery.data?.latest?.report ?? null;
  const researchDailyReport = researchDailyReportQuery.data?.latest?.report ?? null;
  const researchDataQuality = researchDataQualityQuery.data?.latest?.report ?? null;
  const signalShadowReport = signalShadowQuery.data ?? null;
  const signalShadowScheduler = signalShadowSchedulerQuery.data ?? null;
  const signalGateRecommendations = signalGateRecommendationsQuery.data ?? null;
  const evidenceDiff = evidenceDiffQuery.data?.diff ?? null;
  const candidateLeaderboard = candidateLeaderboardQuery.data?.leaderboard ?? null;
  const paperActivations = paperActivationsQuery.data ?? [];
  const activePaperActivations = paperActivations.filter((activation) => activation.status === "paper_active");
  const paperValidationReports = paperValidationQuery.data?.latestReports ?? [];
  const selectedSweep = sweepDetailQuery.data ?? (selectedSweepId ? null : sweepHistoryQuery.data?.[0] ?? null);
  const selectedSweepStatus = selectedSweep?.job?.status ?? selectedSweep?.status;
  const selectedSweepVariants = selectedSweep?.topVariants?.length
    ? selectedSweep.topVariants
    : [...(selectedSweep?.variants ?? [])].sort((a, b) => (b.rank ?? -999) - (a.rank ?? -999)).slice(0, 5);
  const selectedSweepRunning = selectedSweepStatus === "queued" || selectedSweepStatus === "running" || selectedSweepStatus === "cancel_requested";

  function useGateSuggestionForSweep(recommendation: SignalGateRecommendationReportResponse["recommendations"][number]) {
    if (!recommendation.suggestedSweep) return;
    const strategy = recommendation.suggestedSweep.strategy;
    if (STRATEGY_OPTIONS.includes(strategy as StrategyKey)) {
      setSweepStrategy(strategy as StrategyKey);
    }
    setSweepGrid(JSON.stringify(recommendation.suggestedSweep.grid, null, 2));
    setSweepMaxVariants(String(recommendation.suggestedSweep.maxVariants));
    toast({
      title: "Sweep form updated",
      description: "Review the generated research sweep settings, then run the sweep when ready.",
    });
  }

  useEffect(() => {
    if (autoStatus?.status !== "completed") return;
    void queryClient.invalidateQueries({ queryKey: ["/api/backtest/results"] });
    void queryClient.invalidateQueries({ queryKey: ["/api/backtest/walk-forward/results"] });
    void queryClient.invalidateQueries({ queryKey: ["/api/backtest/history"] });
    void queryClient.invalidateQueries({ queryKey: ["/api/backtest/readiness"] });
  }, [autoStatus?.lastCompletedAt, autoStatus?.status, queryClient]);

  useEffect(() => {
    if (selectedTournamentRunId || completedResearchRuns.length === 0) return;
    const preferred = completedResearchRuns.find((row) => row.kind === "walk_forward") ?? completedResearchRuns[0];
    if (preferred) setSelectedTournamentRunId(String(preferred.id));
  }, [completedResearchRuns, selectedTournamentRunId]);

  useEffect(() => {
    if (selectedSweepId || !sweepHistoryQuery.data?.length) return;
    setSelectedSweepId(sweepHistoryQuery.data[0]!.id);
  }, [selectedSweepId, sweepHistoryQuery.data]);

  const monthlyRows = latestBacktest
    ? Object.values(latestBacktest.summary.byMonth).sort((left, right) => left.month.localeCompare(right.month))
    : [];
  const regimeRows = latestBacktest
    ? Object.entries(latestBacktest.summary.byRegime)
    : [];

  return (
    <div className="min-h-screen bg-background text-foreground">
      <TopNav title="TradeBot AI" subtitle="Historical Replay, Walk-Forward, and Research Review" />

      <main className="mx-auto flex max-w-[1600px] flex-col gap-6 px-4 py-6">
        <Card className="border-border/60 bg-card/70">
          <CardHeader>
            <CardTitle>Backtest Automation</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  variant={
                    autoStatus?.status === "completed"
                      ? "default"
                      : autoStatus?.status === "failed"
                        ? "destructive"
                        : "secondary"
                  }
                >
                  {autoStatus?.status ?? "idle"}
                </Badge>
                <span className="text-sm text-muted-foreground">{autoStatus?.currentStep ?? "ready"}</span>
              </div>
              <div className="text-sm text-muted-foreground">
                {autoStatus?.message ?? "No automatic run has started in this server session."}
              </div>
              {autoStatus?.config ? (
                <div className="text-xs text-muted-foreground">
                  {autoStatus.config.startDate} to {autoStatus.config.endDate} | {autoStatus.config.symbols.length} symbols | {autoStatus.config.strategies.join(", ")}
                </div>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <MiniStat label="NIM Pre-fetch" value={autoStatus?.nimPrefetch ? `${autoStatus.nimPrefetch.prefetched}/${autoStatus.nimPrefetch.totalSymbols}` : "--"} />
              <MiniStat label="Backtest Run" value={autoStatus?.backtestRunId ? `#${autoStatus.backtestRunId}` : "--"} />
              <MiniStat label="Walk-Forward" value={autoStatus?.walkForwardRunId ? `#${autoStatus.walkForwardRunId}` : "--"} />
              <MiniStat label="Training Rows" value={autoStatus?.training ? String(autoStatus.training.inserted) : "--"} />
              <MiniStat label="Retrain AUC" value={autoStatus?.retrain?.holdoutAuc != null ? autoStatus.retrain.holdoutAuc.toFixed(4) : "--"} />
              <MiniStat label="Shadow Promote" value={autoStatus?.promote != null ? (autoStatus.promote.promoted ? "yes" : "no") : "--"} />
              <Button onClick={() => startAutoPipeline.mutate()} disabled={autoStatus?.running || startAutoPipeline.isPending}>
                {autoStatus?.running ? "Running" : "Run Auto Pipeline"}
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card className="border-border/60 bg-card/70">
          <CardHeader>
            <CardTitle>Strategy Tournament</CardTitle>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="min-w-[280px] flex-1 space-y-2">
                <Label htmlFor="tournament-run">Completed Research Run</Label>
                <select
                  id="tournament-run"
                  value={selectedTournamentRunId}
                  onChange={(event) => setSelectedTournamentRunId(event.target.value)}
                  className="h-10 w-full rounded-md border border-border/60 bg-background px-3 text-sm"
                >
                  <option value="">Select a completed run</option>
                  {completedResearchRuns.map((row) => (
                    <option key={row.id} value={row.id}>
                      #{row.id} | {row.kind.replace("_", " ")} | {row.completedAt ? row.completedAt.replace("T", " ").slice(0, 16) : row.createdAt.replace("T", " ").slice(0, 16)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {latestTournament?.report ? (
                  <>
                    <MiniStat label="Latest Tournament" value={`#${latestTournament.id}`} />
                    <MiniStat
                      label="Paper Candidates"
                      value={String(latestTournament.report.entries.filter((entry) => entry.promotionStatus === "paper_candidate").length)}
                    />
                    <MiniStat
                      label="Tournament Costs"
                      value={
                        latestTournament.report.executionCostModel?.slippageBps != null
                          ? `${latestTournament.report.executionCostModel.mode} ${formatNumber(latestTournament.report.executionCostModel.slippageBps, 2)} bps`
                          : "--"
                      }
                    />
                    <MiniStat label="Source Run" value={latestTournament.config?.sourceRunId ? `#${latestTournament.config.sourceRunId}` : "--"} />
                  </>
                ) : null}
                <Button
                  onClick={() => runTournament.mutate()}
                  disabled={!selectedTournamentRunId || runTournament.isPending}
                >
                  {runTournament.isPending ? "Ranking" : "Run Tournament"}
                </Button>
              </div>
            </div>

            <AlpacaPaperBenchmarkPanel />
            <PaperSandboxPanel />
            <NimCouncilReviewPanel
              tournaments={tournamentHistoryQuery.data ?? []}
              isLoadingEvidence={tournamentHistoryQuery.isLoading}
              evidenceError={tournamentHistoryQuery.isError ? (tournamentHistoryQuery.error as Error).message : null}
            />

            <div className="grid gap-3 rounded-md border border-border/60 px-3 py-3 md:grid-cols-[repeat(5,minmax(0,1fr))_auto]">
              <MiniStat label="Cost Model" value={executionCostModel?.model ?? "--"} />
              <MiniStat
                label="Samples"
                value={latestExecutionCostProfile ? String(latestExecutionCostProfile.sampleSize) : "0"}
              />
              <MiniStat
                label="Avg Slip"
                value={latestExecutionCostProfile ? `${formatNumber(latestExecutionCostProfile.avgSlippageBps, 2)} bps` : `${formatNumber(executionCostModel?.defaultSlippageBps, 2)} bps`}
              />
              <MiniStat
                label="P95 Slip"
                value={latestExecutionCostProfile?.p95SlippageBps != null ? `${formatNumber(latestExecutionCostProfile.p95SlippageBps, 2)} bps` : "--"}
              />
              <MiniStat
                label="Reject/Missed"
                value={latestExecutionCostProfile ? `${formatPct(latestExecutionCostProfile.rejectRate ?? 0)} / ${formatPct(latestExecutionCostProfile.missedRate ?? 0)}` : "--"}
              />
              <div className="flex items-center justify-end">
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={rebuildOrderTelemetry.isPending}
                    title="Read existing paper broker order history into telemetry."
                    onClick={() => rebuildOrderTelemetry.mutate()}
                  >
                    {rebuildOrderTelemetry.isPending ? "Reading" : "Rebuild Telemetry"}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={rebuildExecutionCosts.isPending}
                    title={executionCostModel?.fallbackReason ?? "Rebuild cost profiles from telemetry or closed paper trades."}
                    onClick={() => rebuildExecutionCosts.mutate()}
                  >
                    {rebuildExecutionCosts.isPending ? "Rebuilding" : "Rebuild Costs"}
                  </Button>
                </div>
              </div>
              {executionCostModel?.usingFallbackStaticCosts ? (
                <div className="md:col-span-6 text-xs text-amber-400">
                  {executionCostModel.fallbackReason}
                </div>
              ) : null}
            </div>

            <div className="grid gap-3 rounded-md border border-border/60 px-3 py-3 md:grid-cols-6">
              <MiniStat label="Telemetry Rows" value={orderTelemetryMetrics ? String(orderTelemetryMetrics.sampleSize) : "0"} />
              <MiniStat label="Fill Rate" value={formatPct(orderTelemetryMetrics?.fillRate)} />
              <MiniStat label="Reject Rate" value={formatPct(orderTelemetryMetrics?.rejectRate)} />
              <MiniStat label="Partial Rate" value={formatPct(orderTelemetryMetrics?.partialFillRate)} />
              <MiniStat
                label="P95 Fill Delay"
                value={orderTelemetryMetrics?.p95SubmitToFillMs == null ? "--" : `${Math.round(orderTelemetryMetrics.p95SubmitToFillMs / 1000)}s`}
              />
              <MiniStat
                label="Telemetry Slip"
                value={orderTelemetryMetrics?.p95SlippageBps == null ? "--" : `${formatNumber(orderTelemetryMetrics.p95SlippageBps, 2)} bps`}
              />
            </div>

            {latestTournament?.report?.entries.length ? (
              <div className="grid gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(280px,0.7fr)]">
                <div className="overflow-x-auto rounded-md border border-border/60">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Rank</TableHead>
                        <TableHead>Strategy</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Trades</TableHead>
                        <TableHead>Win</TableHead>
                        <TableHead>PF</TableHead>
                        <TableHead>Expectancy</TableHead>
                        <TableHead>Folds</TableHead>
                        <TableHead>Action</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {latestTournament.report.entries.map((entry, index) => {
                        const activeActivation = activePaperActivations.find(
                          (activation) =>
                            activation.sourceTournamentRunId === latestTournament.id &&
                            activation.strategy === entry.strategy,
                        );
                        const canActivate = entry.promotionStatus === "paper_candidate" && !activeActivation;
                        return (
                          <TableRow key={`${latestTournament.id}-${entry.strategy}`}>
                            <TableCell>{index + 1}</TableCell>
                            <TableCell className="font-medium">{entry.strategy}</TableCell>
                            <TableCell>
                              <StatusBadge status={entry.promotionStatus} />
                            </TableCell>
                            <TableCell>{entry.totalTrades}</TableCell>
                            <TableCell>{formatPct(entry.winRate)}</TableCell>
                            <TableCell>{formatNumber(entry.profitFactor, 2)}</TableCell>
                            <TableCell>{formatCurrency(entry.expectancy)}</TableCell>
                            <TableCell>{entry.positiveWalkForwardFolds}/{entry.totalWalkForwardFolds}</TableCell>
                            <TableCell>
                              <Button
                                size="sm"
                                variant={canActivate ? "default" : "outline"}
                                disabled={!canActivate || activatePaperStrategy.isPending}
                                title={
                                  activeActivation
                                    ? "This strategy is already active for paper execution from this tournament."
                                    : entry.promotionStatus === "paper_candidate"
                                      ? "Paper activation is allowed by tournament gates."
                                      : `Paper activation blocked: ${entry.failureReasons[0] ?? "tournament gates did not pass."}`
                                }
                                onClick={() => {
                                  activatePaperStrategy.mutate({
                                    tournamentRunId: latestTournament.id,
                                    strategy: entry.strategy,
                                  });
                                }}
                              >
                                {activeActivation ? "Active" : activatePaperStrategy.isPending ? "Activating" : "Paper"}
                              </Button>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>

                <div className="space-y-3">
                  {latestTournament.report.entries.map((entry) => (
                    <div key={`${latestTournament.id}-${entry.strategy}-decision`} className="rounded-md border border-border/60 px-3 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium">{entry.strategy}</span>
                        <span className="text-xs text-muted-foreground">Rank {formatNumber(entry.rankScore, 2)}</span>
                      </div>
                      <p className={entry.promotionStatus === "paper_candidate" ? "mt-2 text-sm text-green-400" : "mt-2 text-sm text-red-400"}>
                        {entry.decision}
                      </p>
                      {entry.failureReasons.length > 0 ? (
                        <div className="mt-2 space-y-1 text-xs text-muted-foreground">
                          {entry.failureReasons.slice(0, 4).map((reason) => (
                            <div key={reason}>{reason}</div>
                          ))}
                        </div>
                      ) : null}
                      {entry.byMacroRegime ? (
                        <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                          {(["risk_on", "neutral", "risk_off", "unknown"] as const).map((regime) => {
                            const metrics = entry.byMacroRegime?.[regime];
                            const allowed = entry.allowedMacroRegimes?.includes(regime);
                            return (
                              <div key={regime} className="rounded border border-border/50 px-2 py-1">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-medium">{regime.replace("_", " ")}</span>
                                  {allowed ? <Badge variant="secondary">ok</Badge> : null}
                                </div>
                                <div className="mt-1 text-muted-foreground">
                                  {metrics?.tradeCount ?? 0} trades | PF {formatNumber(metrics?.profitFactor ?? 0, 2)}
                                </div>
                                <div className={(metrics?.totalNetPnL ?? 0) >= 0 ? "text-green-400" : "text-red-400"}>
                                  {formatCurrency(metrics?.totalNetPnL ?? 0)}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : null}
                      {entry.byEventContext ? (
                        <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                          {([
                            ["earnings_window", "earnings"],
                            ["non_earnings_window", "non-earnings"],
                            ["macro_event_day", "macro day"],
                            ["risk_high", "high risk"],
                          ] as const).map(([label, display]) => {
                            const metrics = entry.byEventContext?.[label];
                            return (
                              <div key={label} className="rounded border border-border/50 px-2 py-1">
                                <div className="font-medium">{display}</div>
                                <div className="mt-1 text-muted-foreground">
                                  {metrics?.tradeCount ?? 0} trades | PF {formatNumber(metrics?.profitFactor ?? 0, 2)}
                                </div>
                                <div className={(metrics?.expectancy ?? 0) >= 0 ? "text-green-400" : "text-red-400"}>
                                  exp {formatCurrency(metrics?.expectancy ?? 0)}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="rounded-md border border-border/60 px-3 py-3 text-sm text-muted-foreground">
                Select a completed run and run the tournament to rank strategy evidence.
              </div>
            )}

            {tournamentHistoryQuery.data?.length ? (
              <div className="space-y-2">
                <div className="text-xs uppercase tracking-[0.18em] text-muted-foreground">Tournament History</div>
                <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-4">
                  {tournamentHistoryQuery.data.slice(0, 4).map((row) => {
                    const candidateCount = row.report?.entries.filter((entry) => entry.promotionStatus === "paper_candidate").length ?? 0;
                    return (
                      <div key={row.id} className="rounded-md border border-border/60 px-3 py-2 text-sm">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium">#{row.id}</span>
                          <Badge variant={candidateCount > 0 ? "default" : "secondary"}>{candidateCount} candidates</Badge>
                        </div>
                        <div className="mt-1 text-xs text-muted-foreground">
                          source #{row.config?.sourceRunId ?? "--"} | {row.createdAt.replace("T", " ").slice(0, 16)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs uppercase tracking-[0.18em] text-muted-foreground">Paper Activations</div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={runPaperValidation.isPending || activePaperActivations.length === 0}
                  onClick={() => runPaperValidation.mutate()}
                >
                  {runPaperValidation.isPending ? "Validating" : "Run Paper Validation"}
                </Button>
              </div>
              {paperActivations.length ? (
                <div className="overflow-x-auto rounded-md border border-border/60">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Strategy</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Tournament</TableHead>
                        <TableHead>Source Run</TableHead>
                        <TableHead>Validation</TableHead>
                        <TableHead>Action</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {paperActivations.map((activation) => (
                        <TableRow key={activation.id}>
                          <TableCell className="font-medium">{activation.strategy}</TableCell>
                          <TableCell>
                            <Badge variant={activation.status === "paper_active" ? "default" : "secondary"}>
                              {activation.status.replace(/_/g, " ")}
                            </Badge>
                          </TableCell>
                          <TableCell>#{activation.sourceTournamentRunId}</TableCell>
                          <TableCell>{activation.sourceBacktestRunId ? `#${activation.sourceBacktestRunId}` : "--"}</TableCell>
                          <TableCell className="text-xs text-muted-foreground">{activation.latestValidationStatus}</TableCell>
                          <TableCell>
                            <div className="flex gap-2">
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={activation.status !== "paper_active" || pausePaperStrategy.isPending}
                                onClick={() => pausePaperStrategy.mutate(activation.id)}
                              >
                                Pause
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={activation.status === "stopped" || stopPaperStrategy.isPending}
                                onClick={() => stopPaperStrategy.mutate(activation.id)}
                              >
                                Stop
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              ) : (
                <div className="rounded-md border border-border/60 px-3 py-3 text-sm text-muted-foreground">
                  No paper strategies are active yet. Tournament-approved candidates can be activated from the ranking table.
                </div>
              )}
              {paperValidationReports.length ? (
                <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
                  {paperValidationReports.slice(0, 6).map((row) => {
                    const macroRiskOff = row.report?.drift.byMacroRegime.risk_off;
                    const eventDay = row.report?.drift.byEventContext.macro_event_day;
                    return (
                      <div key={row.id} className="rounded-md border border-border/60 px-3 py-2 text-sm">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium">{row.strategy}</span>
                          <Badge
                            variant={
                              row.status === "passed"
                                ? "default"
                                : row.status === "failed" || row.status === "quarantined"
                                  ? "destructive"
                                  : "secondary"
                            }
                          >
                            {row.status}
                          </Badge>
                        </div>
                        <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
                          <div>
                            <div className="text-muted-foreground">Trades</div>
                            <div className="font-medium">{row.paperTradeCount}</div>
                          </div>
                          <div>
                            <div className="text-muted-foreground">Drift</div>
                            <div className={(row.driftPct ?? 0) < 0 ? "text-red-400" : "text-green-400"}>
                              {row.driftPct == null ? "--" : formatPct(row.driftPct)}
                            </div>
                          </div>
                          <div>
                            <div className="text-muted-foreground">Risk-off exp</div>
                            <div>{macroRiskOff ? formatCurrency(macroRiskOff.paperExpectancy) : "--"}</div>
                          </div>
                          <div>
                            <div className="text-muted-foreground">Event-day exp</div>
                            <div>{eventDay ? formatCurrency(eventDay.paperExpectancy) : "--"}</div>
                          </div>
                        </div>
                        <div className="mt-2 line-clamp-2 text-xs text-muted-foreground">
                          {row.failureReasons[0] ?? row.report?.decision ?? "No validation decision yet."}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs uppercase tracking-[0.18em] text-muted-foreground">Paper Portfolio Allocation</div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={runPortfolioAllocation.isPending || activePaperActivations.length === 0}
                  title="Evaluate active paper candidates together with research caps; no orders are placed."
                  onClick={() => runPortfolioAllocation.mutate()}
                >
                  {runPortfolioAllocation.isPending ? "Running" : "Run Allocation"}
                </Button>
              </div>
              {portfolioAllocation ? (
                <div className="rounded-md border border-border/60 px-3 py-3">
                  <div className="grid gap-3 md:grid-cols-6">
                    <MiniStat label="Decision" value={portfolioAllocation.decision} />
                    <MiniStat label="Mode" value={portfolioAllocation.mode.replace(/_/g, " ")} />
                    <MiniStat label="Expected" value={formatCurrency(portfolioAllocation.simulation.expectedExpectancy)} />
                    <MiniStat label="Paper Exp" value={formatCurrency(portfolioAllocation.simulation.paperExpectancy)} />
                    <MiniStat label="Drawdown" value={formatPct(portfolioAllocation.simulation.maxDrawdownPct)} />
                    <MiniStat label="Corr" value={formatNumber(portfolioAllocation.correlation.maxCorrelation, 2)} />
                  </div>
                  {portfolioAllocation.failureReasons.length ? (
                    <div className="mt-3 space-y-1 text-xs text-red-400">
                      {portfolioAllocation.failureReasons.slice(0, 4).map((reason) => (
                        <div key={reason}>{reason}</div>
                      ))}
                    </div>
                  ) : null}
                  <div className="mt-3 overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Strategy</TableHead>
                          <TableHead>Weight</TableHead>
                          <TableHead>Expected</TableHead>
                          <TableHead>Paper</TableHead>
                          <TableHead>Max DD</TableHead>
                          <TableHead>Cost Adj</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {portfolioAllocation.weights.slice(0, 8).map((weight) => (
                          <TableRow key={weight.activationId}>
                            <TableCell className="font-medium">{weight.strategy}</TableCell>
                            <TableCell>{formatPct(weight.weight)}</TableCell>
                            <TableCell>{formatCurrency(weight.expectedExpectancy)}</TableCell>
                            <TableCell>{formatCurrency(weight.paperExpectancy)}</TableCell>
                            <TableCell>{formatPct(weight.maxDrawdownPct)}</TableCell>
                            <TableCell>{formatCurrency(weight.executionCostAdjustedExpectancy)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                  <div className="mt-3 grid gap-2 text-xs md:grid-cols-5">
                    <div className="rounded border border-border/50 px-2 py-2">
                      <div className="font-medium">Symbol exposure</div>
                      <div className="mt-1 text-muted-foreground">
                        {Object.entries(portfolioAllocation.exposure.bySymbol).slice(0, 4).map(([symbol, weight]) => `${symbol} ${formatPct(weight)}`).join(" | ") || "--"}
                      </div>
                    </div>
                    <div className="rounded border border-border/50 px-2 py-2">
                      <div className="font-medium">Macro exposure</div>
                      <div className="mt-1 text-muted-foreground">
                        {Object.entries(portfolioAllocation.exposure.byMacroRegime).map(([label, weight]) => `${label.replace("_", " ")} ${formatPct(weight)}`).join(" | ")}
                      </div>
                    </div>
                    <div className="rounded border border-border/50 px-2 py-2">
                      <div className="font-medium">Costs</div>
                      <div className="mt-1 text-muted-foreground">
                        n={portfolioAllocation.executionCosts.sampleSize} | p95 {portfolioAllocation.executionCosts.p95SlippageBps == null ? "--" : `${formatNumber(portfolioAllocation.executionCosts.p95SlippageBps, 2)} bps`}
                      </div>
                    </div>
                  </div>
                  {portfolioAllocation.correlation.highCorrelationPairs.length ? (
                    <div className="mt-3 text-xs text-amber-400">
                      {portfolioAllocation.correlation.highCorrelationPairs.slice(0, 3).map((pair) => `${pair.pair} corr ${formatNumber(pair.correlation, 2)} @ ${formatPct(pair.combinedWeight)}`).join(" | ")}
                    </div>
                  ) : null}
                  {portfolioAllocation.excludedCandidates.length ? (
                    <div className="mt-2 text-xs text-muted-foreground">
                      Excluded: {portfolioAllocation.excludedCandidates.slice(0, 4).map((item) => `${item.strategy} (${item.status})`).join(", ")}
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="rounded-md border border-border/60 px-3 py-3 text-sm text-muted-foreground">
                  No portfolio allocation report yet.
                </div>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs uppercase tracking-[0.18em] text-muted-foreground">Research Data Quality</div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={runResearchDataQuality.isPending}
                  title="Check cached research bars, macro/events, telemetry, and execution costs. This does not place orders."
                  onClick={() => runResearchDataQuality.mutate()}
                >
                  {runResearchDataQuality.isPending ? "Checking" : "Run Data Quality"}
                </Button>
              </div>
              {researchDataQuality ? (
                <div className="rounded-md border border-border/60 px-3 py-3">
                  <div className="grid gap-3 md:grid-cols-5">
                    <MiniStat label="Status" value={researchDataQuality.status} />
                    <MiniStat label="Last Check" value={researchDataQuality.generatedAt.replace("T", " ").slice(0, 16)} />
                    <MiniStat label="Symbols" value={String(researchDataQuality.payload.checkedSymbols.length)} />
                    <MiniStat label="Timeframe" value={researchDataQuality.payload.checkedTimeframe} />
                    <MiniStat label="Stale Sources" value={String(researchDataQuality.staleSources.length)} />
                  </div>
                  {researchDataQuality.blockingReasons.length ? (
                    <div className="mt-3 space-y-1 text-xs text-red-400">
                      {researchDataQuality.blockingReasons.slice(0, 5).map((reason) => (
                        <div key={reason}>{reason}</div>
                      ))}
                    </div>
                  ) : null}
                  {researchDataQuality.warningReasons.length ? (
                    <div className="mt-3 space-y-1 text-xs text-amber-400">
                      {researchDataQuality.warningReasons.slice(0, 5).map((reason) => (
                        <div key={reason}>{reason}</div>
                      ))}
                    </div>
                  ) : null}
                  <div className="mt-3 grid gap-2 text-xs md:grid-cols-3">
                    {researchDataQuality.perSymbol.slice(0, 6).map((symbol) => (
                      <div key={symbol.symbol} className="rounded border border-border/50 px-2 py-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium">{symbol.symbol}</span>
                          <Badge variant={symbol.status === "fail" ? "destructive" : symbol.status === "warn" ? "secondary" : "default"}>
                            {symbol.status}
                          </Badge>
                        </div>
                        <div className="mt-1 text-muted-foreground">
                          {symbol.issues[0]?.message ?? "No symbol-level issues."}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="rounded-md border border-border/60 px-3 py-3 text-sm text-muted-foreground">
                  No research data quality report has been generated.
                </div>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs uppercase tracking-[0.18em] text-muted-foreground">Daily Research Operations</div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    title="Open the latest research evidence bundle as JSON."
                    onClick={() => window.open("/api/research/evidence-export/latest?format=json", "_blank", "noopener,noreferrer")}
                  >
                    Export JSON
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    title="Open the latest research evidence bundle as Markdown."
                    onClick={() => window.open("/api/research/evidence-export/latest?format=markdown", "_blank", "noopener,noreferrer")}
                  >
                    Export Markdown
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={runResearchDailyReport.isPending}
                    title="Refresh research evidence and produce a daily digest. This does not place orders."
                    onClick={() => runResearchDailyReport.mutate()}
                  >
                    {runResearchDailyReport.isPending ? "Running" : "Run Daily Report"}
                  </Button>
                </div>
              </div>
              {researchDailyReport ? (
                <div className="rounded-md border border-border/60 px-3 py-3">
                  <div className="grid gap-3 md:grid-cols-7">
                    <MiniStat label="Health" value={researchDailyReport.health.replace(/_/g, " ")} />
                    <MiniStat label="Last Report" value={researchDailyReport.generatedAt.replace("T", " ").slice(0, 16)} />
                    <MiniStat label="Active" value={String(researchDailyReport.activePaperCandidates.length)} />
                    <MiniStat label="Needs Data" value={String(researchDailyReport.candidatesNeedingMorePaperData.length)} />
                    <MiniStat label="Blocked" value={String(researchDailyReport.candidatesBlockedOrFailed.length)} />
                    <MiniStat label="Data" value={researchDailyReport.dataQuality.status ?? "--"} />
                    <MiniStat label="Shadow Hit" value={formatPct(researchDailyReport.signalShadow.correctRate)} />
                  </div>
                  <div className="mt-3 grid gap-2 text-xs md:grid-cols-3">
                    <div className="rounded border border-border/50 px-2 py-2">
                      <div className="font-medium">Steps</div>
                      <div className="mt-1 text-muted-foreground">
                        {researchDailyReport.steps.map((step) => `${step.name.replace(/_/g, " ")}: ${step.status}`).join(" | ")}
                      </div>
                    </div>
                    <div className="rounded border border-border/50 px-2 py-2">
                      <div className="font-medium">Telemetry</div>
                      <div className="mt-1 text-muted-foreground">
                        n={researchDailyReport.telemetry.sampleSize} | fill {formatPct(researchDailyReport.telemetry.fillRate)} | reject {formatPct(researchDailyReport.telemetry.rejectRate)}
                      </div>
                    </div>
                    <div className="rounded border border-border/50 px-2 py-2">
                      <div className="font-medium">Costs</div>
                      <div className="mt-1 text-muted-foreground">
                        {researchDailyReport.executionCost.source} n={researchDailyReport.executionCost.sampleSize} | p95 {researchDailyReport.executionCost.p95SlippageBps == null ? "--" : `${formatNumber(researchDailyReport.executionCost.p95SlippageBps, 2)} bps`}
                      </div>
                    </div>
                    <div className="rounded border border-border/50 px-2 py-2">
                      <div className="font-medium">Gate Suggestions</div>
                      <div className="mt-1 text-muted-foreground">
                        sweeps {researchDailyReport.gateRecommendations.createSweep} | keep {researchDailyReport.gateRecommendations.keepGate} | more {researchDailyReport.gateRecommendations.collectMoreData}
                      </div>
                    </div>
                    <div className="rounded border border-border/50 px-2 py-2">
                      <div className="font-medium">Shadow Freshness</div>
                      <div className="mt-1 text-muted-foreground">
                        {researchDailyReport.signalShadowFreshness.recommendation.replace(/_/g, " ")} | pending {researchDailyReport.signalShadowFreshness.pendingEligibleSample}
                      </div>
                    </div>
                  </div>
                  {researchDailyReport.blockers.length ? (
                    <div className="mt-3 space-y-1 text-xs text-red-400">
                      {researchDailyReport.blockers.slice(0, 5).map((reason) => (
                        <div key={reason}>{reason}</div>
                      ))}
                    </div>
                  ) : null}
                  {researchDailyReport.missingEvidence.length ? (
                    <div className="mt-2 space-y-1 text-xs text-amber-400">
                      {researchDailyReport.missingEvidence.slice(0, 5).map((reason) => (
                        <div key={reason}>{reason}</div>
                      ))}
                    </div>
                  ) : null}
                  {researchDailyReport.candidatesNeedingMorePaperData.length ? (
                    <div className="mt-2 text-xs text-muted-foreground">
                      Needs paper data: {researchDailyReport.candidatesNeedingMorePaperData.map((item) => `${item.strategy}#${item.activationId}`).join(", ")}
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="rounded-md border border-border/60 px-3 py-3 text-sm text-muted-foreground">
                  No daily research report has been generated.
                </div>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs uppercase tracking-[0.18em] text-muted-foreground">Signal Shadow</div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={runSignalShadowSchedulerNow.isPending || signalShadowScheduler?.scheduler.running}
                    title="Run the scheduled shadow label batch now."
                    onClick={() => runSignalShadowSchedulerNow.mutate()}
                  >
                    {runSignalShadowSchedulerNow.isPending || signalShadowScheduler?.scheduler.running ? "Labeling" : "Label Now"}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={runSignalShadowReport.isPending}
                    title="Label actionable blocked/candidate signals and refresh the shadow outcome report."
                    onClick={() => runSignalShadowReport.mutate()}
                  >
                    {runSignalShadowReport.isPending ? "Refreshing" : "Refresh Shadow"}
                  </Button>
                </div>
              </div>
              {signalShadowReport ? (
                <div className="rounded-md border border-border/60 px-3 py-3">
                  <div className="grid gap-3 md:grid-cols-6">
                    <MiniStat label="Resolved" value={String(signalShadowReport.totalResolved)} />
                    <MiniStat label="Clear" value={String(signalShadowReport.clearResolved)} />
                    <MiniStat label="Hit Rate" value={formatPct(signalShadowReport.overall.correctRate)} />
                    <MiniStat label="Avg Return" value={formatPct(signalShadowReport.overall.avgDirectionalReturnPct)} />
                    <MiniStat label="Missed" value={String(signalShadowReport.topMissedOpportunities.length)} />
                    <MiniStat label="Freshness" value={signalShadowScheduler?.recommendation.replace(/_/g, " ") ?? "--"} />
                  </div>
                  {signalShadowScheduler ? (
                    <div className="mt-3 grid gap-2 text-xs md:grid-cols-4">
                      <div className="rounded border border-border/50 px-2 py-2">
                        <div className="font-medium">Scheduler</div>
                        <div className="mt-1 text-muted-foreground">
                          {signalShadowScheduler.scheduler.enabled ? "enabled" : "disabled"} | every {signalShadowScheduler.scheduler.intervalMinutes}m | batch {signalShadowScheduler.scheduler.batchLimit}
                        </div>
                      </div>
                      <div className="rounded border border-border/50 px-2 py-2">
                        <div className="font-medium">Latest Label</div>
                        <div className="mt-1 text-muted-foreground">
                          {signalShadowScheduler.latestResolvedAt ? signalShadowScheduler.latestResolvedAt.replace("T", " ").slice(0, 16) : "none"}
                        </div>
                      </div>
                      <div className="rounded border border-border/50 px-2 py-2">
                        <div className="font-medium">Pending Sample</div>
                        <div className="mt-1 text-muted-foreground">
                          {signalShadowScheduler.pendingEligibleSample} eligible | {signalShadowScheduler.minutesSinceLatestResolved == null ? "--" : `${signalShadowScheduler.minutesSinceLatestResolved}m old`}
                        </div>
                      </div>
                      <div className="rounded border border-border/50 px-2 py-2">
                        <div className="font-medium">Last Batch</div>
                        <div className="mt-1 text-muted-foreground">
                          {signalShadowScheduler.scheduler.lastSuccessAt ? `${signalShadowScheduler.scheduler.lastScanned}/${signalShadowScheduler.scheduler.lastResolved}` : "not run"}
                          {signalShadowScheduler.scheduler.lastError ? ` | ${signalShadowScheduler.scheduler.lastError}` : ""}
                        </div>
                      </div>
                    </div>
                  ) : null}
                  <div className="mt-3 grid gap-3 lg:grid-cols-3">
                    <div className="rounded border border-border/50 px-2 py-2">
                      <div className="text-xs font-medium">Strategy Buckets</div>
                      <div className="mt-2 space-y-1 text-xs text-muted-foreground">
                        {signalShadowReport.byStrategy.slice(0, 6).map((bucket) => (
                          <div key={bucket.key} className="flex items-center justify-between gap-3">
                            <span>{bucket.key.replace(/_/g, " ")}</span>
                            <span>{bucket.total} | {formatPct(bucket.correctRate)} | {formatPct(bucket.avgDirectionalReturnPct)}</span>
                          </div>
                        ))}
                        {!signalShadowReport.byStrategy.length ? <div>No resolved shadow signals.</div> : null}
                      </div>
                    </div>
                    <div className="rounded border border-border/50 px-2 py-2">
                      <div className="text-xs font-medium">Block Reasons</div>
                      <div className="mt-2 space-y-1 text-xs text-muted-foreground">
                        {signalShadowReport.topBlockReasons.slice(0, 6).map((reason) => (
                          <div key={reason.reason} className="flex items-center justify-between gap-3">
                            <span className="truncate">{reason.reason}</span>
                            <span>{reason.total} | {formatPct(reason.correctRate)}</span>
                          </div>
                        ))}
                        {!signalShadowReport.topBlockReasons.length ? <div>No block reasons yet.</div> : null}
                      </div>
                    </div>
                    <div className="rounded border border-border/50 px-2 py-2">
                      <div className="text-xs font-medium">Status Buckets</div>
                      <div className="mt-2 space-y-1 text-xs text-muted-foreground">
                        {signalShadowReport.byStatus.slice(0, 6).map((bucket) => (
                          <div key={bucket.key} className="flex items-center justify-between gap-3">
                            <span>{bucket.key.replace(/_/g, " ")}</span>
                            <span>{bucket.total} | {formatPct(bucket.correctRate)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                  {signalShadowReport.topMissedOpportunities.length ? (
                    <div className="mt-3 overflow-x-auto rounded border border-border/50">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Signal</TableHead>
                            <TableHead>Strategy</TableHead>
                            <TableHead>Status</TableHead>
                            <TableHead>Return</TableHead>
                            <TableHead>Reason</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {signalShadowReport.topMissedOpportunities.slice(0, 6).map((signal) => (
                            <TableRow key={signal.signalId}>
                              <TableCell className="font-medium">
                                #{signal.signalId} {signal.symbol} {signal.direction}
                              </TableCell>
                              <TableCell>{signal.strategy.replace(/_/g, " ")}</TableCell>
                              <TableCell>{signal.status.replace(/_/g, " ")}</TableCell>
                              <TableCell>{formatPct(signal.directionalReturnPct)}</TableCell>
                              <TableCell className="max-w-[360px] truncate">{signal.normalizedReason}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="rounded-md border border-border/60 px-3 py-3 text-sm text-muted-foreground">
                  No signal shadow report is available yet.
                </div>
              )}
            </div>

            <div className="space-y-2">
              <div className="text-xs uppercase tracking-[0.18em] text-muted-foreground">Gate Suggestions</div>
              {signalGateRecommendations?.recommendations.length ? (
                <div className="rounded-md border border-border/60 px-3 py-3">
                  <div className="grid gap-3 md:grid-cols-4">
                    <MiniStat label="Create Sweeps" value={String(signalGateRecommendations.summary.createSweep)} />
                    <MiniStat label="Test Relax" value={String(signalGateRecommendations.summary.testRelaxation)} />
                    <MiniStat label="Keep Gates" value={String(signalGateRecommendations.summary.keepGate)} />
                    <MiniStat label="More Data" value={String(signalGateRecommendations.summary.collectMoreData)} />
                  </div>
                  <div className="mt-3 overflow-x-auto rounded border border-border/50">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Strategy</TableHead>
                          <TableHead>Gate</TableHead>
                          <TableHead>Action</TableHead>
                          <TableHead>Evidence</TableHead>
                          <TableHead>Experiment</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {signalGateRecommendations.recommendations.slice(0, 8).map((recommendation) => (
                          <TableRow key={recommendation.id}>
                            <TableCell className="font-medium">{recommendation.strategy.replace(/_/g, " ")}</TableCell>
                            <TableCell className="max-w-[260px] truncate">{recommendation.blockReason}</TableCell>
                            <TableCell>
                              <Badge
                                variant={
                                  recommendation.action === "keep_gate"
                                    ? "secondary"
                                    : recommendation.action === "create_research_sweep"
                                      ? "default"
                                      : "outline"
                                }
                              >
                                {recommendation.action.replace(/_/g, " ")}
                              </Badge>
                            </TableCell>
                            <TableCell>
                              {recommendation.clearSamples}/{recommendation.totalSamples} | {formatPct(recommendation.correctRate)} | {recommendation.confidence}
                            </TableCell>
                            <TableCell>
                              {recommendation.suggestedSweep ? (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  title="Copy this research-only suggestion into the sweep form."
                                  onClick={() => useGateSuggestionForSweep(recommendation)}
                                >
                                  Use Sweep
                                </Button>
                              ) : (
                                <span className="text-xs text-muted-foreground">--</span>
                              )}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                  {signalGateRecommendations.recommendations[0]?.rationale ? (
                    <div className="mt-3 text-xs text-muted-foreground">
                      {signalGateRecommendations.recommendations[0].rationale}
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="rounded-md border border-border/60 px-3 py-3 text-sm text-muted-foreground">
                  No gate suggestions are available yet.
                </div>
              )}
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <div className="space-y-2">
                <div className="text-xs uppercase tracking-[0.18em] text-muted-foreground">Candidate Leaderboard</div>
                {candidateLeaderboard?.entries.length ? (
                  <div className="rounded-md border border-border/60 px-3 py-3">
                    <div className="overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Rank</TableHead>
                            <TableHead>Strategy</TableHead>
                            <TableHead>Trend</TableHead>
                            <TableHead>Score</TableHead>
                            <TableHead>Trades</TableHead>
                            <TableHead>Drift</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {candidateLeaderboard.entries.slice(0, 8).map((entry) => (
                            <TableRow key={entry.activationId}>
                              <TableCell>#{entry.rank}</TableCell>
                              <TableCell className="font-medium">{entry.strategy}</TableCell>
                              <TableCell>
                                <Badge
                                  variant={
                                    entry.trendStatus === "blocked" || entry.trendStatus === "degrading"
                                      ? "destructive"
                                      : entry.trendStatus === "improving"
                                        ? "default"
                                        : "secondary"
                                  }
                                >
                                  {entry.trendStatus.replace(/_/g, " ")}
                                </Badge>
                              </TableCell>
                              <TableCell>{formatNumber(entry.score, 1)}</TableCell>
                              <TableCell>{entry.paperTradeCount}</TableCell>
                              <TableCell>{entry.driftPct == null ? "--" : formatPct(entry.driftPct)}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                    <div className="mt-3 grid gap-2 text-xs md:grid-cols-3">
                      {candidateLeaderboard.entries.slice(0, 3).map((entry) => (
                        <div key={`leader-${entry.activationId}`} className="rounded border border-border/50 px-2 py-2">
                          <div className="font-medium">{entry.strategy} #{entry.activationId}</div>
                          <div className="mt-1 text-muted-foreground">
                            {entry.readinessStatus?.replace(/_/g, " ") ?? "no readiness"} | telemetry {formatPct(entry.telemetryQuality)}
                          </div>
                          {entry.topBlockers.length ? (
                            <div className="mt-1 text-red-400">{entry.topBlockers[0]}</div>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="rounded-md border border-border/60 px-3 py-3 text-sm text-muted-foreground">
                    No ranked paper candidates yet.
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <div className="text-xs uppercase tracking-[0.18em] text-muted-foreground">Evidence Diff</div>
                {evidenceDiff ? (
                  <div className="rounded-md border border-border/60 px-3 py-3">
                    <div className="grid gap-3 md:grid-cols-3">
                      <MiniStat label="Trend" value={evidenceDiff.trendStatus.replace(/_/g, " ")} />
                      <MiniStat label="Readiness" value={evidenceDiff.changes.readinessStatus.current?.replace(/_/g, " ") ?? "--"} />
                      <MiniStat label="Data" value={evidenceDiff.changes.dataQualityStatus.current ?? "--"} />
                    </div>
                    <div className="mt-3 grid gap-2 text-xs md:grid-cols-2">
                      <div className="rounded border border-border/50 px-2 py-2">
                        <div className="font-medium">Added blockers</div>
                        <div className="mt-1 text-muted-foreground">
                          {evidenceDiff.changes.blockersAdded.slice(0, 3).join(" | ") || "none"}
                        </div>
                      </div>
                      <div className="rounded border border-border/50 px-2 py-2">
                        <div className="font-medium">Removed blockers</div>
                        <div className="mt-1 text-muted-foreground">
                          {evidenceDiff.changes.blockersRemoved.slice(0, 3).join(" | ") || "none"}
                        </div>
                      </div>
                      <div className="rounded border border-border/50 px-2 py-2">
                        <div className="font-medium">Telemetry</div>
                        <div className="mt-1 text-muted-foreground">
                          samples {evidenceDiff.changes.telemetry.sampleSizeDelta >= 0 ? "+" : ""}{evidenceDiff.changes.telemetry.sampleSizeDelta} | fill {formatPct(evidenceDiff.changes.telemetry.fillRateDelta)}
                        </div>
                      </div>
                      <div className="rounded border border-border/50 px-2 py-2">
                        <div className="font-medium">Costs</div>
                        <div className="mt-1 text-muted-foreground">
                          samples {evidenceDiff.changes.executionCost.sampleSizeDelta >= 0 ? "+" : ""}{evidenceDiff.changes.executionCost.sampleSizeDelta} | p95 {evidenceDiff.changes.executionCost.p95SlippageBpsDelta == null ? "--" : `${formatNumber(evidenceDiff.changes.executionCost.p95SlippageBpsDelta, 2)} bps`}
                        </div>
                      </div>
                    </div>
                    {evidenceDiff.changes.candidateStatusChanges.length ? (
                      <div className="mt-3 text-xs text-muted-foreground">
                        {evidenceDiff.changes.candidateStatusChanges.slice(0, 4).map((change) => `${change.strategy}#${change.activationId}: ${change.previous ?? "none"} -> ${change.current}`).join(" | ")}
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <div className="rounded-md border border-border/60 px-3 py-3 text-sm text-muted-foreground">
                    No evidence comparison is available yet.
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs uppercase tracking-[0.18em] text-muted-foreground">Research Maintenance</div>
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    value={cleanupConfirmation}
                    onChange={(event) => setCleanupConfirmation(event.target.value)}
                    placeholder="APPLY CLEANUP"
                    className="h-8 w-40 text-xs"
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={runResearchCleanup.isPending}
                    title="Preview retention cleanup. No rows or files are deleted."
                    onClick={() => runResearchCleanup.mutate({ apply: false })}
                  >
                    Dry Run
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={runResearchCleanup.isPending || cleanupConfirmation !== "APPLY CLEANUP"}
                    title="Archive and delete eligible stale research artifacts."
                    onClick={() => runResearchCleanup.mutate({ apply: true })}
                  >
                    Apply Cleanup
                  </Button>
                </div>
              </div>
              {cleanupReport ? (
                <div className="rounded-md border border-border/60 px-3 py-3">
                  <div className="grid gap-3 md:grid-cols-5">
                    <MiniStat label="Mode" value={cleanupReport.applied ? "applied" : "dry run"} />
                    <MiniStat label="Rows" value={String(cleanupReport.estimatedRowsRemoved)} />
                    <MiniStat label="Files" value={String(cleanupReport.estimatedFilesRemoved)} />
                    <MiniStat label="Archive" value={cleanupReport.archivePath ? "written" : "--"} />
                    <MiniStat label="Generated" value={cleanupReport.generatedAt.replace("T", " ").slice(0, 16)} />
                  </div>
                  <div className="mt-3 grid gap-2 text-xs md:grid-cols-3">
                    {Object.entries(cleanupReport.candidates).slice(0, 6).map(([type, rows]) => (
                      <div key={type} className="rounded border border-border/50 px-2 py-2">
                        <div className="font-medium">{type.replace(/([A-Z])/g, " $1").trim()}</div>
                        <div className="mt-1 text-muted-foreground">{rows.length} eligible</div>
                      </div>
                    ))}
                    {Object.keys(cleanupReport.candidates).length === 0 ? (
                      <div className="rounded border border-border/50 px-2 py-2 text-muted-foreground">No stale artifacts matched.</div>
                    ) : null}
                  </div>
                  {Object.values(cleanupReport.preserved).flat().length ? (
                    <div className="mt-2 text-xs text-muted-foreground">
                      Preserved active evidence: {Object.entries(cleanupReport.preserved).map(([type, rows]) => `${type} ${rows.length}`).join(" | ")}
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="rounded-md border border-border/60 px-3 py-3 text-sm text-muted-foreground">
                  No cleanup run has been previewed.
                </div>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs uppercase tracking-[0.18em] text-muted-foreground">Live Readiness Governance</div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={runResearchLiveReadiness.isPending}
                  title="Generate a research-only live-readiness evidence report. This does not enable live trading."
                  onClick={() => runResearchLiveReadiness.mutate()}
                >
                  {runResearchLiveReadiness.isPending ? "Checking" : "Run Readiness"}
                </Button>
              </div>
              {researchLiveReadiness ? (
                <div className="rounded-md border border-border/60 px-3 py-3">
                  <div className="grid gap-3 md:grid-cols-6">
                    <MiniStat label="Status" value={researchLiveReadiness.status.replace(/_/g, " ")} />
                    <MiniStat label="Candidates" value={String(researchLiveReadiness.candidates.length)} />
                    <MiniStat label="Activations" value={researchLiveReadiness.evidenceBundle.paperActivationIds.join(", ") || "--"} />
                    <MiniStat label="Portfolio" value={researchLiveReadiness.portfolio.rowId ? `#${researchLiveReadiness.portfolio.rowId}` : "--"} />
                    <MiniStat label="Cost Profile" value={researchLiveReadiness.evidenceBundle.executionCostProfileId ? `#${researchLiveReadiness.evidenceBundle.executionCostProfileId}` : "--"} />
                    <MiniStat label="Telemetry" value={String(researchLiveReadiness.evidenceBundle.orderTelemetrySampleSize)} />
                  </div>
                  <div className="mt-3 text-sm text-muted-foreground">{researchLiveReadiness.decision}</div>
                  {researchLiveReadiness.blockingReasons.length ? (
                    <div className="mt-3 space-y-1 text-xs text-red-400">
                      {researchLiveReadiness.blockingReasons.slice(0, 5).map((reason) => (
                        <div key={reason}>{reason}</div>
                      ))}
                    </div>
                  ) : null}
                  {researchLiveReadiness.missingEvidence.length ? (
                    <div className="mt-3 space-y-1 text-xs text-amber-400">
                      {researchLiveReadiness.missingEvidence.slice(0, 5).map((reason) => (
                        <div key={reason}>{reason}</div>
                      ))}
                    </div>
                  ) : null}
                  <div className="mt-3 overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Strategy</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead>Trades</TableHead>
                          <TableHead>Tournament</TableHead>
                          <TableHead>Validation</TableHead>
                          <TableHead>Sweep</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {researchLiveReadiness.candidates.slice(0, 8).map((candidate) => (
                          <TableRow key={candidate.activationId}>
                            <TableCell className="font-medium">{candidate.strategy}</TableCell>
                            <TableCell>
                              <Badge
                                variant={
                                  candidate.status === "ready_for_review"
                                    ? "default"
                                    : candidate.status === "blocked"
                                      ? "destructive"
                                      : "secondary"
                                }
                              >
                                {candidate.status.replace(/_/g, " ")}
                              </Badge>
                            </TableCell>
                            <TableCell>{candidate.metrics.paperTrades}</TableCell>
                            <TableCell>{candidate.evidence.tournamentRunId ? `#${candidate.evidence.tournamentRunId}` : "--"}</TableCell>
                            <TableCell>{candidate.evidence.paperValidationReportId ? `#${candidate.evidence.paperValidationReportId}` : "--"}</TableCell>
                            <TableCell>{candidate.evidence.sweepVariantId ? `#${candidate.evidence.sweepRunId}/${candidate.evidence.sweepVariantId}` : "--"}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                  {researchLiveReadiness.warningReasons.length ? (
                    <div className="mt-2 text-xs text-muted-foreground">
                      Warnings: {researchLiveReadiness.warningReasons.slice(0, 4).join(" | ")}
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="rounded-md border border-border/60 px-3 py-3 text-sm text-muted-foreground">
                  No live-readiness governance report has been generated.
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        <Card className="border-border/60 bg-card/70">
          <CardHeader>
            <CardTitle>Strategy Sweep</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 lg:grid-cols-[160px_minmax(220px,1fr)_160px_160px_120px]">
              <div className="space-y-2">
                <Label htmlFor="sweep-strategy">Strategy</Label>
                <select
                  id="sweep-strategy"
                  value={sweepStrategy}
                  onChange={(event) => {
                    const next = event.target.value as StrategyKey;
                    setSweepStrategy(next);
                    if (next === "rayner_rsi_pullback") {
                      setSweepGrid('{"raynerEntryRsi":[25,30],"raynerExitRsi":[40,45],"raynerMaxHoldDays":[10]}');
                    } else if (next === "mean_reversion") {
                      setSweepGrid('{"meanReversionOnlyRanging":[true],"excludeBearishRegimes":[true],"minSignalStrength":[0.55,0.65],"takeProfitPct":[0.03],"stopLossPct":[0.015,0.02]}');
                    }
                  }}
                  className="h-10 w-full rounded-md border border-border/60 bg-background px-3 text-sm"
                >
                  {STRATEGY_OPTIONS.map((strategy) => (
                    <option key={strategy} value={strategy}>{strategy}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="sweep-symbols">Symbols</Label>
                <Input id="sweep-symbols" value={sweepSymbols} onChange={(event) => setSweepSymbols(event.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="sweep-start">Start</Label>
                <Input id="sweep-start" type="date" value={sweepStart} onChange={(event) => setSweepStart(event.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="sweep-end">End</Label>
                <Input id="sweep-end" type="date" value={sweepEnd} onChange={(event) => setSweepEnd(event.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="sweep-max">Max</Label>
                <Input id="sweep-max" value={sweepMaxVariants} onChange={(event) => setSweepMaxVariants(event.target.value)} />
              </div>
            </div>
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_160px]">
              <div className="space-y-2">
                <Label htmlFor="sweep-grid">Parameter Grid JSON</Label>
                <Textarea
                  id="sweep-grid"
                  value={sweepGrid}
                  onChange={(event) => setSweepGrid(event.target.value)}
                  className="min-h-20 font-mono text-xs"
                />
              </div>
              <div className="flex items-end">
                <Button onClick={() => runSweep.mutate()} disabled={runSweep.isPending} className="w-full">
                  {runSweep.isPending ? "Starting" : "Run Sweep"}
                </Button>
              </div>
            </div>

            {selectedSweep ? (
              <div className="space-y-3 rounded-md border border-border/60 p-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="font-medium">#{selectedSweep.id} {selectedSweep.name}</div>
                    <div className="mt-1 text-xs text-muted-foreground">
                      {selectedSweep.strategy} | {selectedSweep.symbols.join(", ")} | {selectedSweep.startDate} to {selectedSweep.endDate}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={selectedSweepStatus === "completed" ? "default" : selectedSweepStatus === "failed" ? "destructive" : "secondary"}>
                      {selectedSweepStatus}
                    </Badge>
                    {selectedSweepRunning ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={cancelSweep.isPending || selectedSweepStatus === "cancel_requested"}
                        onClick={() => cancelSweep.mutate(selectedSweep.id)}
                      >
                        Cancel
                      </Button>
                    ) : null}
                  </div>
                </div>
                <div className="grid gap-3 text-sm md:grid-cols-4">
                  <div className="rounded-md border border-border/60 px-3 py-2">
                    <div className="text-xs text-muted-foreground">Progress</div>
                    <div className="font-medium">{selectedSweep.job?.completedVariants ?? selectedSweep.completedVariants}/{selectedSweep.job?.totalVariants ?? selectedSweep.totalVariants}</div>
                  </div>
                  <div className="rounded-md border border-border/60 px-3 py-2">
                    <div className="text-xs text-muted-foreground">Phase</div>
                    <div className="font-medium">{selectedSweep.job?.currentPhase ?? selectedSweep.status}</div>
                  </div>
                  <div className="rounded-md border border-border/60 px-3 py-2">
                    <div className="text-xs text-muted-foreground">Variant</div>
                    <div className="font-medium">{selectedSweep.job?.currentVariantIndex ?? "--"}</div>
                  </div>
                  <div className="rounded-md border border-border/60 px-3 py-2">
                    <div className="text-xs text-muted-foreground">Paper Candidates</div>
                    <div className="font-medium">{(selectedSweep.variants ?? []).filter((variant) => variant.promotionDecision === "paper_candidate").length}</div>
                  </div>
                </div>
                {selectedSweep.job?.failureReason || selectedSweep.status === "failed" ? (
                  <div className="rounded-md border border-destructive/40 px-3 py-2 text-sm text-destructive">
                    {selectedSweep.job?.failureReason ?? "Sweep failed."}
                  </div>
                ) : null}
                {selectedSweepVariants.length ? (
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Variant</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead>Rank</TableHead>
                          <TableHead>Trades</TableHead>
                          <TableHead>PF</TableHead>
                          <TableHead>Expectancy</TableHead>
                          <TableHead>Reason</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {selectedSweepVariants.map((variant) => (
                          <TableRow key={variant.id}>
                            <TableCell>#{variant.variantIndex}</TableCell>
                            <TableCell><StatusBadge status={variant.promotionDecision} /></TableCell>
                            <TableCell>{variant.rank == null ? "--" : formatNumber(variant.rank, 2)}</TableCell>
                            <TableCell>{variant.aggregateMetrics?.totalTrades ?? "--"}</TableCell>
                            <TableCell>{variant.aggregateMetrics ? formatNumber(variant.aggregateMetrics.profitFactor, 2) : "--"}</TableCell>
                            <TableCell>{variant.aggregateMetrics ? formatCurrency(variant.aggregateMetrics.expectancy) : "--"}</TableCell>
                            <TableCell className="max-w-[320px] truncate text-xs text-muted-foreground">
                              {variant.failureReasons[0] ?? "passed configured gates"}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                ) : (
                  <div className="rounded-md border border-border/60 px-3 py-3 text-sm text-muted-foreground">
                    Waiting for variant evidence.
                  </div>
                )}
                {sweepHistoryQuery.data?.length ? (
                  <div className="flex flex-wrap gap-2">
                    {sweepHistoryQuery.data.slice(0, 5).map((sweep) => (
                      <Button
                        key={sweep.id}
                        size="sm"
                        variant={sweep.id === selectedSweep.id ? "default" : "outline"}
                        onClick={() => setSelectedSweepId(sweep.id)}
                      >
                        #{sweep.id}
                      </Button>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="rounded-md border border-border/60 px-3 py-3 text-sm text-muted-foreground">
                No sweeps have been run yet.
              </div>
            )}
          </CardContent>
        </Card>

        <div className="grid gap-6 xl:grid-cols-[420px_minmax(0,1fr)]">
          <Card className="border-border/60 bg-card/70">
            <CardHeader>
              <CardTitle>Backtest Config</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="symbols">Symbols</Label>
                <Textarea
                  id="symbols"
                  value={symbols}
                  onChange={(event) => setSymbols(event.target.value)}
                  className="min-h-24"
                />
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="startDate">Start Date</Label>
                  <Input id="startDate" type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="endDate">End Date</Label>
                  <Input id="endDate" type="date" value={endDate} onChange={(event) => setEndDate(event.target.value)} />
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="slippagePct">Slippage %</Label>
                  <Input id="slippagePct" value={slippagePct} onChange={(event) => setSlippagePct(event.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="mlThreshold">ML Threshold</Label>
                  <Input id="mlThreshold" value={mlThreshold} onChange={(event) => setMlThreshold(event.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="minSignalStrength">Min Signal</Label>
                  <Input id="minSignalStrength" value={minSignalStrength} onChange={(event) => setMinSignalStrength(event.target.value)} />
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="commissionPerTrade">Commission</Label>
                  <Input id="commissionPerTrade" value={commissionPerTrade} onChange={(event) => setCommissionPerTrade(event.target.value)} />
                </div>
                <div className="flex items-center justify-between gap-3 rounded-md border border-border/60 px-3 py-2">
                  <Label htmlFor="excludeHighVolatilityRegimes">Skip High Volatility</Label>
                  <Checkbox
                    id="excludeHighVolatilityRegimes"
                    checked={excludeHighVolatilityRegimes}
                    onCheckedChange={(checked) => setExcludeHighVolatilityRegimes(checked === true)}
                  />
                </div>
                <div className="flex items-center justify-between gap-3 rounded-md border border-border/60 px-3 py-2 md:col-span-2">
                  <Label htmlFor="excludeBearishRegimes">Skip Bearish Regimes</Label>
                  <Checkbox
                    id="excludeBearishRegimes"
                    checked={excludeBearishRegimes}
                    onCheckedChange={(checked) => setExcludeBearishRegimes(checked === true)}
                  />
                </div>
                <div className="flex items-center justify-between gap-3 rounded-md border border-border/60 px-3 py-2 md:col-span-2">
                  <Label htmlFor="requireBullishNormalRegime">Bullish Normal Only</Label>
                  <Checkbox
                    id="requireBullishNormalRegime"
                    checked={requireBullishNormalRegime}
                    onCheckedChange={(checked) => setRequireBullishNormalRegime(checked === true)}
                  />
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="initialCapital">Initial Capital</Label>
                  <Input id="initialCapital" value={initialCapital} onChange={(event) => setInitialCapital(event.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="maxOpenTrades">Max Open Trades</Label>
                  <Input id="maxOpenTrades" value={maxOpenTrades} onChange={(event) => setMaxOpenTrades(event.target.value)} />
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="stopLossPct">Stop Loss %</Label>
                  <Input id="stopLossPct" value={stopLossPct} onChange={(event) => setStopLossPct(event.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="takeProfitPct">Take Profit %</Label>
                  <Input id="takeProfitPct" value={takeProfitPct} onChange={(event) => setTakeProfitPct(event.target.value)} />
                </div>
              </div>

              {/* ATR dynamic exits */}
              <div className="space-y-3 rounded-md border border-border/60 p-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <Label htmlFor="useAtrExits" className="text-sm">ATR Dynamic Exits</Label>
                    <p className="text-[11px] text-muted-foreground">Stop/TP adapt to actual volatility</p>
                  </div>
                  <Checkbox id="useAtrExits" checked={useAtrExits} onCheckedChange={(v) => setUseAtrExits(v === true)} />
                </div>
                {useAtrExits && (
                  <div className="grid gap-3 md:grid-cols-3">
                    <div className="space-y-2">
                      <Label htmlFor="atrLookback">ATR Lookback</Label>
                      <Input id="atrLookback" value={atrLookback} onChange={(e) => setAtrLookback(e.target.value)} />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="atrStopMultiplier">Stop × ATR</Label>
                      <Input id="atrStopMultiplier" value={atrStopMultiplier} onChange={(e) => setAtrStopMultiplier(e.target.value)} />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="atrTpMultiplier">TP × ATR</Label>
                      <Input id="atrTpMultiplier" value={atrTpMultiplier} onChange={(e) => setAtrTpMultiplier(e.target.value)} />
                    </div>
                  </div>
                )}
                <div className="flex items-center justify-between gap-3 pt-1">
                  <div>
                    <Label htmlFor="purposeDataCollection" className="text-sm">Data Collection Mode</Label>
                    <p className="text-[11px] text-muted-foreground">Loosen gates to generate more training rows</p>
                  </div>
                  <Checkbox id="purposeDataCollection" checked={purposeDataCollection} onCheckedChange={(v) => setPurposeDataCollection(v === true)} />
                </div>
              </div>

              <div className="space-y-3 rounded-md border border-border/60 p-3">
                <div className="flex items-center justify-between gap-3">
                  <Label htmlFor="marketHoursOnly">Market Hours</Label>
                  <Checkbox
                    id="marketHoursOnly"
                    checked={marketHoursOnly}
                    onCheckedChange={(checked) => setMarketHoursOnly(checked === true)}
                  />
                </div>
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="avoidOpenCloseMinutes">Open/Close Buffer</Label>
                    <Input
                      id="avoidOpenCloseMinutes"
                      value={avoidOpenCloseMinutes}
                      onChange={(event) => setAvoidOpenCloseMinutes(event.target.value)}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="volumeSlippageFactor">Impact Slippage</Label>
                    <Input
                      id="volumeSlippageFactor"
                      value={volumeSlippageFactor}
                      onChange={(event) => setVolumeSlippageFactor(event.target.value)}
                    />
                  </div>
                </div>
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="minBarDollarVolume">Min Bar $ Volume</Label>
                    <Input
                      id="minBarDollarVolume"
                      value={minBarDollarVolume}
                      onChange={(event) => setMinBarDollarVolume(event.target.value)}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="minAverageDailyDollarVolume">Min Avg Daily $ Volume</Label>
                    <Input
                      id="minAverageDailyDollarVolume"
                      value={minAverageDailyDollarVolume}
                      onChange={(event) => setMinAverageDailyDollarVolume(event.target.value)}
                    />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="maxParticipationPct">Max Participation %</Label>
                  <Input
                    id="maxParticipationPct"
                    value={maxParticipationPct}
                    onChange={(event) => setMaxParticipationPct(event.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label>Strategies</Label>
                <div className="grid gap-3 md:grid-cols-2">
                  {STRATEGY_OPTIONS.map((strategy) => (
                    <label key={strategy} className="flex items-center gap-3 rounded-md border border-border/60 px-3 py-2 text-sm">
                      <Checkbox
                        checked={strategies[strategy]}
                        onCheckedChange={(checked) =>
                          setStrategies((current) => ({
                            ...current,
                            [strategy]: checked === true,
                          }))
                        }
                      />
                      <span>{strategy}</span>
                    </label>
                  ))}
                </div>
                <div className="flex items-center justify-between gap-3 rounded-md border border-border/60 px-3 py-2">
                  <div>
                    <Label htmlFor="meanReversionOnlyRanging" className="text-sm">Mean Rev. → Ranging Only</Label>
                    <p className="text-[11px] text-muted-foreground">Gate mean reversion to ranging regime</p>
                  </div>
                  <Checkbox
                    id="meanReversionOnlyRanging"
                    checked={meanReversionOnlyRanging}
                    onCheckedChange={(checked) => setMeanReversionOnlyRanging(checked === true)}
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-3">
                <Button onClick={() => runBacktest.mutate()} disabled={runBacktest.isPending}>
                  Run Backtest
                </Button>
                <Button variant="outline" onClick={() => runWalkForward.mutate()} disabled={runWalkForward.isPending}>
                  Run Walk-Forward
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => generateTrainingData.mutate()}
                  disabled={generateTrainingData.isPending || !latestBacktestQuery.data?.run?.id}
                >
                  Generate Training Data
                </Button>
              </div>
            </CardContent>
          </Card>

          <div className="space-y-6">
            <div className="grid gap-4 md:grid-cols-2">
              {[backtestStatusQuery.data, walkForwardStatusQuery.data].map((status, index) => (
                <Card key={index} className="border-border/60 bg-card/70">
                  <CardHeader>
                    <CardTitle>{index === 0 ? "Backtest Status" : "Walk-Forward Status"}</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2 text-sm">
                    <div className="flex items-center gap-2">
                      <Badge variant={status?.status === "completed" ? "default" : status?.status === "failed" ? "destructive" : "secondary"}>
                        {status?.status ?? "idle"}
                      </Badge>
                      {status?.progress?.message ? <span className="text-muted-foreground">{status.progress.message}</span> : null}
                    </div>
                    <div className="text-muted-foreground">
                      Progress: {formatNumber(status?.progress?.progressPct ?? 0, 1)}%
                    </div>
                    <div className="text-muted-foreground">
                      Trades generated: {status?.progress?.tradesGenerated ?? 0}
                    </div>
                    <div className="text-muted-foreground">
                      Current symbol: {status?.progress?.currentSymbol ?? "--"}
                    </div>
                    <div className="text-muted-foreground">
                      Current date: {status?.progress?.currentDate ?? "--"}
                    </div>
                    {status?.errorMessage ? (
                      <div className="text-sm text-red-400">{status.errorMessage}</div>
                    ) : null}
                  </CardContent>
                </Card>
              ))}
            </div>

            <div className="grid gap-4 lg:grid-cols-5">
              <MetricCard label="Trades" value={String(latestBacktest?.summary.totalTrades ?? 0)} />
              <MetricCard label="Net P&L" value={formatCurrency(latestBacktest?.summary.totalNetPnL)} />
              <MetricCard label="Win Rate" value={formatPct(latestBacktest?.summary.winRate)} />
              <MetricCard label="Profit Factor" value={formatNumber(latestBacktest?.summary.profitFactor, 2)} />
              <MetricCard label="Max Drawdown" value={formatCurrency(latestBacktest?.summary.maxDrawdown)} />
            </div>

            <div className="grid gap-6 xl:grid-cols-2">
              <Card className="border-border/60 bg-card/70">
                <CardHeader>
                  <CardTitle>Equity Curve</CardTitle>
                </CardHeader>
                <CardContent className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={latestBacktest?.equityCurve ?? []}>
                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border) / 0.3)" />
                      <XAxis dataKey="timestamp" hide />
                      <YAxis tickFormatter={(value) => `$${Math.round(value / 1000)}k`} />
                      <Tooltip formatter={(value: number) => formatCurrency(value)} />
                      <Line type="monotone" dataKey="equity" stroke="hsl(var(--primary))" dot={false} strokeWidth={2} />
                    </LineChart>
                  </ResponsiveContainer>
                </CardContent>
              </Card>

              <Card className="border-border/60 bg-card/70">
                <CardHeader>
                  <CardTitle>Monthly P&amp;L</CardTitle>
                </CardHeader>
                <CardContent className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={monthlyRows}>
                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border) / 0.3)" />
                      <XAxis dataKey="month" />
                      <YAxis tickFormatter={(value) => `$${Math.round(value)}`} />
                      <Tooltip formatter={(value: number) => formatCurrency(value)} />
                      <Bar dataKey="totalNetPnL" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </CardContent>
              </Card>
            </div>

            <div className="grid gap-6 xl:grid-cols-2">
              <Card className="border-border/60 bg-card/70">
                <CardHeader>
                  <CardTitle>Strategy Breakdown</CardTitle>
                </CardHeader>
                <CardContent>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Strategy</TableHead>
                        <TableHead>Trades</TableHead>
                        <TableHead>Win Rate</TableHead>
                        <TableHead>Net P&amp;L</TableHead>
                        <TableHead>Expectancy</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {latestBacktest ? Object.entries(latestBacktest.summary.byStrategy).map(([strategy, row]) => (
                        <TableRow key={strategy}>
                          <TableCell>{strategy}</TableCell>
                          <TableCell>{row.tradeCount}</TableCell>
                          <TableCell>{formatPct(row.winRate)}</TableCell>
                          <TableCell>{formatCurrency(row.totalNetPnL)}</TableCell>
                          <TableCell>{formatCurrency(row.expectancy)}</TableCell>
                        </TableRow>
                      )) : null}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>

              <Card className="border-border/60 bg-card/70">
                <CardHeader>
                  <CardTitle>Strategy × Regime</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                  {regimeRows.length === 0 ? (
                    <div className="text-sm text-muted-foreground">Run a backtest to populate regime performance.</div>
                  ) : (
                    regimeRows.map(([regime, row]) => (
                      <div key={regime} className="flex items-center justify-between rounded-md border border-border/50 px-3 py-2 text-sm">
                        <span className="max-w-[60%] truncate">{regime}</span>
                        <div className="flex items-center gap-4">
                          <span>{row.tradeCount} trades</span>
                          <span>{formatPct(row.winRate)}</span>
                          <span>{formatCurrency(row.totalNetPnL)}</span>
                        </div>
                      </div>
                    ))
                  )}
                </CardContent>
              </Card>
            </div>

            <div className="grid gap-6 xl:grid-cols-[1.4fr_minmax(0,1fr)]">
              <Card className="border-border/60 bg-card/70">
                <CardHeader>
                  <CardTitle>Walk-Forward Report</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid gap-4 md:grid-cols-4">
                    <MetricCard compact label="Positive Folds" value={`${latestWalkForward?.consistency.positiveFolds ?? 0}/${latestWalkForward?.consistency.totalFolds ?? 0}`} />
                    <MetricCard compact label="Avg Expectancy" value={formatCurrency(latestWalkForward?.consistency.avgTestExpectancy)} />
                    <MetricCard compact label="Best Fold" value={formatCurrency(latestWalkForward?.consistency.bestFoldPnL)} />
                    <MetricCard compact label="Worst Fold" value={formatCurrency(latestWalkForward?.consistency.worstFoldPnL)} />
                  </div>

                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Fold</TableHead>
                        <TableHead>Train Window</TableHead>
                        <TableHead>Test Window</TableHead>
                        <TableHead>Trades</TableHead>
                        <TableHead>Model</TableHead>
                        <TableHead>AUC</TableHead>
                        <TableHead>Net P&amp;L</TableHead>
                        <TableHead>Expectancy</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {latestWalkForward?.folds.map((fold) => (
                        <TableRow key={fold.foldNumber} className={fold.testResult.summary.totalTrades < 5 ? "opacity-50" : ""}>
                          <TableCell>{fold.foldNumber}</TableCell>
                          <TableCell>{fold.trainStart} to {fold.trainEnd}</TableCell>
                          <TableCell>{fold.testStart} to {fold.testEnd}</TableCell>
                          <TableCell>
                            {fold.testResult.summary.totalTrades < 5 ? (
                              <span className="text-yellow-400">{fold.testResult.summary.totalTrades} ⚠</span>
                            ) : fold.testResult.summary.totalTrades}
                          </TableCell>
                          <TableCell>
                            <Badge variant={fold.foldModel.status === "trained" ? "default" : "secondary"}>
                              {fold.foldModel.status === "trained"
                                ? `${fold.foldModel.trainSampleCount}/${fold.foldModel.holdoutSampleCount}`
                                : "fallback"}
                            </Badge>
                          </TableCell>
                          <TableCell>{fold.foldModel.holdoutAuc == null ? "--" : formatNumber(fold.foldModel.holdoutAuc, 3)}</TableCell>
                          <TableCell>{formatCurrency(fold.testResult.summary.totalNetPnL)}</TableCell>
                          <TableCell>{formatCurrency(fold.testResult.summary.expectancy)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  {latestWalkForward && (() => {
                    const thinFolds = latestWalkForward.folds.filter((fold) => fold.testResult.summary.totalTrades < 5).length;
                    return thinFolds > 0 ? (
                      <div className="mt-2 rounded-md border border-yellow-600/40 bg-yellow-950/30 px-3 py-2 text-xs text-yellow-400">
                        ⚠ {thinFolds} of {latestWalkForward.folds.length} folds have fewer than 5 test trades — those fold results are unreliable.
                      </div>
                    ) : null;
                  })()}
                </CardContent>
              </Card>

              <Card className="border-border/60 bg-card/70">
                <CardHeader>
                  <CardTitle>Research Readiness</CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {readinessQuery.data?.weeksSinceLastProfitableWalkForward != null ? (
                    <div className={`rounded-md border px-3 py-2 text-sm ${
                      readinessQuery.data.weeksSinceLastProfitableWalkForward <= 4
                        ? "border-green-600/40 bg-green-950/30 text-green-400"
                        : readinessQuery.data.weeksSinceLastProfitableWalkForward <= 8
                          ? "border-yellow-600/40 bg-yellow-950/30 text-yellow-400"
                          : "border-red-600/40 bg-red-950/30 text-red-400"
                    }`}>
                      Last profitable walk-forward: {readinessQuery.data.weeksSinceLastProfitableWalkForward.toFixed(1)} weeks ago
                      {readinessQuery.data.lastProfitableWalkForwardAt ? ` (${readinessQuery.data.lastProfitableWalkForwardAt.slice(0, 10)})` : ""}
                    </div>
                  ) : (
                    <div className="rounded-md border border-border/50 px-3 py-2 text-sm text-muted-foreground">
                      No profitable walk-forward run on record yet.
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    <Badge variant={readinessQuery.data?.ready ? "default" : "destructive"}>
                      {readinessQuery.data?.ready ? "READY FOR HUMAN REVIEW" : "NOT READY FOR REVIEW"}
                    </Badge>
                  </div>
                  {readinessQuery.data?.gates.map((gate) => (
                    <div key={gate.name} className="rounded-md border border-border/50 px-3 py-2">
                      <div className="flex items-center justify-between gap-3">
                        <div className="text-sm font-medium">{gate.description}</div>
                        <Badge variant={gate.passed ? "default" : "destructive"}>
                          {gate.passed ? "Pass" : "Fail"}
                        </Badge>
                      </div>
                      <div className="mt-1 text-xs text-muted-foreground">
                        Current: {String(gate.current)} | Required: {String(gate.required)}
                      </div>
                    </div>
                  ))}
                  {readinessQuery.data?.recommendations.length ? (
                    <div className="space-y-2 pt-2 text-sm text-muted-foreground">
                      {readinessQuery.data.recommendations.map((item) => (
                        <div key={item}>{item}</div>
                      ))}
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            </div>

            {/* Symbol ranking, exit reason, entry hour breakdowns */}
            {latestBacktest && (
              <div className="grid gap-6 xl:grid-cols-3">
                <Card className="border-border/60 bg-card/70">
                  <CardHeader>
                    <CardTitle>Symbol Rankings</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Symbol</TableHead>
                          <TableHead>Trades</TableHead>
                          <TableHead>Win%</TableHead>
                          <TableHead>Net P&amp;L</TableHead>
                          <TableHead>PF</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {Object.entries(latestBacktest.summary.bySymbol ?? {}).slice(0, 20).map(([symbol, row]) => (
                          <TableRow key={symbol}>
                            <TableCell className="font-mono text-xs">{symbol}</TableCell>
                            <TableCell>{row.tradeCount}</TableCell>
                            <TableCell>{formatPct(row.winRate)}</TableCell>
                            <TableCell className={row.totalNetPnL >= 0 ? "text-green-400" : "text-red-400"}>{formatCurrency(row.totalNetPnL)}</TableCell>
                            <TableCell>{formatNumber(row.profitFactor, 2)}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </CardContent>
                </Card>

                <Card className="border-border/60 bg-card/70">
                  <CardHeader>
                    <CardTitle>Exit Reason Breakdown</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Exit</TableHead>
                          <TableHead>Trades</TableHead>
                          <TableHead>Win%</TableHead>
                          <TableHead>Net P&amp;L</TableHead>
                          <TableHead>Avg Hold</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {Object.entries(latestBacktest.summary.byExitReason ?? {}).map(([reason, row]) => (
                          <TableRow key={reason}>
                            <TableCell className="text-xs">{reason.replace(/_/g, " ")}</TableCell>
                            <TableCell>{row.tradeCount}</TableCell>
                            <TableCell>{formatPct(row.winRate)}</TableCell>
                            <TableCell className={row.totalNetPnL >= 0 ? "text-green-400" : "text-red-400"}>{formatCurrency(row.totalNetPnL)}</TableCell>
                            <TableCell>{row.avgHoldBars}b</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </CardContent>
                </Card>

                <Card className="border-border/60 bg-card/70">
                  <CardHeader>
                    <CardTitle>Entry Hour P&amp;L (UTC)</CardTitle>
                  </CardHeader>
                  <CardContent className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={Object.values(latestBacktest.summary.byHour ?? {}).sort((a, b) => a.hour - b.hour)}>
                        <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border) / 0.3)" />
                        <XAxis dataKey="hour" tickFormatter={(h) => `${h}:00`} />
                        <YAxis tickFormatter={(v) => `$${Math.round(v)}`} />
                        <Tooltip formatter={(value: number) => formatCurrency(value)} labelFormatter={(h) => `Hour ${h}:00 UTC`} />
                        <Bar dataKey="totalNetPnL" fill="hsl(var(--primary))" radius={[3, 3, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </CardContent>
                </Card>
              </div>
            )}

            {/* Kronos sidecar status */}
            <Card className="border-border/60 bg-card/70">
              <CardHeader>
                <CardTitle>Kronos Live Gate</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex flex-wrap items-center gap-3">
                  <Badge
                    variant="outline"
                    className={
                      kronosHealthQuery.data?.ok
                        ? "border-green-500/30 text-green-500"
                        : "border-red-500/30 text-red-500"
                    }
                  >
                    {kronosHealthQuery.data?.ok ? "Available" : "Unavailable"}
                  </Badge>
                  <Button variant="outline" size="sm" onClick={() => kronosHealthQuery.refetch()} disabled={kronosHealthQuery.isFetching}>
                    {kronosHealthQuery.isFetching ? "Checking..." : "Check Kronos"}
                  </Button>
                </div>
                <div className="grid gap-2 text-xs text-muted-foreground sm:grid-cols-2 lg:grid-cols-4">
                  <div>Model: <span className="font-mono text-foreground">{String(kronosHealthQuery.data?.model ?? "--")}</span></div>
                  <div>Tokenizer: <span className="font-mono text-foreground">{String(kronosHealthQuery.data?.tokenizer ?? "--")}</span></div>
                  <div>Device: <span className="font-mono text-foreground">{String(kronosHealthQuery.data?.device ?? "--")}</span></div>
                  <div>Mode: <span className="font-mono text-foreground">{kronosHealthQuery.data?.deterministic ? "deterministic" : "model"}</span></div>
                </div>
                {kronosHealthQuery.data?.load_error ? (
                  <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-500">
                    {String(kronosHealthQuery.data.load_error)}
                  </div>
                ) : null}
              </CardContent>
            </Card>

            {/* LightGBM Feature Importance Panel */}
            <Card className="border-border/60 bg-card/70">
              <CardHeader>
                <CardTitle>LightGBM Feature Importance</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex flex-wrap items-center gap-3">
                  <select
                    value={lgbmDataset}
                    onChange={(e) => setLgbmDataset(e.target.value)}
                    className="rounded-md border border-border/60 bg-background px-3 py-1.5 text-sm"
                  >
                    <option value="run37_42_unique">run37+42 unique</option>
                    <option value="run37">run37</option>
                    <option value="run42">run42</option>
                    <option value="nim_all_unique">nim_all_unique</option>
                  </select>
                  <Button variant="outline" size="sm" onClick={() => lgbmQuery.refetch()} disabled={lgbmQuery.isFetching}>
                    {lgbmQuery.isFetching ? "Running..." : "Evaluate LightGBM"}
                  </Button>
                  {lgbmQuery.data && (
                    <span className="text-xs text-muted-foreground">
                      LGB AUC: {(lgbmQuery.data.report.lightgbm as any)?.test_auc ?? "--"} | Heuristic AUC: {(lgbmQuery.data.report.heuristic_baseline as any)?.test_auc ?? "--"} | Rows: {lgbmQuery.data.report.rows as number}
                    </span>
                  )}
                </div>
                {lgbmQuery.data && Array.isArray((lgbmQuery.data.report.lightgbm as any)?.top_features) && (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Feature</TableHead>
                        <TableHead>Importance</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {((lgbmQuery.data.report.lightgbm as any).top_features as Array<{ feature: string; importance: number }>).map((f) => (
                        <TableRow key={f.feature}>
                          <TableCell className="font-mono text-xs">{f.feature}</TableCell>
                          <TableCell>{f.importance}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
                {lgbmQuery.isError && (
                  <div className="text-sm text-red-400">LightGBM sidecar not available. Ensure the Python venv is set up in server/ml/python-sidecar/.</div>
                )}
              </CardContent>
            </Card>

            <Card className="border-border/60 bg-card/70">
              <CardHeader>
                <CardTitle>Run History</CardTitle>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>ID</TableHead>
                      <TableHead>Kind</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Created</TableHead>
                      <TableHead>Completed</TableHead>
                      <TableHead>Training</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {historyQuery.data?.map((row) => (
                      <TableRow key={row.id}>
                        <TableCell>{row.id}</TableCell>
                        <TableCell>{row.kind}</TableCell>
                        <TableCell>{row.status}</TableCell>
                        <TableCell>{row.createdAt.replace("T", " ").slice(0, 16)}</TableCell>
                        <TableCell>{row.completedAt ? row.completedAt.replace("T", " ").slice(0, 16) : "--"}</TableCell>
                        <TableCell>{row.trainingGeneratedAt ? "generated" : "--"}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>
        </div>
      </main>
    </div>
  );
}

function MetricCard(props: { label: string; value: string; compact?: boolean }) {
  return (
    <Card className="border-border/60 bg-card/70">
      <CardContent className={props.compact ? "p-4" : "p-5"}>
        <div className="text-xs uppercase tracking-[0.18em] text-muted-foreground">{props.label}</div>
        <div className="mt-2 text-xl font-semibold">{props.value}</div>
      </CardContent>
    </Card>
  );
}

function MiniStat(props: { label: string; value: string }) {
  return (
    <div className="min-w-32 rounded-md border border-border/60 px-3 py-2">
      <div className="text-[10px] uppercase tracking-[0.18em] text-muted-foreground">{props.label}</div>
      <div className="mt-1 text-sm font-semibold">{props.value}</div>
    </div>
  );
}

function StatusBadge(props: { status: PromotionStatus }) {
  const variant =
    props.status === "paper_candidate" || props.status === "paper_active" || props.status === "live_candidate"
      ? "default"
      : props.status === "quarantined" || props.status === "rejected"
        ? "destructive"
        : "secondary";
  return (
    <Badge variant={variant}>
      {props.status.replace(/_/g, " ")}
    </Badge>
  );
}
