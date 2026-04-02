import "dotenv/config";
import { initStorage, storage } from "./storage";
import type { EngineRuntimeSnapshot } from "./trading-engine";
import {
  applyUserTuningSettingsToEnv,
  resolveEffectiveUserTuningSettings,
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
let shuttingDown = false;
let tradingEngine: Awaited<typeof import("./trading-engine")> | null = null;

async function shutdown(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  if (snapshotTimer) {
    clearInterval(snapshotTimer);
    snapshotTimer = null;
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
  const savedTuning = await storage.getUserTuningConfig(userId);
  const effectiveTuning = resolveEffectiveUserTuningSettings(savedTuning?.settingsJson);
  applyUserTuningSettingsToEnv(effectiveTuning);
  tradingEngine = await import("./trading-engine");
  await tradingEngine.startTradingEngine(userId);
  send({ type: "started", userId });
  await publishSnapshot();
  snapshotTimer = setInterval(() => {
    void publishSnapshot();
  }, 10_000);
}

process.on("SIGINT", () => {
  void shutdown();
});

process.on("SIGTERM", () => {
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
    void tradingEngine?.tripCircuitBreakerManually(payload.reason ?? "manual");
  } else if (payload.type === "reset") {
    void tradingEngine?.resetCircuitBreakerManually();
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
