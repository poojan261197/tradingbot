import { describe, expect, it, vi } from "vitest";
import { MemStorage } from "../storage";
import {
  readSignalShadowSchedulerConfigFromEnv,
  SignalShadowScheduler,
} from "./signal-shadow-scheduler";

const NOW = "2026-05-21T16:00:00.000Z";

async function seedResolvedSignal(storage: MemStorage, outcomeResolvedAt = NOW) {
  await storage.createSignal({
    symbol: "AAPL",
    baseSymbol: "AAPL",
    assetType: "stock",
    strategy: "momentum",
    direction: "bullish",
    strength: 0.7,
    rawDirection: null,
    rawStrength: null,
    status: "execution_blocked",
    reason: "EXECUTION BLOCKED: Paper activation gate requires paper_active strategy.",
    mlProbability: null,
    mlConfidence: null,
    mlDecision: null,
    mlThreshold: null,
    mlModel: null,
    referencePrice: 100,
    featureSnapshotJson: null,
    shadowSnapshotJson: null,
    outcomeSummaryJson: "[]",
    outcomePrimaryLabel: "correct",
    outcomePrimaryReturnPct: 0.02,
    mfePct: 0.03,
    maePct: -0.004,
    outcomeResolvedAt,
    timestamp: "2026-05-21T14:00:00.000Z",
  }, 1);
}

async function seedPendingSignal(storage: MemStorage) {
  await storage.createSignal({
    symbol: "MSFT",
    baseSymbol: "MSFT",
    assetType: "stock",
    strategy: "momentum",
    direction: "bullish",
    strength: 0.7,
    rawDirection: null,
    rawStrength: null,
    status: "execution_blocked",
    reason: "EXECUTION BLOCKED: Paper activation gate requires paper_active strategy.",
    mlProbability: null,
    mlConfidence: null,
    mlDecision: null,
    mlThreshold: null,
    mlModel: null,
    referencePrice: 100,
    featureSnapshotJson: null,
    shadowSnapshotJson: null,
    outcomeSummaryJson: null,
    outcomePrimaryLabel: null,
    outcomePrimaryReturnPct: null,
    mfePct: null,
    maePct: null,
    outcomeResolvedAt: null,
    timestamp: "2026-05-21T12:00:00.000Z",
  }, 1);
}

async function seedPendingOptionsSignal(storage: MemStorage) {
  await storage.createSignal({
    symbol: "AAPL",
    baseSymbol: "AAPL",
    assetType: "stock",
    strategy: "options",
    direction: "neutral",
    strength: 0.7,
    rawDirection: "bullish",
    rawStrength: 0.7,
    status: "filtered",
    reason: "FILTERED: Options master lock: set OPTIONS_MASTER_ENABLE=true to enable. Buy calls.",
    mlProbability: null,
    mlConfidence: null,
    mlDecision: null,
    mlThreshold: null,
    mlModel: null,
    referencePrice: 100,
    featureSnapshotJson: null,
    shadowSnapshotJson: null,
    outcomeSummaryJson: null,
    outcomePrimaryLabel: null,
    outcomePrimaryReturnPct: null,
    mfePct: null,
    maePct: null,
    outcomeResolvedAt: null,
    timestamp: "2026-05-21T12:00:00.000Z",
  }, 1);
}

describe("signal shadow scheduler", () => {
  it("parses safe env defaults and overrides", () => {
    const defaults = readSignalShadowSchedulerConfigFromEnv({} as NodeJS.ProcessEnv);
    expect(defaults.statuses).toEqual(["execution_blocked", "candidate", "executed", "filtered"]);

    const config = readSignalShadowSchedulerConfigFromEnv({
      RESEARCH_SIGNAL_SHADOW_SCHEDULER_ENABLED: "false",
      RESEARCH_SIGNAL_SHADOW_INTERVAL_MINUTES: "15",
      RESEARCH_SIGNAL_SHADOW_BATCH_LIMIT: "123",
      RESEARCH_SIGNAL_SHADOW_STATUSES: "execution_blocked,candidate",
    } as NodeJS.ProcessEnv);

    expect(config.enabled).toBe(false);
    expect(config.intervalMinutes).toBe(15);
    expect(config.batchLimit).toBe(123);
    expect(config.statuses).toEqual(["execution_blocked", "candidate"]);
  });

  it("runs a single labeling batch and records state", async () => {
    const storage = new MemStorage();
    const labeler = vi.fn(async () => ({ scanned: 3, resolved: 2 }));
    const scheduler = new SignalShadowScheduler(storage, {
      enabled: true,
      userId: 1,
      intervalMinutes: 30,
      batchLimit: 25,
      minSignalAgeMinutes: 90,
      staleAfterMinutes: 240,
      statuses: ["execution_blocked"],
      strategies: [],
    }, labeler);

    const state = await scheduler.runOnce("test");

    expect(labeler).toHaveBeenCalledWith(1, {
      limit: 25,
      actionableOnly: true,
      statuses: ["execution_blocked"],
      strategies: undefined,
    });
    expect(state.lastScanned).toBe(3);
    expect(state.lastResolved).toBe(2);
    expect(state.lastSuccessAt).toBeTruthy();
    expect(state.running).toBe(false);
  });

  it("does not overlap runs", async () => {
    const storage = new MemStorage();
    let release!: () => void;
    const blocked = new Promise<{ scanned: number; resolved: number }>((resolve) => {
      release = () => resolve({ scanned: 1, resolved: 1 });
    });
    const labeler = vi.fn(() => blocked);
    const scheduler = new SignalShadowScheduler(storage, {
      enabled: true,
      userId: 1,
      intervalMinutes: 30,
      batchLimit: 25,
      minSignalAgeMinutes: 90,
      staleAfterMinutes: 240,
      statuses: ["execution_blocked"],
      strategies: [],
    }, labeler);

    const first = scheduler.runOnce("first");
    const second = await scheduler.runOnce("second");
    release();
    await first;

    expect(labeler).toHaveBeenCalledTimes(1);
    expect(second.running).toBe(true);
  });

  it("reports freshness and pending eligible samples", async () => {
    const storage = new MemStorage();
    await seedResolvedSignal(storage, "2026-05-21T15:30:00.000Z");
    await seedPendingSignal(storage);
    const scheduler = new SignalShadowScheduler(storage, {
      enabled: true,
      userId: 1,
      intervalMinutes: 30,
      batchLimit: 25,
      minSignalAgeMinutes: 90,
      staleAfterMinutes: 240,
      statuses: ["execution_blocked"],
      strategies: [],
    }, async () => ({ scanned: 0, resolved: 0 }));

    const status = await scheduler.getFreshnessStatus(1, "2026-05-21T16:00:00.000Z");

    expect(status.recommendation).toBe("fresh");
    expect(status.minutesSinceLatestResolved).toBe(30);
    expect(status.pendingEligibleSample).toBe(1);
  });

  it("counts disabled options signals as eligible shadow samples by raw direction", async () => {
    const storage = new MemStorage();
    await seedResolvedSignal(storage, "2026-05-21T15:30:00.000Z");
    await seedPendingOptionsSignal(storage);
    const scheduler = new SignalShadowScheduler(storage, {
      enabled: true,
      userId: 1,
      intervalMinutes: 30,
      batchLimit: 25,
      minSignalAgeMinutes: 90,
      staleAfterMinutes: 240,
      statuses: ["filtered"],
      strategies: ["options"],
    }, async () => ({ scanned: 0, resolved: 0 }));

    const status = await scheduler.getFreshnessStatus(1, "2026-05-21T16:00:00.000Z");

    expect(status.pendingEligibleSample).toBe(1);
  });
});
