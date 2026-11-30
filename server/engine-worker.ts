import "dotenv/config";
import "./file-logger";
import { initStorage, storage } from "./storage";
import { buildDashboardMlPayload } from "./dashboard-ml-summary";
import type { EngineRuntimeSnapshot } from "./trading-engine";
import { getCanadaConfig } from "./canada/canada-config";
import { runCanadaPaperCycle } from "./canada/canada-paper-trading";
import {
  applyUserTuningSettingsToEnv,
  ensureTuningKeysExist,
} from "./tuning-config";
import { queueBacktestAutomation } from "./backtest/auto-runner";
import { updateStrategyHealthMetrics } from "./monitoring/strategy-health";
import { calculateStrategyAllocations } from "./portfolio/strategy-allocator";
import { evaluateStrategyPerformance } from "./research/strategy-evaluator";
import { runPaperOutcomeValidation } from "./research/paper-outcome-drift";

type WorkerMessage =
  | { type: "started"; userId: number }
  | { type: "snapshot"; userId: number; snapshot: EngineRuntimeSnapshot }
  | { type: "stopped"; userId: number }
  | { type: "error"; userId: number; error: string };

const userId = parseInt(process.env.TRADEBOT_ENGINE_USER_ID ?? "", 10);

if (!Number.isFinite(userId) || userId <= 0) {
  throw new Error("TRADEBOT_ENGINE_USER_ID is required for engine-worker");
}

function send(message: WorkerMessage): void {
  if (typeof process.send === "function") {
    process.send(message);
  }
}

async function publishSnapshot(): Promise<void> {
  if (!tradingEngine) return;
  try {
    send({
      type: "snapshot",
      userId,
      snapshot: await tradingEngine.getEngineRuntimeSnapshot(),
    });
  } catch (error) {
    send({
      type: "error",
      userId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

let snapshotTimer: ReturnType<typeof setInterval> | null = null;
let signalHealthCacheTimer: ReturnType<typeof setInterval> | null = null;
let mlSummaryCacheTimer: ReturnType<typeof setInterval> | null = null;
let canadaPaperTimer: ReturnType<typeof setInterval> | null = null;
let nightlyBacktestTimer: ReturnType<typeof setInterval> | null = null;
let strategyHealthTimer: ReturnType<typeof setInterval> | null = null;
let strategyAllocationTimer: ReturnType<typeof setInterval> | null = null;
let strategyEvaluationTimer: ReturnType<typeof setInterval> | null = null;
let shuttingDown = false;
let tradingEngine: Awaited<typeof import("./trading-engine")> | null = null;

async function refreshSignalHealthCache(): Promise<void> {
  const health = await storage.getSignalHealth(userId);
  await storage.setSignalHealthCache(userId, JSON.stringify(health));
}

async function refreshMlSummaryCache(): Promise<void> {
  const payload = await buildDashboardMlPayload(userId);
  await storage.setMlSummaryCache(userId, JSON.stringify(payload));
}

async function refreshStrategyHealthMetrics(): Promise<void> {
  try {
    const { getPrimaryMarketRegime } = await import("./trading-engine");
    const marketRegime = getPrimaryMarketRegime();
    await updateStrategyHealthMetrics(userId, marketRegime);
  } catch (error) {
    console.warn(`[HEALTH] Strategy health refresh failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function refreshStrategyAllocation(): Promise<void> {
  try {
    const { getPrimaryMarketRegime } = await import("./trading-engine");
    const marketRegime = getPrimaryMarketRegime();
    await calculateStrategyAllocations(userId, marketRegime);
  } catch (error) {
    console.warn(`[ALLOCATION] Strategy allocation refresh failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function startDashboardCacheRefreshers(): void {
  void refreshSignalHealthCache().catch((error) => {
    console.warn(`[CACHE] Initial signal-health refresh failed: ${error instanceof Error ? error.message : String(error)}`);
  });
  void refreshMlSummaryCache().catch((error) => {
    console.warn(`[CACHE] Initial ML summary refresh failed: ${error instanceof Error ? error.message : String(error)}`);
  });
  void refreshStrategyHealthMetrics().catch((error) => {
    console.warn(`[HEALTH] Initial strategy health refresh failed: ${error instanceof Error ? error.message : String(error)}`);
  });
  void refreshStrategyAllocation().catch((error) => {
    console.warn(`[ALLOCATION] Initial strategy allocation refresh failed: ${error instanceof Error ? error.message : String(error)}`);
  });

  signalHealthCacheTimer = setInterval(() => {
    void refreshSignalHealthCache().catch((error) => {
      console.warn(`[CACHE] Signal-health refresh failed: ${error instanceof Error ? error.message : String(error)}`);
    });
  }, 15_000);

  mlSummaryCacheTimer = setInterval(() => {
    void refreshMlSummaryCache().catch((error) => {
      console.warn(`[CACHE] ML summary refresh failed: ${error instanceof Error ? error.message : String(error)}`);
    });
  }, 60_000);

  strategyHealthTimer = setInterval(() => {
    void refreshStrategyHealthMetrics().catch((error) => {
      console.warn(`[HEALTH] Strategy health refresh failed: ${error instanceof Error ? error.message : String(error)}`);
    });
  }, 5 * 60_000); // Every 5 minutes

  strategyAllocationTimer = setInterval(() => {
    void refreshStrategyAllocation().catch((error) => {
      console.warn(`[ALLOCATION] Strategy allocation refresh failed: ${error instanceof Error ? error.message : String(error)}`);
    });
  }, 15 * 60_000); // Every 15 minutes
}

function startNightlyBacktestScheduler(): void {
  const nightlyHour = parseInt(process.env.BACKTEST_NIGHTLY_HOUR ?? "", 10);
  if (!Number.isFinite(nightlyHour) || nightlyHour < 0 || nightlyHour > 23) return;
  if (process.env.BACKTEST_AUTO_RUN === "1" || process.env.BACKTEST_AUTO_RUN === "true") return;

  // Check every minute whether we've crossed the nightly trigger hour in Toronto time
  let lastTriggeredDate: string | null = null;
  nightlyBacktestTimer = setInterval(() => {
    const now = new Date();
    const torontoParts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Toronto",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now);
    const year = torontoParts.find((p) => p.type === "year")?.value ?? "";
    const month = torontoParts.find((p) => p.type === "month")?.value ?? "";
    const day = torontoParts.find((p) => p.type === "day")?.value ?? "";
    const hour = Number(torontoParts.find((p) => p.type === "hour")?.value ?? "-1");
    const dateKey = `${year}-${month}-${day}`;

    if (hour === nightlyHour && lastTriggeredDate !== dateKey) {
      lastTriggeredDate = dateKey;
      void queueBacktestAutomation({ userId, reason: "nightly_schedule" }).catch((error) => {
        console.warn(`[NIGHTLY] Backtest auto-pipeline failed to start: ${error instanceof Error ? error.message : String(error)}`);
      });
    }
  }, 60_000);
  nightlyBacktestTimer.unref?.();
  console.log(`[NIGHTLY] Nightly backtest scheduler armed for ${nightlyHour}:00 Toronto time.`);
}

function startNightlyStrategyEvaluationScheduler(): void {
  const nightlyHour = parseInt(process.env.STRATEGY_EVALUATOR_NIGHTLY_HOUR ?? "21", 10);
  if (!Number.isFinite(nightlyHour) || nightlyHour < 0 || nightlyHour > 23) return;

  let lastTriggeredDate: string | null = null;
  strategyEvaluationTimer = setInterval(() => {
    const now = new Date();
    const torontoParts = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Toronto",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now);
    const year = torontoParts.find((p) => p.type === "year")?.value ?? "";
    const month = torontoParts.find((p) => p.type === "month")?.value ?? "";
    const day = torontoParts.find((p) => p.type === "day")?.value ?? "";
    const hour = Number(torontoParts.find((p) => p.type === "hour")?.value ?? "-1");
    const dateKey = `${year}-${month}-${day}`;

    if (hour === nightlyHour && lastTriggeredDate !== dateKey) {
      lastTriggeredDate = dateKey;
      void evaluateStrategyPerformance(userId).then(async (result) => {
        console.log(`[EVALUATOR] Saved ${result.evaluations.length} strategy evaluations for ${result.windowDays}d window.`);
        const validation = await runPaperOutcomeValidation(storage, userId);
        if (validation.reports.length > 0) {
          console.log(`[EVALUATOR] Ran paper validation for ${validation.reports.length} active paper activation(s).`);
        }
      }).catch((error) => {
        console.warn(`[EVALUATOR] Nightly strategy evaluation failed: ${error instanceof Error ? error.message : String(error)}`);
      });
    }
  }, 60_000);
  strategyEvaluationTimer.unref?.();
  console.log(`[EVALUATOR] Nightly strategy evaluator armed for ${nightlyHour}:00 Toronto time.`);
}

function startCanadaPaperRefresher(): void {
  const config = getCanadaConfig();
  if (!config.signalsEnabled) return;

  const run = (source: string) => {
    void runCanadaPaperCycle(userId, { source }).catch((error) => {
      console.warn(`[CANADA] Paper cycle failed: ${error instanceof Error ? error.message : String(error)}`);
    });
  };

  run("engine-startup");
  canadaPaperTimer = setInterval(
    () => run("engine-scheduled"),
    Math.max(5, config.refreshMinutes) * 60_000,
  );
}

async function shutdown(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  if (snapshotTimer) {
    clearInterval(snapshotTimer);
    snapshotTimer = null;
  }
  if (signalHealthCacheTimer) {
    clearInterval(signalHealthCacheTimer);
    signalHealthCacheTimer = null;
  }
  if (mlSummaryCacheTimer) {
    clearInterval(mlSummaryCacheTimer);
    mlSummaryCacheTimer = null;
  }
  if (canadaPaperTimer) {
    clearInterval(canadaPaperTimer);
    canadaPaperTimer = null;
  }
  if (nightlyBacktestTimer) {
    clearInterval(nightlyBacktestTimer);
    nightlyBacktestTimer = null;
  }
  if (strategyHealthTimer) {
    clearInterval(strategyHealthTimer);
    strategyHealthTimer = null;
  }
  if (strategyAllocationTimer) {
    clearInterval(strategyAllocationTimer);
    strategyAllocationTimer = null;
  }
  if (strategyEvaluationTimer) {
    clearInterval(strategyEvaluationTimer);
    strategyEvaluationTimer = null;
  }
  try {
    tradingEngine?.stopTradingEngine();
    send({ type: "stopped", userId });
  } finally {
    process.exit(0);
  }
}

async function main(): Promise<void> {
  await initStorage();
  const effectiveTuning = await ensureTuningKeysExist(userId, storage);
  applyUserTuningSettingsToEnv(effectiveTuning);
  tradingEngine = await import("./trading-engine");
  await tradingEngine.startTradingEngine(userId);
  send({ type: "started", userId });
  await publishSnapshot();
  startDashboardCacheRefreshers();
  startCanadaPaperRefresher();
  startNightlyBacktestScheduler();
  startNightlyStrategyEvaluationScheduler();
  snapshotTimer = setInterval(() => {
    void publishSnapshot();
  }, 10_000);
}

process.on("exit", (code) => {
  console.log(`[WORKER] Engine worker exiting with code ${code}`);
});

process.on("uncaughtException", (err) => {
  console.error(`[FATAL] Engine worker uncaught exception - process will exit: ${err.message}\n${err.stack ?? ""}`);
  process.exit(1);
});

process.on("unhandledRejection", (reason) => {
  const message = reason instanceof Error ? `${reason.message}\n${reason.stack ?? ""}` : String(reason);
  console.error(`[FATAL] Engine worker unhandled rejection - process will exit: ${message}`);
  process.exit(1);
});

process.on("SIGINT", () => {
  console.log("[SHUTDOWN] Engine worker SIGINT received");
  void shutdown();
});

process.on("SIGTERM", () => {
  console.log("[SHUTDOWN] Engine worker SIGTERM received - graceful shutdown");
  void shutdown();
});

process.on("message", (message: unknown) => {
  if (!message || typeof message !== "object") return;
  const payload = message as { type?: string; reason?: string };
  if (payload.type === "snapshot") {
    void publishSnapshot();
  } else if (payload.type === "stop") {
    void shutdown();
  } else if (payload.type === "trip") {
    void tradingEngine?.tripCircuitBreakerManually(payload.reason ?? "manual").catch((error) => {
      send({
        type: "error",
        userId,
        error: error instanceof Error ? error.message : String(error),
      });
    });
  } else if (payload.type === "reset") {
    void tradingEngine?.resetCircuitBreakerManually().catch((error) => {
      send({
        type: "error",
        userId,
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }
});

main().catch((error) => {
  send({
    type: "error",
    userId,
    error: error instanceof Error ? error.stack ?? error.message : String(error),
  });
  process.exit(1);
});
