import type {
  ExecutionCostProfileRow,
  PaperStrategyActivationRow,
  PaperValidationReportRow,
  PortfolioOptimizationHistoryRow,
  StrategyTournamentRunRow,
} from "@shared/schema";
import type { IStorage } from "../storage-types";
import { resolveSectorForSymbol } from "../risk/portfolio-risk";
import type {
  MacroRegimeLabel,
  MacroRegimePerformance,
  StrategyTournamentEntry,
  StrategyTournamentReport,
} from "./tournament";
import type { EventContextLabel } from "./event-context";
import type { AttributedPaperTrade, PaperOutcomeDriftReport } from "./paper-outcome-drift";

export type PortfolioAllocationMode =
  | "equal_weight"
  | "expectancy_weighted"
  | "inverse_drawdown_weighted"
  | "capped_kelly";

export type PortfolioAllocationDecision = "approved" | "blocked" | "empty";

export interface PortfolioAllocationCaps {
  maxWeightPerStrategy: number;
  maxSymbolExposure: number;
  maxTotalDrawdownPct: number;
  maxCorrelatedAllocation: number;
  maxMacroConcentration: number;
  maxEventConcentration: number;
  correlationThreshold: number;
}

export interface PortfolioAllocationCandidate {
  activationId: number;
  strategy: string;
  sourceTournamentRunId: number;
  sourceBacktestRunId: number | null;
  sweepRunId: number | null;
  sweepVariantId: number | null;
  status: string;
  expectedExpectancy: number;
  expectedProfitFactor: number;
  expectedWinRate: number;
  expectedMaxDrawdownPct: number;
  expectedTradeCount: number;
  paperExpectancy: number | null;
  paperProfitFactor: number | null;
  paperWinRate: number | null;
  paperTradeCount: number;
  realizedPaperReturn: number;
  executionCostAdjustedExpectancy: number;
  executionCostModel: StrategyTournamentReport["executionCostModel"] | null;
  bySymbol: StrategyTournamentEntry["bySymbol"];
  byMacroRegime: StrategyTournamentEntry["byMacroRegime"];
  byEventContext: StrategyTournamentEntry["byEventContext"];
  attributedTrades: AttributedPaperTrade[];
  configSnapshot: unknown;
  promotionGateSnapshot: unknown;
}

export interface PortfolioAllocationWeight {
  activationId: number;
  strategy: string;
  weight: number;
  rawWeight: number;
  capped: boolean;
  expectedExpectancy: number;
  paperExpectancy: number | null;
  maxDrawdownPct: number;
  executionCostAdjustedExpectancy: number;
}

export interface PortfolioAllocationReport {
  generatedAt: string;
  mode: PortfolioAllocationMode;
  caps: PortfolioAllocationCaps;
  decision: PortfolioAllocationDecision;
  candidates: PortfolioAllocationCandidate[];
  excludedCandidates: Array<{ activationId: number; strategy: string; status: string; reason: string }>;
  weights: PortfolioAllocationWeight[];
  simulation: {
    expectedReturn: number;
    expectedExpectancy: number;
    paperExpectancy: number | null;
    realizedPaperReturn: number;
    maxDrawdownPct: number;
    sharpeLikeScore: number;
    equityCurve: Array<{ timestamp: string; equity: number; drawdownPct: number }>;
  };
  exposure: {
    bySymbol: Record<string, number>;
    bySector: Record<string, number>;
    byMacroRegime: Record<MacroRegimeLabel, number>;
    byEventContext: Partial<Record<EventContextLabel, number>>;
  };
  correlation: {
    pairCount: number;
    maxCorrelation: number;
    averageCorrelation: number;
    highCorrelationPairs: Array<{ pair: string; correlation: number; combinedWeight: number }>;
  };
  executionCosts: {
    latestProfile: ExecutionCostProfileRow | null;
    source: string;
    sampleSize: number;
    avgSlippageBps: number | null;
    p95SlippageBps: number | null;
    includedInExpectancy: boolean;
  };
  failureReasons: string[];
  notes: string[];
}

export interface RunPortfolioAllocationInput {
  mode?: PortfolioAllocationMode;
  caps?: Partial<PortfolioAllocationCaps>;
  generatedAt?: string;
}

export interface PortfolioAllocationResult {
  row: PortfolioOptimizationHistoryRow;
  report: PortfolioAllocationReport;
}

export interface PortfolioAllocationStorage
  extends Pick<
    IStorage,
    | "getPaperStrategyActivations"
    | "listPaperValidationReports"
    | "getStrategyTournamentRun"
    | "savePortfolioOptimizationHistory"
    | "getPortfolioOptimizationHistory"
    | "getLatestExecutionCostProfile"
  > {}

const RESEARCH_METHOD_PREFIX = "research_portfolio_";

export const DEFAULT_PORTFOLIO_ALLOCATION_CAPS: PortfolioAllocationCaps = {
  maxWeightPerStrategy: 0.35,
  maxSymbolExposure: 0.45,
  maxTotalDrawdownPct: 0.12,
  maxCorrelatedAllocation: 0.55,
  maxMacroConcentration: 0.75,
  maxEventConcentration: 0.7,
  correlationThreshold: 0.75,
};

const MACRO_LABELS: MacroRegimeLabel[] = ["risk_on", "neutral", "risk_off", "unknown"];
const EVENT_LABELS: EventContextLabel[] = [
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

function round(value: number, digits = 4): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function normalizeMode(mode: unknown): PortfolioAllocationMode {
  return mode === "expectancy_weighted" ||
    mode === "inverse_drawdown_weighted" ||
    mode === "capped_kelly" ||
    mode === "equal_weight"
    ? mode
    : "equal_weight";
}

function normalizeCaps(input?: Partial<PortfolioAllocationCaps>): PortfolioAllocationCaps {
  return {
    maxWeightPerStrategy: clamp(input?.maxWeightPerStrategy ?? DEFAULT_PORTFOLIO_ALLOCATION_CAPS.maxWeightPerStrategy, 0.01, 1),
    maxSymbolExposure: clamp(input?.maxSymbolExposure ?? DEFAULT_PORTFOLIO_ALLOCATION_CAPS.maxSymbolExposure, 0.01, 1),
    maxTotalDrawdownPct: clamp(input?.maxTotalDrawdownPct ?? DEFAULT_PORTFOLIO_ALLOCATION_CAPS.maxTotalDrawdownPct, 0, 1),
    maxCorrelatedAllocation: clamp(input?.maxCorrelatedAllocation ?? DEFAULT_PORTFOLIO_ALLOCATION_CAPS.maxCorrelatedAllocation, 0.01, 1),
    maxMacroConcentration: clamp(input?.maxMacroConcentration ?? DEFAULT_PORTFOLIO_ALLOCATION_CAPS.maxMacroConcentration, 0.01, 1),
    maxEventConcentration: clamp(input?.maxEventConcentration ?? DEFAULT_PORTFOLIO_ALLOCATION_CAPS.maxEventConcentration, 0.01, 1),
    correlationThreshold: clamp(input?.correlationThreshold ?? DEFAULT_PORTFOLIO_ALLOCATION_CAPS.correlationThreshold, 0, 1),
  };
}

function findTournamentEntry(run: StrategyTournamentRunRow | undefined, strategy: string): StrategyTournamentEntry | null {
  const report = parseJson<StrategyTournamentReport | null>(run?.reportJson, null);
  return report?.entries.find((entry) => entry.strategy === strategy) ?? null;
}

function getTournamentExecutionCostModel(run: StrategyTournamentRunRow | undefined): StrategyTournamentReport["executionCostModel"] | null {
  return parseJson<StrategyTournamentReport | null>(run?.reportJson, null)?.executionCostModel ?? null;
}

function latestReportsByActivation(reports: PaperValidationReportRow[]): Map<number, PaperValidationReportRow> {
  const map = new Map<number, PaperValidationReportRow>();
  for (const report of reports) {
    if (report.activationId == null) continue;
    const existing = map.get(report.activationId);
    if (!existing || report.generatedAt > existing.generatedAt) map.set(report.activationId, report);
  }
  return map;
}

function costPenaltyPerTrade(costModel: StrategyTournamentReport["executionCostModel"] | null): number {
  if (!costModel?.slippageBps || !Number.isFinite(costModel.slippageBps)) return 0;
  return round(Math.max(0, costModel.slippageBps) / 100, 4);
}

function rawWeight(candidate: PortfolioAllocationCandidate, mode: PortfolioAllocationMode): number {
  if (mode === "equal_weight") return 1;
  if (mode === "expectancy_weighted") {
    return Math.max(0, candidate.paperExpectancy ?? candidate.expectedExpectancy);
  }
  if (mode === "inverse_drawdown_weighted") {
    return 1 / Math.max(0.01, candidate.expectedMaxDrawdownPct);
  }
  const winRate = clamp(candidate.paperWinRate ?? candidate.expectedWinRate, 0, 1);
  const avgWinLossRatio = candidate.expectedProfitFactor > 0 && winRate > 0 && winRate < 1
    ? candidate.expectedProfitFactor * ((1 - winRate) / winRate)
    : 1;
  const fullKelly = winRate - (1 - winRate) / Math.max(0.1, avgWinLossRatio);
  return Math.max(0, fullKelly) * 0.25;
}

function normalizeRawWeights(candidates: PortfolioAllocationCandidate[], mode: PortfolioAllocationMode): PortfolioAllocationWeight[] {
  const raws = candidates.map((candidate) => ({
    candidate,
    raw: rawWeight(candidate, mode),
  }));
  const rawSum = raws.reduce((sum, item) => sum + Math.max(0, item.raw), 0);
  const base = rawSum > 0
    ? raws.map((item) => ({ candidate: item.candidate, rawWeight: item.raw, weight: item.raw / rawSum }))
    : raws.map((item) => ({ candidate: item.candidate, rawWeight: 1, weight: 1 / Math.max(1, raws.length) }));

  return base.map((item) => ({
    activationId: item.candidate.activationId,
    strategy: item.candidate.strategy,
    weight: item.weight,
    rawWeight: item.rawWeight,
    capped: false,
    expectedExpectancy: item.candidate.expectedExpectancy,
    paperExpectancy: item.candidate.paperExpectancy,
    maxDrawdownPct: item.candidate.expectedMaxDrawdownPct,
    executionCostAdjustedExpectancy: item.candidate.executionCostAdjustedExpectancy,
  }));
}

function applyMaxWeightCap(weights: PortfolioAllocationWeight[], cap: number): PortfolioAllocationWeight[] {
  if (weights.length === 0) return [];
  let next = weights.map((weight) => ({ ...weight }));
  for (let iteration = 0; iteration < next.length; iteration += 1) {
    let changed = false;
    let cappedTotal = 0;
    const uncapped: PortfolioAllocationWeight[] = [];
    for (const item of next) {
      if (item.weight > cap) {
        item.weight = cap;
        item.capped = true;
        changed = true;
      }
      if (item.capped) cappedTotal += item.weight;
      else uncapped.push(item);
    }
    const remaining = Math.max(0, 1 - cappedTotal);
    const uncappedTotal = uncapped.reduce((sum, item) => sum + item.weight, 0);
    if (uncapped.length > 0 && uncappedTotal > 0) {
      for (const item of uncapped) {
        item.weight = (item.weight / uncappedTotal) * remaining;
      }
    }
    if (!changed) break;
  }
  return next.map((item) => ({ ...item, weight: round(item.weight, 4), rawWeight: round(item.rawWeight, 4) }));
}

function symbolTradeShare(metrics: StrategyTournamentEntry["bySymbol"]): Record<string, number> {
  const entries = Object.entries(metrics ?? {});
  const totalTrades = entries.reduce((sum, [, value]) => sum + Math.max(0, Number(value.tradeCount ?? 0)), 0);
  if (totalTrades <= 0) return {};
  return Object.fromEntries(entries.map(([symbol, value]) => [symbol.toUpperCase(), Math.max(0, Number(value.tradeCount ?? 0)) / totalTrades]));
}

function weightedMacroExposure(
  candidates: PortfolioAllocationCandidate[],
  weights: PortfolioAllocationWeight[],
): Record<MacroRegimeLabel, number> {
  const byId = new Map(candidates.map((candidate) => [candidate.activationId, candidate]));
  const exposure: Record<MacroRegimeLabel, number> = { risk_on: 0, neutral: 0, risk_off: 0, unknown: 0 };
  for (const weight of weights) {
    const candidate = byId.get(weight.activationId);
    if (!candidate) continue;
    const totalTrades = MACRO_LABELS.reduce((sum, label) => sum + (candidate.byMacroRegime[label]?.tradeCount ?? 0), 0);
    for (const label of MACRO_LABELS) {
      const share = totalTrades > 0 ? (candidate.byMacroRegime[label]?.tradeCount ?? 0) / totalTrades : label === "unknown" ? 1 : 0;
      exposure[label] += weight.weight * share;
    }
  }
  return Object.fromEntries(MACRO_LABELS.map((label) => [label, round(exposure[label], 4)])) as Record<MacroRegimeLabel, number>;
}

function weightedEventExposure(
  candidates: PortfolioAllocationCandidate[],
  weights: PortfolioAllocationWeight[],
): Partial<Record<EventContextLabel, number>> {
  const byId = new Map(candidates.map((candidate) => [candidate.activationId, candidate]));
  const exposure: Partial<Record<EventContextLabel, number>> = {};
  for (const weight of weights) {
    const candidate = byId.get(weight.activationId);
    if (!candidate) continue;
    const totalTrades = Math.max(1, candidate.expectedTradeCount);
    for (const label of EVENT_LABELS) {
      const share = (candidate.byEventContext[label]?.tradeCount ?? 0) / totalTrades;
      exposure[label] = (exposure[label] ?? 0) + weight.weight * share;
    }
  }
  return Object.fromEntries(Object.entries(exposure).map(([label, value]) => [label, round(value, 4)])) as Partial<Record<EventContextLabel, number>>;
}

function weightedSymbolExposure(
  candidates: PortfolioAllocationCandidate[],
  weights: PortfolioAllocationWeight[],
): Record<string, number> {
  const byId = new Map(candidates.map((candidate) => [candidate.activationId, candidate]));
  const exposure: Record<string, number> = {};
  for (const weight of weights) {
    const candidate = byId.get(weight.activationId);
    if (!candidate) continue;
    const shares = symbolTradeShare(candidate.bySymbol);
    for (const [symbol, share] of Object.entries(shares)) {
      exposure[symbol] = (exposure[symbol] ?? 0) + weight.weight * share;
    }
  }
  return Object.fromEntries(Object.entries(exposure).map(([symbol, value]) => [symbol, round(value, 4)]));
}

function sectorExposure(symbolExposure: Record<string, number>): Record<string, number> {
  const exposure: Record<string, number> = {};
  for (const [symbol, weight] of Object.entries(symbolExposure)) {
    const sector = resolveSectorForSymbol(symbol);
    exposure[sector] = (exposure[sector] ?? 0) + weight;
  }
  return Object.fromEntries(Object.entries(exposure).map(([sector, value]) => [sector, round(value, 4)]));
}

function pnlSeries(trades: AttributedPaperTrade[]): number[] {
  return [...trades]
    .sort((left, right) => (left.exitTime ?? left.entryTime).localeCompare(right.exitTime ?? right.entryTime))
    .map((trade) => trade.pnl);
}

function pearson(left: number[], right: number[]): number | null {
  const n = Math.min(left.length, right.length);
  if (n < 3) return null;
  const a = left.slice(-n);
  const b = right.slice(-n);
  const meanA = a.reduce((sum, value) => sum + value, 0) / n;
  const meanB = b.reduce((sum, value) => sum + value, 0) / n;
  let numerator = 0;
  let denomA = 0;
  let denomB = 0;
  for (let index = 0; index < n; index += 1) {
    const da = a[index]! - meanA;
    const db = b[index]! - meanB;
    numerator += da * db;
    denomA += da * da;
    denomB += db * db;
  }
  if (denomA <= 0 || denomB <= 0) return null;
  return numerator / Math.sqrt(denomA * denomB);
}

function correlationSnapshot(
  candidates: PortfolioAllocationCandidate[],
  weights: PortfolioAllocationWeight[],
  threshold: number,
) {
  const byId = new Map(candidates.map((candidate) => [candidate.activationId, candidate]));
  const byWeight = new Map(weights.map((weight) => [weight.activationId, weight]));
  const pairs: Array<{ pair: string; correlation: number; combinedWeight: number }> = [];
  for (let i = 0; i < candidates.length; i += 1) {
    for (let j = i + 1; j < candidates.length; j += 1) {
      const left = candidates[i]!;
      const right = candidates[j]!;
      const corr = pearson(pnlSeries(left.attributedTrades), pnlSeries(right.attributedTrades));
      if (corr == null) continue;
      const combinedWeight = (byWeight.get(left.activationId)?.weight ?? 0) + (byWeight.get(right.activationId)?.weight ?? 0);
      pairs.push({
        pair: `${byId.get(left.activationId)?.strategy ?? left.strategy}/${byId.get(right.activationId)?.strategy ?? right.strategy}`,
        correlation: round(corr, 4),
        combinedWeight: round(combinedWeight, 4),
      });
    }
  }
  const abs = pairs.map((pair) => Math.abs(pair.correlation));
  return {
    pairCount: pairs.length,
    maxCorrelation: abs.length ? round(Math.max(...abs), 4) : 0,
    averageCorrelation: abs.length ? round(abs.reduce((sum, value) => sum + value, 0) / abs.length, 4) : 0,
    highCorrelationPairs: pairs
      .filter((pair) => Math.abs(pair.correlation) >= threshold)
      .sort((left, right) => Math.abs(right.correlation) - Math.abs(left.correlation)),
  };
}

function weightedEquityCurve(
  candidates: PortfolioAllocationCandidate[],
  weights: PortfolioAllocationWeight[],
): Array<{ timestamp: string; equity: number; drawdownPct: number }> {
  const byWeight = new Map(weights.map((weight) => [weight.activationId, weight.weight]));
  const points = candidates.flatMap((candidate) =>
    candidate.attributedTrades.map((trade) => ({
      timestamp: trade.exitTime ?? trade.entryTime,
      pnl: trade.pnl * (byWeight.get(candidate.activationId) ?? 0),
    })),
  ).sort((left, right) => left.timestamp.localeCompare(right.timestamp));
  const totalAbsPnl = Math.max(1, points.reduce((sum, point) => sum + Math.abs(point.pnl), 0));
  let equity = 0;
  let peak = 0;
  return points.map((point) => {
    equity += point.pnl;
    peak = Math.max(peak, equity);
    const drawdown = peak - equity;
    return {
      timestamp: point.timestamp,
      equity: round(equity, 2),
      drawdownPct: round(drawdown / totalAbsPnl, 4),
    };
  });
}

function simulatedMaxDrawdownPct(
  candidates: PortfolioAllocationCandidate[],
  weights: PortfolioAllocationWeight[],
  correlations: PortfolioAllocationReport["correlation"],
): number {
  const weightedCandidateDrawdown = weights.reduce(
    (sum, weight) => sum + weight.weight * Math.max(0, weight.maxDrawdownPct),
    0,
  );
  const realizedCurve = weightedEquityCurve(candidates, weights);
  const realizedMax = realizedCurve.reduce((max, point) => Math.max(max, point.drawdownPct), 0);
  const correlationPenalty = Math.max(0, correlations.maxCorrelation - 0.5) * 0.05;
  return round(Math.max(realizedMax, weightedCandidateDrawdown + correlationPenalty), 4);
}

function evaluateFailures(params: {
  caps: PortfolioAllocationCaps;
  weights: PortfolioAllocationWeight[];
  symbolExposure: Record<string, number>;
  macroExposure: Record<MacroRegimeLabel, number>;
  eventExposure: Partial<Record<EventContextLabel, number>>;
  correlation: PortfolioAllocationReport["correlation"];
  maxDrawdownPct: number;
}): string[] {
  const failures: string[] = [];
  if (params.maxDrawdownPct > params.caps.maxTotalDrawdownPct) {
    failures.push(`combined drawdown ${params.maxDrawdownPct} > cap ${params.caps.maxTotalDrawdownPct}`);
  }
  for (const weight of params.weights) {
    if (weight.weight > params.caps.maxWeightPerStrategy + 0.0001) {
      failures.push(`${weight.strategy} weight ${weight.weight} > cap ${params.caps.maxWeightPerStrategy}`);
    }
  }
  for (const [symbol, exposure] of Object.entries(params.symbolExposure)) {
    if (exposure > params.caps.maxSymbolExposure) {
      failures.push(`${symbol} exposure ${exposure} > cap ${params.caps.maxSymbolExposure}`);
    }
  }
  for (const pair of params.correlation.highCorrelationPairs) {
    if (pair.combinedWeight > params.caps.maxCorrelatedAllocation) {
      failures.push(`${pair.pair} correlated allocation ${pair.combinedWeight} > cap ${params.caps.maxCorrelatedAllocation}`);
    }
  }
  const macroMax = Math.max(...Object.values(params.macroExposure));
  if (macroMax > params.caps.maxMacroConcentration) {
    failures.push(`macro concentration ${macroMax} > cap ${params.caps.maxMacroConcentration}`);
  }
  const riskyEventExposure = Object.entries(params.eventExposure).filter(
    ([label]) => !["non_earnings_window", "normal_day", "none", "risk_none"].includes(label),
  );
  const eventMax = Math.max(0, ...riskyEventExposure.map(([, value]) => value));
  if (eventMax > params.caps.maxEventConcentration) {
    failures.push(`event concentration ${eventMax} > cap ${params.caps.maxEventConcentration}`);
  }
  return failures;
}

async function buildCandidates(
  storage: PortfolioAllocationStorage,
  userId: number,
): Promise<{
  candidates: PortfolioAllocationCandidate[];
  excludedCandidates: PortfolioAllocationReport["excludedCandidates"];
}> {
  const activations = await storage.getPaperStrategyActivations(userId, { limit: 500 });
  const validationRows = await storage.listPaperValidationReports(userId, { limit: 1000 });
  const latestValidation = latestReportsByActivation(validationRows);
  const candidates: PortfolioAllocationCandidate[] = [];
  const excludedCandidates: PortfolioAllocationReport["excludedCandidates"] = [];

  for (const activation of activations) {
    if (activation.status !== "paper_active") {
      excludedCandidates.push({
        activationId: activation.id,
        strategy: activation.strategy,
        status: activation.status,
        reason: "excluded because activation is not paper_active",
      });
      continue;
    }
    const tournament = await storage.getStrategyTournamentRun(activation.sourceTournamentRunId, userId);
    const entry = findTournamentEntry(tournament, activation.strategy);
    if (!entry || entry.promotionStatus !== "paper_candidate") {
      excludedCandidates.push({
        activationId: activation.id,
        strategy: activation.strategy,
        status: activation.status,
        reason: "excluded because source tournament evidence is missing or no longer paper_candidate",
      });
      continue;
    }
    const validation = latestValidation.get(activation.id);
    if (validation?.status === "failed" || validation?.status === "quarantined") {
      excludedCandidates.push({
        activationId: activation.id,
        strategy: activation.strategy,
        status: validation.status,
        reason: "excluded because latest paper validation failed",
      });
      continue;
    }
    const drift = parseJson<PaperOutcomeDriftReport | null>(validation?.reportJson, null);
    const executionCostModel = entry.executionCostModel ?? getTournamentExecutionCostModel(tournament);
    const expectedExpectancy = entry.expectancy;
    const paperExpectancy = validation?.paperExpectancy ?? drift?.paper.expectancy ?? null;
    candidates.push({
      activationId: activation.id,
      strategy: activation.strategy,
      sourceTournamentRunId: activation.sourceTournamentRunId,
      sourceBacktestRunId: activation.sourceBacktestRunId,
      sweepRunId: drift?.activation.sweepRunId ?? null,
      sweepVariantId: drift?.activation.sweepVariantId ?? null,
      status: activation.status,
      expectedExpectancy,
      expectedProfitFactor: entry.profitFactor,
      expectedWinRate: entry.winRate,
      expectedMaxDrawdownPct: entry.maxDrawdownPct,
      expectedTradeCount: entry.totalTrades,
      paperExpectancy,
      paperProfitFactor: drift?.paper.profitFactor ?? null,
      paperWinRate: drift?.paper.winRate ?? null,
      paperTradeCount: validation?.paperTradeCount ?? drift?.paper.tradeCount ?? 0,
      realizedPaperReturn: drift?.paper.totalNetPnL ?? 0,
      executionCostAdjustedExpectancy: round(expectedExpectancy - costPenaltyPerTrade(executionCostModel), 4),
      executionCostModel,
      bySymbol: entry.bySymbol,
      byMacroRegime: entry.byMacroRegime,
      byEventContext: entry.byEventContext,
      attributedTrades: drift?.attributedTrades ?? [],
      configSnapshot: parseJson<unknown>(activation.configSnapshotJson, null),
      promotionGateSnapshot: parseJson<unknown>(activation.promotionGateSnapshotJson, null),
    });
  }

  return { candidates, excludedCandidates };
}

export function buildPortfolioAllocationReport(params: {
  candidates: PortfolioAllocationCandidate[];
  excludedCandidates: PortfolioAllocationReport["excludedCandidates"];
  mode?: PortfolioAllocationMode;
  caps?: Partial<PortfolioAllocationCaps>;
  latestProfile?: ExecutionCostProfileRow | null;
  generatedAt?: string;
}): PortfolioAllocationReport {
  const generatedAt = params.generatedAt ?? new Date().toISOString();
  const mode = normalizeMode(params.mode);
  const caps = normalizeCaps(params.caps);
  const weights = applyMaxWeightCap(normalizeRawWeights(params.candidates, mode), caps.maxWeightPerStrategy);
  const symbolExposure = weightedSymbolExposure(params.candidates, weights);
  const macroExposure = weightedMacroExposure(params.candidates, weights);
  const eventExposure = weightedEventExposure(params.candidates, weights);
  const correlation = correlationSnapshot(params.candidates, weights, caps.correlationThreshold);
  const maxDrawdownPct = simulatedMaxDrawdownPct(params.candidates, weights, correlation);
  const expectedReturn = round(weights.reduce((sum, weight) => sum + weight.weight * weight.executionCostAdjustedExpectancy, 0), 4);
  const paperWeighted = weights
    .filter((weight) => weight.paperExpectancy != null)
    .reduce((sum, weight) => sum + weight.weight * (weight.paperExpectancy ?? 0), 0);
  const paperWeight = weights.filter((weight) => weight.paperExpectancy != null).reduce((sum, weight) => sum + weight.weight, 0);
  const paperExpectancy = paperWeight > 0 ? round(paperWeighted / paperWeight, 4) : null;
  const realizedPaperReturn = round(params.candidates.reduce((sum, candidate) => {
    const weight = weights.find((item) => item.activationId === candidate.activationId)?.weight ?? 0;
    return sum + weight * candidate.realizedPaperReturn;
  }, 0), 2);
  const failureReasons = params.candidates.length === 0
    ? ["no active paper candidates with valid tournament evidence"]
    : evaluateFailures({ caps, weights, symbolExposure, macroExposure, eventExposure, correlation, maxDrawdownPct });
  const decision: PortfolioAllocationDecision = params.candidates.length === 0
    ? "empty"
    : failureReasons.length > 0
      ? "blocked"
      : "approved";
  const latestProfile = params.latestProfile ?? null;

  return {
    generatedAt,
    mode,
    caps,
    decision,
    candidates: params.candidates,
    excludedCandidates: params.excludedCandidates,
    weights,
    simulation: {
      expectedReturn,
      expectedExpectancy: expectedReturn,
      paperExpectancy,
      realizedPaperReturn,
      maxDrawdownPct,
      sharpeLikeScore: maxDrawdownPct > 0 ? round(expectedReturn / maxDrawdownPct, 4) : expectedReturn > 0 ? 999 : 0,
      equityCurve: weightedEquityCurve(params.candidates, weights),
    },
    exposure: {
      bySymbol: symbolExposure,
      bySector: sectorExposure(symbolExposure),
      byMacroRegime: macroExposure,
      byEventContext: eventExposure,
    },
    correlation,
    executionCosts: {
      latestProfile,
      source: latestProfile ? "paper" : "tournament_or_static",
      sampleSize: latestProfile?.sampleSize ?? Math.max(0, ...params.candidates.map((candidate) => candidate.executionCostModel?.sampleSize ?? 0)),
      avgSlippageBps: latestProfile?.avgSlippageBps ?? null,
      p95SlippageBps: latestProfile?.p95SlippageBps ?? null,
      includedInExpectancy: params.candidates.some((candidate) => candidate.executionCostModel?.mode === "paper_calibrated"),
    },
    failureReasons,
    notes: [
      "Paper portfolio allocation is a research artifact and never submits orders.",
      "Only active paper candidates with saved paper-candidate tournament evidence are included.",
      "Failed, quarantined, paused, stopped, and incomplete candidates are excluded.",
    ],
  };
}

export async function runPaperPortfolioAllocation(
  storage: PortfolioAllocationStorage,
  userId: number,
  input: RunPortfolioAllocationInput = {},
): Promise<PortfolioAllocationResult> {
  const latestProfile = await storage.getLatestExecutionCostProfile(userId, {
    source: "paper",
    scopeType: "universe",
    scopeKey: "ALL",
  });
  const { candidates, excludedCandidates } = await buildCandidates(storage, userId);
  const report = buildPortfolioAllocationReport({
    candidates,
    excludedCandidates,
    mode: input.mode,
    caps: input.caps,
    latestProfile,
    generatedAt: input.generatedAt,
  });
  const allocationByActivation = Object.fromEntries(
    report.weights.map((weight) => [String(weight.activationId), {
      strategy: weight.strategy,
      weight: weight.weight,
    }]),
  );
  const allocatedWeight = report.weights.reduce((sum, weight) => sum + weight.weight, 0);
  const row = await storage.savePortfolioOptimizationHistory(userId, {
    timestamp: report.generatedAt,
    method: `${RESEARCH_METHOD_PREFIX}${report.mode}`,
    regime: "research_paper",
    portfolioValue: 100_000,
    cash: round(Math.max(0, 1 - allocatedWeight) * 100_000, 2),
    allocationJson: JSON.stringify(allocationByActivation),
    riskMetricsJson: JSON.stringify(report),
    expectedReturn: report.simulation.expectedReturn,
    expectedRisk: report.simulation.maxDrawdownPct,
    sharpeRatio: report.simulation.sharpeLikeScore,
    rationale: report.decision === "approved"
      ? "Paper portfolio allocation passed configured research caps."
      : `Do not allocate because ${report.failureReasons.join("; ") || "no candidates were available"}.`,
  });
  return { row, report };
}

export async function getLatestPaperPortfolioAllocationReport(
  storage: Pick<IStorage, "getPortfolioOptimizationHistory">,
  userId: number,
): Promise<(PortfolioOptimizationHistoryRow & { report: PortfolioAllocationReport | null; allocation: unknown }) | null> {
  const rows = await storage.getPortfolioOptimizationHistory(userId, { limit: 50 });
  const latest = rows.find((row) => row.method.startsWith(RESEARCH_METHOD_PREFIX));
  if (!latest) return null;
  return {
    ...latest,
    report: parseJson<PortfolioAllocationReport | null>(latest.riskMetricsJson, null),
    allocation: parseJson<unknown>(latest.allocationJson, null),
  };
}
