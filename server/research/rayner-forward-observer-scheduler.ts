import type { IStorage } from "../storage-types";
import { getEquityCalendar } from "../alpaca-client";
import { backfillAlpacaResearchBars } from "./bar-backfill";
import { RAYNER_FORWARD_VARIANT, runRaynerForwardObserver, type RaynerForwardObserverReport } from "./rayner-forward-observer";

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

function dayOffset(iso: string, days: number): string {
  return new Date(Date.parse(iso.slice(0, 10) + "T00:00:00Z") + days * 86_400_000).toISOString().slice(0, 10);
}

async function refreshObserverBars(store: IStorage, userId: number, asOf: string): Promise<{ observedAt: string; allowNewEntry: boolean }> {
  const day = asOf.slice(0, 10);
  const start = dayOffset(asOf, -650);
  const end = dayOffset(asOf, -1);
  const calendar = await getEquityCalendar(start, dayOffset(asOf, 7), userId);
  const dates = calendar.filter(session => session.date <= end).map(session => session.date);
  const next = calendar.find(session => session.date >= day);
  if (dates.length < 220 || !next) throw new Error("Incomplete Rayner observer calendar");
  const matches = async (symbol: string) => {
    const rows = await store.getResearchMarketBars(userId, { symbol, timeframe: "1Day", source: "yahoo",
      startIso: start + "T00:00:00.000Z", endIso: end + "T23:59:59.999Z" });
    return rows.length === dates.length && rows.every((row, i) => {
      if (row.timestamp.slice(0, 10) !== dates[i] ||
          ![row.open, row.high, row.low, row.close].every(value => Number.isFinite(value) && value > 0)) return false;
      try { return JSON.parse(row.qualityFlagsJson ?? "{}").adjustment === "all"; }
      catch { return false; }
    });
  };
  const missing: string[] = [];
  for (const symbol of RAYNER_FORWARD_VARIANT.symbols) if (!await matches(symbol)) missing.push(symbol);
  if (missing.length) {
    const report = await backfillAlpacaResearchBars(store, { userId, symbols: missing, source: "yahoo", timeframe: "1Day", start, end });
    if (report.failed.length) throw new Error("Rayner daily refresh: " + report.failed.map(row => row.symbol + ": " + row.error).join("; "));
    for (const symbol of missing) if (!await matches(symbol)) throw new Error("Rayner calendar mismatch: " + symbol);
  }
  const local = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit",
    day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const observedAt = new Date().toISOString();
  if (observedAt.slice(0, 10) !== day) throw new Error("Rayner daily refresh crossed the observation date; retry the cycle");
  const parts = Object.fromEntries(local.formatToParts(new Date(observedAt)).map(part => [part.type, part.value]));
  const current = `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
  return { observedAt, allowNewEntry: current < next.date + "T" + next.open.slice(0, 5) };
}

export function readRaynerForwardObserverSchedulerConfig(env: NodeJS.ProcessEnv = process.env): RaynerForwardObserverSchedulerConfig {
  return {
    enabled: ["1", "true", "yes", "on"].includes((env.RESEARCH_RAYNER_FORWARD_OBSERVER_ENABLED ?? "false").trim().toLowerCase()),
    userId: intValue(env.RESEARCH_RAYNER_FORWARD_OBSERVER_USER_ID, 1, 1, 1_000_000),
    intervalMinutes: intValue(env.RESEARCH_RAYNER_FORWARD_OBSERVER_INTERVAL_MINUTES, 1_440, 60, 7 * 1_440),
  };
}

export class RaynerForwardObserverScheduler {
  private timer: ReturnType<typeof setTimeout> | null = null;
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
    const run = () => void this.runOnce().then((state) => {
      if (state.lastError) log(`[RAYNER FORWARD OBSERVER] ${state.lastError}`, "research");
      else if (state.lastReport) log(`[RAYNER FORWARD OBSERVER] Cycle complete; ${state.lastReport.rowsUpserted} observations updated.`, "research");
    });
    this.scheduleNext();
    this.timer = setTimeout(() => {
      run();
      this.timer = setInterval(run, this.config.intervalMinutes * 60_000);
    }, Math.max(1, Date.parse(this.state.nextRunAt!) - Date.now()));
    log(`[RAYNER FORWARD OBSERVER] Scheduler armed every ${this.config.intervalMinutes} minutes; no broker orders.`, "research");
    run();
    return this.getState();
  }

  stop(): RaynerForwardObserverSchedulerState {
    if (this.timer) clearTimeout(this.timer);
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
      const refresh = asOfIso == null ? await refreshObserverBars(this.store, this.config.userId, new Date().toISOString()) : null;
      const report = await runRaynerForwardObserver(this.store, { userId: this.config.userId,
        asOfIso: refresh?.observedAt ?? asOfIso, allowNewEntry: refresh?.allowNewEntry });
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
    if (!this.config.enabled) { this.state.nextRunAt = null; return; }
    // Daily runs occur shortly after UTC midnight, before the next regular session.
    const now = new Date();
    const daily = new Date(now);
    daily.setUTCHours(0, 15, 0, 0);
    if (daily <= now) daily.setUTCDate(daily.getUTCDate() + 1);
    this.state.nextRunAt = this.config.intervalMinutes === 1_440 ? daily.toISOString()
      : new Date(now.getTime() + this.config.intervalMinutes * 60_000).toISOString();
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
