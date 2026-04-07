import type {
  CircuitBreakerStateRow,
  ReconciliationLogRow,
  Signal,
  ShadowEvaluationRow,
  Trade,
} from "@shared/schema";
import { torontoDateKeyFromIso, torontoTodayYmd } from "@shared/toronto-time";

export interface DailyPnL {
  date: string;
  totalPnL: number;
  tradeCount: number;
  winCount: number;
  lossCount: number;
  winRate: number;
  cumulativePnL: number;
  bestTrade: number;
  worstTrade: number;
}

export interface TradeLogEntry {
  id: number;
  symbol: string;
  strategy: string;
  side: string;
  entryTime: string;
  exitTime: string;
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  profitLoss: number;
  profitLossPct: number;
  holdMinutes: number;
  regime: string;
  mlProbability: number | null;
  outcome: "win" | "loss" | "breakeven";
  featureSnapshot: Record<string, unknown> | null;
  signalStrength: number | null;
  signalDirection: "bullish" | "bearish" | "neutral";
  circuitBreaker: {
    date: string;
    status: string;
    tripReason: string | null;
    tripTime: string | null;
    resumeTime: string | null;
  } | null;
  shadowEvaluation: {
    liveModel: string;
    liveProbability: number;
    liveDecision: string;
    heuristicProbability: number;
    heuristicDecision: string;
    logisticProbability: number | null;
    logisticDecision: string | null;
    agreedOnDecision: boolean;
    outcome: string | null;
  } | null;
}

export interface StrategyBreakdown {
  strategy: string;
  tradeCount: number;
  winRate: number;
  avgPnL: number;
  totalPnL: number;
  avgHoldMinutes: number;
  expectancy: number;
  bestTrade: number;
  worstTrade: number;
  sharpeProxy: number;
}

export interface WinRateTimeSeries {
  date: string;
  rollingWinRate: number;
  tradeCount: number;
}

export interface PerformanceSummary {
  totalTrades: number;
  totalPnL: number;
  winRate: number;
  avgPnL: number;
  avgWin: number;
  avgLoss: number;
  expectancy: number;
  profitFactor: number;
  maxDrawdown: number;
  maxDrawdownPct: number;
  avgHoldMinutes: number;
  bestDay: { date: string; pnl: number };
  worstDay: { date: string; pnl: number };
  bestTrade: { symbol: string; pnl: number };
  worstTrade: { symbol: string; pnl: number };
  currentStreak: { type: "win" | "loss"; count: number };
}

export interface StrategyDaySummary {
  strategy: string;
  tradeCount: number;
  winCount: number;
  lossCount: number;
  winRate: number;
  totalPnL: number;
  avgPnL: number;
}

export interface DailyReport {
  date: string;
  totalPnL: number;
  tradeCount: number;
  winCount: number;
  lossCount: number;
  breakevenCount: number;
  winRate: number;
  bestTrade: { symbol: string; pnl: number; strategy: string } | null;
  worstTrade: { symbol: string; pnl: number; strategy: string } | null;
  byStrategy: StrategyDaySummary[];
  signalFlow: { filtered: number; blocked: number; candidates: number; executed: number };
  topBlockers: { reason: string; count: number }[];
  mlRuntime: { liveModel: string; explorationTrades: number; fallbackTrades: number };
  regimeSummary: { dominant: string; switchCount: number };
  circuitBreaker: { tripped: boolean; finalStatus: string; dailyLossPct: number | null };
  equityChange: { open: number | null; close: number | null; changePct: number | null };
  reconciliationSummary: {
    totalChecks: number;
    cleanChecks: number;
    divergedChecks: number;
    errorChecks: number;
    maxDivergenceCount: number;
    hadUnresolvedDivergence: boolean;
    reliable: boolean;
  };
  warningNote: string | null;
}

export interface TradeLogFilters {
  page: number;
  limit: number;
  strategy?: string | null;
  outcome?: "win" | "loss" | "breakeven" | null;
  symbol?: string | null;
  dateFrom?: string | null;
  dateTo?: string | null;
  sortBy?: "entryTime" | "profitLoss" | "holdMinutes";
  sortDir?: "asc" | "desc";
}

export interface TradeLogPage {
  trades: TradeLogEntry[];
  total: number;
  page: number;
}

interface DailyAccumulator {
  date: string;
  totalPnL: number;
  tradeCount: number;
  winCount: number;
  lossCount: number;
  bestTrade: number;
  worstTrade: number;
}

type DaysFilter = number | "all";

export function buildPerformanceSummary(trades: Trade[]): PerformanceSummary {
  const orderedTrades = sortTradesAscending(trades);
  const pnlSeries = orderedTrades.map(resolveProfitLoss);
  const wins = pnlSeries.filter((pnl) => pnl > 0);
  const losses = pnlSeries.filter((pnl) => pnl < 0);
  const daily = buildDailyPnLSeries(trades, "all");
  const { maxDrawdown, maxDrawdownPct } = computeDrawdown(pnlSeries);
  const streak = buildCurrentStreak(orderedTrades);

  const bestTradeRow = orderedTrades.reduce<Trade | null>(
    (best, trade) => {
      if (!best) return trade;
      return resolveProfitLoss(trade) > resolveProfitLoss(best) ? trade : best;
    },
    null,
  );
  const worstTradeRow = orderedTrades.reduce<Trade | null>(
    (worst, trade) => {
      if (!worst) return trade;
      return resolveProfitLoss(trade) < resolveProfitLoss(worst) ? trade : worst;
    },
    null,
  );

  const totalTrades = orderedTrades.length;
  const totalPnL = round(sum(pnlSeries), 2);
  const avgPnL = totalTrades > 0 ? round(totalPnL / totalTrades, 2) : 0;
  const avgWin = wins.length > 0 ? round(sum(wins) / wins.length, 2) : 0;
  const avgLoss = losses.length > 0 ? round(sum(losses) / losses.length, 2) : 0;
  const winRate = totalTrades > 0 ? round(wins.length / totalTrades, 4) : 0;
  const profitFactor =
    losses.length > 0 ? round(sum(wins) / Math.abs(sum(losses)), 4) : wins.length > 0 ? Number.POSITIVE_INFINITY : 0;
  const avgHoldMinutes =
    totalTrades > 0
      ? round(sum(orderedTrades.map(resolveHoldMinutes)) / totalTrades, 1)
      : 0;

  const bestDay = daily.reduce(
    (best, day) => (day.totalPnL > best.pnl ? { date: day.date, pnl: day.totalPnL } : best),
    { date: daily[0]?.date ?? "", pnl: daily[0]?.totalPnL ?? 0 },
  );
  const worstDay = daily.reduce(
    (worst, day) => (day.totalPnL < worst.pnl ? { date: day.date, pnl: day.totalPnL } : worst),
    { date: daily[0]?.date ?? "", pnl: daily[0]?.totalPnL ?? 0 },
  );

  return {
    totalTrades,
    totalPnL,
    winRate,
    avgPnL,
    avgWin,
    avgLoss,
    expectancy: avgPnL,
    profitFactor: Number.isFinite(profitFactor) ? profitFactor : 999,
    maxDrawdown: round(maxDrawdown, 2),
    maxDrawdownPct: round(maxDrawdownPct, 4),
    avgHoldMinutes,
    bestDay,
    worstDay,
    bestTrade: {
      symbol: bestTradeRow?.symbol ?? "",
      pnl: round(resolveProfitLoss(bestTradeRow), 2),
    },
    worstTrade: {
      symbol: worstTradeRow?.symbol ?? "",
      pnl: round(resolveProfitLoss(worstTradeRow), 2),
    },
    currentStreak: streak,
  };
}

export function buildDailyPnLSeries(trades: Trade[], days: DaysFilter): DailyPnL[] {
  const bucketMap = new Map<string, DailyAccumulator>();

  for (const trade of sortTradesAscending(trades)) {
    const date = resolveTradeDateKey(trade);
    if (!date) continue;
    const pnl = resolveProfitLoss(trade);
    const current = bucketMap.get(date) ?? {
      date,
      totalPnL: 0,
      tradeCount: 0,
      winCount: 0,
      lossCount: 0,
      bestTrade: pnl,
      worstTrade: pnl,
    };

    current.totalPnL += pnl;
    current.tradeCount += 1;
    if (pnl > 0) current.winCount += 1;
    if (pnl < 0) current.lossCount += 1;
    current.bestTrade = Math.max(current.bestTrade, pnl);
    current.worstTrade = Math.min(current.worstTrade, pnl);
    bucketMap.set(date, current);
  }

  const allDaily = Array.from(bucketMap.values())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((bucket) => ({
      date: bucket.date,
      totalPnL: round(bucket.totalPnL, 2),
      tradeCount: bucket.tradeCount,
      winCount: bucket.winCount,
      lossCount: bucket.lossCount,
      winRate: bucket.tradeCount > 0 ? round(bucket.winCount / bucket.tradeCount, 4) : 0,
      cumulativePnL: 0,
      bestTrade: round(bucket.bestTrade, 2),
      worstTrade: round(bucket.worstTrade, 2),
    }));

  let cumulative = 0;
  for (const day of allDaily) {
    cumulative += day.totalPnL;
    day.cumulativePnL = round(cumulative, 2);
  }

  if (days === "all") return allDaily;
  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() - (days - 1));
  const cutoff = torontoDateKeyFromIso(cutoffDate.toISOString()) || torontoTodayYmd();
  return allDaily.filter((day) => day.date >= cutoff);
}

export function buildRollingWinRateSeries(
  trades: Trade[],
  windowSize = 10,
): WinRateTimeSeries[] {
  const orderedTrades = sortTradesAscending(trades);
  const rows: WinRateTimeSeries[] = [];
  const normalizedWindow = Math.max(1, Math.min(windowSize, 200));

  for (let index = 0; index < orderedTrades.length; index += 1) {
    const start = Math.max(0, index - normalizedWindow + 1);
    const sample = orderedTrades.slice(start, index + 1);
    const wins = sample.filter((trade) => resolveOutcome(trade) === "win").length;
    rows.push({
      date: resolveTradeDateKey(orderedTrades[index]) || orderedTrades[index]?.closedAt || orderedTrades[index]?.timestamp || "",
      rollingWinRate: sample.length > 0 ? round(wins / sample.length, 4) : 0,
      tradeCount: index + 1,
    });
  }

  return rows;
}

export function buildStrategyBreakdown(
  trades: Trade[],
  days: DaysFilter,
): StrategyBreakdown[] {
  const filteredTrades = filterTradesByDays(trades, days);
  const strategyMap = new Map<string, Trade[]>();

  for (const trade of filteredTrades) {
    const list = strategyMap.get(trade.strategy) ?? [];
    list.push(trade);
    strategyMap.set(trade.strategy, list);
  }

  return Array.from(strategyMap.entries())
    .map(([strategy, strategyTrades]) => {
      const pnlSeries = strategyTrades.map(resolveProfitLoss);
      const wins = pnlSeries.filter((pnl) => pnl > 0);
      const losses = pnlSeries.filter((pnl) => pnl < 0);
      const tradeCount = strategyTrades.length;
      const avgPnL = tradeCount > 0 ? sum(pnlSeries) / tradeCount : 0;
      const avgWin = wins.length > 0 ? sum(wins) / wins.length : 0;
      const avgLossAbs = losses.length > 0 ? Math.abs(sum(losses) / losses.length) : 0;
      const winRate = tradeCount > 0 ? wins.length / tradeCount : 0;
      const lossRate = tradeCount > 0 ? losses.length / tradeCount : 0;
      const expectancy = winRate * avgWin - lossRate * avgLossAbs;
      const stdDev = standardDeviation(pnlSeries);

      return {
        strategy,
        tradeCount,
        winRate: round(winRate, 4),
        avgPnL: round(avgPnL, 2),
        totalPnL: round(sum(pnlSeries), 2),
        avgHoldMinutes: round(sum(strategyTrades.map(resolveHoldMinutes)) / Math.max(tradeCount, 1), 1),
        expectancy: round(expectancy, 2),
        bestTrade: round(Math.max(...pnlSeries), 2),
        worstTrade: round(Math.min(...pnlSeries), 2),
        sharpeProxy: stdDev > 0 ? round(avgPnL / stdDev, 2) : 0,
      } satisfies StrategyBreakdown;
    })
    .sort((a, b) => b.totalPnL - a.totalPnL || a.strategy.localeCompare(b.strategy));
}

export function buildTradeLogPage(params: {
  trades: Trade[];
  filters: TradeLogFilters;
  circuitBreakerByDate?: Map<string, CircuitBreakerStateRow | null>;
  shadowByTradeId?: Map<number, ShadowEvaluationRow>;
}): TradeLogPage {
  const { trades, filters, circuitBreakerByDate, shadowByTradeId } = params;
  const filtered = trades
    .filter((trade) => trade.status === "closed")
    .filter((trade) => {
      if (filters.strategy && filters.strategy !== "all" && trade.strategy !== filters.strategy) return false;
      if (filters.symbol && !trade.symbol.toLowerCase().includes(filters.symbol.toLowerCase())) return false;
      const outcome = resolveOutcome(trade);
      if (filters.outcome && outcome !== filters.outcome) return false;
      const tradeDate = resolveTradeDateKey(trade);
      if (filters.dateFrom && tradeDate && tradeDate < filters.dateFrom) return false;
      if (filters.dateTo && tradeDate && tradeDate > filters.dateTo) return false;
      return true;
    });

  const sortBy = filters.sortBy ?? "entryTime";
  const sortDir = filters.sortDir ?? "desc";
  filtered.sort((a, b) => compareTradeLog(a, b, sortBy, sortDir));

  const total = filtered.length;
  const page = Math.max(1, filters.page);
  const limit = Math.max(1, Math.min(filters.limit, 200));
  const startIndex = (page - 1) * limit;
  const rows = filtered.slice(startIndex, startIndex + limit).map((trade) =>
    toTradeLogEntry(
      trade,
      circuitBreakerByDate?.get(resolveTradeDateKey(trade)),
      shadowByTradeId?.get(trade.id),
    ),
  );

  return {
    trades: rows,
    total,
    page,
  };
}

export function collectTradeDateKeys(trades: Trade[]): string[] {
  return Array.from(
    new Set(
      trades
        .map(resolveTradeDateKey)
        .filter((value): value is string => value.length > 0),
    ),
  ).sort();
}

export function buildDailyReport(params: {
  date: string;
  trades: Trade[];
  signals: Signal[];
  circuitBreakerState?: CircuitBreakerStateRow | null;
  reconciliationChecks?: ReconciliationLogRow[];
  liveModel: string;
}): DailyReport {
  const orderedTrades = sortTradesAscending(params.trades);
  const totalPnL = round(sum(orderedTrades.map(resolveProfitLoss)), 2);
  const winCount = orderedTrades.filter((trade) => resolveOutcome(trade) === "win").length;
  const lossCount = orderedTrades.filter((trade) => resolveOutcome(trade) === "loss").length;
  const breakevenCount = orderedTrades.filter((trade) => resolveOutcome(trade) === "breakeven").length;
  const tradeCount = orderedTrades.length;
  const executedSignalCount = params.signals.filter((signal) => signal.status === "executed").length;
  const byStrategy = buildStrategyDaySummary(orderedTrades);
  const signalFlow = {
    filtered: params.signals.filter((signal) => signal.status === "filtered").length,
    blocked: params.signals.filter((signal) => signal.status === "execution_blocked").length,
    candidates: params.signals.filter((signal) => signal.status === "candidate").length,
    executed: Math.max(executedSignalCount, tradeCount),
  };
  const topBlockers = buildTopBlockers(params.signals);
  const regimeSummary = summarizeDayRegime(params.trades, params.signals);
  const bestTrade = selectTradeExtrema(orderedTrades, "best");
  const worstTrade = selectTradeExtrema(orderedTrades, "worst");
  const dailyStartEquity = params.circuitBreakerState?.dailyStartEquity ?? null;
  const currentEquity = params.circuitBreakerState?.currentEquity ?? null;
  const equityChangePct =
    dailyStartEquity != null && currentEquity != null && dailyStartEquity !== 0
      ? round(((currentEquity - dailyStartEquity) / dailyStartEquity) * 100, 2)
      : null;
  const reconciliationSummary = summarizeReconciliationChecks(params.reconciliationChecks ?? []);
  const warningNote = reconciliationSummary.reliable
    ? null
    : "P&L figures may be incomplete - reconciliation divergence detected during this session.";

  return {
    date: params.date,
    totalPnL,
    tradeCount,
    winCount,
    lossCount,
    breakevenCount,
    winRate: tradeCount > 0 ? round(winCount / tradeCount, 4) : 0,
    bestTrade,
    worstTrade,
    byStrategy,
    signalFlow,
    topBlockers,
    mlRuntime: {
      liveModel: params.liveModel,
      explorationTrades: orderedTrades.filter((trade) => trade.explorationTrade).length,
      fallbackTrades: orderedTrades.filter((trade) =>
        trade.signal.includes("Uncertain regime fallback to heuristic-v1"),
      ).length,
    },
    regimeSummary,
    circuitBreaker: {
      tripped: Boolean(
        params.circuitBreakerState?.tripTime ||
          params.circuitBreakerState?.tripReason ||
          params.circuitBreakerState?.lastResetTime,
      ),
      finalStatus: params.circuitBreakerState?.status ?? "unknown",
      dailyLossPct:
        params.circuitBreakerState?.dailyLossPct == null
          ? null
          : round(params.circuitBreakerState.dailyLossPct, 4),
    },
    equityChange: {
      open: dailyStartEquity == null ? null : round(dailyStartEquity, 2),
      close: currentEquity == null ? null : round(currentEquity, 2),
      changePct: equityChangePct,
    },
    reconciliationSummary,
    warningNote,
  };
}

function summarizeReconciliationChecks(checks: ReconciliationLogRow[]) {
  const totalChecks = checks.length;
  const cleanChecks = checks.filter((row) => row.status === "clean").length;
  const divergedChecks = checks.filter((row) => row.status === "diverged").length;
  const errorChecks = checks.filter((row) => row.status === "error").length;
  const maxDivergenceCount = checks.reduce(
    (max, row) => Math.max(max, row.divergenceCount ?? 0),
    0,
  );
  const hadUnresolvedDivergence = checks.some((row) => (row.divergenceCount ?? 0) > 0);
  return {
    totalChecks,
    cleanChecks,
    divergedChecks,
    errorChecks,
    maxDivergenceCount,
    hadUnresolvedDivergence,
    reliable: divergedChecks === 0 && errorChecks === 0,
  };
}

function toTradeLogEntry(
  trade: Trade,
  circuitBreakerState?: CircuitBreakerStateRow | null,
  shadowEvaluation?: ShadowEvaluationRow,
): TradeLogEntry {
  const profitLoss = round(resolveProfitLoss(trade), 2);
  const featureSnapshot = parseFeatureSnapshot(trade.mlFeaturesJson);
  const signalDirection = resolveSignalDirection(trade);
  return {
    id: trade.id,
    symbol: trade.symbol,
    strategy: trade.strategy,
    side: trade.side,
    entryTime: trade.timestamp,
    exitTime: trade.closedAt ?? trade.timestamp,
    entryPrice: round(trade.entryPrice, 4),
    exitPrice: round(Number(trade.exitPrice ?? trade.entryPrice), 4),
    quantity: round(trade.quantity, 6),
    profitLoss,
    profitLossPct: round(resolveProfitLossPct(trade), 4),
    holdMinutes: round(resolveHoldMinutes(trade), 1),
    regime: extractRegimeFromTrade(trade),
    mlProbability: trade.mlProbability ?? null,
    outcome: resolveOutcome(trade),
    featureSnapshot,
    signalStrength: Number.isFinite(trade.confidence) ? round(trade.confidence, 4) : null,
    signalDirection,
    circuitBreaker: circuitBreakerState
      ? {
          date: circuitBreakerState.date,
          status: circuitBreakerState.status,
          tripReason: circuitBreakerState.tripReason ?? null,
          tripTime: circuitBreakerState.tripTime ?? null,
          resumeTime: circuitBreakerState.resumeTime ?? null,
        }
      : null,
    shadowEvaluation: shadowEvaluation
      ? {
          liveModel: shadowEvaluation.liveModel,
          liveProbability: round(shadowEvaluation.liveProbability, 4),
          liveDecision: shadowEvaluation.liveDecision,
          heuristicProbability: round(shadowEvaluation.heuristicProbability, 4),
          heuristicDecision: shadowEvaluation.heuristicDecision,
          logisticProbability:
            shadowEvaluation.logisticProbability == null
              ? null
              : round(shadowEvaluation.logisticProbability, 4),
          logisticDecision: shadowEvaluation.logisticDecision ?? null,
          agreedOnDecision: shadowEvaluation.agreedOnDecision === 1,
          outcome: shadowEvaluation.outcome ?? null,
        }
      : null,
  };
}

function filterTradesByDays(trades: Trade[], days: DaysFilter): Trade[] {
  if (days === "all") return [...trades];
  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() - (days - 1));
  const cutoff = torontoDateKeyFromIso(cutoffDate.toISOString()) || torontoTodayYmd();
  return trades.filter((trade) => {
    const tradeDate = resolveTradeDateKey(trade);
    return tradeDate >= cutoff;
  });
}

function resolveTradeDateKey(trade: Trade): string {
  return torontoDateKeyFromIso(trade.closedAt ?? trade.timestamp);
}

function resolveProfitLoss(trade: Trade | null | undefined): number {
  if (!trade || !Number.isFinite(trade.pnl ?? Number.NaN)) return 0;
  return trade.pnl as number;
}

function resolveProfitLossPct(trade: Trade): number {
  const costBasis = trade.entryPrice * trade.quantity;
  if (!Number.isFinite(costBasis) || costBasis <= 0) return 0;
  return (resolveProfitLoss(trade) / costBasis) * 100;
}

function resolveHoldMinutes(trade: Trade): number {
  const entryMs = new Date(trade.timestamp).getTime();
  const exitMs = new Date(trade.closedAt ?? trade.timestamp).getTime();
  if (!Number.isFinite(entryMs) || !Number.isFinite(exitMs) || exitMs < entryMs) return 0;
  return (exitMs - entryMs) / 60_000;
}

function resolveOutcome(trade: Trade): "win" | "loss" | "breakeven" {
  const pnl = resolveProfitLoss(trade);
  if (pnl > 0) return "win";
  if (pnl < 0) return "loss";
  return "breakeven";
}

function resolveSignalDirection(trade: Trade): "bullish" | "bearish" | "neutral" {
  if (trade.side === "buy") return "bullish";
  if (trade.side === "sell") return "bearish";
  return "neutral";
}

function extractRegimeFromTrade(trade: Trade): string {
  const parsed = parseFeatureSnapshot(trade.mlFeaturesJson);
  if (!parsed) return "unknown";
  const regimeVolatility =
    typeof parsed.regimeVolatility === "string" ? parsed.regimeVolatility : null;
  if (regimeVolatility === "high") return "volatile";
  const regimeState = typeof parsed.regimeState === "string" ? parsed.regimeState : null;
  if (regimeState) return regimeState;
  return "unknown";
}

function parseFeatureSnapshot(raw: string | null): Record<string, unknown> | null {
  if (!raw || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return typeof parsed === "object" && parsed != null ? parsed : null;
  } catch {
    return null;
  }
}

function compareTradeLog(
  a: Trade,
  b: Trade,
  sortBy: NonNullable<TradeLogFilters["sortBy"]>,
  sortDir: NonNullable<TradeLogFilters["sortDir"]>,
): number {
  const direction = sortDir === "asc" ? 1 : -1;
  let delta = 0;
  if (sortBy === "profitLoss") {
    delta = resolveProfitLoss(a) - resolveProfitLoss(b);
  } else if (sortBy === "holdMinutes") {
    delta = resolveHoldMinutes(a) - resolveHoldMinutes(b);
  } else {
    delta = new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime();
  }
  if (delta !== 0) return delta * direction;
  return (a.id - b.id) * direction;
}

function buildStrategyDaySummary(trades: Trade[]): StrategyDaySummary[] {
  const groups = new Map<string, Trade[]>();
  for (const trade of trades) {
    const group = groups.get(trade.strategy) ?? [];
    group.push(trade);
    groups.set(trade.strategy, group);
  }
  return Array.from(groups.entries())
    .map(([strategy, strategyTrades]) => {
      const pnlSeries = strategyTrades.map(resolveProfitLoss);
      const winCount = strategyTrades.filter((trade) => resolveOutcome(trade) === "win").length;
      const lossCount = strategyTrades.filter((trade) => resolveOutcome(trade) === "loss").length;
      return {
        strategy,
        tradeCount: strategyTrades.length,
        winCount,
        lossCount,
        winRate: strategyTrades.length > 0 ? round(winCount / strategyTrades.length, 4) : 0,
        totalPnL: round(sum(pnlSeries), 2),
        avgPnL: strategyTrades.length > 0 ? round(sum(pnlSeries) / strategyTrades.length, 2) : 0,
      };
    })
    .sort((a, b) => b.tradeCount - a.tradeCount || b.totalPnL - a.totalPnL);
}

function buildTopBlockers(signals: Signal[]): { reason: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const signal of signals) {
    if (signal.status !== "filtered" && signal.status !== "execution_blocked") continue;
    const key = normalizeSignalReason(signal.reason);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason))
    .slice(0, 8);
}

function normalizeSignalReason(reason: string): string {
  if (/Options entries paused while regime confidence is low/i.test(reason)) {
    return "Options entries paused while regime confidence is low";
  }
  if (/ML confidence too low/i.test(reason)) {
    return "ML confidence too low";
  }
  if (/Effective confidence .* below .* gate/i.test(reason)) {
    return "Effective confidence below execution gate";
  }
  if (/Bearish crypto not executable on Alpaca paper/i.test(reason)) {
    return "Bearish crypto not executable on Alpaca paper";
  }
  if (/Mean reversion blocked in uncertain regime/i.test(reason)) {
    return "Mean reversion blocked in uncertain regime";
  }
  if (/Entry guard active/i.test(reason)) {
    return "Entry guard active";
  }
  if (/Sentiment mismatch/i.test(reason)) {
    return "Sentiment mismatch";
  }
  return reason
    .replace(/^FILTERED:\s*/i, "")
    .replace(/^EXECUTION BLOCKED:\s*/i, "")
    .replace(/\[[^\]]+\]/g, "")
    .split(/[.;]/)[0]
    .trim();
}

function summarizeDayRegime(
  trades: Trade[],
  signals: Signal[],
): { dominant: string; switchCount: number } {
  const orderedSignals = [...signals].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
  );
  const labels = orderedSignals
    .map((signal) => inferRegimeLabel(signal.reason))
    .filter((label): label is string => label !== null);

  if (labels.length === 0) {
    const tradeLabels = trades
      .map(extractRegimeFromTrade)
      .filter((label) => label !== "unknown");
    return {
      dominant: mostCommonLabel(tradeLabels) ?? "unknown",
      switchCount: countLabelSwitches(tradeLabels),
    };
  }

  return {
    dominant: mostCommonLabel(labels) ?? "unknown",
    switchCount: countLabelSwitches(labels),
  };
}

function inferRegimeLabel(reason: string): string | null {
  if (/insufficient data|uncertain/i.test(reason)) return "uncertain";
  if (/volatile/i.test(reason)) return "volatile";
  if (/ranging/i.test(reason)) return "ranging";
  if (/trending/i.test(reason)) return "trending";
  return null;
}

function mostCommonLabel(labels: string[]): string | null {
  if (labels.length === 0) return null;
  const counts = new Map<string, number>();
  for (const label of labels) {
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

function countLabelSwitches(labels: string[]): number {
  if (labels.length <= 1) return 0;
  let switches = 0;
  for (let index = 1; index < labels.length; index += 1) {
    if (labels[index] !== labels[index - 1]) switches += 1;
  }
  return switches;
}

function selectTradeExtrema(
  trades: Trade[],
  mode: "best" | "worst",
): { symbol: string; pnl: number; strategy: string } | null {
  if (trades.length === 0) return null;
  const selected = trades.reduce((current, trade) => {
    const currentPnl = resolveProfitLoss(current);
    const nextPnl = resolveProfitLoss(trade);
    return mode === "best"
      ? nextPnl > currentPnl
        ? trade
        : current
      : nextPnl < currentPnl
        ? trade
        : current;
  });
  return {
    symbol: selected.symbol,
    pnl: round(resolveProfitLoss(selected), 2),
    strategy: selected.strategy,
  };
}

function computeDrawdown(pnlSeries: number[]): { maxDrawdown: number; maxDrawdownPct: number } {
  let cumulative = 0;
  let peak = 0;
  let maxDrawdown = 0;
  let maxDrawdownPct = 0;

  for (const pnl of pnlSeries) {
    cumulative += pnl;
    peak = Math.max(peak, cumulative);
    const drawdown = peak - cumulative;
    const drawdownPct = peak > 0 ? drawdown / peak : 0;
    maxDrawdown = Math.max(maxDrawdown, drawdown);
    maxDrawdownPct = Math.max(maxDrawdownPct, drawdownPct);
  }

  return { maxDrawdown, maxDrawdownPct };
}

function buildCurrentStreak(trades: Trade[]): { type: "win" | "loss"; count: number } {
  const ordered = sortTradesAscending(trades);
  let type: "win" | "loss" = "win";
  let count = 0;
  for (let index = ordered.length - 1; index >= 0; index -= 1) {
    const outcome = resolveOutcome(ordered[index]);
    if (outcome === "breakeven") continue;
    if (count === 0) {
      type = outcome;
      count = 1;
      continue;
    }
    if (outcome === type) {
      count += 1;
      continue;
    }
    break;
  }
  return { type, count };
}

function sortTradesAscending(trades: Trade[]): Trade[] {
  return [...trades].sort((a, b) => {
    const aTime = new Date(a.closedAt ?? a.timestamp).getTime();
    const bTime = new Date(b.closedAt ?? b.timestamp).getTime();
    return aTime - bTime;
  });
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function standardDeviation(values: number[]): number {
  if (values.length <= 1) return 0;
  const mean = sum(values) / values.length;
  const variance =
    values.reduce((total, value) => total + (value - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

function round(value: number, digits: number): number {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
