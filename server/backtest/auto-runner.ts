import { torontoCalendarYmd } from "@shared/toronto-time";
import * as alpaca from "../alpaca-client";
import { getWatchlistConfig } from "../trading-engine";
import { storage } from "../storage";
import {
  getBacktestJobStatus,
  startBacktestRun,
  startWalkForwardRun,
} from "./run-manager";
import { generateTrainingDataFromRun } from "./training-generator";
import type {
  BacktestConfig,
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
}

const VALID_STRATEGIES = new Set<BacktestStrategy>([
  "momentum",
  "mean_reversion",
  "sentiment",
  "options",
]);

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
  const parsed = Number(process.env[key] ?? "");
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
    : ["momentum", "mean_reversion", "sentiment", "options"];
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
  const maxSymbols = envInt("BACKTEST_AUTO_MAX_SYMBOLS", 32, { min: 1, max: 100 });
  return uniqueSymbols([
    ...watchlist.stocks,
    ...(includeCrypto ? watchlist.crypto : []),
  ]).slice(0, maxSymbols);
}

function buildAutoBacktestConfig(): BacktestConfig {
  const endDate = process.env.BACKTEST_AUTO_END_DATE?.trim() || resolveDefaultEndDate();
  const startDate =
    process.env.BACKTEST_AUTO_START_DATE?.trim() ||
    addDaysYmd(endDate, -envInt("BACKTEST_AUTO_LOOKBACK_DAYS", 180, { min: 20, max: 1500 }));
  const symbols = resolveAutoSymbols();

  return {
    symbols: symbols.length > 0 ? symbols : ["SPY", "QQQ", "AAPL", "MSFT", "NVDA"],
    startDate,
    endDate,
    strategies: resolveStrategies(),
    slippagePct: envNumber("BACKTEST_AUTO_SLIPPAGE_PCT", 0.001, { min: 0, max: 0.1 }),
    commissionPerTrade: envNumber("BACKTEST_AUTO_COMMISSION_PER_TRADE", 0, { min: 0, max: 1000 }),
    initialCapital: envNumber("BACKTEST_AUTO_INITIAL_CAPITAL", 100_000, { min: 1000, max: 10_000_000 }),
    maxOpenTrades: envInt("BACKTEST_AUTO_MAX_OPEN_TRADES", 5, { min: 1, max: 100 }),
    stopLossPct: envNumber("BACKTEST_AUTO_STOP_LOSS_PCT", 0.02, { min: 0.001, max: 0.5 }),
    takeProfitPct: envNumber("BACKTEST_AUTO_TAKE_PROFIT_PCT", 0.03, { min: 0.001, max: 1 }),
    marketHoursOnly: envFlag("BACKTEST_AUTO_MARKET_HOURS_ONLY", true),
    avoidOpenCloseMinutes: envInt("BACKTEST_AUTO_AVOID_OPEN_CLOSE_MINUTES", 5, { min: 0, max: 120 }),
    minBarDollarVolume: envNumber("BACKTEST_AUTO_MIN_BAR_DOLLAR_VOLUME", 100_000, { min: 0 }),
    minAverageDailyDollarVolume: envNumber("BACKTEST_AUTO_MIN_AVG_DAILY_DOLLAR_VOLUME", 5_000_000, { min: 0 }),
    maxParticipationPct: envNumber("BACKTEST_AUTO_MAX_PARTICIPATION_PCT", 0.02, { min: 0.0001, max: 1 }),
    volumeSlippageFactor: envNumber("BACKTEST_AUTO_VOLUME_SLIPPAGE_FACTOR", 0.002, { min: 0, max: 0.1 }),
  };
}

function buildAutoWalkForwardConfig(config: BacktestConfig): WalkForwardConfig {
  return {
    totalStartDate: config.startDate,
    totalEndDate: config.endDate,
    trainWindowDays: envInt("BACKTEST_AUTO_WALK_FORWARD_TRAIN_DAYS", 60, { min: 10, max: 1000 }),
    testWindowDays: envInt("BACKTEST_AUTO_WALK_FORWARD_TEST_DAYS", 20, { min: 5, max: 365 }),
    stepDays: envInt("BACKTEST_AUTO_WALK_FORWARD_STEP_DAYS", 20, { min: 1, max: 365 }),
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
): Promise<void> {
  try {
    setState({
      currentStep: "backtest",
      message: `Starting automatic backtest for ${config.symbols.length} symbols.`,
    });
    log(
      `Starting automatic backtest for user ${userId}: ${config.symbols.length} symbols, ${config.startDate}..${config.endDate}`,
      "backtest-auto",
    );

    const backtest = await startBacktestRun(userId, config);
    setState({
      backtestRunId: backtest.runId,
      message: `Backtest run ${backtest.runId} queued.`,
    });
    await waitForJob(userId, "backtest", backtest.runId, log);

    if (envFlag("BACKTEST_AUTO_GENERATE_TRAINING", true)) {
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
      const walkForward = await startWalkForwardRun(userId, config, walkForwardConfig);
      setState({
        walkForwardRunId: walkForward.runId,
        message: `Walk-forward run ${walkForward.runId} queued.`,
      });
      await waitForJob(userId, "walk_forward", walkForward.runId, log);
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

export function getBacktestAutomationStatus(): AutoBacktestState {
  return cloneState();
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
  });

  void runAutomationPipeline(userId, config, walkForwardConfig, log);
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
