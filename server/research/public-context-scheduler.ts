import type { IStorage } from "../storage-types";
import { backfillPublicContext, PUBLIC_CONTEXT_SOURCES, type PublicContextBackfillReport, type PublicContextSource } from "./public-context-backfill";

export interface PublicContextSchedulerConfig {
  enabled: boolean;
  userId: number;
  intervalMinutes: number;
  lookbackDays: number;
  sources: PublicContextSource[];
  symbols: string[];
}

export interface PublicContextSchedulerState {
  enabled: boolean;
  running: boolean;
  lastStartedAt: string | null;
  lastCompletedAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  nextRunAt: string | null;
  lastReport: PublicContextBackfillReport | null;
}

function splitCsv(value: string | undefined): string[] {
  return Array.from(new Set((value ?? "").split(",").map((item) => item.trim()).filter(Boolean)));
}

function intValue(value: string | undefined, fallback: number, min: number, max: number): number {
  const raw = value?.trim();
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? Math.max(min, Math.min(max, Math.floor(parsed))) : fallback;
}

export function readPublicContextSchedulerConfig(env: NodeJS.ProcessEnv = process.env): PublicContextSchedulerConfig {
  const requestedSources = splitCsv(env.RESEARCH_PUBLIC_CONTEXT_SOURCES).filter((value): value is PublicContextSource =>
    (PUBLIC_CONTEXT_SOURCES as readonly string[]).includes(value));
  const symbols = Array.from(new Set(splitCsv(env.RESEARCH_PUBLIC_CONTEXT_SYMBOLS || env.TRADE_WATCHLIST)
    .map((symbol) => symbol.toUpperCase()))).slice(0, 50);
  return {
    enabled: ["1", "true", "yes", "on"].includes((env.RESEARCH_PUBLIC_CONTEXT_SCHEDULER_ENABLED ?? "false").trim().toLowerCase()),
    userId: intValue(env.RESEARCH_PUBLIC_CONTEXT_USER_ID, 1, 1, 1_000_000),
    intervalMinutes: intValue(env.RESEARCH_PUBLIC_CONTEXT_INTERVAL_MINUTES, 1_440, 60, 7 * 1_440),
    lookbackDays: intValue(env.RESEARCH_PUBLIC_CONTEXT_LOOKBACK_DAYS, 14, 1, 90),
    sources: requestedSources.length ? requestedSources : [...PUBLIC_CONTEXT_SOURCES],
    symbols,
  };
}

export class PublicContextScheduler {
  private timer: ReturnType<typeof setInterval> | null = null;
  private state: PublicContextSchedulerState;

  constructor(private readonly store: IStorage, readonly config: PublicContextSchedulerConfig) {
    this.state = { enabled: config.enabled, running: false, lastStartedAt: null, lastCompletedAt: null,
      lastSuccessAt: null, lastError: null, nextRunAt: null, lastReport: null };
  }

  start(log: (message: string, source?: string) => void = console.log): PublicContextSchedulerState {
    if (!this.config.enabled) {
      log("[PUBLIC CONTEXT] Scheduler disabled.", "research");
      return this.getState();
    }
    if (this.timer) return this.getState();
    this.scheduleNext();
    this.timer = setInterval(() => {
      void this.runOnce().then((state) => {
        if (state.lastError) log(`[PUBLIC CONTEXT] ${state.lastError}`, "research");
      });
    }, this.config.intervalMinutes * 60_000);
    log(`[PUBLIC CONTEXT] Scheduler armed every ${this.config.intervalMinutes} minutes; lookback=${this.config.lookbackDays} days.`, "research");
    return this.getState();
  }

  stop(): PublicContextSchedulerState {
    if (this.timer) clearInterval(this.timer);
    this.timer = null; this.state.nextRunAt = null;
    return this.getState();
  }

  async runOnce(): Promise<PublicContextSchedulerState> {
    if (!this.config.enabled) { this.state.lastError = "Scheduler is disabled."; return this.getState(); }
    if (this.state.running) return this.getState();
    const end = new Date(); const start = new Date(end.getTime() - this.config.lookbackDays * 86_400_000);
    this.state.running = true; this.state.lastStartedAt = end.toISOString(); this.state.lastError = null;
    try {
      const report = await backfillPublicContext(this.store, { userId: this.config.userId, start: start.toISOString(), end: end.toISOString(),
        sources: this.config.sources, symbols: this.config.symbols });
      this.state.lastReport = report;
      if (report.errors.length === report.attemptedProviders.length && report.rowsBuilt === 0) {
        this.state.lastError = report.errors.map((error) => `${error.provider}: ${error.message}`).join("; ");
      } else {
        this.state.lastSuccessAt = new Date().toISOString();
        this.state.lastError = report.errors.length ? report.errors.map((error) => `${error.provider}: ${error.message}`).join("; ") : null;
      }
    } catch (error) {
      this.state.lastError = error instanceof Error ? error.message : String(error);
    } finally {
      this.state.running = false; this.state.lastCompletedAt = new Date().toISOString(); this.scheduleNext();
    }
    return this.getState();
  }

  getState(): PublicContextSchedulerState { return { ...this.state, lastReport: this.state.lastReport ? { ...this.state.lastReport } : null }; }
  private scheduleNext(): void { this.state.nextRunAt = this.config.enabled ? new Date(Date.now() + this.config.intervalMinutes * 60_000).toISOString() : null; }
}

let singleton: PublicContextScheduler | null = null;
let singletonStore: IStorage | null = null;
export function getPublicContextScheduler(store: IStorage): PublicContextScheduler {
  if (!singleton || singletonStore !== store) { singleton = new PublicContextScheduler(store, readPublicContextSchedulerConfig()); singletonStore = store; }
  return singleton;
}
export function startPublicContextScheduler(store: IStorage, log?: (message: string, source?: string) => void): PublicContextSchedulerState {
  return getPublicContextScheduler(store).start(log);
}
