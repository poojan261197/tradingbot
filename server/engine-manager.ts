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
};

const workerPath = fileURLToPath(new URL("./engine-worker.ts", import.meta.url));
const engines = new Map<number, ManagedEngine>();
const runtimeSnapshots = new Map<number, EngineRuntimeSnapshot>();
let cleanupRegistered = false;

function ensureCleanupHandlers(): void {
  if (cleanupRegistered) return;
  cleanupRegistered = true;
  const cleanup = () => {
    for (const engine of Array.from(engines.values())) {
      try {
        engine.child.kill("SIGTERM");
      } catch {
        /* ignore */
      }
    }
  };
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
      }
      return;
    }
    if (payload.type === "started") {
      const engine = engines.get(userId);
      if (engine) engine.started = true;
      console.log(`[ENGINE MANAGER] User ${userId} worker started`);
      return;
    }
    if (payload.type === "stopped") {
      console.log(`[ENGINE MANAGER] User ${userId} worker stopped`);
      return;
    }
    if (payload.type === "error") {
      console.error(`[ENGINE MANAGER] User ${userId} worker error: ${payload.error}`);
    }
  });
  child.on("exit", (code, signal) => {
    const engine = engines.get(userId);
    if (engine?.child === child) {
      engines.delete(userId);
    }
    runtimeSnapshots.delete(userId);
    console.warn(`[ENGINE MANAGER] User ${userId} worker exited code=${code ?? "null"} signal=${signal ?? "null"}`);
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
  const existing = engines.get(userId);
  if (existing && !existing.child.killed) return;
  const managed = spawnEngineWorker(userId);
  engines.set(userId, managed);
}

export async function stopUserEngine(userId: number): Promise<void> {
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
  return {
    userId,
    running: !!engine && !engine.child.killed,
    active: !!engine && !engine.child.killed,
    pid: engine?.child.pid ?? null,
    lastSnapshotAt: engine?.lastSnapshotAt ?? null,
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
