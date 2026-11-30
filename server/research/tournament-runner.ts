import type { BacktestResult, BacktestRunKind, BacktestRunStatus, WalkForwardReport } from "../backtest/types";
import type { IStorage } from "../storage-types";
import {
  buildStrategyTournamentReport,
  DEFAULT_PROMOTION_GATES,
  tradeMacroLookupKey,
  type MacroRegimeLabel,
  type PromotionGates,
  type StrategyTournamentReport,
} from "./tournament";
import { getLatestMacroSnapshotAsOf } from "./macro-backfill";
import { eventContextLabels, getEventWindowFlagsAsOf, type EventContextLabel, type EventRiskLevel } from "./event-context";
import { fetchDailyHistoricalRange } from "../backtest/historical-fetcher";
import { buildIbsTournamentBaselines, type IbsTournamentBaselines } from "./ibs-tournament-baselines";

export interface RunTournamentOptions {
  runId: number;
  name?: string;
  gates?: Partial<PromotionGates>;
  persistExperiments?: boolean;
}

export interface RunTournamentResult {
  tournamentRunId: number;
  sourceRun: {
    id: number;
    kind: BacktestRunKind;
    status: BacktestRunStatus;
    createdAt: string;
    completedAt: string | null;
  };
  report: StrategyTournamentReport;
}

function parseJson<T>(raw: string | null | undefined, label: string): T {
  if (!raw) throw new Error(`${label} is empty.`);
  try {
    return JSON.parse(raw) as T;
  } catch (error) {
    throw new Error(`${label} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function readGateNumber(raw: string | undefined, fallback: number): number {
  if (raw == null || raw.trim() === "") return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function readGateBoolean(raw: string | undefined, fallback: boolean): boolean {
  if (raw == null || raw.trim() === "") return fallback;
  const normalized = raw.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) return true;
  if (["0", "false", "no", "off"].includes(normalized)) return false;
  return fallback;
}

export function readPromotionGatesFromEnv(): PromotionGates {
  return {
    minTrades: readGateNumber(process.env.STRATEGY_GATE_MIN_TRADES, DEFAULT_PROMOTION_GATES.minTrades),
    minWinRate: readGateNumber(process.env.STRATEGY_GATE_MIN_WIN_RATE, DEFAULT_PROMOTION_GATES.minWinRate),
    minProfitFactor: readGateNumber(process.env.STRATEGY_GATE_MIN_PROFIT_FACTOR, DEFAULT_PROMOTION_GATES.minProfitFactor),
    minExpectancy: readGateNumber(process.env.STRATEGY_GATE_MIN_EXPECTANCY, DEFAULT_PROMOTION_GATES.minExpectancy),
    maxDrawdownPct: readGateNumber(process.env.STRATEGY_GATE_MAX_DRAWDOWN_PCT, DEFAULT_PROMOTION_GATES.maxDrawdownPct),
    minPositiveFoldRatio: readGateNumber(
      process.env.STRATEGY_GATE_MIN_POSITIVE_FOLD_RATIO,
      DEFAULT_PROMOTION_GATES.minPositiveFoldRatio,
    ),
    minPositiveFolds: readGateNumber(process.env.STRATEGY_GATE_MIN_POSITIVE_FOLDS, DEFAULT_PROMOTION_GATES.minPositiveFolds),
    maxPaperBacktestDriftPct: readGateNumber(
      process.env.STRATEGY_GATE_MAX_PAPER_DRIFT_PCT,
      DEFAULT_PROMOTION_GATES.maxPaperBacktestDriftPct ?? 0.35,
    ),
    rejectNegativeRiskOff: readGateBoolean(
      process.env.STRATEGY_GATE_REJECT_NEGATIVE_RISK_OFF,
      DEFAULT_PROMOTION_GATES.rejectNegativeRiskOff ?? false,
    ),
    maxMacroProfitConcentrationPct: readGateNumber(
      process.env.STRATEGY_GATE_MAX_MACRO_PROFIT_CONCENTRATION_PCT,
      DEFAULT_PROMOTION_GATES.maxMacroProfitConcentrationPct ?? Number.NaN,
    ),
    minMacroRegimeExpectancy: readGateNumber(
      process.env.STRATEGY_GATE_MIN_MACRO_REGIME_EXPECTANCY,
      DEFAULT_PROMOTION_GATES.minMacroRegimeExpectancy ?? Number.NaN,
    ),
    minMacroRegimeProfitFactor: readGateNumber(
      process.env.STRATEGY_GATE_MIN_MACRO_REGIME_PROFIT_FACTOR,
      DEFAULT_PROMOTION_GATES.minMacroRegimeProfitFactor ?? Number.NaN,
    ),
    requireAllowedMacroRegime: readGateBoolean(
      process.env.STRATEGY_GATE_REQUIRE_ALLOWED_MACRO_REGIME,
      DEFAULT_PROMOTION_GATES.requireAllowedMacroRegime ?? false,
    ),
    minEarningsWindowExpectancy: readGateNumber(
      process.env.STRATEGY_GATE_MIN_EARNINGS_WINDOW_EXPECTANCY,
      DEFAULT_PROMOTION_GATES.minEarningsWindowExpectancy ?? Number.NaN,
    ),
    maxMajorEventDayLoss: readGateNumber(
      process.env.STRATEGY_GATE_MAX_MAJOR_EVENT_DAY_LOSS,
      DEFAULT_PROMOTION_GATES.maxMajorEventDayLoss ?? Number.NaN,
    ),
    avoidEarningsWindow: readGateBoolean(
      process.env.STRATEGY_GATE_AVOID_EARNINGS_WINDOW,
      DEFAULT_PROMOTION_GATES.avoidEarningsWindow ?? false,
    ),
    allowedEventRiskLevels: (process.env.STRATEGY_GATE_ALLOWED_EVENT_RISK_LEVELS ?? "")
      .split(",")
      .map((value) => value.trim().toLowerCase())
      .filter((value): value is EventRiskLevel => value === "none" || value === "low" || value === "medium" || value === "high"),
    maxCalibratedSlippageBps: readGateNumber(
      process.env.STRATEGY_GATE_MAX_CALIBRATED_SLIPPAGE_BPS,
      DEFAULT_PROMOTION_GATES.maxCalibratedSlippageBps ?? Number.NaN,
    ),
    rejectStaticCostFallback: readGateBoolean(
      process.env.STRATEGY_GATE_REJECT_STATIC_COST_FALLBACK,
      DEFAULT_PROMOTION_GATES.rejectStaticCostFallback ?? false,
    ),
    requirePositiveExpectancyAfterCosts: readGateBoolean(
      process.env.STRATEGY_GATE_REQUIRE_POSITIVE_EXPECTANCY_AFTER_COSTS,
      DEFAULT_PROMOTION_GATES.requirePositiveExpectancyAfterCosts ?? true,
    ),
  };
}

function adaptRunResult(kind: BacktestRunKind, resultJson: string | null): {
  backtestResult: BacktestResult;
  walkForwardReport: WalkForwardReport | null;
} {
  if (kind === "backtest") {
    const backtestResult = parseJson<BacktestResult>(resultJson, "backtest resultJson");
    if (backtestResult.kind !== "backtest") {
      throw new Error(`Expected backtest result, received ${String((backtestResult as { kind?: unknown }).kind)}.`);
    }
    return { backtestResult, walkForwardReport: null };
  }

  const walkForwardReport = parseJson<WalkForwardReport>(resultJson, "walk-forward resultJson");
  if (walkForwardReport.kind !== "walk_forward") {
    throw new Error(`Expected walk_forward result, received ${String((walkForwardReport as { kind?: unknown }).kind)}.`);
  }
  if (!walkForwardReport.aggregateTestResult) {
    throw new Error("Walk-forward report is missing aggregateTestResult.");
  }
  return {
    backtestResult: walkForwardReport.aggregateTestResult,
    walkForwardReport,
  };
}

function cleanOptionalGateNumbers(gates: PromotionGates): PromotionGates {
  return {
    ...gates,
    maxMacroProfitConcentrationPct: Number.isFinite(gates.maxMacroProfitConcentrationPct)
      ? gates.maxMacroProfitConcentrationPct
      : undefined,
    minMacroRegimeExpectancy: Number.isFinite(gates.minMacroRegimeExpectancy)
      ? gates.minMacroRegimeExpectancy
      : undefined,
    minMacroRegimeProfitFactor: Number.isFinite(gates.minMacroRegimeProfitFactor)
      ? gates.minMacroRegimeProfitFactor
      : undefined,
    minEarningsWindowExpectancy: Number.isFinite(gates.minEarningsWindowExpectancy)
      ? gates.minEarningsWindowExpectancy
      : undefined,
    maxMajorEventDayLoss: Number.isFinite(gates.maxMajorEventDayLoss)
      ? gates.maxMajorEventDayLoss
      : undefined,
    maxCalibratedSlippageBps: Number.isFinite(gates.maxCalibratedSlippageBps)
      ? gates.maxCalibratedSlippageBps
      : undefined,
    allowedEventRiskLevels: gates.allowedEventRiskLevels?.length ? gates.allowedEventRiskLevels : undefined,
  };
}

export async function buildMacroRegimeLookupForTrades(
  storage: Pick<IStorage, "getResearchEvents">,
  userId: number,
  trades: BacktestResult["trades"],
): Promise<Record<string, MacroRegimeLabel>> {
  const cache = new Map<string, MacroRegimeLabel>();
  const lookup: Record<string, MacroRegimeLabel> = {};
  for (const trade of trades) {
    const asOfIso = trade.entryDate;
    let regime = cache.get(asOfIso);
    if (regime == null) {
      const snapshot = await getLatestMacroSnapshotAsOf(storage, userId, asOfIso);
      regime = snapshot?.snapshot.derived.overallMacroRegime ?? "unknown";
      cache.set(asOfIso, regime);
    }
    lookup[tradeMacroLookupKey(trade)] = regime;
  }
  return lookup;
}

export async function buildEventContextLookupForTrades(
  storage: Pick<IStorage, "getResearchEvents">,
  userId: number,
  trades: BacktestResult["trades"],
): Promise<Record<string, EventContextLabel[]>> {
  const cache = new Map<string, EventContextLabel[]>();
  const lookup: Record<string, EventContextLabel[]> = {};
  for (const trade of trades) {
    const cacheKey = `${trade.symbol}|${trade.entryDate}`;
    let labels = cache.get(cacheKey);
    if (labels == null) {
      const flags = await getEventWindowFlagsAsOf(storage, userId, {
        symbol: trade.symbol,
        asOfIso: trade.entryDate,
      });
      labels = eventContextLabels(flags);
      cache.set(cacheKey, labels);
    }
    lookup[tradeMacroLookupKey(trade)] = labels;
  }
  return lookup;
}

function tournamentStatus(report: StrategyTournamentReport): "completed" | "completed_no_candidates" {
  return report.entries.some((entry) => entry.promotionStatus === "paper_candidate")
    ? "completed"
    : "completed_no_candidates";
}

function failureReasonsByStrategy(report: StrategyTournamentReport): Record<string, string[]> {
  return Object.fromEntries(report.entries.map((entry) => [entry.strategy, entry.failureReasons]));
}

export async function runTournamentFromBacktestRun(
  storage: Pick<
    IStorage,
    "getBacktestRun" | "saveStrategyTournamentRun" | "createStrategyExperiment" | "getResearchEvents"
  >,
  userId: number,
  options: RunTournamentOptions,
): Promise<RunTournamentResult> {
  const sourceRun = await storage.getBacktestRun(options.runId, userId);
  if (!sourceRun) {
    throw new Error(`Backtest run ${options.runId} was not found for user ${userId}.`);
  }
  if (sourceRun.status !== "completed") {
    throw new Error(`Backtest run ${options.runId} is ${sourceRun.status}; only completed runs can be ranked.`);
  }

  const { backtestResult, walkForwardReport } = adaptRunResult(sourceRun.kind as BacktestRunKind, sourceRun.resultJson);
  const gates = cleanOptionalGateNumbers({ ...readPromotionGatesFromEnv(), ...options.gates });
  const macroRegimeByTradeKey = await buildMacroRegimeLookupForTrades(storage, userId, backtestResult.trades);
  const eventContextByTradeKey = await buildEventContextLookupForTrades(storage, userId, backtestResult.trades);
  const ibsTrades = backtestResult.trades.filter((trade) => trade.strategy === "ibs_mean_reversion");
  const baselinesByStrategy: Record<string, IbsTournamentBaselines> = {};
  if (ibsTrades.length > 0) {
    const symbols = Array.from(new Set(ibsTrades.map((trade) => trade.symbol)));
    const barsBySymbol = new Map(await Promise.all(symbols.map(async (symbol) => [
      symbol,
      await fetchDailyHistoricalRange(symbol, userId, {
        startIso: `${backtestResult.config.startDate}T00:00:00.000Z`,
        endIso: `${backtestResult.config.endDate}T23:59:59.999Z`,
      }),
    ] as const)));
    baselinesByStrategy.ibs_mean_reversion = buildIbsTournamentBaselines({
      config: backtestResult.config,
      trades: ibsTrades,
      barsBySymbol,
    });
  }
  const report = buildStrategyTournamentReport({
    backtestResult,
    walkForwardReport,
    gates,
    macroRegimeByTradeKey,
    eventContextByTradeKey,
    baselinesByStrategy,
    requireTournamentBaselines: ibsTrades.length > 0,
  });
  const now = new Date().toISOString();

  if (options.persistExperiments ?? true) {
    for (const entry of report.entries) {
      await storage.createStrategyExperiment(userId, {
        name: `${entry.strategy} from ${sourceRun.kind} #${sourceRun.id}`,
        strategy: entry.strategy,
        configJson: JSON.stringify({
          sourceRunId: sourceRun.id,
          sourceRunKind: sourceRun.kind,
          strategy: entry.strategy,
          backtestConfig: backtestResult.config,
          gates,
        }),
        hypothesis: `Imported from ${sourceRun.kind} run ${sourceRun.id} for tournament ranking.`,
        status: entry.promotionStatus,
        createdAt: now,
        updatedAt: now,
      });
    }
  }

  const saved = await storage.saveStrategyTournamentRun(userId, {
    name: options.name ?? `Tournament from ${sourceRun.kind} #${sourceRun.id}`,
    status: tournamentStatus(report),
    configJson: JSON.stringify({
      sourceRunId: sourceRun.id,
      sourceRunKind: sourceRun.kind,
      gates,
    }),
    reportJson: JSON.stringify(report),
    failureReasonsJson: JSON.stringify(failureReasonsByStrategy(report)),
    createdAt: now,
    completedAt: now,
  });

  return {
    tournamentRunId: saved.id,
    sourceRun: {
      id: sourceRun.id,
      kind: sourceRun.kind as BacktestRunKind,
      status: sourceRun.status as BacktestRunStatus,
      createdAt: sourceRun.createdAt,
      completedAt: sourceRun.completedAt,
    },
    report,
  };
}
