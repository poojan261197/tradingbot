import type { BacktestConfig, BacktestStrategy, WalkForwardConfig, WalkForwardReport } from "../backtest/types";
import type { IStorage } from "../storage-types";
import type { StrategySweepRunRow, StrategySweepVariantRow } from "@shared/schema";
import { runWalkForward } from "../backtest/walk-forward";
import { runRaynerRsiPullbackWalkForward } from "../backtest/rayner-rsi-pullback";
import { runTournamentFromBacktestRun } from "./tournament-runner";
import type { PromotionGates, PromotionStatus, StrategyTournamentEntry } from "./tournament";

export type SweepStatus = "queued" | "running" | "cancel_requested" | "canceled" | "completed" | "failed";

export interface SweepInput {
  userId: number;
  name?: string;
  strategy: BacktestStrategy;
  symbols: string[];
  start: string;
  end: string;
  grid?: Record<string, unknown[]>;
  preset?: "small" | "momentum_basic" | "mean_reversion_guarded" | "mean_reversion_long_guarded" | "rayner_rsi_pullback";
  maxVariants?: number;
  gates?: Partial<PromotionGates>;
}

export interface SweepVariantConfig {
  variantIndex: number;
  parameters: Record<string, unknown>;
  backtestConfig: BacktestConfig;
  complexity: number;
}

export interface SweepResult {
  sweepRun: StrategySweepRunRow;
  variants: StrategySweepVariantRow[];
}

export interface SweepProgress {
  sweepRunId: number;
  status: SweepStatus;
  completedVariants: number;
  totalVariants: number;
  currentVariantIndex: number | null;
  currentPhase: string;
  failureReason?: string | null;
}

export interface SweepValidationResult {
  backtestRunId: number | null;
  tournamentRunId: number | null;
  entry: StrategyTournamentEntry | null;
  status: "completed" | "failed";
  errorMessage?: string | null;
}

export type SweepValidationRunner = (
  storage: SweepStorage,
  userId: number,
  variant: SweepVariantConfig,
  gates?: Partial<PromotionGates>,
) => Promise<SweepValidationResult>;

export interface RunStrategySweepOptions {
  validationRunner?: SweepValidationRunner;
  onRunCreated?: (sweepRun: StrategySweepRunRow) => void | Promise<void>;
  onProgress?: (progress: SweepProgress) => void | Promise<void>;
  shouldCancel?: () => boolean | Promise<boolean>;
}

export interface SweepStorage
  extends Pick<
    IStorage,
    | "createStrategySweepRun"
    | "updateStrategySweepRun"
    | "listStrategySweepRuns"
    | "getStrategySweepRun"
    | "createStrategySweepVariant"
    | "updateStrategySweepVariant"
    | "listStrategySweepVariants"
    | "createBacktestRun"
    | "getBacktestRun"
    | "saveStrategyTournamentRun"
    | "createStrategyExperiment"
    | "getResearchEvents"
  > {}

export class SweepError extends Error {
  constructor(
    message: string,
    public readonly statusCode = 400,
  ) {
    super(message);
    this.name = "SweepError";
  }
}

const DEFAULT_MAX_VARIANTS = 24;
const HARD_MAX_VARIANTS = 50;
const VALID_STRATEGIES = new Set<BacktestStrategy>([
  "momentum",
  "mean_reversion",
  "mean_reversion_long",
  "sentiment",
  "options",
  "rayner_rsi_pullback",
]);
const SUPPORTED_GRID_KEYS = new Set([
  "mlThreshold",
  "minSignalStrength",
  "stopLossPct",
  "takeProfitPct",
  "excludeBearishRegimes",
  "meanReversionOnlyRanging",
  "raynerEntryRsi",
  "raynerExitRsi",
  "raynerMaxHoldDays",
  "useAtrExits",
  "atrStopMultiplier",
  "atrTpMultiplier",
]);

function normalizeDate(value: string, label: string): string {
  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    throw new SweepError(`${label} must use YYYY-MM-DD format.`);
  }
  const date = new Date(`${trimmed}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) throw new SweepError(`Invalid ${label}: ${value}`);
  return trimmed;
}

function normalizeSymbols(symbols: string[]): string[] {
  const normalized = symbols.map((symbol) => symbol.trim().toUpperCase()).filter(Boolean);
  if (normalized.length === 0) throw new SweepError("At least one symbol is required.");
  for (const symbol of normalized) {
    if (!/^[A-Z0-9./]{1,16}$/.test(symbol)) throw new SweepError(`Invalid symbol: ${symbol}`);
  }
  return Array.from(new Set(normalized));
}

function validateParameter(key: string, value: unknown): unknown {
  if (!SUPPORTED_GRID_KEYS.has(key)) {
    throw new SweepError(`Unsupported sweep parameter: ${key}`);
  }
  if (key === "useAtrExits" || key === "excludeBearishRegimes" || key === "meanReversionOnlyRanging") {
    if (typeof value !== "boolean") throw new SweepError(`${key} must be boolean.`);
    return value;
  }
  const n = Number(value);
  if (!Number.isFinite(n)) throw new SweepError(`${key} must be numeric.`);
  const ranges: Record<string, [number, number]> = {
    mlThreshold: [0, 1],
    minSignalStrength: [0, 1],
    stopLossPct: [0.001, 0.5],
    takeProfitPct: [0.001, 1],
    raynerEntryRsi: [1, 99],
    raynerExitRsi: [1, 99],
    raynerMaxHoldDays: [1, 60],
    atrStopMultiplier: [0.5, 5],
    atrTpMultiplier: [0.5, 10],
  };
  const [min, max] = ranges[key] ?? [Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY];
  if (n < min || n > max) throw new SweepError(`${key}=${n} outside allowed range ${min}-${max}.`);
  return n;
}

export function presetGrid(preset?: SweepInput["preset"]): Record<string, unknown[]> {
  if (preset === "rayner_rsi_pullback") {
    return {
      raynerEntryRsi: [25, 30],
      raynerExitRsi: [40, 45],
      raynerMaxHoldDays: [10],
    };
  }
  if (preset === "mean_reversion_guarded" || preset === "mean_reversion_long_guarded") {
    return {
      meanReversionOnlyRanging: [true],
      excludeBearishRegimes: [true],
      minSignalStrength: [0.55, 0.65],
      stopLossPct: [0.015, 0.02],
      takeProfitPct: [0.03],
    };
  }
  if (preset === "momentum_basic" || preset === "small" || preset == null) {
    return {
      minSignalStrength: [0.45, 0.55],
      stopLossPct: [0.02],
      takeProfitPct: [0.03, 0.05],
    };
  }
  throw new SweepError(`Unsupported sweep preset: ${preset}`);
}

export function expandParameterGrid(grid: Record<string, unknown[]>, maxVariants = DEFAULT_MAX_VARIANTS): Array<Record<string, unknown>> {
  if (!Number.isInteger(maxVariants) || maxVariants <= 0 || maxVariants > HARD_MAX_VARIANTS) {
    throw new SweepError(`maxVariants must be between 1 and ${HARD_MAX_VARIANTS}.`);
  }
  const entries = Object.entries(grid);
  if (entries.length === 0) throw new SweepError("Parameter grid cannot be empty.");
  for (const [key, values] of entries) {
    if (!Array.isArray(values) || values.length === 0) throw new SweepError(`${key} must have at least one value.`);
    values.forEach((value) => validateParameter(key, value));
  }

  const variants: Array<Record<string, unknown>> = [{}];
  for (const [key, rawValues] of entries) {
    const values = rawValues.map((value) => validateParameter(key, value));
    const next: Array<Record<string, unknown>> = [];
    for (const existing of variants) {
      for (const value of values) {
        next.push({ ...existing, [key]: value });
      }
    }
    if (next.length > maxVariants) {
      throw new SweepError(`Sweep expands to ${next.length} variants, above cap ${maxVariants}.`);
    }
    variants.splice(0, variants.length, ...next);
  }
  return variants;
}

function buildBaseConfig(input: SweepInput, symbols: string[], start: string, end: string): BacktestConfig {
  return {
    symbols,
    startDate: start,
    endDate: end,
    strategies: [input.strategy],
    useLatestModel: false,
    minSignalStrength: 0.5,
    slippagePct: 0.001,
    commissionPerTrade: 0,
    initialCapital: 25_000,
    maxOpenTrades: 4,
    stopLossPct: 0.02,
    takeProfitPct: 0.03,
    marketHoursOnly: true,
    raynerEntryRsi: 30,
    raynerExitRsi: 40,
    raynerMaxHoldDays: 10,
  };
}

function complexityPenalty(parameters: Record<string, unknown>): number {
  return Object.keys(parameters).length;
}

export function buildSweepVariants(input: SweepInput): SweepVariantConfig[] {
  if (!VALID_STRATEGIES.has(input.strategy)) throw new SweepError(`Unsupported strategy: ${input.strategy}`);
  const start = normalizeDate(input.start, "start");
  const end = normalizeDate(input.end, "end");
  if (start >= end) throw new SweepError("start must be before end.");
  const symbols = normalizeSymbols(input.symbols);
  const maxVariants = Math.min(input.maxVariants ?? DEFAULT_MAX_VARIANTS, HARD_MAX_VARIANTS);
  const parameterSets = expandParameterGrid(input.grid ?? presetGrid(input.preset), maxVariants);
  const baseConfig = buildBaseConfig(input, symbols, start, end);
  return parameterSets.map((parameters, index) => ({
    variantIndex: index + 1,
    parameters,
    backtestConfig: { ...baseConfig, ...parameters },
    complexity: complexityPenalty(parameters),
  }));
}

function defaultWalkForwardConfig(config: BacktestConfig): WalkForwardConfig {
  if (config.strategies[0] === "rayner_rsi_pullback") {
    return {
      totalStartDate: config.startDate,
      totalEndDate: config.endDate,
      trainWindowDays: 365,
      testWindowDays: 180,
      stepDays: 180,
    };
  }
  return {
    totalStartDate: config.startDate,
    totalEndDate: config.endDate,
    trainWindowDays: 180,
    testWindowDays: 60,
    stepDays: 60,
  };
}

const defaultValidationRunner: SweepValidationRunner = async (storage, userId, variant, gates) => {
  const walkForward = variant.backtestConfig.strategies[0] === "rayner_rsi_pullback"
    ? await runRaynerRsiPullbackWalkForward(
        variant.backtestConfig,
        defaultWalkForwardConfig(variant.backtestConfig),
        userId,
      )
    : await runWalkForward(
        variant.backtestConfig,
        defaultWalkForwardConfig(variant.backtestConfig),
        userId,
      );
  const now = new Date().toISOString();
  const backtestRun = await storage.createBacktestRun({
    kind: "walk_forward",
    status: "completed",
    configJson: JSON.stringify({
      backtestConfig: variant.backtestConfig,
      walkForwardConfig: defaultWalkForwardConfig(variant.backtestConfig),
      sweepVariantIndex: variant.variantIndex,
    }),
    resultJson: JSON.stringify(walkForward),
    summaryJson: JSON.stringify({
      kind: "walk_forward",
      generatedAt: walkForward.generatedAt,
      consistency: walkForward.consistency,
      aggregateSummary: walkForward.aggregateTestResult.summary,
      foldCount: walkForward.folds.length,
    }),
    progressJson: null,
    createdAt: now,
    startedAt: now,
    completedAt: now,
  }, userId);
  const tournament = await runTournamentFromBacktestRun(storage, userId, {
    runId: backtestRun.id,
    gates,
    name: `Sweep variant ${variant.variantIndex}`,
    persistExperiments: false,
  });
  const entry = tournament.report.entries.find((candidate) => candidate.strategy === variant.backtestConfig.strategies[0]) ?? null;
  return {
    status: "completed",
    backtestRunId: backtestRun.id,
    tournamentRunId: tournament.tournamentRunId,
    entry,
  };
};

function variantRank(entry: StrategyTournamentEntry | null, complexity: number): number | null {
  return entry ? Number((entry.rankScore - complexity * 0.01).toFixed(4)) : null;
}

export async function runStrategySweep(
  storage: SweepStorage,
  input: SweepInput,
  validationRunnerOrOptions: SweepValidationRunner | RunStrategySweepOptions = defaultValidationRunner,
): Promise<SweepResult> {
  const options: RunStrategySweepOptions = typeof validationRunnerOrOptions === "function"
    ? { validationRunner: validationRunnerOrOptions }
    : validationRunnerOrOptions;
  const validationRunner = options.validationRunner ?? defaultValidationRunner;
  const variants = buildSweepVariants(input);
  const now = new Date().toISOString();
  const sweepRun = await storage.createStrategySweepRun(input.userId, {
    name: input.name ?? `${input.strategy} sweep ${now.slice(0, 10)}`,
    status: "queued",
    strategy: input.strategy,
    symbolsJson: JSON.stringify(normalizeSymbols(input.symbols)),
    startDate: normalizeDate(input.start, "start"),
    endDate: normalizeDate(input.end, "end"),
    configGridJson: JSON.stringify(input.grid ?? presetGrid(input.preset)),
    totalVariants: variants.length,
    completedVariants: 0,
    failureReason: null,
    createdAt: now,
    updatedAt: now,
  });
  await options.onRunCreated?.(sweepRun);

  const reportProgress = async (
    status: SweepStatus,
    completedVariants: number,
    currentVariantIndex: number | null,
    currentPhase: string,
    failureReason?: string | null,
  ) => {
    await options.onProgress?.({
      sweepRunId: sweepRun.id,
      status,
      completedVariants,
      totalVariants: variants.length,
      currentVariantIndex,
      currentPhase,
      failureReason,
    });
  };

  const createdVariants: StrategySweepVariantRow[] = [];
  for (const variant of variants) {
    createdVariants.push(await storage.createStrategySweepVariant(input.userId, {
      sweepRunId: sweepRun.id,
      variantIndex: variant.variantIndex,
      strategy: input.strategy,
      configJson: JSON.stringify({
        parameters: variant.parameters,
        backtestConfig: variant.backtestConfig,
        complexity: variant.complexity,
      }),
      backtestRunId: null,
      tournamentRunId: null,
      rank: null,
      promotionDecision: "rejected",
      failureReasonsJson: null,
      aggregateMetricsJson: null,
      macroRegimeMetricsJson: null,
      status: "queued",
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
    }));
  }

  await storage.updateStrategySweepRun(sweepRun.id, { status: "running", updatedAt: new Date().toISOString() }, input.userId);
  await reportProgress("running", 0, null, "starting");
  let completed = 0;
  let failed = false;
  let canceled = false;
  for (let i = 0; i < variants.length; i += 1) {
    const variant = variants[i]!;
    const variantRow = createdVariants[i]!;
    if (await options.shouldCancel?.()) {
      canceled = true;
      const message = "Sweep canceled before starting next variant.";
      await storage.updateStrategySweepRun(sweepRun.id, {
        status: "canceled",
        failureReason: message,
        completedVariants: completed,
        updatedAt: new Date().toISOString(),
      }, input.userId);
      await reportProgress("canceled", completed, null, "canceled", message);
      break;
    }
    try {
      await storage.updateStrategySweepVariant(variantRow.id, { status: "running", updatedAt: new Date().toISOString() }, input.userId);
      await storage.updateStrategySweepRun(sweepRun.id, {
        status: "running",
        completedVariants: completed,
        updatedAt: new Date().toISOString(),
      }, input.userId);
      await reportProgress("running", completed, variant.variantIndex, "validating_variant");
      const result = await validationRunner(storage, input.userId, variant, input.gates);
      const entry = result.entry;
      completed += 1;
      await storage.updateStrategySweepVariant(variantRow.id, {
        status: result.status,
        backtestRunId: result.backtestRunId,
        tournamentRunId: result.tournamentRunId,
        rank: variantRank(entry, variant.complexity),
        promotionDecision: entry?.promotionStatus ?? "rejected",
        failureReasonsJson: JSON.stringify(entry?.failureReasons ?? [result.errorMessage ?? "Variant validation failed."]),
        aggregateMetricsJson: entry
          ? JSON.stringify({
              totalTrades: entry.totalTrades,
              winRate: entry.winRate,
              profitFactor: entry.profitFactor,
              expectancy: entry.expectancy,
              maxDrawdownPct: entry.maxDrawdownPct,
              positiveWalkForwardFolds: entry.positiveWalkForwardFolds,
              totalWalkForwardFolds: entry.totalWalkForwardFolds,
            })
          : null,
        macroRegimeMetricsJson: entry ? JSON.stringify(entry.byMacroRegime) : null,
        errorMessage: result.errorMessage ?? null,
        updatedAt: new Date().toISOString(),
      }, input.userId);
      await storage.updateStrategySweepRun(sweepRun.id, {
        completedVariants: completed,
        updatedAt: new Date().toISOString(),
      }, input.userId);
      await reportProgress("running", completed, variant.variantIndex, "variant_completed");
    } catch (error) {
      failed = true;
      const message = error instanceof Error ? error.message : String(error);
      await storage.updateStrategySweepVariant(variantRow.id, {
        status: "failed",
        promotionDecision: "rejected",
        failureReasonsJson: JSON.stringify([message]),
        errorMessage: message,
        updatedAt: new Date().toISOString(),
      }, input.userId);
      await storage.updateStrategySweepRun(sweepRun.id, {
        completedVariants: completed,
        failureReason: "One or more variants failed validation.",
        updatedAt: new Date().toISOString(),
      }, input.userId);
      await reportProgress("running", completed, variant.variantIndex, "variant_failed", message);
    }
  }

  const finalStatus: SweepStatus = canceled ? "canceled" : failed ? "failed" : "completed";
  const finalRun = await storage.updateStrategySweepRun(sweepRun.id, {
    status: finalStatus,
    completedVariants: completed,
    failureReason: canceled ? "Sweep canceled before starting next variant." : failed ? "One or more variants failed validation." : null,
    updatedAt: new Date().toISOString(),
  }, input.userId);
  await reportProgress(
    finalStatus,
    completed,
    null,
    finalStatus,
    finalStatus === "completed" ? null : finalRun?.failureReason ?? null,
  );
  const finalVariants = await storage.listStrategySweepVariants(input.userId, sweepRun.id);
  return {
    sweepRun: finalRun ?? sweepRun,
    variants: finalVariants,
  };
}

export function serializeSweepRun(row: StrategySweepRunRow, variants: StrategySweepVariantRow[] = []) {
  return {
    ...row,
    symbols: JSON.parse(row.symbolsJson) as string[],
    configGrid: JSON.parse(row.configGridJson) as Record<string, unknown[]>,
    variants: variants.map((variant) => ({
      ...variant,
      config: JSON.parse(variant.configJson),
      failureReasons: variant.failureReasonsJson ? JSON.parse(variant.failureReasonsJson) : [],
      aggregateMetrics: variant.aggregateMetricsJson ? JSON.parse(variant.aggregateMetricsJson) : null,
      macroRegimeMetrics: variant.macroRegimeMetricsJson ? JSON.parse(variant.macroRegimeMetricsJson) : null,
    })),
  };
}
