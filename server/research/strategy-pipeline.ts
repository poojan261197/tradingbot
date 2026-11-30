import type {
  BacktestRunRow,
  StrategyResearchStatusRow,
  StrategyTournamentRunRow,
  PaperStrategyActivationRow,
  PaperValidationReportRow,
} from "@shared/schema";
import type { IStorage } from "../storage-types";

export type CandidateStrategyName =
  | "relative_strength_rotation"
  | "opening_range_breakout"
  | "earnings_drift"
  | "vix_mean_reversion"
  | "statistical_pairs_trading"
  | "trend_following_pullback"
  | "qqe_ssl_hybrid"
  | "ibs_mean_reversion"
  | "rsi2_mean_reversion"
  | "cumulative_rsi2_mean_reversion"
  | "connors_3day_low"
  | "month_turn_spy";

export type StrategyPipelineStatus =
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

export interface StrategyPipelineRow {
  strategyName: CandidateStrategyName;
  label: string;
  status: StrategyPipelineStatus;
  missingData: string[];
  blockingReason: string | null;
  dataRequirements: string[];
  lastResultsSummary: {
    backtest: unknown | null;
    walkForward: unknown | null;
    tournament: unknown | null;
    paper: unknown | null;
  };
  ids: {
    lastBacktestId: number | null;
    lastWalkforwardId: number | null;
    lastTournamentId: number | null;
    paperActivationId: number | null;
  };
  nextActionRequired: string;
  updatedAt: string;
}

type PipelineStorage = Pick<
  IStorage,
  | "getResearchMarketBars"
  | "getResearchEvents"
  | "upsertStrategyResearchStatus"
  | "getStrategyResearchStatus"
  | "listStrategyResearchStatuses"
  | "getBacktestRun"
  | "getStrategyTournamentRun"
  | "getPaperStrategyActivation"
  | "listPaperValidationReports"
>;

const CANDIDATES: Array<{ strategyName: CandidateStrategyName; label: string; dataRequirements: string[] }> = [
  { strategyName: "relative_strength_rotation", label: "Relative Strength Rotation", dataRequirements: ["daily_bars"] },
  { strategyName: "opening_range_breakout", label: "Opening Range Breakout", dataRequirements: ["30min_bars", "5min_bars", "vix_bars", "earnings_events"] },
  { strategyName: "earnings_drift", label: "Earnings Drift", dataRequirements: ["earnings_events"] },
  { strategyName: "vix_mean_reversion", label: "VIX Mean Reversion", dataRequirements: ["vix_bars", "daily_bars"] },
  { strategyName: "trend_following_pullback", label: "50/200 Trend Pullback", dataRequirements: ["daily_bars"] },
  { strategyName: "qqe_ssl_hybrid", label: "QQE MOD + SSL Hybrid", dataRequirements: ["daily_bars"] },
  { strategyName: "ibs_mean_reversion", label: "IBS ETF Mean Reversion", dataRequirements: ["daily_bars", "adjusted_price_metadata"] },
  { strategyName: "rsi2_mean_reversion", label: "RSI(2) ETF Mean Reversion", dataRequirements: ["daily_bars", "adjusted_price_metadata"] },
  { strategyName: "cumulative_rsi2_mean_reversion", label: "Cumulative RSI(2) ETF Mean Reversion", dataRequirements: ["daily_bars", "adjusted_price_metadata"] },
  { strategyName: "connors_3day_low", label: "Connors 3-Day Low", dataRequirements: ["daily_bars", "adjusted_price_metadata"] },
  { strategyName: "month_turn_spy", label: "SPY Month-Turn", dataRequirements: ["daily_bars", "adjusted_price_metadata"] },
  {
    strategyName: "statistical_pairs_trading",
    label: "Statistical Pairs Trading",
    dataRequirements: ["daily_bars", "adjusted_price_metadata", "short_borrow_model", "paired_leg_accounting"],
  },
];

const DEFAULT_DAILY_SYMBOLS = ["AAPL", "MSFT", "NVDA", "GOOGL", "META", "AMZN", "TSLA", "JPM", "V", "UNH"];
const DEFAULT_INTRADAY_SYMBOLS = ["SPY", "QQQ", "AAPL", "MSFT", "NVDA", "AMZN", "META", "GOOGL", "TSLA", "JPM"];
const DEFAULT_PAIR_SYMBOLS = ["MSFT", "GOOGL", "JPM", "BAC", "XOM", "CVX", "COST", "WMT"];

function daysAgoIso(days: number, now = new Date()): string {
  const date = new Date(now);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString();
}

function parseJson(value: string | null | undefined): unknown | null {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function summarizeBacktestRun(run: BacktestRunRow | null): unknown | null {
  if (!run) return null;
  return {
    id: run.id,
    kind: run.kind,
    status: run.status,
    createdAt: run.createdAt,
    completedAt: run.completedAt,
    errorMessage: run.errorMessage,
    summary: parseJson(run.summaryJson),
  };
}

function summarizeTournament(run: StrategyTournamentRunRow | undefined): unknown | null {
  if (!run) return null;
  return {
    id: run.id,
    status: run.status,
    createdAt: run.createdAt,
    completedAt: run.completedAt,
    report: parseJson(run.reportJson),
    failureReasons: parseJson(run.failureReasonsJson),
  };
}

function summarizePaper(
  activation: PaperStrategyActivationRow | null,
  validations: PaperValidationReportRow[],
): unknown | null {
  if (!activation) return null;
  return {
    activation: {
      id: activation.id,
      strategy: activation.strategy,
      status: activation.status,
      activatedAt: activation.activatedAt,
      pausedAt: activation.pausedAt,
      stoppedAt: activation.stoppedAt,
      latestValidationStatus: activation.latestValidationStatus,
      config: parseJson(activation.configSnapshotJson),
    },
    latestValidation: validations[0]
      ? {
          id: validations[0].id,
          status: validations[0].status,
          generatedAt: validations[0].generatedAt,
          report: parseJson(validations[0].reportJson),
          failureReasons: parseJson(validations[0].failureReasonsJson),
        }
      : null,
  };
}

function candidateFor(strategyName: string) {
  return CANDIDATES.find((candidate) => candidate.strategyName === strategyName);
}

async function countBars(
  storage: PipelineStorage,
  userId: number,
  symbol: string,
  timeframe: string,
  startIso: string,
  endIso: string,
  source?: string,
): Promise<number> {
  const rows = await storage.getResearchMarketBars(userId, {
    symbol,
    timeframe,
    source,
    startIso,
    endIso,
  });
  return rows.length;
}

async function hasBarCoverage(
  storage: PipelineStorage,
  userId: number,
  symbol: string,
  timeframe: string,
  startIso: string,
  endIso: string,
  minimumRows: number,
  source?: string,
): Promise<boolean> {
  const rows = await storage.getResearchMarketBars(userId, { symbol, timeframe, source, startIso, endIso });
  if (rows.length < minimumRows) return false;
  const start = new Date(startIso);
  const end = new Date(endIso);
  const first = new Date(rows[0]!.timestamp);
  const last = new Date(rows[rows.length - 1]!.timestamp);
  const permittedBoundaryGapMs = 14 * 24 * 60 * 60 * 1000;
  return first.getTime() <= start.getTime() + permittedBoundaryGapMs && last.getTime() >= end.getTime() - permittedBoundaryGapMs;
}

export async function missingDataForStrategy(
  storage: PipelineStorage,
  userId: number,
  strategyName: CandidateStrategyName,
  options: {
    startDate?: string;
    endDate?: string;
    symbols?: string[];
    now?: Date;
  } = {},
): Promise<string[]> {
  const now = options.now ?? new Date();
  const endIso = options.endDate ? `${options.endDate}T23:59:59.999Z` : now.toISOString();
  const dailyStartIso = options.startDate ? `${options.startDate}T00:00:00.000Z` : daysAgoIso(365, now);
  const intradayStartIso = options.startDate ? `${options.startDate}T00:00:00.000Z` : daysAgoIso(90, now);
  const missing: string[] = [];

  if (
    strategyName === "relative_strength_rotation" ||
    strategyName === "trend_following_pullback" ||
    strategyName === "qqe_ssl_hybrid" ||
    strategyName === "ibs_mean_reversion" ||
    strategyName === "rsi2_mean_reversion" ||
    strategyName === "cumulative_rsi2_mean_reversion" ||
    strategyName === "connors_3day_low" ||
    strategyName === "month_turn_spy"
  ) {
    const isDailyEtfMeanReversion =
      strategyName === "ibs_mean_reversion" ||
      strategyName === "rsi2_mean_reversion" ||
      strategyName === "cumulative_rsi2_mean_reversion" ||
      strategyName === "connors_3day_low" ||
      strategyName === "month_turn_spy";
    const symbols = options.symbols?.length
      ? options.symbols
      : isDailyEtfMeanReversion
        ? strategyName === "month_turn_spy" ? ["SPY"] : ["SPY", "QQQ", "IWM"]
        : DEFAULT_DAILY_SYMBOLS;
    const counts = await Promise.all(symbols.map((symbol) => countBars(storage, userId, symbol, "1Day", dailyStartIso, endIso)));
    if (counts.filter((count) => count >= 60).length < Math.min(5, symbols.length)) missing.push("daily_bars");
  }
  if (strategyName === "statistical_pairs_trading") {
    const symbols = options.symbols?.length ? options.symbols : DEFAULT_PAIR_SYMBOLS;
    const counts = await Promise.all(symbols.map((symbol) => countBars(storage, userId, symbol, "1Day", dailyStartIso, endIso)));
    if (counts.filter((count) => count >= 60).length < symbols.length) missing.push("daily_bars");
    // Existing market bars do not preserve adjustment provenance. A pairs backtest must not infer it.
    missing.push("adjusted_price_metadata", "short_borrow_model", "paired_leg_accounting");
  }
  if (strategyName === "opening_range_breakout") {
    const symbols = options.symbols?.length ? options.symbols : DEFAULT_INTRADAY_SYMBOLS;
    const [coverage30, coverage5, vixCount, earnings] = await Promise.all([
      Promise.all(symbols.map((symbol) => hasBarCoverage(storage, userId, symbol, "30Min", intradayStartIso, endIso, 50))),
      Promise.all(symbols.map((symbol) => hasBarCoverage(storage, userId, symbol, "5Min", intradayStartIso, endIso, 250))),
      countBars(storage, userId, "$VIX", "1Day", dailyStartIso, endIso, "yahoo"),
      storage.getResearchEvents(userId, { category: "earnings", startIso: dailyStartIso, endIso }),
    ]);
    if (coverage30.filter(Boolean).length < Math.min(5, symbols.length)) missing.push("30min_bars");
    if (coverage5.filter(Boolean).length < Math.min(5, symbols.length)) missing.push("5min_bars");
    if (vixCount < 120) missing.push("vix_bars");
    if (earnings.length === 0) missing.push("earnings_events");
  }
  if (strategyName === "earnings_drift") {
    const events = await storage.getResearchEvents(userId, {
      category: "earnings",
      startIso: dailyStartIso,
      endIso,
    });
    if (events.length === 0) missing.push("earnings_events");
  }
  if (strategyName === "vix_mean_reversion") {
    const [vixCount, spyCount] = await Promise.all([
      countBars(storage, userId, "$VIX", "1Day", dailyStartIso, endIso, "yahoo"),
      countBars(storage, userId, "SPY", "1Day", dailyStartIso, endIso, "alpaca"),
    ]);
    if (vixCount < 120) missing.push("vix_bars");
    if (spyCount < 120) missing.push("daily_bars");
  }
  return missing;
}

function deriveStatus(params: {
  persisted: StrategyResearchStatusRow | null;
  missingData: string[];
}): StrategyPipelineStatus {
  if (params.missingData.length > 0) return "waiting";
  if (params.persisted?.status) return params.persisted.status as StrategyPipelineStatus;
  return "ready";
}

function nextActionFor(status: StrategyPipelineStatus, missingData: string[], blockingReason: string | null): string {
  if (missingData.length > 0) return `Populate missing data: ${missingData.join(", ")}`;
  if (blockingReason) return blockingReason;
  if (status === "ready") return "Run backtest";
  if (status === "queued" || status === "running") return "Wait for job completion";
  if (status === "backtest_ok") return "Run walk-forward validation";
  if (status === "wf_ok") return "Run tournament comparison";
  if (status === "paper_queue") return "Review paper activation gate";
  if (status === "paper_active") return "Monitor 30 trading days";
  if (status === "blocked") return "Resolve blocker";
  return "Review results";
}

export async function seedStrategyPipelineStatuses(
  storage: PipelineStorage,
  userId: number,
): Promise<StrategyResearchStatusRow[]> {
  const now = new Date().toISOString();
  const existing = await storage.listStrategyResearchStatuses(userId);
  const byStrategy = new Map(existing.map((row) => [row.strategyName, row]));
  const seeded: StrategyResearchStatusRow[] = [];
  for (const candidate of CANDIDATES) {
    const current = byStrategy.get(candidate.strategyName);
    if (current) {
      seeded.push(current);
      continue;
    }
    const missingData = await missingDataForStrategy(storage, userId, candidate.strategyName);
    seeded.push(await storage.upsertStrategyResearchStatus(userId, {
      strategyName: candidate.strategyName,
      status: missingData.length > 0 ? "waiting" : "ready",
      lastBacktestId: null,
      lastWalkforwardId: null,
      lastTournamentId: null,
      paperActivationId: null,
      blockingReason: null,
      dataRequirements: JSON.stringify(missingData),
      updatedAt: now,
    }));
  }
  return seeded;
}

export async function buildStrategyPipeline(
  storage: PipelineStorage,
  userId: number,
): Promise<{ ok: true; generatedAt: string; strategies: StrategyPipelineRow[] }> {
  await seedStrategyPipelineStatuses(storage, userId);
  const persistedRows = await storage.listStrategyResearchStatuses(userId);
  const persistedByStrategy = new Map(persistedRows.map((row) => [row.strategyName, row]));
  const strategies: StrategyPipelineRow[] = [];

  for (const candidate of CANDIDATES) {
    const persisted = persistedByStrategy.get(candidate.strategyName) ?? null;
    const missingData = await missingDataForStrategy(storage, userId, candidate.strategyName);
    const status = deriveStatus({ persisted, missingData });
    const persistedDataRequirements = persisted?.dataRequirements
      ? (parseJson(persisted.dataRequirements) as string[] | null) ?? []
      : [];
    const effectiveMissingData =
      missingData.length > 0
        ? missingData
        : status === "waiting" || status === "blocked"
          ? persistedDataRequirements
          : [];
    const backtest = persisted?.lastBacktestId ? await storage.getBacktestRun(persisted.lastBacktestId, userId) : null;
    const walkForward = persisted?.lastWalkforwardId ? await storage.getBacktestRun(persisted.lastWalkforwardId, userId) : null;
    const tournament = persisted?.lastTournamentId ? await storage.getStrategyTournamentRun(persisted.lastTournamentId, userId) : undefined;
    const paper = persisted?.paperActivationId
      ? await storage.getPaperStrategyActivation(userId, candidate.strategyName)
      : null;
    const validations = paper
      ? await storage.listPaperValidationReports(userId, { activationId: paper.id, limit: 5 })
      : [];
    strategies.push({
      strategyName: candidate.strategyName,
      label: candidate.label,
      status,
      missingData: effectiveMissingData,
      blockingReason: persisted?.blockingReason ?? null,
      dataRequirements: persistedDataRequirements,
      lastResultsSummary: {
        backtest: summarizeBacktestRun(backtest ?? null),
        walkForward: summarizeBacktestRun(walkForward ?? null),
        tournament: summarizeTournament(tournament),
        paper: summarizePaper(paper, validations),
      },
      ids: {
        lastBacktestId: persisted?.lastBacktestId ?? null,
        lastWalkforwardId: persisted?.lastWalkforwardId ?? null,
        lastTournamentId: persisted?.lastTournamentId ?? null,
        paperActivationId: persisted?.paperActivationId ?? null,
      },
      nextActionRequired: nextActionFor(status, effectiveMissingData, persisted?.blockingReason ?? null),
      updatedAt: persisted?.updatedAt ?? new Date(0).toISOString(),
    });
  }
  return {
    ok: true,
    generatedAt: new Date().toISOString(),
    strategies,
  };
}

export function assertCandidateStrategy(strategyName: string): CandidateStrategyName {
  const candidate = candidateFor(strategyName);
  if (!candidate) {
    throw new Error(`Unknown candidate strategy: ${strategyName}`);
  }
  return candidate.strategyName;
}
