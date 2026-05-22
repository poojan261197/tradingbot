import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { storage } from "./storage";
import type { EngineRuntimeSnapshot } from "./trading-engine";

export interface EngineStatus {
  userId: number;
  running: boolean;
  active: boolean;
  pid: number | null;
  lastSnapshotAt: string | null;
  state: "stopped" | "starting" | "running" | "stopping" | "restarting";
  restartAttempts: number;
  nextRestartAt: string | null;
  lastExitAt: string | null;
  lastExitCode: number | null;
  lastExitSignal: string | null;
  lastError: string | null;
}

type WorkerMessage =
  | { type: "started"; userId: number }
  | { type: "snapshot"; userId: number; snapshot: EngineRuntimeSnapshot }
  | { type: "stopped"; userId: number }
  | { type: "error"; userId: number; error: string };

type ManagedEngine = {
  userId: number;
  child: ChildProcess;
  started: boolean;
  stopping: boolean;
  lastSnapshotAt: string | null;
  spawnedAt: number;
  recycleRequestedAt: number | null;
};

type EngineLifecycleState = {
  userId: number;
  desiredRunning: boolean;
  restartAttempts: number;
  restartTimer: ReturnType<typeof setTimeout> | null;
  nextRestartAt: string | null;
  lastExitAt: string | null;
  lastExitCode: number | null;
  lastExitSignal: string | null;
  lastError: string | null;
};

const workerPath = fileURLToPath(new URL("./engine-worker.ts", import.meta.url));
const engines = new Map<number, ManagedEngine>();
const engineStates = new Map<number, EngineLifecycleState>();
const runtimeSnapshots = new Map<number, EngineRuntimeSnapshot>();
let cleanupRegistered = false;
let shuttingDownAll = false;
let watchdogTimer: ReturnType<typeof setInterval> | null = null;

const ENGINE_RESTART_BASE_DELAY_MS = 5_000;
const ENGINE_RESTART_MAX_DELAY_MS = 60_000;
const ENGINE_STABLE_UPTIME_MS = 10 * 60_000;
const ENGINE_WATCHDOG_INTERVAL_MS = 30_000;
const ENGINE_START_TIMEOUT_MS = 3 * 60_000;
const ENGINE_SNAPSHOT_STALE_MS = 90_000;

function getOrCreateEngineState(userId: number): EngineLifecycleState {
  let state = engineStates.get(userId);
  if (!state) {
    state = {
      userId,
      desiredRunning: false,
      restartAttempts: 0,
      restartTimer: null,
      nextRestartAt: null,
      lastExitAt: null,
      lastExitCode: null,
      lastExitSignal: null,
      lastError: null,
    };
    engineStates.set(userId, state);
  }
  return state;
}

function clearScheduledRestart(state: EngineLifecycleState): void {
  if (state.restartTimer) {
    clearTimeout(state.restartTimer);
    state.restartTimer = null;
  }
  state.nextRestartAt = null;
}

function computeRestartDelayMs(restartAttempts: number): number {
  return Math.min(
    ENGINE_RESTART_BASE_DELAY_MS * 2 ** Math.max(0, restartAttempts - 1),
    ENGINE_RESTART_MAX_DELAY_MS,
  );
}

function scheduleEngineRestart(userId: number, reason: string): void {
  const state = getOrCreateEngineState(userId);
  if (shuttingDownAll || !state.desiredRunning || state.restartTimer) return;

  const delayMs = computeRestartDelayMs(state.restartAttempts || 1);
  const nextRestartAt = new Date(Date.now() + delayMs).toISOString();
  state.nextRestartAt = nextRestartAt;

  console.warn(
    `[ENGINE MANAGER] User ${userId} worker restart scheduled in ${delayMs}ms (attempt=${state.restartAttempts || 1}) - ${reason}`,
  );

  state.restartTimer = setTimeout(() => {
    state.restartTimer = null;
    state.nextRestartAt = null;
    void startUserEngine(userId).catch((error) => {
      state.lastError = error instanceof Error ? error.message : String(error);
      state.restartAttempts += 1;
      scheduleEngineRestart(
        userId,
        `restart attempt failed: ${state.lastError}`,
      );
    });
  }, delayMs);
  state.restartTimer.unref?.();
}

function recycleEngineWorker(userId: number, engine: ManagedEngine, reason: string): void {
  if (engine.recycleRequestedAt && Date.now() - engine.recycleRequestedAt < ENGINE_WATCHDOG_INTERVAL_MS) {
    return;
  }
  engine.recycleRequestedAt = Date.now();
  const state = getOrCreateEngineState(userId);
  state.lastError = reason;
  console.warn(`[ENGINE MANAGER] User ${userId} worker unhealthy - ${reason}. Recycling worker.`);
  try {
    engine.child.kill("SIGTERM");
  } catch {
    /* ignore */
  }
}

function runEngineWatchdog(): void {
  const now = Date.now();
  for (const [userId, engine] of Array.from(engines.entries())) {
    if (engine.stopping || engine.child.killed) continue;

    if (!engine.started) {
      if (now - engine.spawnedAt > ENGINE_START_TIMEOUT_MS) {
        recycleEngineWorker(userId, engine, "startup exceeded 180s without completing");
      }
      continue;
    }

    const parsedSnapshotAt = engine.lastSnapshotAt ? Date.parse(engine.lastSnapshotAt) : NaN;
    const lastActivityAt = Number.isFinite(parsedSnapshotAt) ? parsedSnapshotAt : engine.spawnedAt;
    if (now - lastActivityAt > ENGINE_SNAPSHOT_STALE_MS) {
      recycleEngineWorker(
        userId,
        engine,
        `no runtime snapshot for ${Math.round((now - lastActivityAt) / 1000)}s`,
      );
    }
  }
}

function ensureCleanupHandlers(): void {
  if (cleanupRegistered) return;
  cleanupRegistered = true;
  const cleanup = () => {
    shuttingDownAll = true;
    if (watchdogTimer) {
      clearInterval(watchdogTimer);
      watchdogTimer = null;
    }
    for (const state of Array.from(engineStates.values())) {
      clearScheduledRestart(state);
    }
    for (const engine of Array.from(engines.values())) {
      try {
        engine.child.kill("SIGTERM");
      } catch {
        /* ignore */
      }
    }
  };
  watchdogTimer = setInterval(runEngineWatchdog, ENGINE_WATCHDOG_INTERVAL_MS);
  watchdogTimer.unref?.();
  process.once("exit", cleanup);
  process.once("SIGINT", () => {
    cleanup();
    process.exit(0);
  });
  process.once("SIGTERM", () => {
    cleanup();
    process.exit(0);
  });
}

function pipeChildLogs(userId: number, child: ChildProcess): void {
  child.stdout?.on("data", (chunk) => {
    process.stdout.write(String(chunk));
  });
  child.stderr?.on("data", (chunk) => {
    process.stderr.write(String(chunk));
  });
  child.on("message", (message: unknown) => {
    if (!message || typeof message !== "object") return;
    const payload = message as WorkerMessage;
    if (payload.type === "snapshot") {
      runtimeSnapshots.set(userId, payload.snapshot);
      const engine = engines.get(userId);
      if (engine) {
        engine.lastSnapshotAt = payload.snapshot.updatedAt;
        engine.recycleRequestedAt = null;
      }
      return;
    }
    if (payload.type === "started") {
      const engine = engines.get(userId);
      if (engine) engine.started = true;
      const state = getOrCreateEngineState(userId);
      state.desiredRunning = true;
      state.lastError = null;
      console.log(`[ENGINE MANAGER] User ${userId} worker started`);
      return;
    }
    if (payload.type === "stopped") {
      console.log(`[ENGINE MANAGER] User ${userId} worker stopped`);
      return;
    }
    if (payload.type === "error") {
      getOrCreateEngineState(userId).lastError = payload.error;
      console.error(`[ENGINE MANAGER] User ${userId} worker error: ${payload.error}`);
    }
  });
  child.on("exit", (code, signal) => {
    const engine = engines.get(userId);
    const state = getOrCreateEngineState(userId);
    const wasExpected = engine?.stopping ?? false;
    const uptimeMs = engine ? Date.now() - engine.spawnedAt : 0;
    if (engine?.child === child) {
      engines.delete(userId);
    }
    runtimeSnapshots.delete(userId);
    state.lastExitAt = new Date().toISOString();
    state.lastExitCode = code ?? null;
    state.lastExitSignal = signal ?? null;
    console.warn(`[ENGINE MANAGER] User ${userId} worker exited code=${code ?? "null"} signal=${signal ?? "null"}`);

    if (shuttingDownAll || wasExpected || !state.desiredRunning) {
      if (wasExpected) {
        state.restartAttempts = 0;
      }
      clearScheduledRestart(state);
      return;
    }

    state.restartAttempts =
      uptimeMs >= ENGINE_STABLE_UPTIME_MS
        ? 1
        : state.restartAttempts + 1;
    scheduleEngineRestart(
      userId,
      `unexpected exit code=${code ?? "null"} signal=${signal ?? "null"}`,
    );
  });
}

function spawnEngineWorker(userId: number): ManagedEngine {
  ensureCleanupHandlers();
  const child = spawn(
    process.execPath,
    ["--import", "tsx", workerPath],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        TRADEBOT_ENGINE_USER_ID: String(userId),
      },
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    },
  );
  const managed: ManagedEngine = {
    userId,
    child,
    started: false,
    stopping: false,
    lastSnapshotAt: null,
    spawnedAt: Date.now(),
    recycleRequestedAt: null,
  };
  pipeChildLogs(userId, child);
  return managed;
}

export async function startAllActiveUserEnginesOnBoot(): Promise<void> {
  const activeUsers = await storage.getActiveUsers();
  if (activeUsers.length === 0) {
    console.log("[ENGINE MANAGER] No active users found. No engine workers started.");
    return;
  }

  for (const user of activeUsers) {
    await startUserEngine(user.id);
  }
}

export async function startUserEngine(userId: number): Promise<void> {
  const state = getOrCreateEngineState(userId);
  state.desiredRunning = true;
  clearScheduledRestart(state);
  const existing = engines.get(userId);
  if (existing && !existing.child.killed) return;
  const managed = spawnEngineWorker(userId);
  engines.set(userId, managed);
}

export async function stopUserEngine(userId: number): Promise<void> {
  const state = getOrCreateEngineState(userId);
  state.desiredRunning = false;
  state.restartAttempts = 0;
  clearScheduledRestart(state);
  const engine = engines.get(userId);
  if (!engine) return;
  engine.stopping = true;
  try {
    engine.child.send?.({ type: "stop" });
  } catch {
    /* ignore */
  }
  await new Promise<void>((resolve) => {
    const timeout = setTimeout(() => {
      try {
        engine.child.kill("SIGTERM");
      } catch {
        /* ignore */
      }
      resolve();
    }, 5000);
    engine.child.once("exit", () => {
      clearTimeout(timeout);
      resolve();
    });
  });
}

export async function restartUserEngine(userId: number): Promise<void> {
  await stopUserEngine(userId);
  await startUserEngine(userId);
}

export function getUserEngine(userId: number): EngineStatus {
  const engine = engines.get(userId);
  const state = engineStates.get(userId);
  const running = !!engine && !engine.child.killed;
  const engineState: EngineStatus["state"] =
    engine?.stopping
      ? "stopping"
      : running && !engine.started
        ? "starting"
        : running
          ? "running"
          : state?.nextRestartAt
            ? "restarting"
            : "stopped";
  return {
    userId,
    running,
    active: running,
    pid: engine?.child.pid ?? null,
    lastSnapshotAt: engine?.lastSnapshotAt ?? null,
    state: engineState,
    restartAttempts: state?.restartAttempts ?? 0,
    nextRestartAt: state?.nextRestartAt ?? null,
    lastExitAt: state?.lastExitAt ?? null,
    lastExitCode: state?.lastExitCode ?? null,
    lastExitSignal: state?.lastExitSignal ?? null,
    lastError: state?.lastError ?? null,
  };
}

export function getUserEngineSnapshot(userId: number): EngineRuntimeSnapshot | null {
  return runtimeSnapshots.get(userId) ?? null;
}

export function tripUserEngineCircuitBreaker(userId: number, reason: string): void {
  const engine = engines.get(userId);
  engine?.child.send?.({ type: "trip", reason });
}

export function resetUserEngineCircuitBreaker(userId: number): void {
  const engine = engines.get(userId);
  engine?.child.send?.({ type: "reset" });
}

export function requestUserEngineSnapshot(userId: number): void {
  const engine = engines.get(userId);
  engine?.child.send?.({ type: "snapshot" });
}
