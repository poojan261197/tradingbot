import type {
  PaperStrategyActivationRow,
  PaperValidationReportRow,
  StrategySweepVariantRow,
  StrategyTournamentRunRow,
  Trade,
} from "@shared/schema";
import type { BacktestResult, WalkForwardReport } from "../backtest/types";
import type { IStorage } from "../storage-types";
import { getLatestMacroSnapshotAsOf } from "./macro-backfill";
import { eventContextLabels, getEventWindowFlagsAsOf, type EventContextLabel } from "./event-context";
import type {
  MacroRegimeLabel,
  MacroRegimePerformance,
  StrategyTournamentEntry,
  StrategyTournamentReport,
} from "./tournament";

export type PaperDriftStatus = "pending" | "passed" | "failed" | "quarantined";

export interface PaperDriftGates {
  minPaperTrades: number;
  maxExpectancyDriftPct: number;
  maxPaperDrawdownPct: number;
  minPaperProfitFactor: number;
  rejectWorseRiskOff?: boolean;
  rejectWorseMajorEventDay?: boolean;
  quarantine?: boolean;
}

export interface AttributedPaperTrade {
  tradeId: number;
  activationId: number;
  sweepRunId: number | null;
  sweepVariantId: number | null;
  tournamentRunId: number;
  sourceBacktestRunId: number | null;
  strategy: string;
  symbol: string;
  entryTime: string;
  exitTime: string | null;
  pnl: number;
  macroRegime: MacroRegimeLabel;
  eventContexts: EventContextLabel[];
  slippagePct: number | null;
  fillIssue: string | null;
}

export interface PaperOutcomeDriftReport {
  generatedAt: string;
  status: PaperDriftStatus;
  activation: {
    id: number;
    strategy: string;
    sourceTournamentRunId: number;
    sourceBacktestRunId: number | null;
    sweepRunId: number | null;
    sweepVariantId: number | null;
  };
  gates: PaperDriftGates;
  paper: {
    tradeCount: number;
    winRate: number;
    profitFactor: number;
    expectancy: number;
    maxDrawdown: number;
    maxDrawdownPct: number;
    totalNetPnL: number;
    avgSlippagePct: number | null;
    fillIssues: number;
  };
  expected: {
    tradeCount: number;
    winRate: number;
    profitFactor: number;
    expectancy: number;
    maxDrawdownPct: number;
    byMacroRegime: Record<MacroRegimeLabel, MacroRegimePerformance>;
    byEventContext: Partial<Record<EventContextLabel, MacroRegimePerformance>>;
  };
  drift: {
    expectancyDriftPct: number | null;
    profitFactorDelta: number | null;
    winRateDelta: number | null;
    byMacroRegime: Record<MacroRegimeLabel, { expectedExpectancy: number; paperExpectancy: number; driftPct: number | null; paperTradeCount: number }>;
    byEventContext: Partial<Record<EventContextLabel, { expectedExpectancy: number; paperExpectancy: number; driftPct: number | null; paperTradeCount: number }>>;
  };
  autoPause: {
    triggered: boolean;
    reasons: string[];
    walkForwardMaxFoldDrawdownPct: number | null;
    walkForwardMinFoldWinRate: number | null;
  };
  attributedTrades: AttributedPaperTrade[];
  failureReasons: string[];
  decision: string;
}

export interface RunPaperOutcomeValidationInput {
  activationId?: number;
  gates?: Partial<PaperDriftGates>;
}

export interface RunPaperOutcomeValidationResult {
  reports: PaperValidationReportRow[];
  parsedReports: PaperOutcomeDriftReport[];
}

export interface PaperOutcomeValidationStorage
  extends Pick<
    IStorage,
    | "getPaperStrategyActivations"
    | "getBacktestRun"
    | "getTrades"
    | "getStrategyTournamentRun"
    | "listStrategySweepRuns"
    | "listStrategySweepVariants"
    | "getResearchEvents"
    | "savePaperValidationReport"
    | "listPaperValidationReports"
    | "updatePaperStrategyActivation"
  > {}

const EVENT_CONTEXTS: EventContextLabel[] = [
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

export const DEFAULT_PAPER_DRIFT_GATES: PaperDriftGates = {
  minPaperTrades: 10,
  maxExpectancyDriftPct: 0.5,
  maxPaperDrawdownPct: 0.08,
  minPaperProfitFactor: 1.05,
  rejectWorseRiskOff: true,
  rejectWorseMajorEventDay: true,
  quarantine: false,
};

function round(value: number, digits = 4): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function tradingDaysBetween(startIso: string, endIso: string): number {
  const start = new Date(startIso);
  const end = new Date(endIso);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end < start) return 0;
  let days = 0;
  const cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()));
  const last = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate()));
  while (cursor <= last) {
    const dow = cursor.getUTCDay();
    if (dow !== 0 && dow !== 6) days += 1;
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return days;
}

function minimumTradingDaysFromConfig(activation: PaperStrategyActivationRow): number {
  const config = parseJson<{ minimumTradingDays?: unknown }>(activation.configSnapshotJson, {});
  const value = Number(config.minimumTradingDays);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

function readNumberEnv(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function readBooleanEnv(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw == null || raw.trim() === "") return fallback;
  const normalized = raw.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) return true;
  if (["0", "false", "no", "off"].includes(normalized)) return false;
  return fallback;
}

export function readPaperDriftGatesFromEnv(): PaperDriftGates {
  return {
    minPaperTrades: readNumberEnv("PAPER_VALIDATION_MIN_TRADES", DEFAULT_PAPER_DRIFT_GATES.minPaperTrades),
    maxExpectancyDriftPct: readNumberEnv("PAPER_VALIDATION_MAX_EXPECTANCY_DRIFT_PCT", DEFAULT_PAPER_DRIFT_GATES.maxExpectancyDriftPct),
    maxPaperDrawdownPct: readNumberEnv("PAPER_VALIDATION_MAX_DRAWDOWN_PCT", DEFAULT_PAPER_DRIFT_GATES.maxPaperDrawdownPct),
    minPaperProfitFactor: readNumberEnv("PAPER_VALIDATION_MIN_PROFIT_FACTOR", DEFAULT_PAPER_DRIFT_GATES.minPaperProfitFactor),
    rejectWorseRiskOff: readBooleanEnv("PAPER_VALIDATION_REJECT_WORSE_RISK_OFF", DEFAULT_PAPER_DRIFT_GATES.rejectWorseRiskOff ?? true),
    rejectWorseMajorEventDay: readBooleanEnv("PAPER_VALIDATION_REJECT_WORSE_MAJOR_EVENT_DAY", DEFAULT_PAPER_DRIFT_GATES.rejectWorseMajorEventDay ?? true),
    quarantine: readBooleanEnv("PAPER_VALIDATION_QUARANTINE_OVERRIDE", DEFAULT_PAPER_DRIFT_GATES.quarantine ?? false),
  };
}

function summarizeTrades(trades: Array<{ pnl: number }>): Omit<MacroRegimePerformance, "profitContributionPct"> {
  if (trades.length === 0) {
    return { tradeCount: 0, totalNetPnL: 0, winRate: 0, profitFactor: 0, expectancy: 0 };
  }
  const wins = trades.filter((trade) => trade.pnl > 0);
  const losses = trades.filter((trade) => trade.pnl < 0);
  const grossProfit = wins.reduce((sum, trade) => sum + trade.pnl, 0);
  const grossLoss = Math.abs(losses.reduce((sum, trade) => sum + trade.pnl, 0));
  const totalNetPnL = trades.reduce((sum, trade) => sum + trade.pnl, 0);
  return {
    tradeCount: trades.length,
    totalNetPnL: round(totalNetPnL, 2),
    winRate: round(wins.length / trades.length, 4),
    profitFactor: grossLoss > 0 ? round(grossProfit / grossLoss, 4) : grossProfit > 0 ? 999 : 0,
    expectancy: round(totalNetPnL / trades.length, 4),
  };
}

function maxDrawdown(trades: AttributedPaperTrade[]): { maxDrawdown: number; maxDrawdownPct: number } {
  let equity = 0;
  let highWater = 0;
  let maxDd = 0;
  for (const trade of [...trades].sort((a, b) => (a.exitTime ?? a.entryTime).localeCompare(b.exitTime ?? b.entryTime))) {
    equity += trade.pnl;
    highWater = Math.max(highWater, equity);
    maxDd = Math.max(maxDd, highWater - equity);
  }
  const grossExposure = trades.reduce((sum, trade) => sum + Math.abs(trade.pnl), 0);
  return {
    maxDrawdown: round(maxDd, 2),
    maxDrawdownPct: grossExposure > 0 ? round(maxDd / grossExposure, 4) : 0,
  };
}

function driftPct(actual: number, expected: number): number | null {
  if (!Number.isFinite(expected) || expected === 0) return null;
  return round((actual - expected) / Math.abs(expected), 4);
}

function findEntry(report: StrategyTournamentReport, strategy: string): StrategyTournamentEntry | null {
  return report.entries.find((entry) => entry.strategy === strategy) ?? null;
}

async function findSweepVariantForTournament(
  storage: Pick<IStorage, "listStrategySweepRuns" | "listStrategySweepVariants">,
  userId: number,
  tournamentRunId: number,
): Promise<StrategySweepVariantRow | null> {
  const sweepRuns = await storage.listStrategySweepRuns(userId, { limit: 200 });
  for (const sweepRun of sweepRuns) {
    const variants = await storage.listStrategySweepVariants(userId, sweepRun.id);
    const variant = variants.find((candidate) => candidate.tournamentRunId === tournamentRunId);
    if (variant) return variant;
  }
  return null;
}

function activationTradeWindow(activation: PaperStrategyActivationRow, trade: Trade): boolean {
  if (trade.status !== "closed" || trade.pnl == null) return false;
  if (trade.strategy !== activation.strategy) return false;
  if (trade.timestamp < activation.activatedAt) return false;
  const endedAt = activation.stoppedAt ?? null;
  if (endedAt && trade.timestamp > endedAt) return false;
  return true;
}

async function attributeTrades(
  storage: Pick<IStorage, "getResearchEvents">,
  userId: number,
  activation: PaperStrategyActivationRow,
  trades: Trade[],
  sweepVariant: StrategySweepVariantRow | null,
): Promise<AttributedPaperTrade[]> {
  const attributed: AttributedPaperTrade[] = [];
  for (const trade of trades) {
    const snapshot = await getLatestMacroSnapshotAsOf(storage, userId, trade.timestamp);
    const flags = await getEventWindowFlagsAsOf(storage, userId, {
      symbol: trade.symbol,
      asOfIso: trade.timestamp,
    });
    attributed.push({
      tradeId: trade.id,
      activationId: activation.id,
      sweepRunId: sweepVariant?.sweepRunId ?? null,
      sweepVariantId: sweepVariant?.id ?? null,
      tournamentRunId: activation.sourceTournamentRunId,
      sourceBacktestRunId: activation.sourceBacktestRunId,
      strategy: trade.strategy,
      symbol: trade.symbol,
      entryTime: trade.timestamp,
      exitTime: trade.closedAt,
      pnl: trade.pnl ?? 0,
      macroRegime: snapshot?.snapshot.derived.overallMacroRegime ?? "unknown",
      eventContexts: eventContextLabels(flags),
      slippagePct: null,
      fillIssue: trade.exitPrice == null ? "missing_exit_price" : null,
    });
  }
  return attributed;
}

function summarizeByMacro(trades: AttributedPaperTrade[]): Record<MacroRegimeLabel, MacroRegimePerformance> {
  const grouped: Record<MacroRegimeLabel, AttributedPaperTrade[]> = {
    risk_on: [],
    neutral: [],
    risk_off: [],
    unknown: [],
  };
  for (const trade of trades) grouped[trade.macroRegime].push(trade);
  const totalPositive = Math.max(0, trades.reduce((sum, trade) => sum + trade.pnl, 0));
  return Object.fromEntries((Object.keys(grouped) as MacroRegimeLabel[]).map((regime) => {
    const bucket = grouped[regime];
    const bucketPnl = bucket.reduce((sum, trade) => sum + trade.pnl, 0);
    return [regime, {
      ...summarizeTrades(bucket),
      profitContributionPct: totalPositive > 0 ? round(Math.max(0, bucketPnl) / totalPositive, 4) : 0,
    }];
  })) as Record<MacroRegimeLabel, MacroRegimePerformance>;
}

function summarizeByEvent(trades: AttributedPaperTrade[]): Record<EventContextLabel, MacroRegimePerformance> {
  const grouped = Object.fromEntries(EVENT_CONTEXTS.map((label) => [label, [] as AttributedPaperTrade[]])) as Record<EventContextLabel, AttributedPaperTrade[]>;
  for (const trade of trades) {
    for (const label of trade.eventContexts) grouped[label].push(trade);
  }
  const totalPositive = Math.max(0, trades.reduce((sum, trade) => sum + trade.pnl, 0));
  return Object.fromEntries(EVENT_CONTEXTS.map((label) => {
    const bucket = grouped[label];
    const bucketPnl = bucket.reduce((sum, trade) => sum + trade.pnl, 0);
    return [label, {
      ...summarizeTrades(bucket),
      profitContributionPct: totalPositive > 0 ? round(Math.max(0, bucketPnl) / totalPositive, 4) : 0,
    }];
  })) as Record<EventContextLabel, MacroRegimePerformance>;
}

function buildBucketDrift<T extends string>(
  labels: T[],
  paper: Record<T, MacroRegimePerformance>,
  expected: Partial<Record<T, MacroRegimePerformance>>,
): Record<T, { expectedExpectancy: number; paperExpectancy: number; driftPct: number | null; paperTradeCount: number }> {
  return Object.fromEntries(labels.map((label) => {
    const paperMetrics = paper[label];
    const expectedMetrics = expected[label];
    return [label, {
      expectedExpectancy: expectedMetrics?.expectancy ?? 0,
      paperExpectancy: paperMetrics.expectancy,
      driftPct: driftPct(paperMetrics.expectancy, expectedMetrics?.expectancy ?? 0),
      paperTradeCount: paperMetrics.tradeCount,
    }];
  })) as Record<T, { expectedExpectancy: number; paperExpectancy: number; driftPct: number | null; paperTradeCount: number }>;
}

function evaluateDrift(params: {
  gates: PaperDriftGates;
  paper: ReturnType<typeof summarizeTrades> & { maxDrawdownPct: number };
  expected: StrategyTournamentEntry;
  macroDrift: PaperOutcomeDriftReport["drift"]["byMacroRegime"];
  eventDrift: PaperOutcomeDriftReport["drift"]["byEventContext"];
}): { status: PaperDriftStatus; failureReasons: string[]; decision: string } {
  const failures: string[] = [];
  if (params.gates.quarantine) {
    return {
      status: "quarantined",
      failureReasons: ["Paper validation quarantine override is enabled."],
      decision: "Do not promote because paper validation quarantine override is enabled.",
    };
  }
  if (params.paper.tradeCount < params.gates.minPaperTrades) {
    return {
      status: "pending",
      failureReasons: [`paper sample size ${params.paper.tradeCount} < ${params.gates.minPaperTrades}`],
      decision: `Paper validation pending because paper sample size ${params.paper.tradeCount} < ${params.gates.minPaperTrades}.`,
    };
  }
  const expectancyDrift = driftPct(params.paper.expectancy, params.expected.expectancy);
  if (expectancyDrift != null && expectancyDrift < -Math.abs(params.gates.maxExpectancyDriftPct)) {
    failures.push(`paper expectancy drift ${expectancyDrift} < -${Math.abs(params.gates.maxExpectancyDriftPct)}`);
  }
  if (params.paper.maxDrawdownPct > params.gates.maxPaperDrawdownPct) {
    failures.push(`paper drawdown ${params.paper.maxDrawdownPct} > ${params.gates.maxPaperDrawdownPct}`);
  }
  if (params.paper.profitFactor < params.gates.minPaperProfitFactor) {
    failures.push(`paper profit factor ${params.paper.profitFactor} < ${params.gates.minPaperProfitFactor}`);
  }
  const riskOff = params.macroDrift.risk_off;
  if (
    params.gates.rejectWorseRiskOff &&
    riskOff.paperTradeCount > 0 &&
    riskOff.expectedExpectancy >= 0 &&
    riskOff.paperExpectancy < 0
  ) {
    failures.push(`risk_off paper expectancy ${riskOff.paperExpectancy} < expected ${riskOff.expectedExpectancy}`);
  }
  const macroEventDay = params.eventDrift.macro_event_day;
  if (
    params.gates.rejectWorseMajorEventDay &&
    macroEventDay &&
    macroEventDay.paperTradeCount > 0 &&
    macroEventDay.expectedExpectancy >= 0 &&
    macroEventDay.paperExpectancy < 0
  ) {
    failures.push(`major-event-day paper expectancy ${macroEventDay.paperExpectancy} < expected ${macroEventDay.expectedExpectancy}`);
  }

  if (failures.length > 0) {
    return {
      status: "failed",
      failureReasons: failures,
      decision: `Do not promote because ${failures.join("; ")}.`,
    };
  }
  return {
    status: "passed",
    failureReasons: [],
    decision: "Paper validation passed; paper behavior remains within configured research drift gates.",
  };
}

function extractWalkForwardGuardMetrics(resultJson: string | null | undefined): {
  maxFoldDrawdownPct: number | null;
  minFoldWinRate: number | null;
} {
  const report = parseJson<Partial<WalkForwardReport> | Partial<BacktestResult> | null>(resultJson, null);
  if (!report || (report as { kind?: string }).kind !== "walk_forward") {
    return { maxFoldDrawdownPct: null, minFoldWinRate: null };
  }
  const folds = Array.isArray((report as Partial<WalkForwardReport>).folds)
    ? (report as Partial<WalkForwardReport>).folds ?? []
    : [];
  const foldSummaries = folds
    .map((fold) => fold.testResult?.summary)
    .filter((summary): summary is BacktestResult["summary"] => summary != null);
  const drawdowns = foldSummaries
    .map((summary) => Number(summary.maxDrawdownPct))
    .filter(Number.isFinite);
  const winRates = foldSummaries
    .filter((summary) => Number(summary.totalTrades) > 0)
    .map((summary) => Number(summary.winRate))
    .filter(Number.isFinite);
  return {
    maxFoldDrawdownPct: drawdowns.length ? Math.max(...drawdowns) : null,
    minFoldWinRate: winRates.length ? Math.min(...winRates) : null,
  };
}

async function evaluateAutoPause(
  storage: Pick<IStorage, "getBacktestRun">,
  userId: number,
  activation: PaperStrategyActivationRow,
  report: PaperOutcomeDriftReport,
  gates: PaperDriftGates,
): Promise<PaperOutcomeDriftReport["autoPause"]> {
  if (activation.sourceBacktestRunId == null || report.paper.tradeCount < Math.max(1, gates.minPaperTrades)) {
    return {
      triggered: false,
      reasons: [],
      walkForwardMaxFoldDrawdownPct: null,
      walkForwardMinFoldWinRate: null,
    };
  }
  const sourceRun = await storage.getBacktestRun(activation.sourceBacktestRunId, userId);
  const metrics = extractWalkForwardGuardMetrics(sourceRun?.resultJson);
  const reasons: string[] = [];
  if (
    metrics.maxFoldDrawdownPct != null &&
    report.paper.maxDrawdownPct > metrics.maxFoldDrawdownPct * 2
  ) {
    reasons.push(
      `paper drawdown ${report.paper.maxDrawdownPct} > 2x max walk-forward fold drawdown ${metrics.maxFoldDrawdownPct}`,
    );
  }
  if (
    metrics.minFoldWinRate != null &&
    report.paper.winRate < metrics.minFoldWinRate
  ) {
    reasons.push(
      `paper win rate ${report.paper.winRate} < minimum walk-forward fold win rate ${metrics.minFoldWinRate}`,
    );
  }
  return {
    triggered: reasons.length > 0,
    reasons,
    walkForwardMaxFoldDrawdownPct: metrics.maxFoldDrawdownPct,
    walkForwardMinFoldWinRate: metrics.minFoldWinRate,
  };
}

export async function buildPaperOutcomeDriftReport(
  storage: PaperOutcomeValidationStorage,
  userId: number,
  activation: PaperStrategyActivationRow,
  gates: PaperDriftGates,
  generatedAt = new Date().toISOString(),
): Promise<PaperOutcomeDriftReport> {
  const tournament = await storage.getStrategyTournamentRun(activation.sourceTournamentRunId, userId);
  if (!tournament) throw new Error(`Tournament run ${activation.sourceTournamentRunId} was not found.`);
  const report = parseJson<StrategyTournamentReport | null>(tournament.reportJson, null);
  const expectedEntry = report ? findEntry(report, activation.strategy) : null;
  if (!expectedEntry) throw new Error(`Strategy ${activation.strategy} was not found in tournament report ${activation.sourceTournamentRunId}.`);

  const sweepVariant = await findSweepVariantForTournament(storage, userId, activation.sourceTournamentRunId);
  const allTrades = await storage.getTrades(userId);
  const closedTrades = allTrades.filter((trade) => activationTradeWindow(activation, trade));
  const attributedTrades = await attributeTrades(storage, userId, activation, closedTrades, sweepVariant);
  const paperSummary = summarizeTrades(attributedTrades);
  const drawdown = maxDrawdown(attributedTrades);
  const byMacro = summarizeByMacro(attributedTrades);
  const byEvent = summarizeByEvent(attributedTrades);
  const macroDrift = buildBucketDrift(["risk_on", "neutral", "risk_off", "unknown"], byMacro, expectedEntry.byMacroRegime);
  const eventDrift = buildBucketDrift(EVENT_CONTEXTS, byEvent, expectedEntry.byEventContext);
  const evaluation = evaluateDrift({
    gates,
    paper: { ...paperSummary, maxDrawdownPct: drawdown.maxDrawdownPct },
    expected: expectedEntry,
    macroDrift,
    eventDrift,
  });
  const minimumTradingDays = minimumTradingDaysFromConfig(activation);
  const elapsedTradingDays = minimumTradingDays > 0
    ? tradingDaysBetween(activation.activatedAt, generatedAt)
    : minimumTradingDays;
  const ageLimited =
    minimumTradingDays > 0 && elapsedTradingDays < minimumTradingDays
      ? {
          status: "pending" as const,
          failureReasons: [
            ...evaluation.failureReasons,
            `paper age ${elapsedTradingDays} trading days < required ${minimumTradingDays}`,
          ],
          decision:
            `Paper validation pending because paper age ${elapsedTradingDays} trading days < required ${minimumTradingDays}.`,
        }
      : evaluation;

  return {
    generatedAt,
    status: ageLimited.status,
    activation: {
      id: activation.id,
      strategy: activation.strategy,
      sourceTournamentRunId: activation.sourceTournamentRunId,
      sourceBacktestRunId: activation.sourceBacktestRunId,
      sweepRunId: sweepVariant?.sweepRunId ?? null,
      sweepVariantId: sweepVariant?.id ?? null,
    },
    gates,
    paper: {
      ...paperSummary,
      maxDrawdown: drawdown.maxDrawdown,
      maxDrawdownPct: drawdown.maxDrawdownPct,
      avgSlippagePct: null,
      fillIssues: attributedTrades.filter((trade) => trade.fillIssue != null).length,
    },
    expected: {
      tradeCount: expectedEntry.totalTrades,
      winRate: expectedEntry.winRate,
      profitFactor: expectedEntry.profitFactor,
      expectancy: expectedEntry.expectancy,
      maxDrawdownPct: expectedEntry.maxDrawdownPct,
      byMacroRegime: expectedEntry.byMacroRegime,
      byEventContext: expectedEntry.byEventContext,
    },
    drift: {
      expectancyDriftPct: driftPct(paperSummary.expectancy, expectedEntry.expectancy),
      profitFactorDelta: round(paperSummary.profitFactor - expectedEntry.profitFactor, 4),
      winRateDelta: round(paperSummary.winRate - expectedEntry.winRate, 4),
      byMacroRegime: macroDrift,
      byEventContext: eventDrift,
    },
    attributedTrades,
    autoPause: {
      triggered: false,
      reasons: [],
      walkForwardMaxFoldDrawdownPct: null,
      walkForwardMinFoldWinRate: null,
    },
    failureReasons: ageLimited.failureReasons,
    decision: ageLimited.decision,
  };
}

export async function runPaperOutcomeValidation(
  storage: PaperOutcomeValidationStorage,
  userId: number,
  input: RunPaperOutcomeValidationInput = {},
): Promise<RunPaperOutcomeValidationResult> {
  const gates = { ...readPaperDriftGatesFromEnv(), ...input.gates };
  const activations = await storage.getPaperStrategyActivations(userId, { limit: 500 });
  const targets = activations.filter((activation) =>
    input.activationId != null
      ? activation.id === input.activationId
      : activation.status === "paper_active",
  );
  const savedReports: PaperValidationReportRow[] = [];
  const parsedReports: PaperOutcomeDriftReport[] = [];
  for (const activation of targets) {
    const parsedReport = await buildPaperOutcomeDriftReport(storage, userId, activation, gates);
    const autoPause = await evaluateAutoPause(storage, userId, activation, parsedReport, gates);
    parsedReport.autoPause = autoPause;
    if (autoPause.triggered) {
      parsedReport.decision = `${parsedReport.decision} Auto-paused because ${autoPause.reasons.join("; ")}.`;
    }
    const saved = await storage.savePaperValidationReport(userId, {
      activationId: activation.id,
      sourceTournamentRunId: activation.sourceTournamentRunId,
      sourceBacktestRunId: activation.sourceBacktestRunId,
      strategy: activation.strategy,
      status: parsedReport.status,
      paperTradeCount: parsedReport.paper.tradeCount,
      expectedExpectancy: parsedReport.expected.expectancy,
      paperExpectancy: parsedReport.paper.expectancy,
      driftPct: parsedReport.drift.expectancyDriftPct,
      reportJson: JSON.stringify(parsedReport),
      failureReasonsJson: JSON.stringify([...parsedReport.failureReasons, ...autoPause.reasons]),
      generatedAt: parsedReport.generatedAt,
    });
    savedReports.push(saved);
    parsedReports.push(parsedReport);

    if (autoPause.triggered) {
      await storage.updatePaperStrategyActivation(activation.id, {
        status: "paused",
        updatedAt: parsedReport.generatedAt,
        pausedAt: parsedReport.generatedAt,
        latestValidationStatus: "auto_paused",
        notes: [activation.notes, parsedReport.decision].filter(Boolean).join("\n"),
      }, userId);
    } else if (parsedReport.status === "failed" || parsedReport.status === "quarantined") {
      await storage.updatePaperStrategyActivation(activation.id, {
        status: "failed_validation",
        updatedAt: parsedReport.generatedAt,
        latestValidationStatus: parsedReport.status,
        notes: [activation.notes, parsedReport.decision].filter(Boolean).join("\n"),
      }, userId);
    } else {
      await storage.updatePaperStrategyActivation(activation.id, {
        updatedAt: parsedReport.generatedAt,
        latestValidationStatus: parsedReport.status,
      }, userId);
    }
  }
  return { reports: savedReports, parsedReports };
}

export async function getPaperValidationHistory(
  storage: Pick<IStorage, "listPaperValidationReports">,
  userId: number,
  options?: { limit?: number; status?: string; activationId?: number },
): Promise<Array<PaperValidationReportRow & { report: PaperOutcomeDriftReport | null; failureReasons: string[] }>> {
  const rows = await storage.listPaperValidationReports(userId, options);
  return rows.map((row) => ({
    ...row,
    report: parseJson<PaperOutcomeDriftReport | null>(row.reportJson, null),
    failureReasons: parseJson<string[]>(row.failureReasonsJson, []),
  }));
}

export async function getActivePaperValidationSnapshot(
  storage: PaperOutcomeValidationStorage,
  userId: number,
): Promise<{
  activations: PaperStrategyActivationRow[];
  latestReports: Array<PaperValidationReportRow & { report: PaperOutcomeDriftReport | null; failureReasons: string[] }>;
}> {
  const activations = await storage.getPaperStrategyActivations(userId, { limit: 100 });
  const latestReports = await getPaperValidationHistory(storage, userId, { limit: 100 });
  return {
    activations: activations.filter((activation) => activation.status === "paper_active" || activation.status === "failed_validation"),
    latestReports,
  };
}
