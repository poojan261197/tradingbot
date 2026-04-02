import { refreshAlpacaCredentials } from "./alpaca-client";
import { storage } from "./storage";
import {
  alignCircuitBreakerTenantIfEngineIdle,
  getActiveTradingEngineUserId,
  startTradingEngine,
  stopTradingEngine,
} from "./trading-engine";

export interface EngineStatus {
  userId: number;
  running: boolean;
  active: boolean;
}

export async function startAllActiveUserEnginesOnBoot(): Promise<void> {
  await alignCircuitBreakerTenantIfEngineIdle();
  const activeUsers = await storage.getActiveUsers();
  if (activeUsers.length === 0) {
    console.log("[ENGINE] No active users found. Trading engine not started.");
    return;
  }

  if (activeUsers.length > 1) {
    console.warn(
      `[ENGINE] ${activeUsers.length} active users found. Current runtime supports one active trading engine at a time; starting user ${activeUsers[0]!.id} (${activeUsers[0]!.username}) only.`,
    );
  }

  await startUserEngine(activeUsers[0]!.id);
}

export async function startUserEngine(userId: number): Promise<void> {
  await refreshAlpacaCredentials(userId);
  await startTradingEngine(userId);
}

export function stopUserEngine(userId: number): void {
  if (getActiveTradingEngineUserId() !== userId) return;
  stopTradingEngine();
}

export async function restartUserEngine(userId: number): Promise<void> {
  if (getActiveTradingEngineUserId() === userId) {
    stopTradingEngine();
  }
  await startUserEngine(userId);
}

export function getUserEngine(userId: number): EngineStatus {
  const activeUserId = getActiveTradingEngineUserId();
  const active = activeUserId === userId;
  return {
    userId,
    running: active,
    active,
  };
}
