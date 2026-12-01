import type { IStorage } from "../storage-types";
import { runRaynerForwardObserver, type RaynerForwardObserverReport } from "./rayner-forward-observer";

export interface RaynerForwardObserverSchedulerConfig {
  enabled: boolean;
  userId: number;
  intervalMinutes: number;
}

export interface RaynerForwardObserverSchedulerState {
  enabled: boolean;
  running: boolean;
  lastStartedAt: string | null;
  lastCompletedAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  nextRunAt: string | null;
  lastReport: RaynerForwardObserverReport | null;
}

function intValue(value: string | undefined, fallback: number, min: number, max: number): number {
  const raw = value?.trim();
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? Math.max(min, Math.min(max, Math.floor(parsed))) : fallback;
}

export function readRaynerForwardObserverSchedulerConfig(env: NodeJS.ProcessEnv = process.env): RaynerForwardObserverSchedulerConfig {
  return {
    enabled: ["1", "true", "yes", "on"].includes((env.RESEARCH_RAYNER_FORWARD_OBSERVER_ENABLED ?? "false").trim().toLowerCase()),
    userId: intValue(env.RESEARCH_RAYNER_FORWARD_OBSERVER_USER_ID, 1, 1, 1_000_000),
    intervalMinutes: intValue(env.RESEARCH_RAYNER_FORWARD_OBSERVER_INTERVAL_MINUTES, 1_440, 60, 7 * 1_440),
  };
}

export class RaynerForwardObserverScheduler {
  private timer: ReturnType<typeof setInterval> | null = null;
  private state: RaynerForwardObserverSchedulerState;

  constructor(private readonly store: IStorage, readonly config: RaynerForwardObserverSchedulerConfig) {
    this.state = { enabled: config.enabled, running: false, lastStartedAt: null, lastCompletedAt: null,
      lastSuccessAt: null, lastError: null, nextRunAt: null, lastReport: null };
  }

  start(log: (message: string, source?: string) => void = console.log): RaynerForwardObserverSchedulerState {
    if (!this.config.enabled) {
      log("[RAYNER FORWARD OBSERVER] Scheduler disabled.", "research");
      return this.getState();
    }
    if (this.timer) return this.getState();
    this.scheduleNext();
    this.timer = setInterval(() => void this.runOnce().then((state) => {
      if (state.lastError) log(`[RAYNER FORWARD OBSERVER] ${state.lastError}`, "research");
    }), this.config.intervalMinutes * 60_000);
    log(`[RAYNER FORWARD OBSERVER] Scheduler armed every ${this.config.intervalMinutes} minutes; no broker orders.`, "research");
    return this.getState();
  }

  stop(): RaynerForwardObserverSchedulerState {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.state.nextRunAt = null;
    return this.getState();
  }

  async runOnce(asOfIso?: string): Promise<RaynerForwardObserverSchedulerState> {
    if (!this.config.enabled) { this.state.lastError = "Scheduler is disabled."; return this.getState(); }
    if (this.state.running) return this.getState();
    this.state.running = true;
    this.state.lastStartedAt = new Date().toISOString();
    this.state.lastError = null;
    try {
      const report = await runRaynerForwardObserver(this.store, { userId: this.config.userId, asOfIso });
      this.state.lastReport = report;
      this.state.lastError = report.errors.length ? report.errors.map((error) => `${error.symbol}: ${error.message}`).join("; ") : null;
      if (report.errors.length < report.symbols.length) this.state.lastSuccessAt = new Date().toISOString();
    } catch (error) {
      this.state.lastError = error instanceof Error ? error.message : String(error);
    } finally {
      this.state.running = false;
      this.state.lastCompletedAt = new Date().toISOString();
      this.scheduleNext();
    }
    return this.getState();
  }

  getState(): RaynerForwardObserverSchedulerState {
    return { ...this.state, lastReport: this.state.lastReport ? { ...this.state.lastReport,
      symbols: [...this.state.lastReport.symbols], states: { ...this.state.lastReport.states },
      errors: this.state.lastReport.errors.map((error) => ({ ...error })) } : null };
  }

  private scheduleNext(): void {
    this.state.nextRunAt = this.config.enabled ? new Date(Date.now() + this.config.intervalMinutes * 60_000).toISOString() : null;
  }
}

let singleton: RaynerForwardObserverScheduler | null = null;
let singletonStore: IStorage | null = null;
export function getRaynerForwardObserverScheduler(store: IStorage): RaynerForwardObserverScheduler {
  if (!singleton || singletonStore !== store) {
    singleton = new RaynerForwardObserverScheduler(store, readRaynerForwardObserverSchedulerConfig());
    singletonStore = store;
  }
  return singleton;
}
export function startRaynerForwardObserverScheduler(store: IStorage, log?: (message: string, source?: string) => void) {
  return getRaynerForwardObserverScheduler(store).start(log);
}
