import { torontoCalendarYmd } from "@shared/toronto-time";
import type { BacktestRunRow } from "@shared/schema";
import * as alpaca from "../alpaca-client";
import { getWatchlistConfig } from "../trading-engine";
import { storage } from "../storage";
import {
  cancelBacktestRun,
  getBacktestJobStatus,
  startBacktestRun,
  startWalkForwardRun,
} from "./run-manager";
import { generateTrainingDataFromRun } from "./training-generator";
import { trainLogisticModel } from "../ml/model-training";
import { trainSignalOpportunityModel } from "../ml/signal-learning";
import { prefetchNimForBacktest, clearNimPreSeedCache } from "../nim/nim-feature-generator";
import type {
  BacktestConfig,
  BacktestRegimeTrend,
  BacktestRegimeType,
  BacktestRegimeVolatility,
  BacktestRunKind,
  BacktestRunProgress,
  BacktestStrategy,
  WalkForwardConfig,
} from "./types";

type LogFn = (message: string, source?: string) => void;

type AutomationStatus = "idle" | "running" | "completed" | "failed" | "skipped";

interface AutoTrainingSummary {
  inserted: number;
  skipped: number;
  reasons: Record<string, number>;
}

interface AutoNimPrefetchResult {
  prefetched: number;
  skipped: number;
  errors: number;
  totalSymbols: number;
}

interface AutoRetrainResult {
  sampleSize: number;
  holdoutAuc: number | null;
  deploymentReady: boolean;
  note: string | null;
}

interface AutoPromoteResult {
  promoted: boolean;
  reason: string;
  previousShadowAuc: number | null;
  newAuc: number | null;
}

interface AutoBacktestState {
  enabled: boolean;
  running: boolean;
  status: AutomationStatus;
  reason: string | null;
  currentStep: string | null;
  message: string | null;
  lastStartedAt: string | null;
  lastCompletedAt: string | null;
  lastError: string | null;
  userId: number | null;
  backtestRunId: number | null;
  walkForwardRunId: number | null;
  progress: BacktestRunProgress | null;
  config: BacktestConfig | null;
  walkForwardConfig: WalkForwardConfig | null;
  training: AutoTrainingSummary | null;
  nimPrefetch: AutoNimPrefetchResult | null;
  retrain: AutoRetrainResult | null;
  promote: AutoPromoteResult | null;
}

const VALID_STRATEGIES = new Set<BacktestStrategy>([
  "momentum",
  "mean_reversion",
  "sentiment",
  "options",
  "rayner_rsi_pullback",
]);
const VALID_REGIME_TYPES = new Set<BacktestRegimeType>(["trending", "ranging", "uncertain"]);
const VALID_REGIME_TRENDS = new Set<BacktestRegimeTrend>(["bullish", "bearish", "sideways"]);
const VALID_REGIME_VOLATILITIES = new Set<BacktestRegimeVolatility>(["high", "normal", "low"]);

let bootAutomationStarted = false;
let repeatTimer: NodeJS.Timeout | null = null;

let state: AutoBacktestState = {
  enabled: false,
  running: false,
  status: "idle",
  reason: null,
  currentStep: null,
  message: null,
  lastStartedAt: null,
  lastCompletedAt: null,
  lastError: null,
  userId: null,
  backtestRunId: null,
  walkForwardRunId: null,
  progress: null,
  config: null,
  walkForwardConfig: null,
  training: null,
  nimPrefetch: null,
  retrain: null,
  promote: null,
};

function envFlag(key: string, fallback = false): boolean {
  const raw = process.env[key];
  if (raw == null || raw.trim() === "") return fallback;
  return ["1", "true", "yes", "on"].includes(raw.trim().toLowerCase());
}

function envInt(key: string, fallback: number, bounds?: { min?: number; max?: number }): number {
  const parsed = parseInt(process.env[key] ?? "", 10);
  if (!Number.isFinite(parsed)) return fallback;
  let value = parsed;
  if (bounds?.min != null) value = Math.max(bounds.min, value);
  if (bounds?.max != null) value = Math.min(bounds.max, value);
  return value;
}

function envNumber(key: string, fallback: number, bounds?: { min?: number; max?: number }): number {
  const raw = process.env[key];
  if (raw == null || raw.trim() === "") return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  let value = parsed;
  if (bounds?.min != null) value = Math.max(bounds.min, value);
  if (bounds?.max != null) value = Math.min(bounds.max, value);
  return value;
}

function envList(key: string): string[] {
  return (process.env[key] ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
}

function envFilteredList<T extends string>(key: string, valid: Set<T>, fallback: T[]): T[] {
  const parsed = envList(key)
    .map((value) => value.toLowerCase())
    .filter((value): value is T => valid.has(value as T));
  return parsed.length > 0 ? Array.from(new Set(parsed)) : fallback;
}

function normalizeSymbol(symbol: string): string {
  const upper = symbol.trim().toUpperCase();
  if (upper.includes("/")) return upper.replace(/\s+/g, "");
  if (upper.endsWith("USD") && upper.length > 3 && /^[A-Z]+USD$/.test(upper)) {
    return `${upper.slice(0, -3)}/USD`;
  }
  return upper.replace(/[^A-Z.]/g, "");
}

function uniqueSymbols(symbols: string[]): string[] {
  return Array.from(new Set(symbols.map(normalizeSymbol).filter(Boolean)));
}

function resolveStrategies(): BacktestStrategy[] {
  const parsed = envList("BACKTEST_AUTO_STRATEGIES")
    .map((value) => value.toLowerCase())
    .filter((value): value is BacktestStrategy => VALID_STRATEGIES.has(value as BacktestStrategy));
  return parsed.length > 0
    ? Array.from(new Set(parsed))
    : ["momentum", "mean_reversion"];
}

function envStrategyMlThresholds(): Partial<Record<BacktestStrategy, number>> {
  const defaults: Partial<Record<BacktestStrategy, number>> = {
    momentum: 0.75,
    mean_reversion: 0.75,
  };
  const raw = process.env.BACKTEST_AUTO_STRATEGY_ML_THRESHOLDS?.trim();
  if (!raw) return defaults;

  const parsed: Partial<Record<BacktestStrategy, number>> = {};
  for (const part of raw.split(",")) {
    const [rawStrategy, rawThreshold] = part.split(":");
    const strategy = rawStrategy?.trim().toLowerCase() as BacktestStrategy;
    if (!VALID_STRATEGIES.has(strategy)) continue;
    const threshold = Number(rawThreshold);
    if (!Number.isFinite(threshold)) continue;
    parsed[strategy] = Math.min(1, Math.max(0, threshold));
  }
  return Object.keys(parsed).length > 0 ? parsed : defaults;
}

function addDaysYmd(ymd: string, days: number): string {
  const date = new Date(`${ymd}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function weekdayIndex(ymd: string): number {
  return new Date(`${ymd}T12:00:00.000Z`).getUTCDay();
}

function previousWeekday(ymd: string): string {
  let cursor = addDaysYmd(ymd, -1);
  while (weekdayIndex(cursor) === 0 || weekdayIndex(cursor) === 6) {
    cursor = addDaysYmd(cursor, -1);
  }
  return cursor;
}

function getTorontoClockParts(date = new Date()): { weekday: string; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Toronto",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const weekday = parts.find((part) => part.type === "weekday")?.value ?? "Sun";
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? "0");
  const minute = Number(parts.find((part) => part.type === "minute")?.value ?? "0");
  return {
    weekday,
    minutes: hour * 60 + minute,
  };
}

function resolveDefaultEndDate(): string {
  const today = torontoCalendarYmd();
  const clock = getTorontoClockParts();
  const isWeekday = clock.weekday !== "Sat" && clock.weekday !== "Sun";
  if (isWeekday && clock.minutes >= 17 * 60) {
    return today;
  }
  return previousWeekday(today);
}

function resolveAutoSymbols(): string[] {
  const explicit = uniqueSymbols(envList("BACKTEST_AUTO_SYMBOLS"));
  if (explicit.length > 0) return explicit;

  const watchlist = getWatchlistConfig();
  const includeCrypto = envFlag("BACKTEST_AUTO_INCLUDE_CRYPTO", true);
  const maxSymbols = envInt("BACKTEST_AUTO_MAX_SYMBOLS", 80, { min: 1, max: 120 });
  return uniqueSymbols([
    ...watchlist.stocks,
    ...(includeCrypto ? watchlist.crypto : []),
  ]).slice(0, maxSymbols);
}

function buildAutoBacktestConfig(): BacktestConfig {
  const endDate = process.env.BACKTEST_AUTO_END_DATE?.trim() || resolveDefaultEndDate();
  const startDate =
    process.env.BACKTEST_AUTO_START_DATE?.trim() ||
    addDaysYmd(endDate, -envInt("BACKTEST_AUTO_LOOKBACK_DAYS", 365, { min: 20, max: 1500 }));
  const symbols = resolveAutoSymbols();

  return {
    symbols: symbols.length > 0 ? symbols : ["SPY", "QQQ", "AAPL", "MSFT", "NVDA"],
    startDate,
    endDate,
    strategies: resolveStrategies(),
    mlThreshold: envNumber("BACKTEST_AUTO_ML_THRESHOLD", 0.75, { min: 0, max: 1 }),
    strategyMlThresholds: envStrategyMlThresholds(),
    minSignalStrength: envNumber("BACKTEST_AUTO_MIN_SIGNAL_STRENGTH", 0.5, { min: 0, max: 1 }),
    slippagePct: envNumber("BACKTEST_AUTO_SLIPPAGE_PCT", 0.001, { min: 0, max: 0.1 }),
    commissionPerTrade: envNumber("BACKTEST_AUTO_COMMISSION_PER_TRADE", 0, { min: 0, max: 1000 }),
    initialCapital: envNumber("BACKTEST_AUTO_INITIAL_CAPITAL", 100_000, { min: 1000, max: 10_000_000 }),
    maxOpenTrades: envInt("BACKTEST_AUTO_MAX_OPEN_TRADES", 5, { min: 1, max: 100 }),
    stopLossPct: envNumber("BACKTEST_AUTO_STOP_LOSS_PCT", 0.02, { min: 0.001, max: 0.5 }),
    takeProfitPct: envNumber("BACKTEST_AUTO_TAKE_PROFIT_PCT", 0.03, { min: 0.001, max: 1 }),
    marketHoursOnly: envFlag("BACKTEST_AUTO_MARKET_HOURS_ONLY", true),
    avoidOpenCloseMinutes: envInt("BACKTEST_AUTO_AVOID_OPEN_CLOSE_MINUTES", 5, { min: 0, max: 120 }),
    stockEntryCutoffHourEt: process.env.BACKTEST_AUTO_STOCK_ENTRY_CUTOFF_HOUR_ET?.trim()
      ? envInt("BACKTEST_AUTO_STOCK_ENTRY_CUTOFF_HOUR_ET", 15, { min: 0, max: 23 })
      : undefined,
    stockEntryCutoffMinuteEt: process.env.BACKTEST_AUTO_STOCK_ENTRY_CUTOFF_MINUTE_ET?.trim()
      ? envInt("BACKTEST_AUTO_STOCK_ENTRY_CUTOFF_MINUTE_ET", 30, { min: 0, max: 59 })
      : undefined,
    minBarDollarVolume: envNumber("BACKTEST_AUTO_MIN_BAR_DOLLAR_VOLUME", 100_000, { min: 0 }),
    minAverageDailyDollarVolume: envNumber("BACKTEST_AUTO_MIN_AVG_DAILY_DOLLAR_VOLUME", 5_000_000, { min: 0 }),
    maxParticipationPct: envNumber("BACKTEST_AUTO_MAX_PARTICIPATION_PCT", 0.02, { min: 0.0001, max: 1 }),
    volumeSlippageFactor: envNumber("BACKTEST_AUTO_VOLUME_SLIPPAGE_FACTOR", 0.002, { min: 0, max: 0.1 }),
    excludeHighVolatilityRegimes: envFlag("BACKTEST_AUTO_EXCLUDE_HIGH_VOLATILITY_REGIMES", true),
    excludeBearishRegimes: envFlag("BACKTEST_AUTO_EXCLUDE_BEARISH_REGIMES", true),
    allowedRegimeTypes: envFilteredList("BACKTEST_AUTO_ALLOWED_REGIME_TYPES", VALID_REGIME_TYPES, []),
    allowedRegimeTrends: envFilteredList("BACKTEST_AUTO_ALLOWED_REGIME_TRENDS", VALID_REGIME_TRENDS, ["bullish"]),
    allowedRegimeVolatilities: envFilteredList("BACKTEST_AUTO_ALLOWED_REGIME_VOLATILITIES", VALID_REGIME_VOLATILITIES, ["normal"]),
    useAtrExits: envFlag("BACKTEST_AUTO_USE_ATR_EXITS", false),
    atrLookback: envInt("BACKTEST_AUTO_ATR_LOOKBACK", 14, { min: 5, max: 100 }),
    atrStopMultiplier: envNumber("BACKTEST_AUTO_ATR_STOP_MULTIPLIER", 1.5, { min: 0.5, max: 5 }),
    atrTpMultiplier: envNumber("BACKTEST_AUTO_ATR_TP_MULTIPLIER", 3.0, { min: 0.5, max: 10 }),
    purpose: envFlag("BACKTEST_AUTO_DATA_COLLECTION", false) ? "data_collection" : "production",
  };
}

function buildAutoWalkForwardConfig(config: BacktestConfig): WalkForwardConfig {
  return {
    totalStartDate: config.startDate,
    totalEndDate: config.endDate,
    trainWindowDays: envInt("BACKTEST_AUTO_WALK_FORWARD_TRAIN_DAYS", 120, { min: 10, max: 1000 }),
    testWindowDays: envInt("BACKTEST_AUTO_WALK_FORWARD_TEST_DAYS", 30, { min: 5, max: 365 }),
    stepDays: envInt("BACKTEST_AUTO_WALK_FORWARD_STEP_DAYS", 30, { min: 1, max: 365 }),
  };
}

function cloneState(): AutoBacktestState {
  return {
    ...state,
    config: state.config
      ? {
          ...state.config,
          symbols: [...state.config.symbols],
          strategies: [...state.config.strategies],
        }
      : null,
    walkForwardConfig: state.walkForwardConfig ? { ...state.walkForwardConfig } : null,
    progress: state.progress ? { ...state.progress } : null,
    training: state.training
      ? {
          ...state.training,
          reasons: { ...state.training.reasons },
        }
      : null,
    nimPrefetch: state.nimPrefetch ? { ...state.nimPrefetch } : null,
    retrain: state.retrain ? { ...state.retrain } : null,
    promote: state.promote ? { ...state.promote } : null,
  };
}

function setState(patch: Partial<AutoBacktestState>): AutoBacktestState {
  state = {
    ...state,
    ...patch,
  };
  return cloneState();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function parseStoredConfig(run: BacktestRunRow): unknown | null {
  try {
    return JSON.parse(run.configJson);
  } catch {
    return null;
  }
}

async function findReusableCompletedRun(
  userId: number,
  kind: BacktestRunKind,
  config: unknown,
): Promise<BacktestRunRow | null> {
  const expected = stableStringify(config);
  const runs = await storage.listBacktestRuns(userId, { kind, limit: 100 });
  return runs.find((run) => {
    if (run.status !== "completed") return false;
    const storedConfig = parseStoredConfig(run);
    return storedConfig != null && stableStringify(storedConfig) === expected;
  }) ?? null;
}

async function marketClosedGate(userId: number): Promise<{ allowed: boolean; message: string }> {
  if (!envFlag("BACKTEST_AUTO_ONLY_WHEN_CLOSED", false)) {
    return { allowed: true, message: "Auto backtest gate disabled." };
  }

  try {
    const clock = await alpaca.getMarketClock(userId);
    if (clock.is_open) {
      return {
        allowed: false,
        message: `Market is open. Next close: ${clock.next_close}.`,
      };
    }
    return {
      allowed: true,
      message: `Market is closed. Next open: ${clock.next_open}.`,
    };
  } catch (error) {
    const today = torontoCalendarYmd();
    const day = weekdayIndex(today);
    const fallbackClosed = day === 0 || day === 6;
    return {
      allowed: fallbackClosed,
      message: fallbackClosed
        ? "Market clock unavailable; weekend fallback allows auto backtest."
        : `Market clock unavailable; set BACKTEST_AUTO_ONLY_WHEN_CLOSED=0 to run anyway. ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

async function waitForJob(
  userId: number,
  kind: BacktestRunKind,
  runId: number,
  log: LogFn,
): Promise<void> {
  while (true) {
    const active = getBacktestJobStatus(userId, kind);
    const activeMatches = active?.runId === runId;
    if (activeMatches) {
      setState({
        progress: active.progress,
        message: active.progress.message ?? state.message,
      });
      if (active.status === "completed") return;
      if (active.status === "failed") {
        throw new Error(active.errorMessage ?? `${kind} run ${runId} failed.`);
      }
    } else {
      const stored = await storage.getBacktestRun(runId, userId);
      if (stored?.progressJson) {
        try {
          setState({ progress: JSON.parse(stored.progressJson) as BacktestRunProgress });
        } catch {
          // Keep the last readable progress value.
        }
      }
      if (stored?.status === "completed") return;
      if (stored?.status === "failed") {
        throw new Error(stored.errorMessage ?? `${kind} run ${runId} failed.`);
      }
    }

    log(`Waiting for ${kind} run ${runId}: ${state.message ?? "running"}`, "backtest-auto");
    await sleep(envInt("BACKTEST_AUTO_POLL_MS", 3000, { min: 1000, max: 60_000 }));
  }
}

async function runAutomationPipeline(
  userId: number,
  config: BacktestConfig,
  walkForwardConfig: WalkForwardConfig,
  log: LogFn,
  options?: { reuseCompleted?: boolean },
): Promise<void> {
  try {
    // Step 0: NIM pre-fetch — populate real per-symbol NIM features before the replay starts.
    // Without this, the frozen replay falls back to a dataset mean (a constant) for most bars,
    // making nim_* features useless for model training.
    if (envFlag("BACKTEST_AUTO_PREFETCH_NIM", true)) {
      setState({
        currentStep: "nim_prefetch",
        message: `Pre-fetching NIM features for ${config.symbols.length} symbols (this may take several minutes).`,
      });
      log(`[AUTO] Starting NIM pre-fetch for ${config.symbols.length} symbols.`, "backtest-auto");

      // Clear stale pre-seed data from a previous run
      clearNimPreSeedCache();

      let nimDone = 0;
      const rpmCap = envInt("NIM_REQUESTS_PER_MINUTE", 15, { min: 1, max: 20 });

      try {
        const result = await prefetchNimForBacktest(config.symbols, {
          userId,
          requestsPerMinute: rpmCap,
          onProgress: (done, total, symbol) => {
            nimDone = done;
            setState({
              message: `NIM pre-fetch: ${done}/${total} — ${symbol}`,
            });
          },
        });

        setState({
          nimPrefetch: { ...result, totalSymbols: config.symbols.length },
          message: `NIM pre-fetch complete: ${result.prefetched} symbols ready, ${result.skipped} skipped, ${result.errors} errors.`,
        });
        log(
          `[AUTO] NIM pre-fetch complete: prefetched=${result.prefetched} skipped=${result.skipped} errors=${result.errors}`,
          "backtest-auto",
        );
      } catch (nimErr) {
        const msg = nimErr instanceof Error ? nimErr.message : String(nimErr);
        log(`[AUTO] NIM pre-fetch failed (pipeline continues with fallback features): ${msg}`, "backtest-auto");
        setState({
          nimPrefetch: { prefetched: nimDone, skipped: config.symbols.length - nimDone, errors: 1, totalSymbols: config.symbols.length },
          message: `NIM pre-fetch failed: ${msg}. Continuing with fallback features.`,
        });
      }
    }

    setState({
      currentStep: "backtest",
      message: `Starting automatic backtest for ${config.symbols.length} symbols.`,
    });
    log(
      `Starting automatic backtest for user ${userId}: ${config.symbols.length} symbols, ${config.startDate}..${config.endDate}`,
      "backtest-auto",
    );

    const reusableBacktest = options?.reuseCompleted
      ? await findReusableCompletedRun(userId, "backtest", config)
      : null;
    const backtest = reusableBacktest
      ? { runId: reusableBacktest.id }
      : await startBacktestRun(userId, config);
    setState({
      backtestRunId: backtest.runId,
      message: reusableBacktest
        ? `Reusing completed backtest run ${backtest.runId}.`
        : `Backtest run ${backtest.runId} queued.`,
    });
    if (reusableBacktest) {
      log(`Reusing completed backtest run ${backtest.runId} for identical auto config.`, "backtest-auto");
    } else {
      await waitForJob(userId, "backtest", backtest.runId, log);
    }

    const backtestRun = await storage.getBacktestRun(backtest.runId, userId);
    if (envFlag("BACKTEST_AUTO_GENERATE_TRAINING", true) && !backtestRun?.trainingGeneratedAt) {
      setState({
        currentStep: "training",
        message: `Generating training examples from backtest run ${backtest.runId}.`,
      });
      const training = await generateTrainingDataFromRun(backtest.runId, userId, {
        source: "backtest",
        markAsBackfill: true,
        minHoldBars: envInt("BACKTEST_AUTO_TRAINING_MIN_HOLD_BARS", 5, { min: 1, max: 500 }),
        qualityThreshold: (process.env.BACKTEST_AUTO_TRAINING_QUALITY ?? "medium") as "high" | "medium" | "low",
      });
      setState({
        training,
        message: `Training examples generated: ${training.inserted} inserted, ${training.skipped} skipped.`,
      });
    }

    if (envFlag("BACKTEST_AUTO_WALK_FORWARD", true)) {
      setState({
        currentStep: "walk_forward",
        progress: null,
        message: "Starting walk-forward validation.",
      });
      const walkForwardConfigPayload = { backtestConfig: config, walkForwardConfig };
      const reusableWalkForward = options?.reuseCompleted
        ? await findReusableCompletedRun(userId, "walk_forward", walkForwardConfigPayload)
        : null;
      const walkForward = reusableWalkForward
        ? { runId: reusableWalkForward.id }
        : await startWalkForwardRun(userId, config, walkForwardConfig);
      setState({
        walkForwardRunId: walkForward.runId,
        message: reusableWalkForward
          ? `Reusing completed walk-forward run ${walkForward.runId}.`
          : `Walk-forward run ${walkForward.runId} queued.`,
      });
      if (reusableWalkForward) {
        log(`Reusing completed walk-forward run ${walkForward.runId} for identical auto config.`, "backtest-auto");
      } else {
        await waitForJob(userId, "walk_forward", walkForward.runId, log);
      }
    }

    // Step: train signal opportunity model from labeled signal outcomes
    if (envFlag("BACKTEST_AUTO_TRAIN_SIGNAL_MODEL", false)) {
      setState({
        currentStep: "signal_model",
        message: "Training signal opportunity model from labeled signal outcomes.",
      });
      try {
        const signalReport = await trainSignalOpportunityModel(userId, { persist: true });
        log(
          `[AUTO] Signal opportunity model: status=${signalReport.status}, sampleSize=${signalReport.sampleSize}, clearSignals=${signalReport.clearSignals}, AUC=${signalReport.candidateAuc ?? "n/a"}`,
          "backtest-auto",
        );
        setState({ message: `Signal model: status=${signalReport.status}, clearSignals=${signalReport.clearSignals}, AUC=${signalReport.candidateAuc?.toFixed(4) ?? "n/a"}.` });
      } catch (signalModelError) {
        const msg = signalModelError instanceof Error ? signalModelError.message : String(signalModelError);
        log(`[AUTO] Signal opportunity model training failed (pipeline continues): ${msg}`, "backtest-auto");
        setState({ message: `Signal model training failed: ${msg}` });
      }
    }

    // Step: retrain logistic model on updated training examples
    if (envFlag("BACKTEST_AUTO_RETRAIN_MODEL", true) && state.training != null && state.training.inserted > 0) {
      setState({
        currentStep: "retrain",
        message: `Retraining logistic model on updated training examples.`,
      });
      try {
        const report = await trainLogisticModel(userId, { persist: true });
        const retrainResult: AutoRetrainResult = {
          sampleSize: report.sampleSize,
          holdoutAuc: report.candidate?.auc ?? null,
          deploymentReady: report.deploymentReady,
          note: report.note ?? null,
        };
        setState({
          retrain: retrainResult,
          message: `Logistic model retrained: sampleSize=${report.sampleSize}, AUC=${report.candidate?.auc?.toFixed(4) ?? "n/a"}, deploymentReady=${report.deploymentReady}.`,
        });
        log(
          `[AUTO] Logistic model retrained: sampleSize=${report.sampleSize}, holdoutAuc=${report.candidate?.auc ?? "n/a"}, deploymentReady=${report.deploymentReady}`,
          "backtest-auto",
        );

        // Step: auto-promote to shadow model if it beats the current shadow
        if (envFlag("BACKTEST_AUTO_PROMOTE_SHADOW", true)) {
          const currentShadow = await storage.getLatestMlModel(userId);
          const currentShadowAuc = currentShadow?.holdoutAuc ?? null;
          const newAuc = report.candidate?.auc ?? null;
          const walkForwardRun = await storage.getLatestBacktestRun("walk_forward", userId);
          const walkForwardResult = walkForwardRun?.resultJson
            ? (() => { try { return JSON.parse(walkForwardRun.resultJson); } catch { return null; } })()
            : null;
          const positiveFoldRatio = walkForwardResult?.consistency?.totalFolds > 0
            ? walkForwardResult.consistency.positiveFolds / walkForwardResult.consistency.totalFolds
            : 0;
          const minPositiveFoldRatio = envNumber("BACKTEST_AUTO_PROMOTE_MIN_FOLD_RATIO", 0.44, { min: 0, max: 1 });
          const minAuc = envNumber("BACKTEST_AUTO_PROMOTE_MIN_AUC", 0.56, { min: 0.5, max: 1 });

          const shouldPromote =
            report.deploymentReady &&
            newAuc != null &&
            newAuc >= minAuc &&
            (currentShadowAuc == null || newAuc > currentShadowAuc) &&
            positiveFoldRatio >= minPositiveFoldRatio;

          if (shouldPromote) {
            await storage.saveMlRuntimeConfig({
              shadowModel: "logistic-v2",
              shadowModeEnabled: 1,
            }, userId);
            log(
              `[AUTO] Promoted logistic-v2 to shadow model: AUC ${newAuc.toFixed(4)} > previous ${currentShadowAuc?.toFixed(4) ?? "none"}, foldRatio ${positiveFoldRatio.toFixed(2)}`,
              "backtest-auto",
            );
            setState({
              promote: {
                promoted: true,
                reason: `AUC ${newAuc.toFixed(4)} beat previous shadow ${currentShadowAuc?.toFixed(4) ?? "none"} and fold ratio ${positiveFoldRatio.toFixed(2)} >= ${minPositiveFoldRatio}`,
                previousShadowAuc: currentShadowAuc,
                newAuc,
              },
              message: `logistic-v2 auto-promoted to shadow model (AUC ${newAuc.toFixed(4)}).`,
            });
          } else {
            const reason = !report.deploymentReady
              ? "model not deployment-ready (AUC did not beat heuristic)"
              : newAuc == null
                ? "no candidate AUC"
                : newAuc < minAuc
                  ? `AUC ${newAuc.toFixed(4)} below floor ${minAuc}`
                  : currentShadowAuc != null && newAuc <= currentShadowAuc
                    ? `AUC ${newAuc.toFixed(4)} did not beat current shadow ${currentShadowAuc.toFixed(4)}`
                    : `fold ratio ${positiveFoldRatio.toFixed(2)} below required ${minPositiveFoldRatio}`;
            log(`[AUTO] Shadow promotion skipped: ${reason}`, "backtest-auto");
            setState({
              promote: {
                promoted: false,
                reason,
                previousShadowAuc: currentShadowAuc,
                newAuc,
              },
            });
          }
        }
      } catch (retrainError) {
        const retrainMessage = retrainError instanceof Error ? retrainError.message : String(retrainError);
        log(`[AUTO] Logistic model retrain failed (pipeline continues): ${retrainMessage}`, "backtest-auto");
        setState({
          retrain: { sampleSize: 0, holdoutAuc: null, deploymentReady: false, note: retrainMessage },
          message: `Retrain failed: ${retrainMessage}`,
        });
      }
    }

    setState({
      running: false,
      status: "completed",
      currentStep: "completed",
      lastCompletedAt: new Date().toISOString(),
      message: "Automatic backtest pipeline completed.",
    });
    log("Automatic backtest pipeline completed.", "backtest-auto");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    setState({
      running: false,
      status: "failed",
      currentStep: "failed",
      lastCompletedAt: new Date().toISOString(),
      lastError: message,
      message,
    });
    log(`Automatic backtest pipeline failed: ${message}`, "backtest-auto");
  }
}

async function markInterruptedStoredRuns(userId: number, log: LogFn): Promise<void> {
  const runs = await storage.listBacktestRuns(userId, { limit: 50 });
  const interruptedAt = new Date().toISOString();
  for (const run of runs) {
    if (run.status !== "queued" && run.status !== "running") continue;
    const kind = run.kind === "walk_forward" ? "walk_forward" : "backtest";
    const active = getBacktestJobStatus(userId, kind);
    if (active?.runId === run.id) continue;
    await storage.updateBacktestRun(
      run.id,
      {
        status: "failed",
        completedAt: interruptedAt,
        errorMessage: "Run was interrupted by a server restart before completion.",
      },
      userId,
    );
    log(`Marked interrupted ${kind} run ${run.id} as failed.`, "backtest-auto");
  }
}

export async function reconcileInterruptedBacktestRunsOnBoot(log: LogFn): Promise<void> {
  const users = await storage.getAllUsers();
  if (users.length === 0) {
    await markInterruptedStoredRuns(1, log);
    return;
  }
  for (const user of users) {
    await markInterruptedStoredRuns(user.id, log);
  }
}

export function getBacktestAutomationStatus(): AutoBacktestState {
  return cloneState();
}

export function stopBacktestAutomation(userId?: number): AutoBacktestState {
  const targetUserId = userId ?? state.userId ?? envInt("BACKTEST_AUTO_USER_ID", 1, { min: 1 });
  const canceledKinds: string[] = [];

  const backtestJob = cancelBacktestRun(
    targetUserId,
    "backtest",
    "Backtest run canceled by operator.",
  );
  if (backtestJob) {
    canceledKinds.push(`backtest ${backtestJob.runId}`);
  }

  const walkForwardJob = cancelBacktestRun(
    targetUserId,
    "walk_forward",
    "Walk-forward run canceled by operator.",
  );
  if (walkForwardJob) {
    canceledKinds.push(`walk-forward ${walkForwardJob.runId}`);
  }

  if (canceledKinds.length === 0) {
    return cloneState();
  }

  return setState({
    enabled: true,
    running: true,
    status: "running",
    currentStep: "stopping",
    message: `Cancel requested for ${canceledKinds.join(" and ")}.`,
    lastError: null,
    userId: targetUserId,
  });
}

export async function queueBacktestAutomation(options?: {
  userId?: number;
  force?: boolean;
  reason?: string;
  log?: LogFn;
}): Promise<AutoBacktestState> {
  if (state.running) {
    throw new Error("Automatic backtest pipeline is already running.");
  }

  const userId = options?.userId ?? envInt("BACKTEST_AUTO_USER_ID", 1, { min: 1 });
  const log = options?.log ?? ((message: string) => console.log(`[backtest-auto] ${message}`));
  const gate = options?.force ? { allowed: true, message: "Forced run requested." } : await marketClosedGate(userId);

  if (!gate.allowed) {
    return setState({
      enabled: true,
      running: false,
      status: "skipped",
      reason: options?.reason ?? "manual",
      currentStep: "market_gate",
      lastStartedAt: new Date().toISOString(),
      lastCompletedAt: new Date().toISOString(),
      lastError: null,
      userId,
      message: gate.message,
    });
  }

  await markInterruptedStoredRuns(userId, log);

  const config = buildAutoBacktestConfig();
  const walkForwardConfig = buildAutoWalkForwardConfig(config);
  setState({
    enabled: true,
    running: true,
    status: "running",
    reason: options?.reason ?? "manual",
    currentStep: "queued",
    message: gate.message,
    lastStartedAt: new Date().toISOString(),
    lastCompletedAt: null,
    lastError: null,
    userId,
    backtestRunId: null,
    walkForwardRunId: null,
    progress: null,
    config,
    walkForwardConfig,
    training: null,
    nimPrefetch: null,
    retrain: null,
    promote: null,
  });

  void runAutomationPipeline(userId, config, walkForwardConfig, log, {
    reuseCompleted: envFlag("BACKTEST_AUTO_REUSE_COMPLETED", true) && options?.force !== true,
  });
  return cloneState();
}

export function startBacktestAutomationIfEnabled(log: LogFn): void {
  if (!envFlag("BACKTEST_AUTO_RUN", false)) {
    return;
  }
  if (bootAutomationStarted) {
    return;
  }
  bootAutomationStarted = true;

  void queueBacktestAutomation({
    reason: "boot",
    log,
  }).catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    setState({
      enabled: true,
      running: false,
      status: "failed",
      lastError: message,
      message,
    });
    log(`Unable to start automatic backtest pipeline: ${message}`, "backtest-auto");
  });

  const intervalHours = envNumber("BACKTEST_AUTO_INTERVAL_HOURS", 0, { min: 0, max: 168 });
  if (intervalHours > 0 && !repeatTimer) {
    repeatTimer = setInterval(() => {
      void queueBacktestAutomation({
        reason: "interval",
        log,
      }).catch((error) => {
        log(
          `Automatic interval backtest did not start: ${error instanceof Error ? error.message : String(error)}`,
          "backtest-auto",
        );
      });
    }, intervalHours * 60 * 60 * 1000);
    repeatTimer.unref?.();
  }
}
