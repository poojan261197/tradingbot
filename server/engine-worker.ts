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

function startDashboardCacheRefreshers(): void {
  void refreshSignalHealthCache().catch((error) => {
    console.warn(`[CACHE] Initial signal-health refresh failed: ${error instanceof Error ? error.message : String(error)}`);
  });
  void refreshMlSummaryCache().catch((error) => {
    console.warn(`[CACHE] Initial ML summary refresh failed: ${error instanceof Error ? error.message : String(error)}`);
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
