import type { ExecutionCostProfileRow, PaperOrderTelemetryRow, Trade } from "@shared/schema";
import type { BacktestConfig, BacktestResult, BacktestTrade } from "../backtest/types";
import type { IStorage } from "../storage-types";
import { getEventWindowFlagsAsOf, eventContextLabels } from "./event-context";
import { getLatestMacroSnapshotAsOf } from "./macro-backfill";
import { orderSlippageBps, summarizeOrderTelemetry } from "./order-telemetry";

export type ExecutionCostModelMode = "static" | "paper_calibrated";
export type ExecutionCostScopeType = "universe" | "symbol" | "strategy";
type ExecutionProfileSource = "paper" | "paper_order_telemetry" | "paper_trade_inference";

export interface ExecutionCostModelConfig {
  mode: ExecutionCostModelMode;
  defaultSlippageBps: number;
  maxAllowedSlippageBps: number;
  requireMinCostSamples: number;
}

export interface ResolvedExecutionCostModel {
  requestedMode: ExecutionCostModelMode;
  mode: ExecutionCostModelMode | "static_fallback";
  source: "static" | "paper" | "paper_order_telemetry" | "paper_trade_inference";
  slippageBps: number;
  slippagePct: number;
  sampleSize: number;
  profileId: number | null;
  profileGeneratedAt: string | null;
  fallbackReason: string | null;
  maxAllowedSlippageBps: number;
  requireMinCostSamples: number;
}

interface CostObservation {
  observationSource: "broker_order_telemetry" | "closed_trade_inference";
  tradeId: number | null;
  orderTelemetryId: number | null;
  symbol: string;
  strategy: string;
  side: string;
  timestamp: string;
  closedAt: string;
  slippageBps: number;
  notional: number;
  observedCost: number;
  macroRegime: string;
  eventContext: string[];
  timeBucket: string;
}

interface CostProfilePayload {
  generatedAt: string;
  source: "paper";
  observationSource: "broker_order_telemetry" | "closed_trade_inference";
  scope: { type: ExecutionCostScopeType; key: string };
  observations: number;
  telemetryMetrics?: ReturnType<typeof summarizeOrderTelemetry>;
  grouping: {
    bySide: Record<string, number>;
    byMacroRegime: Record<string, number>;
    byEventContext: Record<string, number>;
    byTimeBucket: Record<string, number>;
  };
  notes: string[];
  generatedFromTradeIds: number[];
  generatedFromOrderTelemetryIds: number[];
}

const DEFAULT_STATIC_SLIPPAGE_BPS = 10;
const DEFAULT_MAX_ALLOWED_SLIPPAGE_BPS = 75;
const DEFAULT_MIN_COST_SAMPLES = 20;

function round(value: number, digits = 4): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

function finiteNumber(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function readMode(raw: string | undefined): ExecutionCostModelMode {
  return raw?.trim() === "paper_calibrated" ? "paper_calibrated" : "static";
}

function profileSource(profile: ExecutionCostProfileRow): ExecutionProfileSource {
  try {
    const payload = JSON.parse(profile.payloadJson) as { observationSource?: unknown };
    if (payload.observationSource === "broker_order_telemetry") return "paper_order_telemetry";
    if (payload.observationSource === "closed_trade_inference") return "paper_trade_inference";
  } catch {
    // Keep old profiles usable.
  }
  return "paper";
}

export function readExecutionCostModelConfigFromEnv(): ExecutionCostModelConfig {
  return {
    mode: readMode(process.env.RESEARCH_EXECUTION_COST_MODEL),
    defaultSlippageBps: Math.max(
      0,
      finiteNumber(process.env.RESEARCH_DEFAULT_SLIPPAGE_BPS, DEFAULT_STATIC_SLIPPAGE_BPS),
    ),
    maxAllowedSlippageBps: Math.max(
      0,
      finiteNumber(process.env.RESEARCH_MAX_ALLOWED_SLIPPAGE_BPS, DEFAULT_MAX_ALLOWED_SLIPPAGE_BPS),
    ),
    requireMinCostSamples: Math.max(
      1,
      Math.floor(finiteNumber(process.env.RESEARCH_REQUIRE_MIN_COST_SAMPLES, DEFAULT_MIN_COST_SAMPLES)),
    ),
  };
}

function percentile(sortedValues: number[], pct: number): number | null {
  if (sortedValues.length === 0) return null;
  const index = Math.min(sortedValues.length - 1, Math.max(0, Math.ceil(sortedValues.length * pct) - 1));
  return round(sortedValues[index]!, 4);
}

function summarizeObservations(observations: CostObservation[]) {
  const values = observations.map((obs) => obs.slippageBps).filter(Number.isFinite).sort((a, b) => a - b);
  const avg = values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
  return {
    sampleSize: values.length,
    avgSlippageBps: round(avg, 4),
    p50SlippageBps: percentile(values, 0.5),
    p90SlippageBps: percentile(values, 0.9),
    p95SlippageBps: percentile(values, 0.95),
    estimatedSpreadBps: values.length ? round(avg / 2, 4) : null,
  };
}

function increment(map: Record<string, number>, key: string): void {
  map[key] = (map[key] ?? 0) + 1;
}

function buildPayload(
  observations: CostObservation[],
  generatedAt: string,
  scopeType: ExecutionCostScopeType,
  scopeKey: string,
  telemetryMetrics?: ReturnType<typeof summarizeOrderTelemetry>,
): CostProfilePayload {
  const bySide: Record<string, number> = {};
  const byMacroRegime: Record<string, number> = {};
  const byEventContext: Record<string, number> = {};
  const byTimeBucket: Record<string, number> = {};
  for (const observation of observations) {
    increment(bySide, observation.side);
    increment(byMacroRegime, observation.macroRegime);
    increment(byTimeBucket, observation.timeBucket);
    for (const label of observation.eventContext) increment(byEventContext, label);
  }
  return {
    generatedAt,
    source: "paper",
    observationSource: observations[0]?.observationSource ?? "closed_trade_inference",
    scope: { type: scopeType, key: scopeKey },
    observations: observations.length,
    telemetryMetrics,
    grouping: { bySide, byMacroRegime, byEventContext, byTimeBucket },
    notes: [
      "Profiles are paper-only research artifacts and never place orders.",
      "Broker/order telemetry is preferred when enough fill-price samples exist; closed trade inference is the conservative fallback.",
      "Observed cost is converted to basis points of submitted or entry notional.",
    ],
    generatedFromTradeIds: observations.map((obs) => obs.tradeId).filter((id): id is number => id != null),
    generatedFromOrderTelemetryIds: observations.map((obs) => obs.orderTelemetryId).filter((id): id is number => id != null),
  };
}

function safeDateHour(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "unknown";
  return String(date.getUTCHours()).padStart(2, "0");
}

function inferExpectedGrossPnl(trade: Trade): number | null {
  if (trade.exitPrice == null || trade.pnl == null || trade.quantity <= 0) return null;
  const entry = Number(trade.entryPrice);
  const exit = Number(trade.exitPrice);
  const quantity = Number(trade.quantity);
  if (![entry, exit, quantity].every(Number.isFinite) || entry <= 0 || exit <= 0 || quantity <= 0) return null;
  const direction = trade.side === "sell" || trade.side === "short" ? -1 : 1;
  return (exit - entry) * quantity * direction;
}

function inferObservedSlippageBps(trade: Trade): { bps: number; cost: number; notional: number } | null {
  const gross = inferExpectedGrossPnl(trade);
  if (gross == null || trade.pnl == null) return null;
  const notional = Math.abs(Number(trade.entryPrice) * Number(trade.quantity));
  if (!Number.isFinite(notional) || notional <= 0) return null;
  const cost = Math.max(0, gross - Number(trade.pnl));
  return {
    bps: round((cost / notional) * 10_000, 4),
    cost: round(cost, 4),
    notional: round(notional, 4),
  };
}

async function buildObservation(
  storage: Pick<IStorage, "getResearchEvents">,
  userId: number,
  trade: Trade,
): Promise<CostObservation | null> {
  const inferred = inferObservedSlippageBps(trade);
  if (!inferred) return null;
  const timestamp = trade.timestamp;
  const macro = await getLatestMacroSnapshotAsOf(storage, userId, timestamp);
  const flags = await getEventWindowFlagsAsOf(storage, userId, {
    symbol: trade.symbol,
    asOfIso: timestamp,
  });
  return {
    observationSource: "closed_trade_inference",
    tradeId: trade.id,
    orderTelemetryId: null,
    symbol: trade.symbol.toUpperCase(),
    strategy: trade.strategy,
    side: trade.side,
    timestamp,
    closedAt: trade.closedAt ?? timestamp,
    slippageBps: inferred.bps,
    notional: inferred.notional,
    observedCost: inferred.cost,
    macroRegime: macro?.snapshot.derived.overallMacroRegime ?? "unknown",
    eventContext: eventContextLabels(flags),
    timeBucket: safeDateHour(timestamp),
  };
}

function buildTelemetryObservation(row: PaperOrderTelemetryRow): CostObservation | null {
  const slippageBps = orderSlippageBps(row);
  const reference = row.requestedPrice ?? row.notionalPrice;
  const quantity = row.filledQty ?? row.requestedQty ?? 0;
  if (slippageBps == null || reference == null || reference <= 0 || quantity <= 0) return null;
  const submittedAt = row.signalTimestamp ?? row.submittedAt ?? row.updatedAt;
  let eventContext = ["unknown"];
  if (row.eventContextJson) {
    try {
      const parsed = JSON.parse(row.eventContextJson) as unknown;
      if (Array.isArray(parsed)) eventContext = parsed.map(String);
    } catch {
      eventContext = ["unknown"];
    }
  }
  return {
    observationSource: "broker_order_telemetry",
    tradeId: row.relatedTradeId,
    orderTelemetryId: row.id,
    symbol: row.symbol.toUpperCase(),
    strategy: row.strategy ?? "unknown",
    side: row.side,
    timestamp: submittedAt,
    closedAt: row.filledAt ?? row.updatedAt,
    slippageBps: Math.max(0, slippageBps),
    notional: round(reference * quantity, 4),
    observedCost: round((reference * quantity * Math.max(0, slippageBps)) / 10_000, 4),
    macroRegime: row.macroRegime ?? "unknown",
    eventContext,
    timeBucket: safeDateHour(submittedAt),
  };
}

async function persistProfile(
  storage: Pick<IStorage, "saveExecutionCostProfile">,
  userId: number,
  observations: CostObservation[],
  generatedAt: string,
  scopeType: ExecutionCostScopeType,
  scopeKey: string,
  telemetryMetrics?: ReturnType<typeof summarizeOrderTelemetry>,
): Promise<ExecutionCostProfileRow> {
  const summary = summarizeObservations(observations);
  const sourceMetrics = telemetryMetrics ?? null;
  return storage.saveExecutionCostProfile(userId, {
    source: "paper",
    scopeType,
    scopeKey,
    sampleSize: summary.sampleSize,
    avgSlippageBps: summary.avgSlippageBps,
    p50SlippageBps: summary.p50SlippageBps,
    p90SlippageBps: summary.p90SlippageBps,
    p95SlippageBps: summary.p95SlippageBps,
    estimatedSpreadBps: summary.estimatedSpreadBps,
    rejectRate: sourceMetrics?.rejectRate ?? 0,
    missedRate: 0,
    generatedAt,
    payloadJson: JSON.stringify(buildPayload(observations, generatedAt, scopeType, scopeKey, telemetryMetrics)),
  });
}

export async function rebuildPaperExecutionCostProfiles(
  storage: Pick<IStorage, "getTrades" | "getResearchEvents" | "saveExecutionCostProfile" | "listPaperOrderTelemetry">,
  userId: number,
  options: { generatedAt?: string; minTelemetrySamples?: number } = {},
): Promise<{
  generatedAt: string;
  observations: CostObservation[];
  profiles: ExecutionCostProfileRow[];
  latestUniverseProfile: ExecutionCostProfileRow | null;
  observationSource: "broker_order_telemetry" | "closed_trade_inference";
}> {
  const generatedAt = options.generatedAt ?? new Date().toISOString();
  const telemetryRows = await storage.listPaperOrderTelemetry(userId, { limit: 5000 });
  const telemetryObservations = telemetryRows
    .map(buildTelemetryObservation)
    .filter((observation): observation is CostObservation => observation != null);
  const minTelemetrySamples = Math.max(
    1,
    options.minTelemetrySamples ?? readExecutionCostModelConfigFromEnv().requireMinCostSamples,
  );
  let observations = telemetryObservations;
  let telemetryMetrics: ReturnType<typeof summarizeOrderTelemetry> | undefined = summarizeOrderTelemetry(telemetryRows, generatedAt);
  let observationSource: "broker_order_telemetry" | "closed_trade_inference" = "broker_order_telemetry";

  if (telemetryObservations.length < minTelemetrySamples) {
    const trades = (await storage.getTrades(userId)).filter((trade) => trade.status === "closed");
    observations = [];
    for (const trade of trades) {
      const observation = await buildObservation(storage, userId, trade);
      if (observation) observations.push(observation);
    }
    telemetryMetrics = undefined;
    observationSource = "closed_trade_inference";
  }

  const profiles: ExecutionCostProfileRow[] = [];
  profiles.push(await persistProfile(storage, userId, observations, generatedAt, "universe", "ALL", telemetryMetrics));

  const symbolKeys = Array.from(new Set(observations.map((obs) => obs.symbol)));
  for (const symbol of symbolKeys) {
    profiles.push(
      await persistProfile(
        storage,
        userId,
        observations.filter((obs) => obs.symbol === symbol),
        generatedAt,
        "symbol",
        symbol,
        telemetryMetrics,
      ),
    );
  }

  const strategyKeys = Array.from(new Set(observations.map((obs) => obs.strategy)));
  for (const strategy of strategyKeys) {
    profiles.push(
      await persistProfile(
        storage,
        userId,
        observations.filter((obs) => obs.strategy === strategy),
        generatedAt,
        "strategy",
        strategy,
        telemetryMetrics,
      ),
    );
  }

  return {
    generatedAt,
    observations,
    profiles,
    latestUniverseProfile: profiles.find((profile) => profile.scopeType === "universe" && profile.scopeKey === "ALL") ?? null,
    observationSource,
  };
}

export async function resolveExecutionCostModel(
  storage: Pick<IStorage, "getLatestExecutionCostProfile">,
  userId: number,
  options: {
    asOfIso?: string;
    symbol?: string;
    strategy?: string;
    config?: Partial<ExecutionCostModelConfig>;
  } = {},
): Promise<ResolvedExecutionCostModel> {
  const env = readExecutionCostModelConfigFromEnv();
  const config: ExecutionCostModelConfig = {
    ...env,
    ...options.config,
    defaultSlippageBps: options.config?.defaultSlippageBps ?? env.defaultSlippageBps,
    maxAllowedSlippageBps: options.config?.maxAllowedSlippageBps ?? env.maxAllowedSlippageBps,
    requireMinCostSamples: options.config?.requireMinCostSamples ?? env.requireMinCostSamples,
  };
  const staticModel: ResolvedExecutionCostModel = {
    requestedMode: config.mode,
    mode: config.mode === "static" ? "static" : "static_fallback",
    source: "static",
    slippageBps: config.defaultSlippageBps,
    slippagePct: config.defaultSlippageBps / 10_000,
    sampleSize: 0,
    profileId: null,
    profileGeneratedAt: null,
    fallbackReason: config.mode === "static" ? null : "No qualifying paper execution cost profile was available.",
    maxAllowedSlippageBps: config.maxAllowedSlippageBps,
    requireMinCostSamples: config.requireMinCostSamples,
  };
  if (config.mode === "static") return staticModel;

  const profile =
    (options.strategy
      ? await storage.getLatestExecutionCostProfile(userId, {
          source: "paper",
          scopeType: "strategy",
          scopeKey: options.strategy,
          asOfIso: options.asOfIso,
        })
      : null) ??
    (options.symbol
      ? await storage.getLatestExecutionCostProfile(userId, {
          source: "paper",
          scopeType: "symbol",
          scopeKey: options.symbol.toUpperCase(),
          asOfIso: options.asOfIso,
        })
      : null) ??
    await storage.getLatestExecutionCostProfile(userId, {
      source: "paper",
      scopeType: "universe",
      scopeKey: "ALL",
      asOfIso: options.asOfIso,
    });

  if (!profile) return staticModel;
  if (profile.sampleSize < config.requireMinCostSamples) {
    return {
      ...staticModel,
      fallbackReason: `Paper execution cost profile sample size ${profile.sampleSize} < ${config.requireMinCostSamples}.`,
      sampleSize: profile.sampleSize,
      profileId: profile.id,
      profileGeneratedAt: profile.generatedAt,
    };
  }

  const calibratedBps = Math.max(
    config.defaultSlippageBps,
    profile.p95SlippageBps ?? profile.p90SlippageBps ?? profile.avgSlippageBps,
  );
  return {
    requestedMode: "paper_calibrated",
    mode: "paper_calibrated",
    source: "paper",
    slippageBps: round(calibratedBps, 4),
    slippagePct: round(calibratedBps / 10_000, 8),
    sampleSize: profile.sampleSize,
    profileId: profile.id,
    profileGeneratedAt: profile.generatedAt,
    fallbackReason: null,
    maxAllowedSlippageBps: config.maxAllowedSlippageBps,
    requireMinCostSamples: config.requireMinCostSamples,
  };
}

export function applyExecutionCostModelToConfig(
  config: BacktestConfig,
  model: ResolvedExecutionCostModel,
): BacktestConfig {
  return {
    ...config,
    slippagePct: Math.max(config.slippagePct, model.slippagePct),
    executionCostModel: model.mode,
    executionCostModelRequested: model.requestedMode,
    executionCostModelSource: model.source,
    executionCostSlippageBps: model.slippageBps,
    executionCostProfileId: model.profileId,
    executionCostSampleSize: model.sampleSize,
    executionCostFallbackReason: model.fallbackReason,
  };
}

export function applyCalibratedCostToTrade(
  trade: BacktestTrade,
  slippageBps: number,
): BacktestTrade {
  const notional = Math.abs(trade.entryPrice * trade.quantity);
  const targetSlippage = round((notional * Math.max(0, slippageBps)) / 10_000, 2);
  const additionalSlippage = Math.max(0, targetSlippage - trade.slippage);
  const nextSlippage = round(trade.slippage + additionalSlippage, 2);
  const nextNet = round(trade.grossPnL - nextSlippage - trade.commission, 2);
  return {
    ...trade,
    slippage: nextSlippage,
    netPnL: nextNet,
    outcome: nextNet > 0 ? "win" : "loss",
  };
}

export function executionCostReportForUi(params: {
  config?: ExecutionCostModelConfig;
  latestProfile: ExecutionCostProfileRow | null;
}) {
  const config = params.config ?? readExecutionCostModelConfigFromEnv();
  const latestProfile = params.latestProfile;
  const fallbackReason = latestProfile == null
    ? "No paper execution cost profile has been generated yet."
    : latestProfile.sampleSize < config.requireMinCostSamples
      ? `Latest paper profile has ${latestProfile.sampleSize} samples; ${config.requireMinCostSamples} required.`
      : null;
  return {
    model: config.mode,
    defaultSlippageBps: config.defaultSlippageBps,
    maxAllowedSlippageBps: config.maxAllowedSlippageBps,
    requireMinCostSamples: config.requireMinCostSamples,
    usingFallbackStaticCosts: config.mode === "paper_calibrated" && fallbackReason != null,
    fallbackReason,
    latestProfile,
  };
}
