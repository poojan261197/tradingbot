import { torontoTodayYmd } from "@shared/toronto-time";
import type { CircuitBreakerStateRow } from "@shared/schema";
import { storage } from "../storage";

export interface CircuitBreakerConfig {
  dailyLossPct: number;
  dailyLossAmount: number;
  consecutiveLossMinDailyLoss: number;
  consecutiveLosses: number;
  maxManualResetsPerDay: number;
  cooldownMinutes: number;
  resetCooldownMinutes: number;
  enabled: boolean;
}

export type TripReason = "daily_loss" | "consecutive_losses" | "manual";
export type CircuitStatus = "active" | "tripped" | "cooldown";

export interface CircuitBreakerCheck {
  allowed: boolean;
  status: CircuitStatus;
  reason?: string;
  resumeTime?: string;
  dailyLossPct?: number;
  consecutiveLosses?: number;
}

const DEFAULT_CONFIG: CircuitBreakerConfig = {
  dailyLossPct: clampNumber(process.env.CIRCUIT_BREAKER_DAILY_LOSS_PCT, 0.03, 0.001, 0.25),
  dailyLossAmount: clampNumber(process.env.CIRCUIT_BREAKER_DAILY_LOSS_AMOUNT, 2000, 0, 1_000_000_000),
  consecutiveLossMinDailyLoss: clampNumber(
    process.env.CIRCUIT_BREAKER_CONSECUTIVE_LOSS_MIN_DAILY_LOSS,
    2000,
    0,
    1_000_000_000,
  ),
  consecutiveLosses: clampInt(process.env.CIRCUIT_BREAKER_CONSECUTIVE_LOSSES, 3, 1, 20),
  maxManualResetsPerDay: clampInt(process.env.CIRCUIT_BREAKER_MAX_MANUAL_RESETS_PER_DAY, 2, 0, 20),
  cooldownMinutes: clampInt(process.env.CIRCUIT_BREAKER_COOLDOWN_MINUTES, 60, 1, 1440),
  resetCooldownMinutes: 0,
  enabled: parseEnvBool(process.env.CIRCUIT_BREAKER_ENABLED, true),
};

export function getCircuitBreakerConfig(): CircuitBreakerConfig {
  return { ...DEFAULT_CONFIG };
}

export class CircuitBreaker {
  private readonly trippingDates = new Set<string>();

  constructor(
    private readonly config: CircuitBreakerConfig,
    private readonly flattenAllPositionsOnManualTrip: (reason: string) => Promise<void>,
    private readonly resolveUserId: () => number = () => 1,
  ) {}

  async initializeDay(equity: number): Promise<void> {
    if (!this.config.enabled) return;
    const userId = this.resolveUserId();
    const date = torontoTodayYmd();
    const existing = await storage.getCircuitBreakerState(date, userId);
    if (existing) {
      await storage.upsertCircuitBreakerState({
        date,
        currentEquity: equity,
        dailyStartEquity: existing.dailyStartEquity ?? equity,
        dailyLossPct: computeDailyLossPct(existing.dailyStartEquity ?? equity, equity),
        updatedAt: new Date().toISOString(),
      }, userId);
      return;
    }

    await storage.upsertCircuitBreakerState({
      date,
      status: "active",
      tripReason: null,
      tripTime: null,
      resumeTime: null,
      dailyStartEquity: equity,
      currentEquity: equity,
      dailyLossPct: 0,
      consecutiveLosses: 0,
      tradesBlockedToday: 0,
      manualResetsToday: 0,
      updatedAt: new Date().toISOString(),
    }, userId);
  }

  async checkBeforeTrade(): Promise<CircuitBreakerCheck> {
    if (!this.config.enabled) {
      return { allowed: true, status: "active" };
    }
    await this.checkCooldownExpiry();
    const state = await this.getOrCreateTodayState();
    if (state.status === "active") {
      return {
        allowed: true,
        status: "active",
        dailyLossPct: state.dailyLossPct ?? 0,
        consecutiveLosses: state.consecutiveLosses,
      };
    }
    return {
      allowed: false,
      status: state.status as CircuitStatus,
      reason: describeBlockedReason(state),
      resumeTime: state.resumeTime ?? undefined,
      dailyLossPct: state.dailyLossPct ?? 0,
      consecutiveLosses: state.consecutiveLosses,
    };
  }

  async recordTradeOutcome(outcome: {
    profitLoss: number;
    isWin: boolean;
    currentEquity: number;
    explorationTrade?: boolean;
  }): Promise<void> {
    if (!this.config.enabled) return;
    const state = await this.getOrCreateTodayState(outcome.currentEquity);
    if (this.trippingDates.has(state.date)) return;
    const dailyStartEquity = state.dailyStartEquity ?? outcome.currentEquity;
    const dailyLossAmount = computeDailyLossAmount(dailyStartEquity, outcome.currentEquity);
    const consecutiveLosses = outcome.explorationTrade
      ? (state.consecutiveLosses ?? 0)
      : outcome.isWin
        ? 0
        : (state.consecutiveLosses ?? 0) + 1;
    const dailyLossPct = computeDailyLossPct(dailyStartEquity, outcome.currentEquity);

    const updated = await storage.upsertCircuitBreakerState({
      date: state.date,
      status: state.status,
      tripReason: state.tripReason,
      tripTime: state.tripTime,
      resumeTime: state.resumeTime,
      lastResetTime: state.lastResetTime,
      dailyStartEquity,
      currentEquity: outcome.currentEquity,
      dailyLossPct,
      consecutiveLosses,
      tradesBlockedToday: state.tradesBlockedToday,
      manualResetsToday: state.manualResetsToday,
      updatedAt: new Date().toISOString(),
    }, this.resolveUserId());

    if (updated.status !== "active") return;

    if (
      consecutiveLosses >= this.config.consecutiveLosses &&
      dailyLossAmount >= this.config.consecutiveLossMinDailyLoss
    ) {
      await this.trip("consecutive_losses", updated);
      return;
    }
    const dollarLimitEnabled = this.config.dailyLossAmount > 0;
    const dollarLimitReached = dollarLimitEnabled && dailyLossAmount >= this.config.dailyLossAmount;
    const percentLimitReached =
      (dailyLossPct ?? 0) <= -this.config.dailyLossPct &&
      (!dollarLimitEnabled || dailyLossAmount >= this.config.dailyLossAmount);
    if (dollarLimitReached || percentLimitReached) {
      await this.trip("daily_loss", updated);
    }
  }

  async checkCooldownExpiry(): Promise<void> {
    if (!this.config.enabled) return;
    const userId = this.resolveUserId();
    const state = await storage.getCircuitBreakerState(torontoTodayYmd(), userId);
    if (!state || state.status === "active" || !state.resumeTime) return;
    const resumeMs = new Date(state.resumeTime).getTime();
    if (!Number.isFinite(resumeMs) || Date.now() < resumeMs) return;

    await storage.upsertCircuitBreakerState({
      date: state.date,
      status: "active",
      tripReason: null,
      tripTime: null,
      resumeTime: null,
      lastResetTime: null,
      currentEquity: state.currentEquity,
      dailyStartEquity: state.dailyStartEquity,
      dailyLossPct: state.dailyLossPct ?? 0,
      consecutiveLosses: 0,
      tradesBlockedToday: state.tradesBlockedToday,
      manualResetsToday: state.manualResetsToday,
      updatedAt: new Date().toISOString(),
    }, userId);
  }

  async tripManually(_reason: string): Promise<void> {
    if (!this.config.enabled) return;
    const state = await this.getOrCreateTodayState();
    await this.trip("manual", state);
  }

  async resetManually(): Promise<void> {
    const state = await this.getOrCreateTodayState();
    validateManualResetAllowed(state, this.config);
    const now = new Date().toISOString();
    await storage.upsertCircuitBreakerState({
      date: state.date,
      status: "active",
      tripReason: null,
      tripTime: null,
      resumeTime: null,
      lastResetTime: now,
      currentEquity: state.currentEquity,
      dailyStartEquity: state.dailyStartEquity,
      dailyLossPct: state.dailyLossPct ?? 0,
      consecutiveLosses: 0,
      tradesBlockedToday: state.tradesBlockedToday,
      manualResetsToday: (state.manualResetsToday ?? 0) + 1,
      updatedAt: now,
    }, this.resolveUserId());
    console.log("[CIRCUIT BREAKER] Manual reset. New entries allowed immediately.");
  }

  async getStatus(): Promise<CircuitBreakerStateRow> {
    await this.checkCooldownExpiry();
    return this.getOrCreateTodayState();
  }

  private async getOrCreateTodayState(equity?: number): Promise<CircuitBreakerStateRow> {
    const userId = this.resolveUserId();
    const date = torontoTodayYmd();
    const existing = await storage.getCircuitBreakerState(date, userId);
    if (existing) return existing;
    const now = new Date().toISOString();
    return storage.upsertCircuitBreakerState({
      date,
      status: "active",
      tripReason: null,
      tripTime: null,
      resumeTime: null,
      lastResetTime: null,
      dailyStartEquity: equity ?? null,
      currentEquity: equity ?? null,
      dailyLossPct: 0,
      consecutiveLosses: 0,
      tradesBlockedToday: 0,
      manualResetsToday: 0,
      updatedAt: now,
    }, userId);
  }

  private async trip(reason: TripReason, state: CircuitBreakerStateRow): Promise<void> {
    const now = new Date();
    const resumeTime = new Date(now.getTime() + this.config.cooldownMinutes * 60_000);
    this.trippingDates.add(state.date);
    try {
      if (reason === "manual") {
        await this.flattenAllPositionsOnManualTrip(`circuit_breaker_${reason}`);
      }
      await storage.upsertCircuitBreakerState({
        date: state.date,
        status: "tripped",
        tripReason: reason,
        tripTime: now.toISOString(),
        resumeTime: resumeTime.toISOString(),
        lastResetTime: null,
        currentEquity: state.currentEquity,
        dailyStartEquity: state.dailyStartEquity,
        dailyLossPct: state.dailyLossPct ?? 0,
        consecutiveLosses: state.consecutiveLosses,
        tradesBlockedToday: state.tradesBlockedToday,
        manualResetsToday: state.manualResetsToday,
        updatedAt: now.toISOString(),
      }, this.resolveUserId());
      if (reason === "manual") {
        console.log(
          `[CIRCUIT BREAKER] Tripped: ${reason}. Portfolio flatten submitted. Resume at ${resumeTime.toISOString()}`,
        );
      } else {
        console.log(
          `[CIRCUIT BREAKER] Tripped: ${reason}. New entries blocked; existing positions remain under normal exit logic until ${resumeTime.toISOString()}`,
        );
      }
    } finally {
      this.trippingDates.delete(state.date);
    }
  }
}

export function describeTripReason(
  reason: TripReason | string | null | undefined,
  config = DEFAULT_CONFIG,
): string {
  if (reason === "daily_loss") {
    const amountText =
      config.dailyLossAmount > 0
        ? ` / $${config.dailyLossAmount.toLocaleString("en-US")}`
        : "";
    return `Daily loss limit reached (${(config.dailyLossPct * 100).toFixed(1)}%${amountText})`;
  }
  if (reason === "consecutive_losses") {
    const floorText =
      config.consecutiveLossMinDailyLoss > 0
        ? ` after $${config.consecutiveLossMinDailyLoss.toLocaleString("en-US")} daily loss`
        : "";
    return `${config.consecutiveLosses} consecutive losses${floorText}`;
  }
  if (reason === "manual") {
    return "Manual trip";
  }
  return "Circuit breaker active";
}

function describeBlockedReason(state: CircuitBreakerStateRow): string {
  return describeTripReason(state.tripReason, DEFAULT_CONFIG);
}

function computeDailyLossPct(
  dailyStartEquity: number | null | undefined,
  currentEquity: number | null | undefined,
): number {
  if (!dailyStartEquity || !currentEquity || dailyStartEquity <= 0) return 0;
  return round((currentEquity - dailyStartEquity) / dailyStartEquity, 4);
}

function computeDailyLossAmount(
  dailyStartEquity: number | null | undefined,
  currentEquity: number | null | undefined,
): number {
  if (!dailyStartEquity || !currentEquity || dailyStartEquity <= 0) return 0;
  return Math.max(0, round(dailyStartEquity - currentEquity, 2));
}

export function validateManualResetAllowed(
  state: Pick<
    CircuitBreakerStateRow,
    "dailyLossPct" | "dailyStartEquity" | "currentEquity" | "manualResetsToday"
  >,
  config: Pick<CircuitBreakerConfig, "dailyLossPct" | "dailyLossAmount" | "maxManualResetsPerDay">,
): void {
  const dailyLossPct = state.dailyLossPct ?? 0;
  if (dailyLossPct <= -config.dailyLossPct) {
    throw new Error(
      `Cannot reset: daily loss ${Math.abs(dailyLossPct * 100).toFixed(2)}% already exceeds limit ${(config.dailyLossPct * 100).toFixed(2)}%`,
    );
  }

  const dailyLossAmount = computeDailyLossAmount(state.dailyStartEquity, state.currentEquity);
  if (config.dailyLossAmount > 0 && dailyLossAmount >= config.dailyLossAmount) {
    throw new Error(
      `Cannot reset: daily loss $${dailyLossAmount.toLocaleString("en-US", { maximumFractionDigits: 2 })} already exceeds dollar floor $${config.dailyLossAmount.toLocaleString("en-US", { maximumFractionDigits: 2 })}`,
    );
  }

  const manualResetsToday = state.manualResetsToday ?? 0;
  if (manualResetsToday >= config.maxManualResetsPerDay) {
    throw new Error(`Max manual resets (${config.maxManualResetsPerDay}) reached for today`);
  }
}

function clampInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = parseInt(raw ?? "", 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function clampNumber(raw: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number(raw ?? "");
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function parseEnvBool(raw: string | undefined, fallback: boolean): boolean {
  if (raw == null || raw.trim() === "") return fallback;
  return raw.trim().toLowerCase() !== "false";
}

function round(value: number, digits: number): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}
