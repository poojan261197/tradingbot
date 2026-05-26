import type { IStorage, SignalAssetCount } from "../storage-types";
import { restartUserEngine } from "../engine-manager";

export interface ScheduledEngineMaintenanceConfig {
  enabled: boolean;
  times: string[];
  timezone: string;
  healthWindowMinutes: number;
  postRestartCheckDelayMs: number;
  minStockSignals: number;
  minCryptoSignals: number;
  retryOnHealthFail: boolean;
}

export interface EngineMaintenanceHealthCheck {
  checkedAt: string;
  sinceIso: string;
  status: "pass" | "warn" | "fail";
  assetCounts: SignalAssetCount[];
  reasons: string[];
}

export interface EngineMaintenanceRun {
  id: number;
  reason: string;
  scheduledTime: string | null;
  startedAt: string;
  completedAt: string | null;
  status: "running" | "completed" | "failed";
  userIds: number[];
  restartedUserIds: number[];
  failedUserIds: Array<{ userId: number; error: string }>;
  healthCheck: EngineMaintenanceHealthCheck | null;
  retryRequested: boolean;
  error: string | null;
}

export interface ScheduledEngineMaintenanceState {
  enabled: boolean;
  timezone: string;
  times: string[];
  nextRunAt: string | null;
  running: boolean;
  lastRun: EngineMaintenanceRun | null;
  recentRuns: EngineMaintenanceRun[];
}

type LogFn = (message: string, source?: string) => void;

const DEFAULT_TIMES = ["09:20", "17:00"];
const DEFAULT_TIMEZONE = "America/Toronto";
const recentRuns: EngineMaintenanceRun[] = [];
let timer: ReturnType<typeof setInterval> | null = null;
let currentRun: EngineMaintenanceRun | null = null;
let nextRunAt: string | null = null;
let runId = 0;
const completedScheduleKeys = new Set<string>();

export function readScheduledEngineMaintenanceConfigFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): ScheduledEngineMaintenanceConfig {
  return {
    enabled: env.OPS_ENGINE_MAINTENANCE_ENABLED === "true",
    times: parseTimes(env.OPS_ENGINE_MAINTENANCE_TIMES ?? DEFAULT_TIMES.join(",")),
    timezone: env.OPS_ENGINE_MAINTENANCE_TIMEZONE?.trim() || DEFAULT_TIMEZONE,
    healthWindowMinutes: clampInt(env.OPS_ENGINE_MAINTENANCE_HEALTH_WINDOW_MINUTES, 15, 1, 240),
    postRestartCheckDelayMs: clampInt(env.OPS_ENGINE_MAINTENANCE_POST_CHECK_DELAY_SECONDS, 180, 15, 1800) * 1000,
    minStockSignals: clampInt(env.OPS_ENGINE_MAINTENANCE_MIN_STOCK_SIGNALS, 1, 0, 100000),
    minCryptoSignals: clampInt(env.OPS_ENGINE_MAINTENANCE_MIN_CRYPTO_SIGNALS, 1, 0, 100000),
    retryOnHealthFail: env.OPS_ENGINE_MAINTENANCE_RETRY_ON_HEALTH_FAIL !== "false",
  };
}

export function startScheduledEngineMaintenance(
  store: IStorage,
  log: LogFn = console.log,
  config = readScheduledEngineMaintenanceConfigFromEnv(),
): ScheduledEngineMaintenanceState {
  if (!config.enabled) {
    log("[ENGINE MAINTENANCE] Scheduled engine maintenance disabled.", "ops");
    return getScheduledEngineMaintenanceState(config);
  }
  if (timer) return getScheduledEngineMaintenanceState(config);

  nextRunAt = computeNextRunAt(config, new Date());
  timer = setInterval(() => {
    void maybeRunScheduledMaintenance(store, config, log).catch((error) => {
      log(`[ENGINE MAINTENANCE] Scheduler failure: ${formatError(error)}`, "ops");
    });
  }, 30_000);
  timer.unref?.();
  log(
    `[ENGINE MAINTENANCE] Scheduled engine maintenance enabled at ${config.times.join(", ")} ${config.timezone}; next=${nextRunAt ?? "unknown"}.`,
    "ops",
  );
  return getScheduledEngineMaintenanceState(config);
}

export function stopScheduledEngineMaintenance(): void {
  if (timer) clearInterval(timer);
  timer = null;
  nextRunAt = null;
}

export function getScheduledEngineMaintenanceState(
  config = readScheduledEngineMaintenanceConfigFromEnv(),
): ScheduledEngineMaintenanceState {
  return {
    enabled: config.enabled,
    timezone: config.timezone,
    times: config.times,
    nextRunAt,
    running: currentRun != null,
    lastRun: recentRuns[0] ?? null,
    recentRuns: recentRuns.slice(0, 10),
  };
}

export async function runScheduledEngineMaintenanceNow(
  store: IStorage,
  reason = "manual",
  log: LogFn = console.log,
  config = readScheduledEngineMaintenanceConfigFromEnv(),
): Promise<EngineMaintenanceRun> {
  return runMaintenance(store, config, log, reason, null, false);
}

async function maybeRunScheduledMaintenance(
  store: IStorage,
  config: ScheduledEngineMaintenanceConfig,
  log: LogFn,
): Promise<void> {
  if (currentRun || !config.enabled) return;
  const now = new Date();
  const parts = getZonedParts(now, config.timezone);
  const currentTime = `${pad2(parts.hour)}:${pad2(parts.minute)}`;
  if (!config.times.includes(currentTime)) {
    nextRunAt = computeNextRunAt(config, now);
    return;
  }

  const key = `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}T${currentTime}`;
  if (completedScheduleKeys.has(key)) return;
  completedScheduleKeys.add(key);
  pruneCompletedKeys(parts.year, parts.month, parts.day);
  nextRunAt = computeNextRunAt(config, new Date(now.getTime() + 60_000));
  await runMaintenance(store, config, log, "scheduled", currentTime, false);
}

async function runMaintenance(
  store: IStorage,
  config: ScheduledEngineMaintenanceConfig,
  log: LogFn,
  reason: string,
  scheduledTime: string | null,
  isRetry: boolean,
): Promise<EngineMaintenanceRun> {
  if (currentRun) return currentRun;
  const run: EngineMaintenanceRun = {
    id: ++runId,
    reason,
    scheduledTime,
    startedAt: new Date().toISOString(),
    completedAt: null,
    status: "running",
    userIds: [],
    restartedUserIds: [],
    failedUserIds: [],
    healthCheck: null,
    retryRequested: false,
    error: null,
  };
  currentRun = run;
  log(`[ENGINE MAINTENANCE] Starting ${reason} engine recycle${scheduledTime ? ` for ${scheduledTime}` : ""}.`, "ops");

  try {
    const users = await store.getActiveUsers();
    run.userIds = users.map((user) => user.id);
    for (const user of users) {
      try {
        await restartUserEngine(user.id);
        run.restartedUserIds.push(user.id);
      } catch (error) {
        run.failedUserIds.push({ userId: user.id, error: formatError(error) });
      }
    }

    await sleep(config.postRestartCheckDelayMs);
    run.healthCheck = await checkSignalHealthAfterRestart(store, config, run.startedAt, run.userIds[0] ?? 1);
    if (run.healthCheck.status !== "pass" && config.retryOnHealthFail && !isRetry && run.userIds.length > 0) {
      run.retryRequested = true;
      log(
        `[ENGINE MAINTENANCE] Post-restart signal health ${run.healthCheck.status}: ${run.healthCheck.reasons.join("; ")}. Retrying engine recycle once.`,
        "ops",
      );
      run.status = run.failedUserIds.length ? "failed" : "completed";
      run.completedAt = new Date().toISOString();
      rememberRun(run);
      currentRun = null;
      return runMaintenance(store, config, log, "health_retry", scheduledTime, true);
    }

    run.status = run.failedUserIds.length ? "failed" : "completed";
  } catch (error) {
    run.status = "failed";
    run.error = formatError(error);
  } finally {
    run.completedAt = run.completedAt ?? new Date().toISOString();
    if (currentRun === run) currentRun = null;
    rememberRun(run);
    const health = run.healthCheck ? `${run.healthCheck.status}: ${run.healthCheck.reasons.join("; ") || "ok"}` : "not checked";
    log(
      `[ENGINE MAINTENANCE] Finished status=${run.status}; users=${run.restartedUserIds.join(",") || "none"}; health=${health}.`,
      "ops",
    );
  }

  return run;
}

export async function checkSignalHealthAfterRestart(
  store: IStorage,
  config: ScheduledEngineMaintenanceConfig,
  runStartedAt: string,
  userId: number,
): Promise<EngineMaintenanceHealthCheck> {
  const checkedAt = new Date().toISOString();
  const windowSince = new Date(Date.now() - config.healthWindowMinutes * 60_000).toISOString();
  const sinceIso = new Date(Math.max(new Date(runStartedAt).getTime(), new Date(windowSince).getTime())).toISOString();
  const assetCounts = await store.getSignalAssetCountsSince(userId, sinceIso);
  const stockCount = assetCounts.find((row) => row.assetType === "stock")?.count ?? 0;
  const cryptoCount = assetCounts.find((row) => row.assetType === "crypto")?.count ?? 0;
  const reasons: string[] = [];
  if (stockCount < config.minStockSignals) {
    reasons.push(`stock signals ${stockCount} < ${config.minStockSignals}`);
  }
  if (cryptoCount < config.minCryptoSignals) {
    reasons.push(`crypto signals ${cryptoCount} < ${config.minCryptoSignals}`);
  }
  return {
    checkedAt,
    sinceIso,
    status: reasons.length === 0 ? "pass" : stockCount === 0 ? "fail" : "warn",
    assetCounts,
    reasons,
  };
}

function rememberRun(run: EngineMaintenanceRun): void {
  recentRuns.unshift({ ...run, healthCheck: run.healthCheck ? { ...run.healthCheck } : null });
  recentRuns.splice(10);
}

function parseTimes(raw: string): string[] {
  const times = raw
    .split(",")
    .map((time) => time.trim())
    .filter(Boolean)
    .filter((time) => /^\d{2}:\d{2}$/.test(time))
    .filter((time) => {
      const [hourRaw, minuteRaw] = time.split(":");
      const hour = Number(hourRaw);
      const minute = Number(minuteRaw);
      return Number.isInteger(hour) && Number.isInteger(minute) && hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59;
    });
  return Array.from(new Set(times)).sort();
}

function computeNextRunAt(config: ScheduledEngineMaintenanceConfig, from: Date): string | null {
  if (!config.times.length) return null;
  for (let dayOffset = 0; dayOffset <= 2; dayOffset += 1) {
    for (const time of config.times) {
      const candidate = zonedTimeToDate(config.timezone, from, dayOffset, time);
      if (candidate.getTime() > from.getTime()) return candidate.toISOString();
    }
  }
  return null;
}

function zonedTimeToDate(timezone: string, from: Date, dayOffset: number, time: string): Date {
  const parts = getZonedParts(from, timezone);
  const baseUtc = Date.UTC(parts.year, parts.month - 1, parts.day + dayOffset);
  const [hourRaw, minuteRaw] = time.split(":");
  const desiredUtc = new Date(baseUtc + Number(hourRaw) * 60 * 60_000 + Number(minuteRaw) * 60_000);
  const desiredParts = getZonedParts(desiredUtc, timezone);
  const offsetMinutes =
    (Date.UTC(desiredParts.year, desiredParts.month - 1, desiredParts.day, desiredParts.hour, desiredParts.minute) -
      desiredUtc.getTime()) /
    60_000;
  return new Date(desiredUtc.getTime() - offsetMinutes * 60_000);
}

function getZonedParts(date: Date, timezone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
} {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const parts = Object.fromEntries(formatter.formatToParts(date).map((part) => [part.type, part.value]));
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
  };
}

function pruneCompletedKeys(year: number, month: number, day: number): void {
  const todayPrefix = `${year}-${pad2(month)}-${pad2(day)}T`;
  for (const key of Array.from(completedScheduleKeys)) {
    if (!key.startsWith(todayPrefix)) completedScheduleKeys.delete(key);
  }
}

function clampInt(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number(value ?? fallback);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(parsed)));
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
