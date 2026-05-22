import type { IStorage } from "../storage-types";
import { labelPendingSignalOutcomes } from "./signal-learning";

export interface SignalShadowSchedulerConfig {
  enabled: boolean;
  userId: number;
  intervalMinutes: number;
  batchLimit: number;
  minSignalAgeMinutes: number;
  staleAfterMinutes: number;
  statuses: string[];
  strategies: string[];
}

export interface SignalShadowSchedulerState {
  enabled: boolean;
  running: boolean;
  lastStartedAt: string | null;
  lastCompletedAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  lastScanned: number;
  lastResolved: number;
  nextRunAt: string | null;
}

export interface SignalShadowFreshnessStatus {
  scheduler: SignalShadowSchedulerState & {
    intervalMinutes: number;
    batchLimit: number;
    staleAfterMinutes: number;
  };
  latestResolvedAt: string | null;
  minutesSinceLatestResolved: number | null;
  stale: boolean;
  pendingEligibleSample: number;
  recommendation: "fresh" | "stale" | "no_labels" | "disabled" | "running";
}

type Labeler = (
  userId: number,
  opts: {
    limit: number;
    actionableOnly: boolean;
    statuses: string[];
    strategies?: string[];
  },
) => Promise<{ scanned: number; resolved: number }>;

const DEFAULT_STATUSES = ["execution_blocked", "candidate", "executed", "filtered"];

export function readSignalShadowSchedulerConfigFromEnv(env: NodeJS.ProcessEnv = process.env): SignalShadowSchedulerConfig {
  return {
    enabled: env.RESEARCH_SIGNAL_SHADOW_SCHEDULER_ENABLED !== "false",
    userId: clampInt(env.RESEARCH_SIGNAL_SHADOW_SCHEDULER_USER_ID, 1, 1, 1_000_000),
    intervalMinutes: clampInt(env.RESEARCH_SIGNAL_SHADOW_INTERVAL_MINUTES, 30, 5, 24 * 60),
    batchLimit: clampInt(env.RESEARCH_SIGNAL_SHADOW_BATCH_LIMIT, 250, 1, 5000),
    minSignalAgeMinutes: clampInt(env.RESEARCH_SIGNAL_SHADOW_MIN_AGE_MINUTES, 90, 5, 24 * 60),
    staleAfterMinutes: clampInt(env.RESEARCH_SIGNAL_SHADOW_STALE_AFTER_MINUTES, 240, 15, 14 * 24 * 60),
    statuses: splitCsv(env.RESEARCH_SIGNAL_SHADOW_STATUSES) ?? DEFAULT_STATUSES,
    strategies: splitCsv(env.RESEARCH_SIGNAL_SHADOW_STRATEGIES) ?? [],
  };
}

export class SignalShadowScheduler {
  private timer: ReturnType<typeof setInterval> | null = null;
  private state: SignalShadowSchedulerState = {
    enabled: false,
    running: false,
    lastStartedAt: null,
    lastCompletedAt: null,
    lastSuccessAt: null,
    lastError: null,
    lastScanned: 0,
    lastResolved: 0,
    nextRunAt: null,
  };

  constructor(
    private readonly store: IStorage,
    private readonly config: SignalShadowSchedulerConfig,
    private readonly labeler: Labeler = labelPendingSignalOutcomes,
  ) {
    this.state.enabled = config.enabled;
  }

  start(log: (message: string, source?: string) => void = console.log): SignalShadowSchedulerState {
    if (!this.config.enabled) {
      this.state.enabled = false;
      this.state.nextRunAt = null;
      log("[SIGNAL SHADOW] Scheduler disabled by RESEARCH_SIGNAL_SHADOW_SCHEDULER_ENABLED=false.", "research");
      return this.getState();
    }
    if (this.timer) return this.getState();
    this.state.enabled = true;
    this.scheduleNext();
    this.timer = setInterval(() => {
      void this.runOnce("interval").catch((error) => {
        log(`[SIGNAL SHADOW] Scheduled run failed: ${error instanceof Error ? error.message : String(error)}`, "research");
      });
    }, this.config.intervalMinutes * 60_000);
    log(
      `[SIGNAL SHADOW] Scheduler armed every ${this.config.intervalMinutes} minutes; batch=${this.config.batchLimit}.`,
      "research",
    );
    return this.getState();
  }

  stop(): SignalShadowSchedulerState {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.state.nextRunAt = null;
    return this.getState();
  }

  async runOnce(_reason = "manual"): Promise<SignalShadowSchedulerState> {
    if (!this.config.enabled) {
      this.state.enabled = false;
      this.state.lastError = "Scheduler is disabled.";
      return this.getState();
    }
    if (this.state.running) return this.getState();

    this.state.running = true;
    this.state.lastStartedAt = new Date().toISOString();
    this.state.lastError = null;
    try {
      const report = await this.labeler(this.config.userId, {
        limit: this.config.batchLimit,
        actionableOnly: true,
        statuses: this.config.statuses,
        strategies: this.config.strategies.length ? this.config.strategies : undefined,
      });
      this.state.lastScanned = report.scanned;
      this.state.lastResolved = report.resolved;
      this.state.lastSuccessAt = new Date().toISOString();
    } catch (error) {
      this.state.lastError = error instanceof Error ? error.message : String(error);
    } finally {
      this.state.running = false;
      this.state.lastCompletedAt = new Date().toISOString();
      this.scheduleNext();
    }
    return this.getState();
  }

  getState(): SignalShadowSchedulerState {
    return { ...this.state };
  }

  async getFreshnessStatus(userId = this.config.userId, asOfIso = new Date().toISOString()): Promise<SignalShadowFreshnessStatus> {
    const latest = (await this.store.getResolvedSignals(1, userId))[0] ?? null;
    const latestResolvedAt = latest?.outcomeResolvedAt ?? null;
    const asOfMs = new Date(asOfIso).getTime();
    const latestMs = latestResolvedAt ? new Date(latestResolvedAt).getTime() : Number.NaN;
    const minutesSinceLatestResolved = Number.isFinite(asOfMs) && Number.isFinite(latestMs)
      ? Math.max(0, Math.round((asOfMs - latestMs) / 60_000))
      : null;
    const cutoffIso = new Date(asOfMs - this.config.minSignalAgeMinutes * 60_000).toISOString();
    const pending = await this.store.getSignalsPendingOutcomeResolution(cutoffIso, 100, userId, {
      actionableOnly: true,
      statuses: this.config.statuses,
      strategies: this.config.strategies,
    });
    const stale = minutesSinceLatestResolved == null || minutesSinceLatestResolved > this.config.staleAfterMinutes;
    return {
      scheduler: {
        ...this.getState(),
        intervalMinutes: this.config.intervalMinutes,
        batchLimit: this.config.batchLimit,
        staleAfterMinutes: this.config.staleAfterMinutes,
      },
      latestResolvedAt,
      minutesSinceLatestResolved,
      stale,
      pendingEligibleSample: pending.length,
      recommendation: !this.config.enabled
        ? "disabled"
        : this.state.running
          ? "running"
          : latestResolvedAt == null
            ? "no_labels"
            : stale
              ? "stale"
              : "fresh",
    };
  }

  private scheduleNext(): void {
    this.state.nextRunAt = this.config.enabled
      ? new Date(Date.now() + this.config.intervalMinutes * 60_000).toISOString()
      : null;
  }
}

let singleton: SignalShadowScheduler | null = null;
let singletonStore: IStorage | null = null;

export function getSignalShadowScheduler(store: IStorage): SignalShadowScheduler {
  if (!singleton || singletonStore !== store) {
    singleton = new SignalShadowScheduler(store, readSignalShadowSchedulerConfigFromEnv());
    singletonStore = store;
  }
  return singleton;
}

export function startSignalShadowScheduler(store: IStorage, log?: (message: string, source?: string) => void): SignalShadowSchedulerState {
  return getSignalShadowScheduler(store).start(log);
}

function splitCsv(value: string | undefined): string[] | null {
  if (!value) return null;
  return value.split(",").map((item) => item.trim()).filter(Boolean);
}

function clampInt(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number(value ?? fallback);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(parsed)));
}
