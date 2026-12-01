import type {
  BacktestResult,
  BacktestResultSummary,
  BacktestTrade,
  StrategyBacktestSummary,
  WalkForwardReport,
} from "../backtest/types";
import type { EventContextLabel, EventRiskLevel } from "./event-context";
import type { IbsTournamentBaselines } from "./ibs-tournament-baselines";

export type PromotionStatus =
  | "rejected"
  | "research_candidate"
  | "paper_candidate"
  | "paper_active"
  | "live_candidate"
  | "quarantined";

export interface PromotionGates {
  minTrades: number;
  minWinRate: number;
  minProfitFactor: number;
  minExpectancy: number;
  maxDrawdownPct: number;
  minPositiveFoldRatio: number;
  minPositiveFolds: number;
  maxPaperBacktestDriftPct?: number;
  rejectNegativeRiskOff?: boolean;
  maxMacroProfitConcentrationPct?: number;
  minMacroRegimeExpectancy?: number;
  minMacroRegimeProfitFactor?: number;
  requireAllowedMacroRegime?: boolean;
  minEarningsWindowExpectancy?: number;
  maxMajorEventDayLoss?: number;
  avoidEarningsWindow?: boolean;
  allowedEventRiskLevels?: EventRiskLevel[];
  maxCalibratedSlippageBps?: number;
  rejectStaticCostFallback?: boolean;
  requirePositiveExpectancyAfterCosts?: boolean;
}

export type MacroRegimeLabel = "risk_on" | "neutral" | "risk_off" | "unknown";

export interface MacroRegimePerformance {
  tradeCount: number;
  totalNetPnL: number;
  winRate: number;
  profitFactor: number;
  expectancy: number;
  profitContributionPct: number;
}

export interface StrategyTournamentEntry {
  strategy: string;
  promotionStatus: PromotionStatus;
  rankScore: number;
  totalTrades: number;
  winRate: number;
  profitFactor: number;
  expectancy: number;
  maxDrawdown: number;
  maxDrawdownPct: number;
  sharpeLikeScore: number;
  riskAdjustedMetricStatus?: "calendar_nav" | "unavailable";
  riskAdjustedMetricPeriods?: number;
  averageHoldBars: number;
  exposureTimePct: number;
  slippageAdjustedPnL: number;
  positiveWalkForwardFolds: number;
  totalWalkForwardFolds: number;
  paperVsBacktestDriftPct: number | null;
  executionCostModel: StrategyTournamentReport["executionCostModel"];
  bySymbol: BacktestResultSummary["bySymbol"];
  byRegime: BacktestResultSummary["byRegime"];
  byMacroRegime: Record<MacroRegimeLabel, MacroRegimePerformance>;
  allowedMacroRegimes: MacroRegimeLabel[];
  byEventContext: Record<EventContextLabel, MacroRegimePerformance>;
  byHour: BacktestResultSummary["byHour"];
  failureReasons: string[];
  decision: string;
}

export interface StrategyTournamentReport {
  generatedAt: string;
  gates: PromotionGates;
  executionCostModel: {
    requestedMode: string;
    mode: string;
    source: string;
    slippageBps: number | null;
    profileId: number | null;
    sampleSize: number | null;
    fallbackReason: string | null;
  };
  entries: StrategyTournamentEntry[];
  baselines?: Record<string, IbsTournamentBaselines & { beatsRiskAdjustedSpy: boolean }>;
  winner: StrategyTournamentEntry | null;
  notes: string[];
}

export const DEFAULT_PROMOTION_GATES: PromotionGates = {
  minTrades: 30,
  minWinRate: 0.48,
  minProfitFactor: 1.15,
  minExpectancy: 0.01,
  maxDrawdownPct: 0.12,
  minPositiveFoldRatio: 0.6,
  minPositiveFolds: 2,
  maxPaperBacktestDriftPct: 0.35,
  rejectNegativeRiskOff: false,
  requireAllowedMacroRegime: false,
};

function round(value: number, digits = 4): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

function strategyTrades(result: BacktestResult, strategy: string): BacktestTrade[] {
  return result.trades.filter((trade) => trade.strategy === strategy);
}

export function tradeMacroLookupKey(trade: Pick<BacktestTrade, "strategy" | "symbol" | "entryDate" | "exitDate" | "netPnL">): string {
  return [trade.strategy, trade.symbol, trade.entryDate, trade.exitDate, round(trade.netPnL, 4)].join("|");
}

function average(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function emptyMacroPerformance(): MacroRegimePerformance {
  return {
    tradeCount: 0,
    totalNetPnL: 0,
    winRate: 0,
    profitFactor: 0,
    expectancy: 0,
    profitContributionPct: 0,
  };
}

function summarizeTrades(trades: BacktestTrade[]): Omit<MacroRegimePerformance, "profitContributionPct"> {
  if (trades.length === 0) {
    return {
      tradeCount: 0,
      totalNetPnL: 0,
      winRate: 0,
      profitFactor: 0,
      expectancy: 0,
    };
  }
  const wins = trades.filter((trade) => trade.netPnL > 0);
  const losses = trades.filter((trade) => trade.netPnL < 0);
  const grossProfit = wins.reduce((sum, trade) => sum + trade.netPnL, 0);
  const grossLoss = Math.abs(losses.reduce((sum, trade) => sum + trade.netPnL, 0));
  const totalNetPnL = trades.reduce((sum, trade) => sum + trade.netPnL, 0);
  return {
    tradeCount: trades.length,
    totalNetPnL: round(totalNetPnL, 2),
    winRate: round(wins.length / trades.length, 4),
    profitFactor: grossLoss > 0 ? round(grossProfit / grossLoss, 4) : grossProfit > 0 ? 999 : 0,
    expectancy: round(totalNetPnL / trades.length, 4),
  };
}

function summarizeByMacroRegime(
  trades: BacktestTrade[],
  macroRegimeByTradeKey?: Record<string, MacroRegimeLabel>,
): Record<MacroRegimeLabel, MacroRegimePerformance> {
  const grouped: Record<MacroRegimeLabel, BacktestTrade[]> = {
    risk_on: [],
    neutral: [],
    risk_off: [],
    unknown: [],
  };
  for (const trade of trades) {
    const macroRegime = macroRegimeByTradeKey?.[tradeMacroLookupKey(trade)] ?? "unknown";
    grouped[macroRegime]?.push(trade);
  }

  const positiveProfit = Object.values(grouped).reduce(
    (sum, bucket) => sum + Math.max(0, bucket.reduce((bucketSum, trade) => bucketSum + trade.netPnL, 0)),
    0,
  );
  return {
    risk_on: {
      ...emptyMacroPerformance(),
      ...summarizeTrades(grouped.risk_on),
      profitContributionPct: positiveProfit > 0
        ? round(Math.max(0, grouped.risk_on.reduce((sum, trade) => sum + trade.netPnL, 0)) / positiveProfit, 4)
        : 0,
    },
    neutral: {
      ...emptyMacroPerformance(),
      ...summarizeTrades(grouped.neutral),
      profitContributionPct: positiveProfit > 0
        ? round(Math.max(0, grouped.neutral.reduce((sum, trade) => sum + trade.netPnL, 0)) / positiveProfit, 4)
        : 0,
    },
    risk_off: {
      ...emptyMacroPerformance(),
      ...summarizeTrades(grouped.risk_off),
      profitContributionPct: positiveProfit > 0
        ? round(Math.max(0, grouped.risk_off.reduce((sum, trade) => sum + trade.netPnL, 0)) / positiveProfit, 4)
        : 0,
    },
    unknown: {
      ...emptyMacroPerformance(),
      ...summarizeTrades(grouped.unknown),
      profitContributionPct: positiveProfit > 0
        ? round(Math.max(0, grouped.unknown.reduce((sum, trade) => sum + trade.netPnL, 0)) / positiveProfit, 4)
        : 0,
    },
  };
}

function summarizeByEventContext(
  trades: BacktestTrade[],
  eventContextByTradeKey?: Record<string, EventContextLabel[]>,
): Record<EventContextLabel, MacroRegimePerformance> {
  const labels: EventContextLabel[] = [
    "earnings_window",
    "non_earnings_window",
    "pre_earnings",
    "post_earnings",
    "none",
    "macro_event_day",
    "normal_day",
    "risk_low",
    "risk_medium",
    "risk_high",
    "risk_none",
  ];
  const grouped = Object.fromEntries(labels.map((label) => [label, [] as BacktestTrade[]])) as Record<EventContextLabel, BacktestTrade[]>;
  for (const trade of trades) {
    const tradeLabels = eventContextByTradeKey?.[tradeMacroLookupKey(trade)] ?? ["non_earnings_window", "normal_day", "risk_none", "none"];
    for (const label of tradeLabels) {
      grouped[label]?.push(trade);
    }
  }
  const positiveProfit = Math.max(0, trades.reduce((sum, trade) => sum + trade.netPnL, 0));
  return Object.fromEntries(labels.map((label) => {
    const bucket = grouped[label];
    const bucketProfit = bucket.reduce((sum, trade) => sum + trade.netPnL, 0);
    return [label, {
      ...emptyMacroPerformance(),
      ...summarizeTrades(bucket),
      profitContributionPct: positiveProfit > 0 ? round(Math.max(0, bucketProfit) / positiveProfit, 4) : 0,
    }];
  })) as Record<EventContextLabel, MacroRegimePerformance>;
}

function allowedMacroRegimes(
  byMacroRegime: Record<MacroRegimeLabel, MacroRegimePerformance>,
  gates: PromotionGates,
): MacroRegimeLabel[] {
  return (Object.keys(byMacroRegime) as MacroRegimeLabel[]).filter((regime) => {
    const metrics = byMacroRegime[regime];
    if (metrics.tradeCount === 0) return false;
    if (gates.minMacroRegimeExpectancy != null && metrics.expectancy < gates.minMacroRegimeExpectancy) return false;
    if (gates.minMacroRegimeProfitFactor != null && metrics.profitFactor < gates.minMacroRegimeProfitFactor) return false;
    return true;
  });
}

function computeExposureTimePct(trades: BacktestTrade[], result: BacktestResult): number {
  const startMs = new Date(result.config.startDate).getTime();
  const endMs = new Date(`${result.config.endDate}T23:59:59.999Z`).getTime();
  const spanMs = Math.max(1, endMs - startMs);
  const heldMs = trades.reduce((sum, trade) => {
    const entry = new Date(trade.entryDate).getTime();
    const exit = new Date(trade.exitDate).getTime();
    return sum + Math.max(0, exit - entry);
  }, 0);
  return round(Math.min(1, heldMs / spanMs), 4);
}

function summarizeStrategyDrawdown(result: BacktestResult, trades: BacktestTrade[]): { maxDrawdown: number; maxDrawdownPct: number } {
  let equity = result.config.initialCapital;
  let highWater = equity;
  let maxDrawdown = 0;
  let maxDrawdownPct = 0;
  for (const trade of [...trades].sort((a, b) => a.exitDate.localeCompare(b.exitDate))) {
    equity += trade.netPnL;
    highWater = Math.max(highWater, equity);
    const drawdown = Math.max(0, highWater - equity);
    maxDrawdown = Math.max(maxDrawdown, drawdown);
    maxDrawdownPct = Math.max(maxDrawdownPct, highWater > 0 ? drawdown / highWater : 0);
  }
  return { maxDrawdown: round(maxDrawdown, 2), maxDrawdownPct: round(maxDrawdownPct, 4) };
}

function strategyCalendarSharpe(
  result: BacktestResult,
  strategy: string,
): { score: number; comparable: boolean; periods: number } {
  const raw = result.strategyEquityCurves?.[strategy] ?? [];
  const byDay = new Map<string, number>();
  for (const point of raw) {
    const day = point.timestamp.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(point.equity) || point.equity <= 0) continue;
    byDay.set(day, point.equity);
  }
  const points = Array.from(byDay.entries()).sort(([left], [right]) => left.localeCompare(right));
  const coversDeclaredRange = points.length >= 3 && points[0]![0] <= result.config.startDate && points.at(-1)![0] >= result.config.endDate;
  if (!coversDeclaredRange) return { score: 0, comparable: false, periods: Math.max(0, points.length - 1) };

  const returns: number[] = [];
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1]![1];
    const current = points[index]![1];
    returns.push(current / previous - 1);
  }
  if (returns.length < 2) return { score: 0, comparable: false, periods: returns.length };
  const mean = average(returns);
  const variance = returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (returns.length - 1);
  const stdDev = Math.sqrt(Math.max(variance, 0));
  const score = stdDev > 0 ? round(mean / stdDev * Math.sqrt(252), 4) : 0;
  return { score, comparable: true, periods: returns.length };
}

function countPositiveFolds(walkForwardReport: WalkForwardReport | null, strategy: string): { positive: number; total: number } {
  if (!walkForwardReport) return { positive: 0, total: 0 };
  const foldPnls = walkForwardReport.folds.map((fold) =>
    fold.testTrades
      .filter((trade) => trade.strategy === strategy)
      .reduce((sum, trade) => sum + trade.netPnL, 0),
  );
  return {
    positive: foldPnls.filter((value) => value > 0).length,
    total: foldPnls.length,
  };
}

function scoreEntry(params: {
  summary: StrategyBacktestSummary;
  maxDrawdownPct: number;
  sharpeLikeScore: number;
  positiveFoldRatio: number;
  paperVsBacktestDriftPct: number | null;
}): number {
  const driftPenalty = params.paperVsBacktestDriftPct == null ? 0 : Math.min(2, Math.abs(params.paperVsBacktestDriftPct));
  return round(
    params.summary.expectancy * 0.35 +
      params.summary.profitFactor * 0.25 +
      params.summary.winRate * 0.15 +
      params.sharpeLikeScore * 0.1 +
      params.positiveFoldRatio * 0.15 -
      params.maxDrawdownPct * 2 -
      driftPenalty,
    4,
  );
}

export function evaluatePromotion(params: {
  summary: StrategyBacktestSummary;
  maxDrawdownPct: number;
  positiveFolds: number;
  totalFolds: number;
  gates?: Partial<PromotionGates>;
  paperVsBacktestDriftPct?: number | null;
  quarantined?: boolean;
  byMacroRegime?: Record<MacroRegimeLabel, MacroRegimePerformance>;
  allowedMacroRegimes?: MacroRegimeLabel[];
  byEventContext?: Record<EventContextLabel, MacroRegimePerformance>;
  executionCostModel?: StrategyTournamentReport["executionCostModel"];
  tournamentBaseline?: IbsTournamentBaselines & { beatsRiskAdjustedSpy: boolean };
  requireTournamentBaseline?: boolean;
  riskAdjustedMetricComparable?: boolean;
}): { status: PromotionStatus; failureReasons: string[]; decision: string } {
  const gates = { ...DEFAULT_PROMOTION_GATES, ...params.gates };
  if (params.quarantined) {
    return {
      status: "quarantined",
      failureReasons: ["Strategy is quarantined by operator or health monitor."],
      decision: "Do not promote because the strategy is quarantined.",
    };
  }

  const failures: string[] = [];
  if (params.riskAdjustedMetricComparable === false) {
    failures.push("calendar-aligned per-strategy marked-to-market NAV is missing; risk-adjusted comparison is unavailable");
  }
  if (params.summary.tradeCount < gates.minTrades) {
    failures.push(`sample size ${params.summary.tradeCount} < ${gates.minTrades}`);
  }
  if (params.summary.winRate < gates.minWinRate) {
    failures.push(`win rate ${params.summary.winRate} < ${gates.minWinRate}`);
  }
  if (params.summary.profitFactor < gates.minProfitFactor) {
    failures.push(`profit factor ${params.summary.profitFactor} < ${gates.minProfitFactor}`);
  }
  if (params.summary.expectancy < gates.minExpectancy) {
    failures.push(`expectancy ${params.summary.expectancy} < ${gates.minExpectancy}`);
  }
  if (params.maxDrawdownPct > gates.maxDrawdownPct) {
    failures.push(`max drawdown ${params.maxDrawdownPct} > ${gates.maxDrawdownPct}`);
  }
  if (params.totalFolds > 0) {
    const positiveFoldRatio = params.positiveFolds / params.totalFolds;
    if (params.positiveFolds < gates.minPositiveFolds) {
      failures.push(`positive folds ${params.positiveFolds} < ${gates.minPositiveFolds}`);
    }
    if (positiveFoldRatio < gates.minPositiveFoldRatio) {
      failures.push(`positive fold ratio ${round(positiveFoldRatio, 4)} < ${gates.minPositiveFoldRatio}`);
    }
  } else {
    failures.push("walk-forward evidence is missing; at least one out-of-sample fold is required");
  }
  if (
    params.paperVsBacktestDriftPct != null &&
    gates.maxPaperBacktestDriftPct != null &&
    Math.abs(params.paperVsBacktestDriftPct) > gates.maxPaperBacktestDriftPct
  ) {
    failures.push(`paper-vs-backtest drift ${round(params.paperVsBacktestDriftPct, 4)} > ${gates.maxPaperBacktestDriftPct}`);
  }
  if (gates.rejectNegativeRiskOff && (params.byMacroRegime?.risk_off.totalNetPnL ?? 0) < 0) {
    failures.push(`risk_off macro regime P&L ${params.byMacroRegime!.risk_off.totalNetPnL} < 0`);
  }
  if (gates.maxMacroProfitConcentrationPct != null && params.byMacroRegime) {
    const highest = Math.max(...Object.values(params.byMacroRegime).map((metrics) => metrics.profitContributionPct));
    if (highest > gates.maxMacroProfitConcentrationPct) {
      failures.push(`macro profit concentration ${round(highest, 4)} > ${gates.maxMacroProfitConcentrationPct}`);
    }
  }
  if (gates.requireAllowedMacroRegime && (params.allowedMacroRegimes?.length ?? 0) === 0) {
    failures.push("no macro regime passed configured expectancy/profit-factor gates");
  }
  const earningsWindow = params.byEventContext?.earnings_window;
  if (gates.avoidEarningsWindow && (earningsWindow?.tradeCount ?? 0) > 0) {
    failures.push(`earnings window trades ${earningsWindow!.tradeCount} > 0`);
  }
  if (
    gates.minEarningsWindowExpectancy != null &&
    (earningsWindow?.tradeCount ?? 0) > 0 &&
    (earningsWindow?.expectancy ?? 0) < gates.minEarningsWindowExpectancy
  ) {
    failures.push(`earnings-window expectancy ${earningsWindow!.expectancy} < ${gates.minEarningsWindowExpectancy}`);
  }
  const macroEventDay = params.byEventContext?.macro_event_day;
  if (
    gates.maxMajorEventDayLoss != null &&
    (macroEventDay?.totalNetPnL ?? 0) < -Math.abs(gates.maxMajorEventDayLoss)
  ) {
    failures.push(`major-event-day P&L ${macroEventDay!.totalNetPnL} < -${Math.abs(gates.maxMajorEventDayLoss)}`);
  }
  if (gates.allowedEventRiskLevels?.length && params.byEventContext) {
    const allowed = new Set(gates.allowedEventRiskLevels);
    for (const level of ["low", "medium", "high"] as EventRiskLevel[]) {
      if (!allowed.has(level) && params.byEventContext[`risk_${level}` as EventContextLabel].tradeCount > 0) {
        failures.push(`event risk level ${level} is not allowed`);
      }
    }
  }
  if (
    gates.maxCalibratedSlippageBps != null &&
    params.executionCostModel?.requestedMode === "paper_calibrated" &&
    params.executionCostModel.slippageBps != null &&
    params.executionCostModel.slippageBps > gates.maxCalibratedSlippageBps
  ) {
    failures.push(`paper-calibrated slippage ${params.executionCostModel.slippageBps} bps > ${gates.maxCalibratedSlippageBps} bps`);
  }
  if (gates.rejectStaticCostFallback && params.executionCostModel?.fallbackReason) {
    failures.push(`execution cost model fell back to static costs: ${params.executionCostModel.fallbackReason}`);
  }
  if (gates.requirePositiveExpectancyAfterCosts && params.summary.expectancy <= 0) {
    failures.push(`post-cost expectancy ${params.summary.expectancy} <= 0`);
  }
  if (params.requireTournamentBaseline && !params.tournamentBaseline) {
    failures.push("required buy-and-hold and matched-random tournament baselines are missing");
  }
  if (params.tournamentBaseline) {
    if (!params.tournamentBaseline.beatsRiskAdjustedSpy) {
      failures.push("strategy does not beat the SPY buy-and-hold baseline on Sharpe ratio");
    }
    if (!params.tournamentBaseline.randomEntry.strategyBeatsP95) {
      failures.push(`strategy profit factor ${params.tournamentBaseline.randomEntry.strategyProfitFactor} does not exceed random-entry p95 ${params.tournamentBaseline.randomEntry.p95ProfitFactor}`);
    }
  }

  if (failures.length > 0) {
    return {
      status: "rejected",
      failureReasons: failures,
      decision: `Do not promote because ${failures.join("; ")}.`,
    };
  }
  return {
    status: "paper_candidate",
    failureReasons: [],
    decision: "Eligible for paper candidate because all configured research and walk-forward gates passed.",
  };
}

export function buildStrategyTournamentReport(params: {
  backtestResult: BacktestResult;
  walkForwardReport?: WalkForwardReport | null;
  gates?: Partial<PromotionGates>;
  paperDriftByStrategy?: Record<string, number>;
  quarantinedStrategies?: string[];
  macroRegimeByTradeKey?: Record<string, MacroRegimeLabel>;
  eventContextByTradeKey?: Record<string, EventContextLabel[]>;
  baselinesByStrategy?: Record<string, IbsTournamentBaselines>;
  requireTournamentBaselines?: boolean;
  generatedAt?: string;
}): StrategyTournamentReport {
  const gates = { ...DEFAULT_PROMOTION_GATES, ...params.gates };
  const executionCostModel = {
    requestedMode: params.backtestResult.config.executionCostModelRequested ?? params.backtestResult.config.executionCostModel ?? "static",
    mode: params.backtestResult.config.executionCostModel ?? "static",
    source: params.backtestResult.config.executionCostModelSource ?? "static",
    slippageBps: params.backtestResult.config.executionCostSlippageBps ?? Math.round((params.backtestResult.config.slippagePct ?? 0) * 10_000),
    profileId: params.backtestResult.config.executionCostProfileId ?? null,
    sampleSize: params.backtestResult.config.executionCostSampleSize ?? null,
    fallbackReason: params.backtestResult.config.executionCostFallbackReason ?? null,
  };
  const strategyNames = Array.from(
    new Set([
      ...Object.keys(params.backtestResult.summary.byStrategy),
      ...params.backtestResult.config.strategies,
    ]),
  );
  const quarantined = new Set(params.quarantinedStrategies ?? []);
  const entries = strategyNames.map((strategy) => {
    const summary = params.backtestResult.summary.byStrategy[strategy] ?? {
      tradeCount: 0,
      winRate: 0,
      totalNetPnL: 0,
      expectancy: 0,
      profitFactor: 0,
    };
    const trades = strategyTrades(params.backtestResult, strategy);
    const drawdown = summarizeStrategyDrawdown(params.backtestResult, trades);
    const folds = countPositiveFolds(params.walkForwardReport ?? null, strategy);
    const positiveFoldRatio = folds.total > 0 ? folds.positive / folds.total : 0;
    const paperVsBacktestDriftPct = params.paperDriftByStrategy?.[strategy] ?? null;
    const byMacroRegime = summarizeByMacroRegime(trades, params.macroRegimeByTradeKey);
    const byEventContext = summarizeByEventContext(trades, params.eventContextByTradeKey);
    const allowedRegimes = allowedMacroRegimes(byMacroRegime, gates);
    const riskAdjusted = strategyCalendarSharpe(params.backtestResult, strategy);
    const sharpeLikeScore = riskAdjusted.score;
    const rawBaseline = params.baselinesByStrategy?.[strategy];
    const tournamentBaseline = rawBaseline
      ? {
        ...rawBaseline,
        beatsRiskAdjustedSpy: riskAdjusted.comparable && (
          sharpeLikeScore > rawBaseline.buyAndHoldSpy.sharpeRatio ||
          sharpeLikeScore > rawBaseline.buyAndHoldSpy.exposureAdjusted.sharpeRatio
        ),
      }
      : undefined;
    const promotion = evaluatePromotion({
      summary,
      maxDrawdownPct: drawdown.maxDrawdownPct,
      positiveFolds: folds.positive,
      totalFolds: folds.total,
      gates,
      paperVsBacktestDriftPct,
      quarantined: quarantined.has(strategy),
      byMacroRegime,
      allowedMacroRegimes: allowedRegimes,
      byEventContext,
      executionCostModel,
      tournamentBaseline,
      requireTournamentBaseline: params.requireTournamentBaselines === true,
      riskAdjustedMetricComparable: riskAdjusted.comparable,
    });
    return {
      strategy,
      promotionStatus: promotion.status,
      rankScore: scoreEntry({
        summary,
        maxDrawdownPct: drawdown.maxDrawdownPct,
        sharpeLikeScore,
        positiveFoldRatio,
        paperVsBacktestDriftPct,
      }),
      totalTrades: summary.tradeCount,
      winRate: summary.winRate,
      profitFactor: summary.profitFactor,
      expectancy: summary.expectancy,
      maxDrawdown: drawdown.maxDrawdown,
      maxDrawdownPct: drawdown.maxDrawdownPct,
      sharpeLikeScore,
      riskAdjustedMetricStatus: riskAdjusted.comparable ? "calendar_nav" : "unavailable",
      riskAdjustedMetricPeriods: riskAdjusted.periods,
      averageHoldBars: round(average(trades.map((trade) => trade.holdBars)), 2),
      exposureTimePct: computeExposureTimePct(trades, params.backtestResult),
      slippageAdjustedPnL: round(trades.reduce((sum, trade) => sum + trade.netPnL, 0), 2),
      positiveWalkForwardFolds: folds.positive,
      totalWalkForwardFolds: folds.total,
      paperVsBacktestDriftPct,
      executionCostModel,
      bySymbol: Object.fromEntries(
        Object.entries(params.backtestResult.summary.bySymbol).filter(([symbol]) =>
          trades.some((trade) => trade.symbol === symbol),
        ),
      ),
      byRegime: Object.fromEntries(
        Object.entries(params.backtestResult.summary.byRegime).filter(([regime]) =>
          trades.some((trade) => trade.regime === regime),
        ),
      ),
      byMacroRegime,
      allowedMacroRegimes: allowedRegimes,
      byEventContext,
      byHour: params.backtestResult.summary.byHour,
      failureReasons: promotion.failureReasons,
      decision: promotion.decision,
    } satisfies StrategyTournamentEntry;
  });

  entries.sort((a, b) => b.rankScore - a.rankScore);
  return {
    generatedAt: params.generatedAt ?? new Date().toISOString(),
    gates,
    executionCostModel,
    entries,
    baselines: params.baselinesByStrategy
      ? Object.fromEntries(entries.flatMap((entry) => {
        const baseline = params.baselinesByStrategy?.[entry.strategy];
        if (!baseline) return [];
        return [[entry.strategy, {
          ...baseline,
          beatsRiskAdjustedSpy: entry.riskAdjustedMetricStatus === "calendar_nav" && (
            entry.sharpeLikeScore > baseline.buyAndHoldSpy.sharpeRatio ||
            entry.sharpeLikeScore > baseline.buyAndHoldSpy.exposureAdjusted.sharpeRatio
          ),
        }]];
      }))
      : undefined,
    winner: entries.find((entry) => entry.promotionStatus === "paper_candidate") ?? entries[0] ?? null,
    notes: [
      "Tournament rankings are research-only; passing gates promotes a strategy to paper_candidate, never live trading.",
      "Walk-forward fold metrics use out-of-sample test trades when a walk-forward report is supplied.",
      "Paper validation drift can only demote or reject; it is not used for strategy discovery.",
      "Execution cost model metadata records whether static or paper-calibrated slippage was used for this research decision.",
      "Risk-adjusted comparison requires per-strategy daily marked-to-market NAV with idle cash on the benchmark calendar; promotion fails closed when unavailable.",
    ],
  };
}
